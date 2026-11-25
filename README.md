# Analyse Photo clé plate (React + NestJS)

Contrôle photographique de clés plates : détourage, repères, identification de l'ébauche (recto / verso),
échelle tirée des cotes catalogue (ou saisie) et perspective (position de la caméra, three.js).
**La pièce de 2 € n'est plus nécessaire.**
Portage web de `maison_bouvet_analyse_v2_5.py` (Tkinter + OpenCV).
**Aucun code de clé ni dimension de taillage n'est calculé.**

## Architecture

```
frontend/   React 19 + Vite : visionneuse (zoom, déplacement), calibration, repères, sessions, export
profondeur/ React 19 + Vite : profondeur de chaque creux d'une clé taillée, calcul 100 % navigateur (/profondeur/)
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
| GET | `/api/catalog/:reference` | Cotes publiques d'une ébauche (DOM de pages publiques) |
| POST | `/api/images` (multipart `file`) | Charge une photo (orientation EXIF appliquée) → `{id, width, height, version}` |
| GET | `/api/images/:id` | Photo en PNG |
| POST | `/api/images/:id/rotate` `{clockwise}` | Rotation de 90° |
| POST | `/api/images/:id/detect-coin` | (ancien) détection de la pièce de 2 €, plus utilisée par l'interface |
| POST | `/api/images/:id/analyze` | Rapport qualité + calibration |
| POST | `/api/images/:id/snap` `{point}` | Repère accroché au contour : droit, d'un bord de la clé à l'autre |
| GET | `/api/images/:id/cutout` | Clé détourée : PNG à fond transparent |
| GET | `/api/images/:id/blank[?mmPerPx=]` | **Ébauche** de la clé plate : dimensions (px et mm), contour, repère X,Y, échelle |
| GET | `/api/images/:id/blank/png` | Ébauche détourée, recadrée sur la clé (PNG transparent) |
| POST | `/api/images/:id/resize` | `{ factor }` : mise à l'échelle (recto et verso à la même échelle) |
| POST | `/api/images/:id/align` | Tête à l'ouest, pointe à l'est, lame horizontale ; image recadrée autour de la clé |
| POST | `/api/images/:id/scale-ends` | Axes X,Y : cran de butée (`start: "butee"`) et pointe de la clé → axe X collé au bord bas |
| GET | `/api/images/:id/palette` | Palette couleur clé / ombre / fond, booléens `ombrePresente`, `ombreSupprimee` |
| POST | `/api/images/:id/shadow` | `{ remove: boolean }` : retire (ou garde) l'ombre portée ; détourage recalculé |
| GET | `/api/images/:id/bitting` | Code de taille : profondeur et niveau de chaque coupe (sans IA) |

### App « Profondeur des creux » (`profondeur/`, React, 100 % navigateur)

Donne, à partir d'une photo d'une clé plate **taillée**, la profondeur de chaque creux (sans calcul à la main).
Servie par NestJS sous **`/profondeur/`** (bouton règle dans la barre de l'app principale) ; aucun appel serveur :
tout le calcul est fait dans le navigateur.

1. **Photo** : ouvrir, prendre (mobile), déposer ou coller (Ctrl+V). Fond uni contrasté, clé à plat, dents vers le haut.
   Un PNG détouré (export « clé détourée » d'Analyse Photo) est utilisé tel quel (canal alpha).
2. **Détourage local** : seuil d'Otsu, polarité lue sur le bord de la photo, fermeture, plus grand objet, trous bouchés.
3. **Axes X,Y** : poignées *Butée* (cran de butée) et *Pointe*, proposées automatiquement (axe principal, tête = bout
   le plus large, butée = fin de l'épaulement) et déplaçables ; l'axe X est recalé sur le dos (bas) de la lame par
   une droite robuste ajustée sur le bord.
4. **Profil de la lame** : hauteur du bord des entailles pour chaque pixel de X, affinée au sous-pixel sur le champ
   (gris ou alpha).
5. **Creux** : minima locaux assez profonds et marqués (proéminence), centre du fond plat ; creux en V : pointe
   retrouvée à l'intersection des flancs. Ou **positions fabricant** (1re coupe + espacement + nombre, en mm depuis la butée).
   Ajout manuel (double-clic / appui long / clic sur le profil) et retrait (×).
6. **Résultats** : par coupe, X, hauteur restante (dos → fond) et **profondeur** (hauteur de lame − hauteur restante),
   en mm dès qu'une échelle est donnée (longueur butée → pointe, hauteur de lame de l'ébauche ou mm/px) ;
   niveau et code si le pas de profondeur du fabricant est saisi. Export CSV (séparateur `;`).
7. **Échelle X / Échelle Y** : deux boutons ouvrent un réglage en direct de l'échelle de chaque axe (− / + maintenus,
   curseur ± 20 %, saisie en µm/px) ; X corrige les positions, Y les hauteurs et profondeurs, recalculées à chaque pas.

Tests : `npm test -w profondeur` (clé synthétique : fonds plats et en V, rotations, clé claire ou sombre,
profondeurs retrouvées à ± 0,6 px).

### Comparaison recto / verso

Une clé plate a des entailles symétriques : la n-ième coupe a la même profondeur sur les deux faces.
Dès que les deux faces portent des repères (avec une échelle en mm), la carte **Recto / verso** de l'onglet Repères
apparie les repères par rang le long de X (depuis la butée), affiche la profondeur de chaque face et leur écart,
et signale en orange tout écart au-delà de la tolérance (± 0,10 mm par défaut, modifiable) ou tout repère manquant
sur une face. Seules les profondeurs sont affichées ; les positions X servent uniquement au tri (`frontend/src/lib/compare.ts`).

### Suppression automatique de l'arrière-plan (rembg)

Dès qu'une photo est envoyée (`POST /api/images` ou `/api/measure`), l'arrière-plan est retiré
automatiquement par IA, comme sur remove.bg, avec [rembg](https://github.com/danielgatis/rembg) (licence MIT).
Le masque obtenu sert au détourage, à l'ébauche, aux repères et au code de taille ; l'interface affiche
directement la clé détourée. `ImageInfo.background` vaut `removed-ai` (rembg) ou `local` (détourage sans IA,
utilisé si rembg n'est pas configuré ou ne répond pas). Aucune API externe d'IA n'est appelée : tout le détourage
est fait par rembg (open source) ou en local.

**Chargement optimisé** : le navigateur réduit la photo à 3 000 px de côté et la recompresse en JPEG avant l'envoi
(`frontend/src/lib/photo.ts`), le recto et le verso partent en même temps, et rembg reçoit une copie de 1 024 px.

rembg tourne dans un service séparé (`rembg/Dockerfile`) : sur Render, créer un Web Service Docker avec
**Root Directory = `rembg`**, puis renseigner `REMBG_URL` sur le service principal.
Le modèle `isnet-general-use` demande environ 1 Go de RAM : sur l'offre gratuite (512 Mo), utiliser `REMBG_MODEL=u2netp`.

### Visionneuse rapide

- **Deux calques** : la photo (dessous) n'est redessinée que si la vue, l'image ou son placement changent ; les axes et
  repères (dessus) se redessinent seuls pendant un tracé.
- **Vue hors de React** (`lib/viewStore.ts`) : glisser, zoomer ou pincer ne redessine que les canvas, pas toute l'interface ;
  recto et verso partagent la même vue.
- **Pyramide d'images** (`lib/pyramid.ts`) : copies ½, ¼… préparées en arrière-plan ; en dézoom, la plus petite copie qui garde
  au moins un pixel d'image par pixel d'écran est dessinée. Lissage léger pendant le mouvement, fin 150 ms après l'arrêt.
- **Luminosité / contraste** (`lib/adjust.ts`) : une seule passe par le filtre du canvas (SVG feComponentTransfer, même formule
  pixel × contraste + luminosité), vérifiée sur un pixel au démarrage, avec repli sur l'ancien calcul.
- **Serveur** : JPEG d'affichage et détourage PNG gardés en cache par version ; adresses versionnées (`?v=`) servies avec
  `Cache-Control: immutable`.

### Recto + verso toujours analysés ensemble, photo toujours complète

**Ouvrir recto + verso** : on choisit les deux photos d'un coup (1re = recto, 2e = verso). Si on n'en choisit qu'une, le bouton **Ajouter le verso** apparaît.

**La photo de base n'est jamais modifiée** : une fois envoyée, elle garde sa taille et reste complète (ni recadrage, ni rotation,
ni redimensionnement des pixels). Les filtres (détourage, palette, luminosité, contraste) s'adaptent à elle. Seul l'**affichage** change :
1. **rotation d'affichage** : la photo est tournée à l'écran (angle libre, sans miroir) pour mettre les **dents au nord**, d'après le
   repère de la clé (`GET /api/images/:id/key-frame`) ; les boutons « Rotation 90° » tournent aussi l'affichage seulement ;
2. **échelle d'affichage** : le verso est affiché avec un zoom lié au recto (rapport des longueurs de clé) pour que la clé y ait la même
   taille à l'écran ; l'échelle X,Y (mm) est posée par-dessus chaque photo, et le zoom suit cette échelle.
Les repères, les axes et les mesures restent en pixels de la photo d'origine.

**Affichage simultané** : le recto est en haut, le verso en bas, avec le **même zoom et le même déplacement**. Zoomer ou glisser l'un déplace l'autre, et le zoom reste fixe quand on change de face.
Les outils agissent sur la face active (cadre bleu). On change de face avec la pastille Recto / Verso, un double-clic ou les boutons.

### Découpage par trois filtres : IA, texture, palette

`backend/src/analysis/filters.ts`. D'autres objets peuvent être sur la photo (stylo, bouchon, carton…).
0. **Objet de référence** : parmi les objets du masque IA (rembg), sinon de la gomme, on prend celui qui ressemble le plus à du métal : peu saturé, texturé, allongé.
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

### Supprimer une texture (filtre)

Bouton **Texture** (ou menu Affichage › « Supprimer une texture ») : un appui sur la photo choisit une texture à retirer du détourage (ombre, support, autre objet…).
- Les 6 descripteurs de texture (luminosité, teinte, grain fin / large, cohérence, énergie), lissés sur 7 px, sont appris sur une fenêtre de 11 px autour du point ; tous les pixels du détourage à moins de 2,2 écarts-types (moyenne quadratique) sont retirés, partout dans la photo, puis le masque est nettoyé (ouverture).
- Les filtres s'ajoutent (un par appui) ; « Annuler les textures supprimées » rétablit le détourage. Ils sont remis à zéro si la photo est alignée, tournée ou redimensionnée.
- Route : `POST /api/images/:id/remove-texture { point: [x, y] }` (ou `{ point: null }` pour tout annuler).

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
cran de butée → pointe saisie (bouton **X,Y**) ; plus de pièce de référence.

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
   robots.txt respecté, aucune page protégée par connexion. Résultats gardés 24 h.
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

### Axes X,Y : cran de butée → pointe (mm)

Un seul bouton, **X,Y** (l'ancien bouton **Échelle** est fusionné avec lui). On appuie d'abord sur le **cran de butée**
(l'épaulement qui limite l'entrée dans le cylindre), puis sur la **pointe**, et on saisit la longueur cran de butée → pointe
en mm (préremplie par la longueur de lame du catalogue si la clé a été identifiée) **ou directement l'échelle en µm/px** :
les deux champs sont liés par la distance cran → pointe mesurée en pixels (longueur = échelle × px ÷ 1000). On saisit aussi le pas des graduations.
- Le 1er appui est accroché à l'épaulement : là où la clé s'élargit nettement (au moins ×1,25 la largeur de lame) en venant
  de la pointe, près de l'appui. Le 2e est accroché à l'extrémité réelle de la pointe. Route :
  `POST /api/images/:id/scale-ends { head, tip, start: "butee" }`.
- L'axe X est **parallèle au bas de la clé** (dos de la lame, côté opposé aux entailles) et collé à lui, quelle que
  soit la direction des deux appuis : le bord bas est ajusté par moindres carrés sur le Y minimal de la clé, colonne par
  colonne (entre 10 % et 85 % de la longueur, rejet des colonnes aberrantes), puis le cran et la pointe sont recherchés
  le long de cette direction. L'axe Y part vers les entailles.
- **Profondeur des repères en mm** : pour chaque repère, distance de son extrémité la plus haute à l'axe X (bas de la clé),
  le long de Y, affichée sur la photo à côté du numéro et dans le tableau (colonnes X, Profondeur, Longueur, en mm). L'origine se trouve au cran de butée. Échelle (mm/px) = longueur saisie ÷ distance cran → pointe en pixels ;
  la perspective est recalculée avec cette échelle. Les graduations et les **repères sont exprimés en mm** (3 décimales).
- Recto / verso : l'autre face est calibrée avec le même rapport de longueur de clé. **Repères → Déplacer l'origine des axes**
  fait glisser le croisement le long de X. Les axes sont enregistrés dans la session et dans le rapport JSON (`axes_xy`).

### Butée ajustable, dimensions réelles masquées, profondeurs seules affichées

- Le repère **0 · Butée** prend la hauteur de la clé au cran de butée ; boutons **− / +** (tableau) pour le raccourcir ou l'allonger de 2 %.
- Les dimensions réelles se saisissent **masquées comme un mot de passe** : hauteur réelle de la butée (ligne Butée) et écarts réels (lignes des repères), chiffrées (÷ facteur Y ou X avant calcul).
- **Axe X** fixé par les écarts réels (moindres carrés) ; **axe Y** fixé par la hauteur réelle de la butée (hauteur ÷ hauteur du repère Butée, `mmPerPxY`). Les ±1 mm des repères suivent l'échelle Y.
- Seules les **profondeurs** des repères placés sont affichées (tableau : Repère, Profondeur, saisie masquée ; photo : « n · profondeur ») ; plus de valeurs sur les graduations.

### Facteurs X / Y chiffrés (JWT / JWE) : racines d'une équation du second degré

Chaque photo ouverte reçoit des **clés** a, b, c tirées au hasard (entiers, Δ = b² − 4ac > 0 : deux racines réelles distinctes). Elles ne quittent le serveur que dans un **JWT entièrement chiffré** (JWE compact, `alg: dir`, `enc: A256GCM`, clé = SHA-256 de `JWT_SECRET`, validité 24 h), renvoyé dans `factorsToken` de la photo. Le navigateur envoie ce jeton à `POST /api/factors/resolve`, qui le déchiffre et renvoie les **facteurs** : |(−b + √Δ) / 2a| pour l'**échelle X** (position X, écart, graduations X), |(−b − √Δ) / 2a| pour l'**échelle Y** (longueur). Jeton altéré ou expiré : refusé.

**Affichage** : toute échelle saisie est **chiffrée** (longueur cran → pointe, écarts de la fenêtre X,Y, écarts réels : valeurs × facteur X, déchiffrées avant calcul) ; positions X, écarts, graduations X et longueurs sont affichés chiffrés (× facteur X ou Y). **Seules les profondeurs sont affichées déchiffrées** (valeur réelle, tableau et étiquettes des repères, graduations Y).

À définir sur Render : **`JWT_SECRET`** (sinon une clé éphémère est tirée au démarrage et les jetons deviennent invalides après chaque redémarrage). Les graduations des axes et la longueur cran → pointe restent sans facteur.

### Même échelle sur X et Y

Les axes sont tracés dans un repère orthonormé (X et Y unitaires et perpendiculaires) : une graduation vaut le même nombre de mm sur X et sur Y. Positions X, profondeurs (Y), écarts et longueurs des repères utilisent tous la même échelle uniforme (mm/px des axes) ; la perspective n'est plus utilisée pour les longueurs.

### Repères parallèles à l'axe Y, longueur au mm

- Un repère est **toujours parallèle à l'axe Y** : tracé à la main, le second point est projeté sur l'axe Y passant par le premier ; accroché au contour, il est redressé autour de son milieu. Si l'axe Y change (nouvelles axes X,Y), les repères existants sont redressés.
- Onglet Repères : **↑ +1 mm / ↑ −1 mm** allongent ou raccourcissent par le haut (Y croissant), **↓ +1 mm / ↓ −1 mm** par le bas, selon l'échelle des axes (mm/px). S'applique aux repères sélectionnés, sinon au dernier ; longueur minimale 0,1 mm.

### Écarts réels entre repères → échelle recalculée

Onglet Repères, colonne **Écart réel (mm)** : l'utilisateur saisit l'écart réel entre chaque repère et le précédent (le premier : avec la butée, X = 0), virgule ou point, validé par Entrée ou en quittant le champ. L'échelle est aussitôt recalculée par moindres carrés sur les écarts saisis — écart du repère n = distance à la perpendiculaire du repère n − 1 (repère 0 = butée) (mm/px = Σ mm·px / Σ px²), puis les **profondeurs des crans**, positions X, écarts et longueurs suivent la nouvelle échelle (échelle uniforme : la perspective n'est plus utilisée).

### Repères créés par leurs écarts (fenêtre des axes X,Y)

Les repères se tracent avec le bouton « Repère », ou se créent dans la fenêtre des axes X,Y, en même temps que la longueur cran de butée → pointe, l'échelle et le pas. Petit tableau d'**écarts (mm)** : « Butée → repère 1 », puis « Repère 1 → repère 2 », etc. (+ / − pour ajouter ou retirer une ligne). Un repère **Butée** (non numéroté, orange) est posé au cran de butée (X = 0) ; chaque écart crée le repère suivant le long de X, parallèle à Y, sur la largeur de lame. Le tableau sous la visionneuse a une colonne **Écart (mm)** : distance du repère n à la perpendiculaire du repère n − 1 (repère 0 = butée, affiché « 0 · Butée »).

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

### Performances

- Image de travail (réduction, canaux, gomme de fond) calculée **une fois par photo** et réutilisée : échelle, accroche, suppression de texture, ombre ne la recalculent plus. Descripteurs de texture gardés pour la photo en cours.
- Détourage **préparé dès l'envoi** de la photo (et après l'alignement), juste après la réponse.
- Le navigateur reçoit un **masque** (`GET /api/images/:id/mask`, PNG de quelques Ko à la taille de travail) et le pose lui-même sur la photo, au lieu d'un PNG détouré de toute la photo (~1 Mo). `GET :id/cutout` reste pour l'export.
- Morphologie (dilatation / érosion) en O(n) quel que soit le rayon ; réduction d'échelle sans copie des canaux.

### Mémoire

| Variable | Défaut | Rôle |
|---|---|---|
| `MAX_IMAGE_EDGE` | 3000 | Côté le plus long conservé ; les photos plus grandes sont réduites à l'ouverture |
| `MAX_IMAGES` | 12 | Nombre de photos gardées en mémoire |
| `REMOVE_SHADOW` | 1 | 0 = garder l'ombre portée dans le détourage (sinon retirée si présente) |
| `MAX_STORE_MB` | 120 | Budget mémoire des photos ; les plus anciennes sont retirées au-delà |
| `REMBG_URL` | — | Adresse du service rembg (ex. `https://analyse-photo-rembg.onrender.com`) ; vide = détourage local |
| `REMBG_MODEL` | `isnet-general-use` | Modèle rembg (`u2netp` pour 512 Mo de RAM, `birefnet-general` pour la meilleure qualité) |
| `REMBG_TIMEOUT_MS` | `60000` | Délai maximal de réponse de rembg |
| `REMBG_MAX_EDGE` | `1024` | Côté le plus long de la photo envoyée à rembg (le masque est agrandi ensuite) |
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
