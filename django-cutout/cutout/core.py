"""
Cœur du détourage par l'API Claude, avec numpy (sans Django : testable seul).

1. Photo -> tableau numpy uint8 [h, w, 3] réduit (h * w <= pixels, 400 par défaut, 4096 au plus),
   écrit en JSON équivalent numpy : {"shape": [...], "dtype": "uint8", "data": arr.tolist()}.
2. Appel de l'API Messages de Claude (clé CLAUDE_API_KEY) avec un outil qui impose le masque
   [h, w] (1 = clé, 0 = fond et ombre portée).
3. Masque renvoyé en JSON équivalent numpy, avec le FILTRE (masque dilaté d'une cellule) ; le serveur
   NestJS découpe la photo au pixel à l'intérieur du filtre (gomme de fond locale) et l'affiche.
"""
from __future__ import annotations

import io
import json
import os
import urllib.error
import urllib.request

import numpy as np
from PIL import Image, ImageOps

DEFAULT_PIXELS = 400
MAX_PIXELS = 4096

MASK_TOOL = {
    "name": "report_mask",
    "description": "Masque de la clé : tableau numpy de forme [hauteur, largeur], 1 = clé (métal), "
    "0 = fond, ombre portée, reflets du papier.",
    "input_schema": {
        "type": "object",
        "properties": {
            "mask": {
                "type": "array",
                "items": {"type": "array", "items": {"type": "integer", "enum": [0, 1]}},
                "description": "Lignes du masque, de haut en bas.",
            },
            "note": {"type": "string", "description": "Remarque courte (orientation, doute)."},
        },
        "required": ["mask"],
    },
}


class CutoutError(Exception):
    """Erreur lisible renvoyée au client (code HTTP associé)."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def load_rgb(data: bytes) -> np.ndarray:
    """Octets d'image -> tableau uint8 [h, w, 3] (orientation EXIF appliquée)."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception as e:  # noqa: BLE001
        raise CutoutError(f"Image illisible : {e}", 400) from e
    return np.asarray(img, dtype=np.uint8)


def budget_size(w: int, h: int, pixels: int = DEFAULT_PIXELS) -> tuple[int, int]:
    """Taille réduite (largeur, hauteur) telle que largeur * hauteur <= pixels."""
    p = max(64, min(MAX_PIXELS, int(pixels)))
    s = min(1.0, (p / (w * h)) ** 0.5)
    while s < 1 and max(1, round(w * s)) * max(1, round(h * s)) > p:
        s *= 0.99
    return max(1, round(w * s)), max(1, round(h * s))


def reduce(rgb: np.ndarray, pixels: int = DEFAULT_PIXELS) -> np.ndarray:
    """Réduction par moyenne de zone (Pillow BOX) : h * w <= pixels."""
    h, w = rgb.shape[:2]
    size = budget_size(w, h, pixels)
    return np.asarray(Image.fromarray(rgb).resize(size, Image.BOX), dtype=np.uint8)


def to_json(arr: np.ndarray) -> dict:
    """Tableau numpy -> JSON équivalent ({shape, dtype, data})."""
    return {"shape": list(arr.shape), "dtype": str(arr.dtype), "data": arr.tolist()}


def prompt(a: dict) -> str:
    h, w = a["shape"][0], a["shape"][1]
    return (
        "Voici une photo de clé plate (type Yale / cylindre européen) posée sur un fond, sous forme de tableau numpy "
        f"uint8 de forme {json.dumps(a['shape'])} (lignes de haut en bas, colonnes de gauche à droite, pixels [R, G, B]).\n"
        f"Détoure la clé : renvoie avec l'outil report_mask un masque de forme [{h}, {w}] où 1 = pixel de la clé "
        "(métal, y compris tête, lame, entailles) et 0 = fond. L'ombre portée de la clé (plus sombre que le fond, "
        "même teinte) est du FOND (0). Une bande sombre au bord de la photo (table) est du fond. "
        f"Exactement {h} lignes de {w} valeurs.\n\n" + json.dumps(a, separators=(",", ":"))
    )


def parse_mask(tool_input: object, h: int, w: int) -> np.ndarray:
    """Masque renvoyé par Claude -> tableau uint8 [h, w] de 0/1 ; forme vérifiée."""
    rows = tool_input.get("mask") if isinstance(tool_input, dict) else None
    try:
        m = np.asarray(rows, dtype=np.float64)
    except (TypeError, ValueError) as e:
        raise CutoutError("Masque Claude invalide : lignes de longueurs différentes.") from e
    if m.shape != (h, w):
        raise CutoutError(f"Masque Claude invalide : forme {list(m.shape)} au lieu de [{h}, {w}].")
    mask = (m >= 0.5).astype(np.uint8)
    if not mask.any():
        raise CutoutError("Claude n'a trouvé aucune clé sur la photo.", 422)
    return mask


def call_claude(a: dict, timeout: float = 240.0) -> dict:
    """Appel de l'API Messages ; renvoie l'entrée de l'outil report_mask."""
    key = os.environ.get("CLAUDE_API_KEY") or os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise CutoutError("Clé API Claude absente : définissez CLAUDE_API_KEY.", 503)
    body = {
        "model": os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        "max_tokens": 32000,
        "tools": [MASK_TOOL],
        "tool_choice": {"type": "tool", "name": MASK_TOOL["name"]},
        "messages": [{"role": "user", "content": prompt(a)}],
    }
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(body).encode(),
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            data = json.loads(res.read())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error", {}).get("message", "erreur inconnue")
        except Exception:  # noqa: BLE001
            msg = "erreur inconnue"
        raise CutoutError(f"API Claude ({e.code}) : {msg}") from e
    except (urllib.error.URLError, TimeoutError) as e:
        raise CutoutError(f"API Claude injoignable : {e}") from e
    use = next((c for c in data.get("content", []) if c.get("type") == "tool_use"), None)
    if not use:
        raise CutoutError("Réponse Claude sans masque.")
    return use.get("input", {})


def grid_filter(mask: np.ndarray) -> np.ndarray:
    """FILTRE : masque dilaté d'une cellule (8-voisinage), zone où la clé peut se trouver."""
    p = np.pad(mask, 1)
    h, w = mask.shape
    return np.max([p[dy : dy + h, dx : dx + w] for dy in range(3) for dx in range(3)], axis=0).astype(np.uint8)


def cutout(image_bytes: bytes, pixels: int = DEFAULT_PIXELS, claude=call_claude) -> dict:
    """Photo -> tableau numpy (<= pixels) -> Claude -> masque et filtre numpy (JSON)."""
    small = reduce(load_rgb(image_bytes), pixels)
    a = to_json(small)
    h, w = small.shape[:2]
    tool_input = claude(a)
    mask = parse_mask(tool_input, h, w)
    return {
        "input": {"shape": a["shape"], "dtype": a["dtype"]},
        "mask": to_json(mask),
        "filter": to_json(grid_filter(mask)),
        "note": str(tool_input.get("note", "")) if isinstance(tool_input, dict) else "",
        "engine": "django-numpy",
    }
