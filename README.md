# Analyse Photo clé plate (React + NestJS)

Contrôle photographique de clés plates : détourage, repères, identification de l'ébauche (recto / verso),
échelle tirée des cotes catalogue (ou saisie) et perspective (position de la caméra, three.js).
**La pièce de 2 € n'est plus nécessaire.**
Portage web de `maison_bouvet_analyse_v2_5.py` (Tkinter + OpenCV).
**Aucun code de clé ni dimension de taillage n'est calculé.**

## Architecture

```
frontend/   React 19 + Vite : visionneuse (zoom, déplacement), calibration, repères, sessions, export
backend/    NestJS 11 : stockage des photos, rotation, détourage, perspective, identification, analyse qualité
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
| POST | `/api/images/:id/detect-coin` | (ancien) détection de la pièce de 2 €, plus utilisée par l'interface |
| POST | `/api/images/:id/analyze` | Rapport qualité + calibration |
| POST | `/api/images/:id/snap` `{point}` | Repère accroché au contour : droit, d'un bord de la clé à l'autre |
| GET | `/api/images/:id/cutout` | Clé détourée : PNG à fond transparent |
| GET | `/api/images/:id/blank[?mmPerPx=]` | **Ébauche** de la clé plate : dimensions (px et mm), contour, repère X,Y, échelle |
| GET | `/api/images/:id/blank/png` | Ébauche détourée, recadrée sur la clé (PNG transparent) |
| POST | `/api/images/:id/ai-markers` | Repères IA : un segment par entaille de la clé plate (API Claude) |
| POST | `/api/images/:id/resize` | `{ factor }` : mise à l'échelle (recto et verso à la même échelle) |
| POST | `/api/images/:id/align` | Tête à l'ouest, pointe à l'est, lame horizontale ; image recadrée autour de la clé |
| POST | `/api/images/:id/scale-ends` | Échelle posée comme un repère : tête et pointe de la clé → axe X collé au bord bas |
| GET | `/api/images/:id/ndarray?pixels=400` | Photo réduite en tableau équivalent numpy JSON `{shape: [h, w, 3], dtype, data}` |
| POST | `/api/images/:id/claude-cutout` | `{ pixels?, reset? }` : détourage par l'API Claude (tableau numpy → masque numpy), affiné au pixel |
| GET | `/api/images/:id/palette` | Palette couleur clé / ombre / fond, booléens `ombrePresente`, `ombreSupprimee` |
| POST | `/api/images/:id/shadow` | `{ remove: boolean }` : retire (ou garde) l'ombre portée ; détourage recalculé |
| GET | `/api/images/:id/bitting` | Code de taille : profondeur et niveau de chaque coupe (sans IA) |

### Suppression automatique de l'arrière-plan (rembg)

Dès qu'une photo est envoyée (`POST /api/images` ou `/api/measure`), l'arrière-plan est retiré
automatiquement par IA, comme sur remove.bg, avec [rembg](https://github.com/danielgatis/rembg) (licence MIT).
Le masque obtenu sert au détourage, à l'ébauche, aux repères et au code de taille ; l'interface affiche
directement la clé détourée. `ImageInfo.background` vaut `removed-ai` (rembg) ou `local` (détourage sans IA,
utilisé si rembg n'est pas configuré ou ne répond pas).

rembg tourne dans un service séparé (`rembg/Dockerfile`) : sur Render, créer un Web Service Docker avec
**Root Directory = `rembg`**, puis renseigner `REMBG_URL` sur le service principal.
Le modèle `isnet-general-use` demande environ 1 Go de RAM : sur l'offre gratuite (512 Mo), utiliser `REMBG_MODEL=u2netp`.

### Recto + verso toujours analysés ensemble, clé alignée

**Ouvrir recto + verso** : on choisit les deux photos d'un coup (1re = recto, 2e = verso). Si on n'en choisit qu'une, le bouton **Ajouter le verso** apparaît.
Chaque photo est :
1. détourée par les trois filtres ;
2. **alignée** avec `POST /api/images/:id/align` (`align.ts`) : rotation à angle libre sans miroir (le recto reste un recto) pour mettre la **tête à l'ouest** et la **pointe à l'est**, lame horizontale, puis recadrage autour de la clé (marge de 20 % de sa longueur) ;
3. analysée de nouveau sur l'image alignée : détourage, repère X,Y, rapport.

4. **mise à la même échelle** : le verso est agrandi ou réduit (`POST /api/images/:id/resize { factor }`) pour que la clé y ait la même longueur en pixels que sur le recto.

**Affichage simultané** : le recto est en haut, le verso en bas, avec le **même zoom et le même déplacement**. Zoomer ou glisser l'un déplace l'autre, et le zoom reste fixe quand on change de face.
Les outils agissent sur la face active (cadre bleu). On change de face avec la pastille Recto / Verso, un double-clic ou les boutons.

### Découpage par trois filtres : IA, texture, palette

`backend/src/analysis/filters.ts`. D'autres objets peuvent être sur la photo (stylo, bouchon, carton…).
0. **Objet de référence** : parmi les objets du masque IA (Claude ou rembg), sinon de la gomme, on prend celui qui ressemble le plus à du métal : peu saturé, texturé, allongé.
1. **Filtre texture** : le moteur de texture est appris sur cet objet. Un pixel trop éloigné de la texture du métal (nouveauté) est rejeté.
2. **Filtre palette** : les couleurs de la clé sont comparées à celles du fond et à celles des **autres objets** (palettes séparées).
3. **Filtre IA** : le masque IA, s'il existe.

**Fusion** : un pixel est gardé si la moyenne des filtres disponibles dépasse 0,5. Le bord exact est celui de la gomme. Le rapport (filtres utilisés, accord en %, objets écartés) s'affiche dans **Affichage → Palette couleur et ombre…**.

### Moteur de reconnaissance de texture

`backend/src/analysis/texture.ts`. Chaque pixel reçoit 6 descripteurs :
- la luminosité rapportée au fond ;
- la teinte ;
- le grain fin (rayon 2) et le grain large (rayon 6) ;
- la **cohérence** du tenseur de structure : les stries d'usinage et les arêtes du métal sont orientées, alors que le grain du papier, du tissu ou du similicuir est isotrope ;
- l'énergie du gradient.

Les deux textures sont apprises sur la photo elle-même, chacune modélisée par une gaussienne robuste (médiane, MAD) :
- le métal sur le cœur du détourage de la gomme ;
- le fond sur la bande au bord de la photo et loin de la clé.

Chaque pixel reçoit un score métal − fond, lissé sur 5 × 5 px.
- **Découpe** : la texture décide quelles zones sont du métal (elle écarte un fond texturé gardé à tort et rend le métal lisse oublié). La gomme garde le bord exact : métal = (gomme ∩ texture élargie) ∪ texture rétrécie.
- **Échelle tête → pointe** : le métal est appris sur la ligne cliquée (60 % central, ± 2 px). Les appuis s'accrochent sur la **séparation entre la texture du métal et celle du fond**, même si la clé et le fond ont la même luminosité. Si la texture ne sépare pas, c'est le détourage qui sert (`engine`).

### Détourage par l'API Claude (tableau numpy JSON)

**Affichage → Détourage Claude (tableau numpy)** :
1. La photo est réduite à **400 pixels** au total (≈ 3 000 tokens d'entrée et 500 de sortie ; 4 096 pixels au plus), puis écrite en tableau équivalent numpy `uint8` `[h, w, 3]` en JSON (`{shape, dtype, data}`, comme `ndarray.tolist()`).
2. Claude (`CLAUDE_API_KEY`) renvoie le masque `[h, w]` (1 = clé, 0 = fond et ombre) en JSON.
3. **Filtre** : le masque est dilaté d'une cellule. Il donne la zone où la clé peut se trouver (renvoyé dans `filter`).
4. **Découpe par rapport au filtre** : tout ce qui est hors du filtre est du fond. Les cellules entourées de clé sont gardées entières. Le reste du filtre est tranché au pixel par la gomme locale, puis le détourage est affiché.

Deux moteurs, avec le même résultat :
- le **service Django** (`django-cutout/`, vrai numpy), si `DJANGO_CUTOUT_URL` est défini ;
- sinon le calcul en **JavaScript** dans le serveur NestJS (`claude-cutout.ts`).

**Revenir au détourage local** annule le détourage Claude. **Exporter l'image en tableau numpy (JSON)** télécharge `image_numpy.json`.

### Contour de la clé et repères accrochés (sans IA)

Le fond est supprimé automatiquement par la **gomme de fond locale** (`backend/src/analysis/bg-eraser.ts`, sans IA) :

1. **Modèle de fond local** : on prend la couleur médiane de chaque tuile (1/24 de l'image).
   - Les tuiles de fond partent des tuiles de la teinte et de la luminosité médianes, puis s'étendent de voisine en voisine (±12 %). Un reflet ou un dégradé est ainsi suivi, alors que la rupture nette de la clé arrête l'extension.
   - Les autres tuiles reprennent la valeur de leurs voisines de fond. Les tuiles en partie couvertes par la clé sont recalculées sans les pixels de métal.
   - La valeur est ensuite interpolée entre les tuiles.
   - Les seuils de reflet et de texture sont **locaux** : 2 × le grain mesuré sur les tuiles de fond voisines. Le similicuir noir granuleux et brillant est donc traité comme du fond.
2. **Classement de chaque pixel** par rapport au fond attendu à cet endroit :
   - une teinte nettement différente (écart > 0,065), un pixel plus clair que le fond au-delà de son grain (au moins ×1,1) ou très sombre sont de la clé ;
   - un pixel plus sombre ou de teinte légèrement différente n'est de la clé que s'il est plus texturé que le grain du fond local (écart-type > 6 au minimum).
   L'ombre et le papier, lisses, restent du fond.
3. **Nettoyage** : fermeture, remplissage des trous, puis ouverture.
   Les zones lisses du métal sont remplies, mais pas l'ombre coincée entre la clé et le bord flou de cette ombre (une bande « ombre » qui longe le fond).
   Les zones qui touchent le bord de la photo sont écartées. Le dos rectiligne de la lame est trouvé par RANSAC.

**Moteur d'ombre et palette** : le moteur s'applique aux deux détourages, le local (sans IA) et celui de rembg, qui garde souvent l'ombre avec l'objet.
Il donne un booléen `ombrePresente`. Si l'ombre est présente et que l'option `removeShadow` est active (par défaut), il la retire du détourage et du PNG détouré.
L'option se règle à l'envoi (`removeShadow=false` dans le formulaire), avec `POST /api/images/:id/shadow`, ou par défaut avec `REMOVE_SHADOW=0`.
`GET /api/images/:id/palette` renvoie 6 teintes de clé, 3 d'ombre et 3 de fond (k-moyennes), chacune avec sa part, sa luminosité rapportée au fond et sa chromaticité.
Dans l'interface : **Affichage → Palette couleur et ombre…**, avec l'interrupteur « Supprimer l'ombre si présente ».

**Ombre douce (pénombre large)** : la luminosité y monte en rampe vers le fond. Son écart-type brut ressemble à de la texture, mais c'est une rampe.
Quand le gradient pointe vers le fond le plus proche, le moteur d'ombre prend la texture « détendancée » (gris − moyenne locale), qui est nulle pour une rampe. L'ombre est alors classée comme ombre et retirée.
Quelques pixels d'ombre accumulés dans les angles rentrants (entre la tête et la lame) n'empêchent plus le retrait (2 % tolérés).

**Axe X** : il est toujours posé sur le **bord bas de la clé à l'écran**, parallèle à la clé, quel que soit le côté des entailles. Il est dessiné dans le plan de l'image ; la perspective sert aux mesures, plus au tracé.

**Ombre portée à bord net** (flash, lampe ponctuelle) : son contour est franc, elle est donc d'abord rattachée à
la clé. Elle est ensuite retirée en partant de l'extérieur. Un pixel est classé comme ombre s'il est plus sombre que le fond local (rapport de 0,25 à 0,92),
de la même teinte que ce fond et lisse (écart-type local < 2,5). Le métal, lui, a des reflets et une texture.
Une zone n'est retirée que si elle forme une bande mince, à moins de 3 % de l'image du fond, entre le fond et la clé, avec des contacts comparables des deux côtés.
Une clé lisse et uniforme n'est donc jamais rognée. Les repères et l'échelle s'accrochent au vrai bord du métal.

Avec **Repères → Accrocher les repères au contour de la clé** (actif par défaut), un clic sur la lame en
mode « Tracer repère » place un repère perpendiculaire au dos de la lame, du bord haut au bord bas du
contour, affiné au pixel près sur la photo en pleine résolution. On enchaîne les clics ; Échap termine.
**Affichage → Afficher la clé détourée** montre la clé sans fond ; **Session → Exporter clé détourée**
l'enregistre en PNG transparent.

### Ébauche et échelle

L'échelle vient des cotes catalogue de l'ébauche (bouton **Identifier**, recto / verso) ou de la dimension
de clé saisie (bouton **X,Y**) ; plus de pièce de référence.

`GET /api/images/:id/blank` renvoie l'ébauche mesurée sur la photo : longueur totale, longueur et largeur
de la lame, largeur de la tête (px, et mm si l'échelle est connue), rectangle englobant, contour simplifié
(pixels de la photo, et mm dans le repère X,Y de la clé). Échelle : paramètre `mmPerPx` ou `keyLengthMm`. Aucune identification de référence commerciale n'est faite.

### API de mesure en un appel

```bash
curl -F file=@cle.jpg https://analyse-photo.onrender.com/api/measure
# fournir la longueur réelle de la clé pour obtenir les mm
curl -F file=@cle.jpg -F keyLengthMm=56 https://analyse-photo.onrender.com/api/measure
```

Réponse : `image` (id, taille), `scale` (`mmPerPx`, `source` = `client` | `piece` | `longueur` | `null`,
message), `dimensions` (longueur, lame, tête en px et mm), `frame` (axes X,Y), `bbox`,
`outline` (contour en px et en mm), `links` (photo, clé détourée, ébauche PNG recadrée…).
Échelle : `mmPerPx` fourni, sinon `keyLengthMm` fourni.

### Repère X,Y dans le plan de l'image (pixels)

Dès l'ouverture d'une photo, le repère X,Y est posé sur la clé détourée et gradué en **pixels** de l'image
(le plan de l'image est toujours en pixels). L'axe X est **collé au bord bas de la clé**, selon son
orientation : droite parallèle à la lame qui touche le point le plus bas de toute la clé (côté opposé aux
entailles). Les graduations passent en **µm** dès qu'une échelle est connue (catalogue ou saisie), en
perspective si la position de la caméra est calculée.

### Identification recto / verso et calibrage X,Y automatique

Bouton **Identifier** : l'utilisateur fournit le **recto** et le **verso** de la clé.
1. **Textes de l'ébauche — OCR local** (`ocr.ts`, tesseract.js, sans API externe) : la clé détourée est
   recadrée, redressée selon son axe, contrastée, puis lue sous 4 orientations ; chaque mot est replacé
   dans le repère de la clé et les textes sont remis dans l'ordre (face, puis de la tête vers la pointe).
   Classement par règles (`ocr-text.ts`) : fabricant connu, référence (lettres + chiffres), autre — JSON
   `texts: [{ text, face: recto|verso, kind: fabricant|reference|autre }]`, `fabricants`, `references`.
   La référence peut aussi être saisie. (Les données de langue de tesseract sont téléchargées au premier
   usage.)
2. **Cotes de l'ébauche** (`catalog-lookup.ts`) : recherche dans le **DOM de pages publiques** (moteur
   HTML, fiches produit : tableaux « Blade Length / Blade Width », listes « libellé valeur », FR/EN/ES/IT),
   robots.txt respecté, aucune page protégée par connexion. Résultats gardés 24 h. (Repli API Claude
   désactivé, activable par `CATALOG_USE_CLAUDE=1`.)
   Les références lues sont essayées dans l'ordre (3 au plus).
3. **Repères X,Y sur les deux photos** : pour chaque face, mm/px = cote catalogue ÷ même cote mesurée sur
   cette face (longueur de lame en priorité, sinon longueur totale, sinon largeur de lame) ; perspective calculée pour chaque face (position de la caméra). Bascule **Recto / Verso** dans l'interface, chaque
   face gardant ses repères et ses axes.
4. **`found`** (booléen de la réponse) : `false` si l'ébauche est introuvable en API et en recherche DOM —
   la fenêtre d'échelle s'ouvre alors et l'utilisateur saisit la dimension de la clé, appliquée aux deux
   faces.

### Perspective : position de la caméra (three.js)

`GET /api/images/:id/pose?bladeLengthMm=&bladeWidthMm=` (ou `mmPerPx=`, option `focal35=`) : le rectangle
de la lame — dos rectiligne, droite des sommets des dents (bord d'origine), épaulement, pointe — et ses
cotes en mm donnent une homographie plan de la clé → photo, décomposée avec une focale supposée
(26 mm équivalent 24×36 par défaut, variable `FOCAL_35MM`) : rotation, translation, position de la
caméra dans le repère de la clé, inclinaison et distance. Une clé vue côté verso (repère indirect) est
gérée (`mirrored`).

Dans le navigateur, **three.js** place une `PerspectiveCamera` à cette position : les graduations X,Y sont
projetées en perspective (alignées sur l'angle de la clé), les longueurs du tableau et les mm du nuage
de points IA passent par l'homographie inverse, et une **vue 3D** (orbitale) montre la clé, ses axes et la
caméra. Limite : l'inclinaison se déduit de la convergence des bords de la lame — peu précise sur une
photo prise presque à la verticale.

### Échelle : cran de butée → pointe (mm)

L'utilisateur calibre l'échelle sur la **longueur de lame**. Il appuie d'abord sur le **cran de butée** (l'épaulement qui limite l'entrée dans le cylindre), puis sur la **pointe**, et saisit la longueur en mm (préremplie par la longueur de lame du catalogue si la clé a été identifiée).
- Le 1er appui est accroché à l'épaulement : là où la clé s'élargit nettement (au moins ×1,25 la largeur de lame) en venant de la pointe, près de l'appui. Route : `POST /api/images/:id/scale-ends { head, tip, start: "butee" }`.
- L'origine se trouve au cran de butée, sur le bord bas de la lame. Les graduations des axes et les **repères sont exprimés en mm** (3 décimales).

### Échelle posée comme un repère (tête → pointe)

Le bouton **Échelle** fonctionne comme **Repère**. On appuie d'abord sur la **tête** de la clé, puis sur sa **pointe**, puis on saisit la longueur réelle
(préremplie par la dernière longueur ou par le catalogue). `POST /api/images/:id/scale-ends { head, tip }` :

1. **Accroche** : chaque appui est accroché à l'extrémité réelle de la clé. C'est le pixel du détourage le plus avancé
   dans la direction tête → pointe, à moins de 8 % de la longueur de l'appui. Un appui trop loin de la clé est conservé tel quel (`snapped: false`).
2. **Direction** : l'axe X suit la droite tête → pointe choisie par l'utilisateur, quelle que soit l'orientation de la clé sur la photo.
3. **Bord bas** : l'axe X est décalé le long de la normale jusqu'au point le plus bas de la clé, c'est-à-dire du côté opposé aux entailles, entre la tête et la pointe.
   L'échelle est donc collée au découpage. L'axe Y part vers les entailles.
4. **Échelle** : échelle (mm/px) = longueur saisie ÷ distance tête → pointe en pixels. La perspective est recalculée avec cette échelle.
   L'origine se trouve à la tête (0 mm). Le bouton « Déplacer l'origine » reste disponible.

### Axes X,Y (croix latine)

Le bouton **X,Y** demande la **dimension de la clé** (longueur totale, tête → pointe, en mm) et l'**échelle**
(pas des graduations, en µm), puis trace une croix latine graduée sur la clé détourée, pour toute clé plate et toute orientation :
X le long du dos rectiligne de la lame (ou de son axe central pour une clé réversible), orienté vers la
pointe (la tête est l'extrémité la plus large) ; Y perpendiculaire, orienté vers les entailles, croisant X
à l'épaulement détecté (là où la largeur passe de celle de la lame à celle de la tête ; au tiers de la
longueur si l'épaulement n'est pas net). L'échelle (mm/px) = longueur saisie ÷ longueur de la clé détourée en
pixels (`GET /api/images/:id/key-frame`). **Repères → Déplacer l'origine des axes** fait glisser le
croisement le long de X. Les axes sont enregistrés dans la session et dans le rapport JSON (`axes_xy`).

### Code de taille (sans IA)

`GET /api/images/:id/bitting?mmPerPx=&depthStepMm=&stepSource=catalogue|client` (ou `keyLengthMm=`) lit le
**code de taille** de la clé, de l'épaulement vers la pointe. Il est aussi renvoyé dans le champ `bitting` de `POST /api/measure` (`depthStepMm` en option).

- **Profil de lame** : dans le repère X,Y de la clé, hauteur de la lame (Y maximal) pour chaque position le long de X,
  affinée sur la photo en niveaux de gris, avec une précision sous-pixel. Le détourage comble le fond des entailles étroites ; l'affinage retrouve le vrai fond.
- **Coupes** : chaque creux fermé du profil est une coupe. Sa profondeur est la hauteur nominale de la lame
  (90ᵉ centile) moins la hauteur au fond de la coupe. Pour un fond plat, la position retenue est le centre du palier.
- **Niveaux** : avec le pas de profondeur du fabricant (`depthStepMm`, lu dans les cotes catalogue s'il est publié, ou saisi), les niveaux sont
  absolus : niveau = profondeur / pas, et le niveau 0 correspond à la lame non taillée. Sans pas, celui-ci est estimé à partir des profondeurs mesurées.
  Les niveaux sont alors relatifs : 1 correspond à la coupe la moins profonde.
- **Réponse** : `{ code: "24352", cuts: [{ index, xUm, depthUm, level, deviation, doubtful, point }], stepUm, stepSource, levels, confidence, message }`.
  Une coupe est marquée `doubtful` si son écart dépasse 25 % du pas. Sans échelle, les valeurs sont en pixels.
- **Interface** : la carte « Code de taille » de l'onglet Repères se relit automatiquement à chaque photo, échelle ou pas. Les coupes douteuses y apparaissent en orange.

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
| `REMOVE_SHADOW` | 1 | 0 = garder l'ombre portée dans le détourage (sinon retirée si présente) |
| `DJANGO_CUTOUT_URL` | — | Adresse du service Django de détourage Claude (sinon calcul en JavaScript) |
| `MAX_STORE_MB` | 120 | Budget mémoire des photos ; les plus anciennes sont retirées au-delà |
| `REMBG_URL` | — | Adresse du service rembg (ex. `https://analyse-photo-rembg.onrender.com`) ; vide = détourage local |
| `REMBG_MODEL` | `isnet-general-use` | Modèle rembg (`u2netp` pour 512 Mo de RAM, `birefnet-general` pour la meilleure qualité) |
| `REMBG_TIMEOUT_MS` | `60000` | Délai maximal de réponse de rembg |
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
  repères donne les longueurs en **micromètres** (échelle des axes X,Y, en perspective si elle est
  connue) ; « — » tant qu’aucune échelle n’est définie.

## Raccourcis

F11 plein écran · Échap quitter le plein écran · F8 masquer/afficher les résultats ·
Origine recentrer · Ctrl+O ouvrir une photo · Ctrl+S sauver la session.

## Compatibilité

Les fichiers `.mbsession` (ZIP `photo.png` + `session.json`) utilisent les mêmes clés que la v2.5 :
les sessions créées avec l'application Python s'ouvrent dans la version web, et inversement.
