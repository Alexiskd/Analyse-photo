"""
Addon mitmproxy : relève les cotes d'ébauches dans les réponses JSON des catalogues (site ou application
mobile) qui transitent par VOTRE proxy, puis les envoie à Analyse Photo clé plate.

Usage (sur votre propre appareil / réseau, voir README.md) :
    AP_API=https://analyse-photo.onrender.com AP_TOKEN=<jeton> AP_REF=LW4 \
        mitmdump -s tools/mitm/catalog_addon.py

Seules les réponses des domaines listés dans CATALOG_HOSTS sont lues ; rien n'est modifié ni rejoué.
"""
import json
import os
import re
import urllib.request

from mitmproxy import http

CATALOG_HOSTS = ("silca.biz", "jma.es", "keyline.it", "errebi.it", "kaba-ilco.com", "dormakaba.com", "cisa.com", "abus.com", "lsc.com.au")

API = os.environ.get("AP_API", "http://localhost:3000").rstrip("/")
TOKEN = os.environ.get("AP_TOKEN", "")
REFERENCE = os.environ.get("AP_REF", "")

LABELS = [
    ("bladeLengthMm", re.compile(r"\b(blade length|longueur (?:de )?(?:la )?lame|lunghezza (?:della )?lama|longitud (?:de )?(?:la )?hoja)\b", re.I)),
    ("bladeWidthMm", re.compile(r"\b(blade (?:width|height)|largeur (?:de )?(?:la )?lame|hauteur (?:de )?(?:la )?lame|altezza (?:della )?lama)\b", re.I)),
    ("depthStepMm", re.compile(r"\b(depth (?:increment|step)|pas (?:de )?profondeur|incremento (?:di )?profondit[àa])\b", re.I)),
    ("keyLengthMm", re.compile(r"\b(key length|overall length|total length|longueur totale|lunghezza totale)\b", re.I)),
]
KEYS = [
    ("bladeLengthMm", re.compile(r"^(blade_?length|bladelen|lunghezza_?lama|longueur_?lame)(_?mm)?$", re.I)),
    ("bladeWidthMm", re.compile(r"^(blade_?(width|height)|altezza_?lama|largeur_?lame|hauteur_?lame)(_?mm)?$", re.I)),
    ("depthStepMm", re.compile(r"^(depth_?(step|increment)|incremento_?profondita|pas_?profondeur)(_?mm)?$", re.I)),
    ("keyLengthMm", re.compile(r"^(key_?length|overall_?length|total_?length|lunghezza_?totale|longueur_?totale)(_?mm)?$", re.I)),
]
RANGES = {"depthStepMm": (0.1, 1.5), "bladeWidthMm": (3, 20), "bladeLengthMm": (10, 80), "keyLengthMm": (30, 120)}


def num(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        m = re.match(r"^\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm)?\s*$", v, re.I)
        return float(m.group(1).replace(",", ".")) if m else None
    if isinstance(v, dict) and "value" in v:
        return num(v["value"])
    return None


def walk(root):
    out = {}

    def put(k, v):
        lo, hi = RANGES[k]
        if v is not None and k not in out and lo <= v <= hi:
            out[k] = v

    stack, n = [root], 0
    while stack and n < 20000:
        n += 1
        node = stack.pop()
        if isinstance(node, list):
            stack.extend(node)
        elif isinstance(node, dict):
            label = node.get("name") or node.get("label") or node.get("propertyID")
            value = node.get("value", node.get("valeur"))
            if isinstance(label, str) and value is not None:
                for k, rx in LABELS:
                    if rx.search(label):
                        put(k, num(value))
            for key, v in node.items():
                for k, rx in KEYS:
                    if rx.match(re.sub(r"[\s-]", "_", str(key))):
                        put(k, num(v))
                if isinstance(v, (dict, list)):
                    stack.append(v)
    return out


def send(dims, url):
    body = json.dumps({"reference": REFERENCE, "dimensions": dims, "url": url, "method": "proxy"}).encode()
    req = urllib.request.Request(API + "/api/catalogs/contribute", data=body, method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": "Bearer " + TOKEN})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


class CatalogDims:
    def response(self, flow: http.HTTPFlow) -> None:
        host = flow.request.pretty_host.lower()
        if not any(host == h or host.endswith("." + h) for h in CATALOG_HOSTS):
            return
        if "json" not in flow.response.headers.get("content-type", ""):
            return
        text = flow.response.get_text(strict=False) or ""
        if REFERENCE and re.sub(r"[\s.-]", "", REFERENCE).lower() not in re.sub(r"[\s.-]", "", text).lower():
            return
        try:
            dims = walk(json.loads(text))
        except ValueError:
            return
        if not dims:
            return
        print(f"[ap] {flow.request.pretty_url} → {dims}")
        if TOKEN and REFERENCE:
            try:
                print("[ap] enregistré :", send(dims, flow.request.pretty_url))
            except Exception as e:  # noqa: BLE001
                print("[ap] envoi impossible :", e)


addons = [CatalogDims()]
