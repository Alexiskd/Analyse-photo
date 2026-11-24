# Maison Bouvet — Analyse Photo v3.0 (React + NestJS)

Contrôle photographique et calibration indicative sur une pièce de 2 € (25,75 mm).
Portage web de `maison_bouvet_analyse_v2_5.py` (Tkinter + OpenCV).
**Aucun code de clé ni dimension de taillage n'est calculé.**

## Architecture

```
frontend/   React 19 + Vite : visionneuse (zoom, déplacement), calibration, repères, sessions, export
backend/    NestJS 11 : stockage des photos, rotation, détection de la pièce, analyse qualité
```

Les traitements OpenCV de la v2.5 sont réécrits en TypeScript pur (`backend/src/analysis/vision.ts`) :
niveaux de gris, variance du Laplacien, médian 5×5, réduction INTER_AREA, Canny, Hough circulaire
(avec affinage du cercle par moindres carrés). `sharp` ne sert qu'à décoder et encoder les images.

### API

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/measure` (multipart `file`, option `mmPerPx` ou `keyLengthMm`) | **Mesure en un appel** : échelle, dimensions, ébauche, liens PNG |
| GET | `/api/images/:id/scale[?mmPerPx=&keyLengthMm=]` | Échelle automatique seule (mm/px et origine) |
| POST | `/api/identify` (multipart `recto`, `verso`, option `reference`) | **Nom de la clé** + cotes catalogue de l'ébauche + calibrage X,Y automatique |
| GET | `/api/catalog/:reference` | Cotes publiques d'une ébauche (DOM de pages publiques, sinon API Claude) |
| POST | `/api/images` (multipart `file`) | Charge une photo (orientation EXIF appliquée) → `{id, width, height, version}` |
| GET | `/api/images/:id` | Photo en PNG |
| POST | `/api/images/:id/rotate` `{clockwise}` | Rotation de 90° |
| POST | `/api/images/:id/detect-coin` | Détection automatique de la pièce |
| POST | `/api/images/:id/analyze` | Rapport qualité + calibration |
| POST | `/api/images/:id/snap` `{point}` | Repère accroché au contour : droit, d'un bord de la clé à l'autre |
| GET | `/api/images/:id/cutout` | Clé détourée : PNG à fond transparent |
| GET | `/api/images/:id/blank[?mmPerPx=]` | **Ébauche** de la clé plate : dimensions (px et mm), contour, repère X,Y, échelle |
| GET | `/api/images/:id/blank/png` | Ébauche détourée, recadrée sur la clé (PNG transparent) |
| POST | `/api/images/:id/ai-markers` | Repères IA : un segment par entaille de la clé plate (API Claude) |

### Contour de la clé et repères accrochés (sans IA)

Le fond est supprimé automatiquement (`backend/src/analysis/segmentation.ts`) : contours nets (Canny)
refermés puis remplis — le bord du métal est franc, celui de l'ombre portée est flou — et les zones qui
touchent le bord de la photo sont écartées. Le dos rectiligne de la lame est trouvé par RANSAC.

Avec **Repères → Accrocher les repères au contour de la clé** (actif par défaut), un clic sur la lame en
mode « Tracer repère » place un repère perpendiculaire au dos de la lame, du bord haut au bord bas du
contour, affiné au pixel près sur la photo en pleine résolution. On enchaîne les clics ; Échap termine.
**Affichage → Afficher la clé détourée** montre la clé sans fond ; **Session → Exporter clé détourée**
l'enregistre en PNG transparent.

### Ébauche et échelle automatique

À l'ouverture d'une photo, la pièce de 2 € est cherchée automatiquement. Si elle est trouvée, l'échelle
(mm/px = 25,75 mm ÷ diamètre) est appliquée à l'ébauche détourée : longueur de la clé mesurée en mm et
axes X,Y gradués posés sans saisie. Sinon, le bouton X,Y permet de saisir la dimension de la clé.

`GET /api/images/:id/blank` renvoie l'ébauche mesurée sur la photo : longueur totale, longueur et largeur
de la lame, largeur de la tête (px, et mm si l'échelle est connue), rectangle englobant, contour simplifié
(pixels de la photo, et mm dans le repère X,Y de la clé). Échelle : paramètre `mmPerPx`, sinon pièce de
2 € détectée, sinon aucune. Aucune identification de référence commerciale n'est faite.

### API de mesure en un appel

```bash
curl -F file=@cle.jpg https://analyse-photo.onrender.com/api/measure
# sans pièce de 2 € sur la photo : fournir la longueur réelle de la clé
curl -F file=@cle.jpg -F keyLengthMm=56 https://analyse-photo.onrender.com/api/measure
```

Réponse : `image` (id, taille), `scale` (`mmPerPx`, `source` = `client` | `piece` | `longueur` | `null`,
pièce détectée, message), `dimensions` (longueur, lame, tête en px et mm), `frame` (axes X,Y), `bbox`,
`outline` (contour en px et en mm), `links` (photo, clé détourée, ébauche PNG recadrée…).
Priorité de l'échelle : `mmPerPx` fourni → pièce de 2 € détectée → `keyLengthMm` fourni.

### Identification recto / verso et calibrage X,Y automatique

Bouton **Identifier** : l'utilisateur fournit le **recto** et le **verso** de la clé.
1. **Textes de l'ébauche** : chaque texte gravé du recto et du verso est lu par l'API Claude (vision) et
   trié dans un JSON — `texts: [{ text, face: recto|verso, kind: fabricant|reference|autre }]`, avec les
   listes `fabricants` et `references` ; ébauches candidates proposées. Sans `CLAUDE_API_KEY`, saisir la
   référence.
2. **Cotes de l'ébauche** (`catalog-lookup.ts`) : recherche dans le **DOM de pages publiques** (moteur
   HTML, fiches produit : tableaux « Blade Length / Blade Width », listes « libellé valeur », FR/EN/ES/IT),
   robots.txt respecté, aucune page protégée par connexion ; à défaut, **API Claude avec recherche web**.
   Résultats gardés 24 h.
   Les références lues sont essayées dans l'ordre (3 au plus).
3. **Repères X,Y sur les deux photos** : pour chaque face, mm/px = cote catalogue ÷ même cote mesurée sur
   cette face (longueur de lame en priorité, sinon longueur totale, sinon largeur de lame) ; la pièce de
   2 €, si présente, sert de contrôle (écart affiché). Bascule **Recto / Verso** dans l'interface, chaque
   face gardant ses repères et ses axes.
4. **`found`** (booléen de la réponse) : `false` si l'ébauche est introuvable en API et en recherche DOM —
   la fenêtre d'échelle s'ouvre alors et l'utilisateur saisit la dimension de la clé, appliquée aux deux
   faces.

### Axes X,Y (croix latine)

Le bouton **X,Y** demande la **dimension de la clé** (longueur totale, tête → pointe, en mm) et l'**échelle**
(pas des graduations, en mm), puis trace une croix latine graduée sur la clé détourée, pour toute clé plate et toute orientation :
X le long du dos rectiligne de la lame (ou de son axe central pour une clé réversible), orienté vers la
pointe (la tête est l'extrémité la plus large) ; Y perpendiculaire, orienté vers les entailles, croisant X
à l'épaulement détecté (là où la largeur passe de celle de la lame à celle de la tête ; au tiers de la
longueur si l'épaulement n'est pas net). L'échelle (mm/px) = longueur saisie ÷ longueur de la clé détourée en
pixels (`GET /api/images/:id/key-frame`). **Repères → Déplacer l'origine des axes** fait glisser le
croisement le long de X. Les axes sont enregistrés dans la session et dans le rapport JSON (`axes_xy`).

### Repères IA : nuage de points dans le cadre de l'échelle

Le bouton **Repères IA** envoie la photo à l'API Claude, qui repère chaque **cuvette** (fond d'entaille),
chaque **alvéole** (creux fraisé sur la face) et chaque **point de perçage**. Le serveur recale le fond
des cuvettes sur le contour réel de la clé, puis exprime chaque point dans le **cadre de l'échelle**
(axes X,Y affichés, sinon repère de la clé détourée) : X le long de la lame depuis l'origine
(épaulement), Y depuis l'axe X (dos de la lame), en px et en mm si l'échelle est connue. Chaque point est
marqué d'un repère horizontal (parallèle à X) ; les cuvettes gardent leur repère perpendiculaire jusqu'à
l'axe X. **Session → Exporter nuage de points IA (JSON)** enregistre le nuage :
`{ cadre, mm_par_px, unite, points: [{ numero, type, image_px, x_px, y_px, x_mm, y_mm }] }`.

### Repères IA (API Claude) — détails

Le bouton **Repères IA** envoie la photo (réduite à 2576 px de côté maximum) à l'API Claude, qui renvoie
la droite du bord non taillé de la lame et le fond de chaque entaille. Le serveur en tire, pour chaque
entaille, un segment perpendiculaire à la lame (fond d'entaille → droite de référence) et fusionne les
doublons. Les segments
sont ajoutés aux repères (longueurs en pixels uniquement) ; leurs positions sont approximatives et à vérifier.

Variables d'environnement du serveur :

| Variable | Rôle |
|---|---|
| `CLAUDE_API_KEY` | Clé API Claude (obligatoire pour les repères IA ; `ANTHROPIC_API_KEY` est aussi accepté) |
| `CLAUDE_MODEL` | Modèle utilisé, `claude-opus-5-5` par défaut |

### Mémoire

| Variable | Défaut | Rôle |
|---|---|---|
| `MAX_IMAGE_EDGE` | 3000 | Côté le plus long conservé ; les photos plus grandes sont réduites à l'ouverture |
| `MAX_IMAGES` | 12 | Nombre de photos gardées en mémoire |
| `MAX_STORE_MB` | 120 | Budget mémoire des photos ; les plus anciennes sont retirées au-delà |
| `MALLOC_ARENA_MAX` | — | À fixer à `2` sur Render (limite la fragmentation mémoire de sharp/libvips) |

## Lancer

Windows : double-cliquer sur `LANCER.bat` (Node.js 20 ou plus récent requis), puis ouvrir http://localhost:3000.

Ligne de commande :

```bash
npm install
npm run build
npm start                # http://localhost:3000
```

Développement (deux terminaux) :

```bash
npm run dev:backend      # API sur :3000
npm run dev:frontend     # interface sur :5173, /api relayé vers :3000
```

Tests de la partie vision : `npm test`.

## Interface (Material UI, smartphone et ordinateur)

- Barre du haut : menu latéral (Session, Affichage, Repères), **Prendre une photo** (ouvre l'appareil
  photo du téléphone), Recentrer.
- Actions avec icônes : rangées sur ordinateur, bande défilante au doigt sur smartphone.
- Photo : zoom à deux doigts, déplacement au doigt ; un appui (sans glisser) place un repère.
  La pastille « Tracé des repères » (ou Échap) termine le tracé.
- Résultats en onglets **Rapport** / **Repères** (appui sur une ligne pour la sélectionner). Le tableau des
  repères donne les longueurs en **micromètres** : échelle des axes X,Y en priorité, sinon calibration
  sur la pièce de 2 € ; « — » tant qu’aucune échelle n’est définie.

## Raccourcis

F11 plein écran · Échap quitter le plein écran · F8 masquer/afficher les résultats ·
Origine recentrer · Ctrl+O ouvrir une photo · Ctrl+S sauver la session.

## Compatibilité

Les fichiers `.mbsession` (ZIP `photo.png` + `session.json`) utilisent les mêmes clés que la v2.5 :
les sessions créées avec l'application Python s'ouvrent dans la version web, et inversement.
