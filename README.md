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
| GET | `/api/images/:id/palette` | Palette couleur clé / fond (pour information) |
| GET | `/api/images/:id/bitting` | Code de taille : profondeur et niveau de chaque coupe (sans IA) |

### Suppression de l'arrière-plan (moteur de base, local)

Le fond est retiré par la **gomme de fond locale** (`backend/src/analysis/bg-eraser.ts`), sans API ni service externe :
modèle couleur du fond par tuiles, teinte, reflets et texture du métal ; l'ombre portée lisse reste du fond.
Le masque (taille de travail, 1 200 px) est agrandi à la taille de la photo.

### Reconnaissance d'ébauche par base locale (sans API)

Aucune API publique de reconnaissance d'ébauches n'existe (Silca, JMA, Keyline, Ilco la réservent à leurs machines) :
l'app apprend elle-même (`backend/src/analysis/blank-signature.ts`).
- **Signature de forme**, indépendante de l'échelle et de l'orientation (tout est divisé par la hauteur de lame) :
  proportions tête / lame, contour de la tête (haut et bas), biseau de la pointe, rainures (profil de gris en travers de la
  lame, centré-réduit). Les entailles (taille propre à chaque clé) ne comptent pas.
- **Apprentissage** : à chaque identification réussie (cotes catalogue trouvées ou référence saisie), les signatures du recto
  et du verso sont ajoutées à l'ébauche (20 au plus par ébauche). Menu Session › « Apprendre l'ébauche de cette clé… ».
- **Reconnaissance** : distance pondérée aux signatures connues → ressemblance 0 → 100 %. Sans référence lue par l'OCR,
  l'ébauche la plus proche est retenue si elle dépasse `BLANK_MIN_SCORE` (80 %) ; menu Session › « Reconnaître l'ébauche ».
- Routes : `GET /api/blanks`, `GET /api/blanks/match/:imageId`, `POST /api/blanks/learn { imageId, reference, brand?, face? }`,
  `DELETE /api/blanks/:reference`. Base : fichier JSON `BLANKS_DB` (défaut `data/blanks.json`). Sur l'offre gratuite de Render,
  le disque est effacé à chaque déploiement : un disque persistant (ou une base Postgres) garde la base.

### Filtre de surface (dé-crénelage et débruitage du détourage)

`backend/src/analysis/surface-filter.ts`, appliqué au masque de la gomme locale avant tout le reste :
1. trous intérieurs bouchés (reflets, gravures classés en fond) jusqu'à 2 % de la surface de la clé — le trou d'anneau reste ;
2. îlots isolés retirés (moins de 0,5 % de la surface) ;
3. contour dé-crénelé : flou gaussien du masque (3 × moyenne 3×3) puis seuil à 0,5 — les marches d'un pixel disparaissent,
   les vrais angles (épaulement, pointe) restent. La surface de la tête est ainsi détectée sans trous ni dents.

Avant ce filtre, le **bord du détourage est affiné au mi-niveau** (`refineMaskEdges`), la même méthode que pour les repères :
dans une bande de ± 2 px autour du contour, chaque pixel est rattaché à la clé ou au fond selon qu'il est plus proche du gris
moyen du métal voisin ou du fond voisin (fenêtre 9 × 9). Un halo ou une ombre douce débordant du bord est retiré, un reflet
rogné est rendu.

### Comparaison recto / verso

Une clé plate a des entailles symétriques : la n-ième coupe a la même profondeur sur les deux faces.
Dès que les deux faces portent des repères (avec une échelle en mm), la carte **Recto / verso** de l'onglet Repères
apparie les repères par rang le long de X (depuis la butée), affiche la profondeur de chaque face et leur écart,
et signale en orange tout écart au-delà de la tolérance (± 0,10 mm par défaut, modifiable) ou tout repère manquant
sur une face. Seules les profondeurs sont affichées ; les positions X servent uniquement au tri (`frontend/src/lib/compare.ts`).

### Chargement rapide

- Le navigateur réduit la photo à 2 000 px de côté et la recompresse en JPEG (qualité 0,88) avant l'envoi (`frontend/src/lib/photo.ts`) ;
  le serveur garde la même taille (`MAX_IMAGE_EDGE`, 2 000 par défaut).
- `POST /api/images` répond **sans attendre la gomme** : la photo s'affiche tout de suite ; le détourage tourne en arrière-plan
  (`ImageInfo.background` vaut `pending`, puis `removed-ai` ou `error` avec `backgroundError`).
  Les routes `/api/images/:id/...` qui ont besoin du détourage attendent sa fin ; la photo elle-même (`GET /api/images/:id`) non.

### Photo perdue par le serveur : renvoyée automatiquement

Les photos sont gardées en mémoire sur le serveur : un redéploiement ou une mise en veille (offre gratuite de Render) les
efface, et les requêtes répondaient « Photo inconnue ou expirée : rouvrez-la » (404). Le navigateur garde le fichier envoyé
(`lib/api.ts`) : sur un 404, il renvoie la photo une seule fois, note le nouvel identifiant (les URL et requêtes suivantes
l'utilisent) et rejoue la requête. Un message signale le rechargement.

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

### Contour de la clé et repères accrochés

Le fond est retiré par la **gomme locale** ; pas de filtre de texture,
palette, moteur d'ombre ni « supprimer une texture ». Le masque est réduit à la taille de travail (1 200 px) ;
les objets assez grands qui ne touchent pas le bord de la photo sont gardés, puis l'axe de la lame et son dos
rectiligne (RANSAC) sont calculés (`backend/src/analysis/segmentation.ts`). Si la gomme ne trouve
aucune clé, l'erreur est affichée à la place du détourage.

`GET /api/images/:id/palette` renvoie toujours 6 teintes de clé et 3 de fond (k-moyennes) du détourage, pour information.

**Axe X** : il est toujours posé sur le **bord bas de la clé à l'écran**, parallèle à la clé, quel que soit le côté des entailles. Il est dessiné dans le plan de l'image ; la perspective sert aux mesures, plus au tracé.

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

### Cran de butée et pointe placés automatiquement

`backend/src/analysis/key-ends.ts` — `GET /api/images/:id/key-ends`, lancé automatiquement à l'envoi de chaque photo (recto et verso) ; plus de bouton.
Dans le repère de la clé, la silhouette est découpée en colonnes de 1 px le long de X :
- **Pointe** : colonne la plus avancée ; point = milieu de la silhouette sur ses 0,5 % finaux.
- **Cran de butée** : en remontant de la pointe vers la tête, première position où le haut de la clé (côté entailles)
  dépasse le haut nominal de la lame (90e centile, les entailles ne le tirent pas vers le bas) d'au moins 20 % de la
  hauteur de lame sur 3 colonnes : l'épaulement qui bute contre le cylindre. Sans épaulement net : tiers de la longueur,
  confiance basse.
- Les deux points passent ensuite par le moteur d'axes X,Y (mode butée) : mêmes accroches et même axe X qu'à la main ;
  il reste à saisir la longueur cran de butée → pointe en mm. Réponse : `{ ends, butee, tip, shoulderFound, confidence }`.

### Échelle alignée sur l'inclinaison de l'image

La photo n'est jamais tournée pour suivre l'échelle : c'est l'échelle (axes X,Y en pixels) qui est alignée sur l'inclinaison
de l'image affichée (`alignFrameToDisplay`, `lib/geometry.ts`) — X horizontal et Y vertical à l'écran, origine gardée au cran
de butée sur le bas de la tête, longueur = projection de la pointe sur X. Réalignée après une rotation de 90° de l'affichage.
L'axe X est ensuite **collé à la clé** : décalé le long de Y jusqu'à être tangent au bas de la tête (3e plus basse colonne,
côté tête du cran de butée ; l'ombre sous la lame n'entre pas en compte) — `POST /api/images/:id/axis-tangent { origin, u, n }`
→ `{ offset }` (`bottomTangent`, `key-ends.ts`).

### Échelle et repère « 0 · Butée » alignés

Un seul placement pour toutes les photos (photo seule, recto + verso, identification) : cran de butée et pointe
automatiques, échelle alignée sur l'inclinaison de l'image et collée au bas de la tête ; l'échelle en mm du catalogue
(si trouvée) est posée sur ces mêmes axes. L'axe X est le bas de la clé (Y = 0 sur l'axe) et le repère « 0 · Butée » est
toujours tracé sur l'origine de l'échelle (X = 0), en pixels comme en mm, jusqu'au haut de la clé mesuré par le profil
dense au cran : il est aligné avec l'axe Y et avec le premier repère du profil.

### Questionnaire après chaque scan (réglage du modèle)

Après chaque scan (une fois par photo, 1,5 s après l'apparition du type de clé), un questionnaire
(`components/ScanForm.tsx`, aussi dans le menu) demande : type réel (taillée / ébauche), nombre réel de creux,
détourage, ombre, butée, pointe, repères des creux, qualité de la photo, éléments à optimiser en priorité et
observations. Les réponses vont dans la nouvelle table **`scan_feedback`** de cleservia
(`POST /api/learning/:imageId/form`) et règlent le modèle :

- **creux réels ≠ détectés** → **sensibilité des creux** (ligne `reglages` de `shadow_model`, × 1,06 s'il y a trop
  de creux, × 0,94 s'il en manque, entre 0,5 et 2), appliquée au seuil de proéminence du profil dense ;
- **ombre restée / clé rognée** → seuils du retrait d'ombre (couverture minimale, régularité maximale).

Les autres réponses (butée, pointe, repères, détourage, qualité, priorités, commentaire) sont gardées pour l'analyse.

### Recalibrage sur les questionnaires (v2)

Données du 25 nov. 2026 (4 scans, 4 avis) : 2 photos « ombre restée » avaient une bande d'ombre très régulière
(écart interquartile 6–14 %) mais vue sur 17–24 % des colonnes seulement (seuil 50 %) ; 1 photo « clé rognée » avait
été coupée sur une bande irrégulière (57 %, seuil 60 %). Et l'auto-apprentissage sur les côtés SANS consensus
apprenait « ne pas couper » à chaque colonne (biais −0,6 → −1,05, bord net 2,2 → 1,6 malgré les avis).

- Décision d'un côté : couverture ≥ **15 %** et irrégularité ≤ **35 %** (seuils appris dans `reglages`) ; à faible
  couverture, l'épaisseur médiane du côté est appliquée à toute la bande.
- Auto-apprentissage seulement sur les côtés coupés.
- Avis « ombre restée » : biais + 0,15 et couverture × 0,9 ; « clé rognée » : biais − 0,15, irrégularité × 0,9,
  couverture × 1,1.
- Au premier démarrage v2 : poids d'ombre remis aux valeurs de départ, biais décalé par le bilan des avis enregistrés,
  tracé dans `ponderations` (source « recalibrage »). Questionnaires : `GET /api/learning/questionnaires`.

### Tableau de bord du modèle (cleservia)

Menu **Tableau de bord du modèle (cleservia)** (`components/ModelDashboard.tsx`, `GET /api/learning/stats`) :
précision mesurée par les questionnaires (creux exacts et écart moyen, ombre, butée, pointe, repères, détourage jugés
bons) et courbes d'évolution des réglages tirées de l'historique `ponderations` (sensibilité des creux, biais d'ombre,
couverture minimale, décalage de butée, biais taillée / ébauche), plus la taille de la base.

### Butée apprise des questionnaires (v4)

La réponse « Repère 0 · Butée » du questionnaire règle maintenant le placement automatique : « trop vers la tête »
décale le cran de butée de + 1,5 % de la longueur butée → pointe (vers la pointe), « trop vers la pointe » de − 1,5 %,
borné à ± 8 % (`reglages[4]`). Au démarrage v4, le décalage est recalculé sur toute la table `scan_feedback`.

### Recalibrage v3 (toute la table des questionnaires)

6 questionnaires (25 nov. 2026) : retrait d'ombre juste sur les 6 avec les seuils v2 (IMG_0984 rescannée : bande
coupée, « ombre ok ») ; mais creux **manqués** sur 4 scans sur 6 (3/6, 3/5, 2/5, 3/5 — « repères manquants »).

- Sensibilité des creux recalculée sur toute la table : exp(0,6 × moyenne ln(détectés/réels)) ≈ **0,77** ; elle
  s'applique au seuil de proéminence ET à l'écart minimal entre deux creux (creux voisins fusionnés).
- Chaque nouveau questionnaire corrige en proportion de l'écart : sens × (détectés/réels)^0,35 (3 sur 6 → × 0,78).
- Perceptron « taille » : 5 passes supervisées sur les types réels déclarés.
- Version de calibrage stockée dans les réglages ([3] = 3) ; tracé dans `ponderations` (source « recalibrage-v3 »).

### cleservia : historique des pondérations, placements et purge

- **`ponderations`** (immuable, jamais purgée) : une ligne à chaque changement de poids d'un modèle (`ombre`, `taille`,
  `reglages`), avec la source (scan, avis, questionnaire, type de clé) et la photo — `GET /api/learning/ponderations`.
- **`placements`** (journal) : pour chaque scan, butée, pointe, origine et axes, longueur, angle, miroir, hauteurs des
  repères « dent la plus haute » / « côté plat », creux (position, profondeur) — `POST /api/learning/:id/placement`.
- **Purge** : quand la base dépasse `CLESERVIA_MAX_MB` (900 Mo par défaut, base gratuite de 1 Go), les 10 % de lignes
  les plus anciennes de `photos`, `scan_feedback` et `placements` sont effacées (puis `VACUUM FULL`), jusqu'à repasser
  sous la limite. `shadow_model` et `ponderations` ne sont jamais purgées. Taille et lignes : `GET /api/learning/usage`.

### Journal des derniers scans (cleservia)

Menu **Journal des derniers scans (cleservia)** (`components/ScanLog.tsx`, `GET /api/learning/photos?limit=30`) : pour
chaque photo, vignette du détourage, date, origine (**scan** ou import), nom du fichier, type (taillée · n creux /
ébauche), hauteur de lame, profondeurs moyenne et max, espacement, surface retirée, ombre retirée, miroir / angle et
avis. Ces infos accompagnent chaque scan dans la base (`photos.rendu`, envoyées avec `POST /api/learning/:id/kind`).

### Une seule photo, clé toujours placée comme au scan

Plus de recto / verso au scan ni à l'import : une seule photo par clé. Sur smartphone comme sur ordinateur, la clé
est placée automatiquement comme sur le modèle du scanner, **tête à gauche, dents en haut**, sans que l'utilisateur
la place : rotation d'affichage (dents au nord) et, si la pointe tombe à gauche, affichage en **miroir**
(`Placement.flip`, appliqué avant la rotation ; la photo n'est pas modifiée). Axes, repères et clics suivent le même
miroir (`toScreen` / `toImage` / `alignFrameToDisplay`).

### Clé taillée ou ébauche

Pastille sur la photo (`components/KeyKindBadge.tsx`) : **Clé taillée · n creux** (vert) à partir de **2 creux** détectés
par le profil dense ; 0 ou 1 creux = **Ébauche** (ambre) — sur certaines ébauches, le cran de butée mal placé ressort
comme un creux. Le type est enregistré dans cleservia (colonnes
`cle_type` et `creux` de `photos`). API : `POST /api/learning/:imageId/kind`.

### Smartphone : scanner intégré et interface mobile (MUI + Tailwind)

- **Scanner une clé** directement depuis l'app (`components/KeyScanner.tsx`) : caméra arrière en plein écran
  (getUserMedia, pleine résolution), cadre de visée horizontal (tête à gauche, pointe à droite, dents en haut), lampe
  si le téléphone la propose, déclencheur avec vibration ; recto puis « Scanner le verso ». Sans caméra accessible,
  repli sur l'appareil photo / la galerie du système.
- **Interface mobile** : en-tête en dégradé, barre du bas (`components/MobileBar.tsx` : Menu · Outils · gros bouton
  Scanner · Résultats · Recentrer), outils en grille et rapport / repères dans des feuilles glissantes, écran d'accueil
  « Scanner la clé » quand aucune photo n'est ouverte. L'ordinateur garde la mise en page actuelle.
- **Tailwind CSS v4** (`@tailwindcss/vite`) pour les composants mobiles, sans « preflight » : MUI garde sa remise à zéro.

### Ombre portée retirée + apprentissage (base Render « cleservia »)

L'ombre due à l'inclinaison de la caméra, gardée collée à la clé par la gomme de fond, est retirée après le
détourage (`backend/src/analysis/shadow-cut.ts`) : le long de l'axe principal de la clé, chaque colonne cherche, depuis
le bord extérieur du découpage, une bande **lisse** séparée du métal par un **bord net** ; chaque coupe
possible est notée sur 7 caractéristiques (texture bande/métal, bord net, uniformité, écart de gris, épaisseur relative,
proximité du fond, biais). Un côté n'est coupé que si la majorité des colonnes y trouvent une bande régulière
(≥ 3 px et 6 % de l'épaisseur) : l'ombre est une copie décalée de la clé, les dents irrégulières ne passent pas.

Pour chaque photo, les paramètres (taille, caractéristiques) et le rendu (bandes retirées, vignette du détourage, avis) sont enregistrés dans la base Postgres
Render **cleservia** (`DATABASE_URL`, tables `shadow_model` et `photos`) ; sans `DATABASE_URL`, dans
`data/cleservia.json`. Menu **Ombre (apprentissage)** : « Ombre bien retirée », « Ombre restée sous la clé » (coupe
plus franche), « Clé rognée » (coupe plus prudente). API : `GET /api/learning`, `POST /api/learning/:imageId/feedback`.

### Repères « Dent la plus haute » et « Côté plat »

Deux repères verts en pointillé, à angle droit du repère « 0 · Butée » (parallèles à l'axe X), tracés du cran à la
pointe dès que le profil dense existe, sur n'importe quelle photo : l'un tangent au haut de la dent la plus haute
(hauteur maximale du contour des entailles, lissée par médiane pour écarter un pixel isolé), l'autre sur le dos de la
lame côté plat (bord bas du découpage). Le libellé du premier donne la hauteur de lame entre les deux (mm ou px).

### Profil dense : repères du cran de butée à la pointe, creux et statistiques

`backend/src/analysis/dense-profile.ts` — `POST /api/images/:id/dense-profile` `{ origin, u, n, lengthPx, stepPx?, mmPerPx?, mmPerPxY? }`.
Calculé automatiquement dès que les axes X,Y existent (placement automatique à l'ouverture), **à l'échelle de l'image** :
aucune dimension cran → pointe n'est demandée (mm seulement si des axes en mm ont été posés). L'axe X reste fixé sur le bas
de la tête de la clé.
- Un repère tous les `stepPx` (1 px par défaut) entre le cran de butée et la pointe, **perpendiculaire à la clé** (normale
  exacte de l'axe X), du **bas du découpage** de la clé au contour des entailles : toute la surface de la lame est couverte.
  Les deux bouts sont affinés sur la photo en analysant le pixel derrière le bord (gradient de gris) ; en bas, une ombre
  ou un halo gardés dans le découpage sont traversés (`refineEdgeBehind` : pic de gradient le plus intérieur dont la bande
  jusqu'au découpage est lisse ; une rainure du métal ne trompe pas). Les hauteurs (creux) restent mesurées depuis l'axe X.
- **Haut et bas des repères par fusion de méthodes** (le bas part du bord trouvé derrière l'ombre) : médiane de (1) dernier pixel du découpage, (2) transition de gris la plus forte
  autour du bord, (3) passage au mi-niveau métal / fond ; une méthode à plus de 3 px du découpage est écartée.
- **Repères lissés (dé-crénelage)** : hauteurs filtrées (médiane ± 2 px puis moyenne 1-2-1) ; le haut de chaque repère est
  replacé sur la courbe lissée. La médiane garde les flancs et le fond des creux.
- **Creux par proéminence** : minimum local sous la nominale − max(2 px, 4 % de la lame), dont la remontée de part et d'autre
  dépasse 6 % de la hauteur de lame, fermé des deux côtés (épaulement et biseau écartés) ; minima à moins de 30 % de la
  hauteur de lame fusionnés. Deux coupes qui se touchent restent deux creux ; le grain du contour n'en crée pas.
- Statistiques : nombre de creux, profondeur moyenne / médiane / min / max / écart-type, largeur moyenne, espacement moyen,
  hauteur de lame, hauteur moyenne, surface retirée (et % de la lame).
- Interface : repères dessinés en jaune transparent, fonds de creux numérotés avec leur profondeur ; carte « Profil dense »
  dans l'onglet Rapport ; Affichage › « Profil dense » pour le masquer.
- Les axes X,Y (automatiques ou deux appuis) sont posés en pixels de l'image, sans fenêtre de saisie de longueur.
- **Repères des creux tracés automatiquement** : à chaque profil dense, un repère par creux, du bas de la clé (découpage) au
  fond du creux, parallèle à Y ; ils remplacent les précédents repères automatiques, les repères tracés à la main restent.
  Affichage › « Repères des creux automatiques » pour les désactiver. Le bouton « Annuler repère » est retiré.

### Repères et axe X posés sur le bas de la tête

L'ombre portée sous la lame peut rester dans le détourage. Pour que les repères ne descendent pas dessus :
- `GET /api/images/:id/key-frame` renvoie `headBottom` : décalage le long de Y du **bas de la tête** (3e plus basse colonne
  de la tête, avant l'épaulement ; `headBottomOffset`, `key-ends.ts`) ;
- l'axe X en pixels est posé sur ce bas de tête (`toHeadBottom`, `lib/geometry.ts`), comme l'axe X en mm (déjà collé au
  bas de la tête) ;
- chaque repère garde son haut (contour des entailles) et son bas est posé sur l'axe X (`bottomOnXAxis`), à la création
  et à chaque changement d'axes.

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

- Gomme locale lancée **dès l'envoi**, sans retarder l'affichage de la photo ; le détourage (objets, axe) est préparé dès qu'elle a fini.
- Le navigateur reçoit un **masque** (`GET /api/images/:id/mask`, PNG de quelques Ko à la taille de travail) et le pose lui-même sur la photo, au lieu d'un PNG détouré de toute la photo (~1 Mo). `GET :id/cutout` reste pour l'export.
- Morphologie (dilatation / érosion) en O(n) quel que soit le rayon ; réduction d'échelle sans copie des canaux.

### Mémoire

| Variable | Défaut | Rôle |
|---|---|---|
| `MAX_IMAGE_EDGE` | 2000 | Côté le plus long conservé ; les photos plus grandes sont réduites à l'ouverture |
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
  repères donne les longueurs en **micromètres** (échelle des axes X,Y, en perspective si elle est
  connue) ; « — » tant qu’aucune échelle n’est définie.

## Raccourcis

F11 plein écran · Échap quitter le plein écran · F8 masquer/afficher les résultats ·
Origine recentrer · Ctrl+O ouvrir une photo · Ctrl+S sauver la session.

## Compatibilité

Les fichiers `.mbsession` (ZIP `photo.png` + `session.json`) utilisent les mêmes clés que la v2.5 :
les sessions créées avec l'application Python s'ouvrent dans la version web, et inversement.

### cleservia : perceptrons des outils

Chaque outil automatique est piloté par un ou deux perceptrons (table `perceptrons`, historique dans `ponderations`
sous `perceptron:outil/nom`), appris en ligne à chaque questionnaire et avis, à partir des descripteurs de la photo
(netteté, reflets, zones sombres, format) et de la clé (longueur, largeur, surface, ombre, confiance de l'épaulement),
enregistrés dans `photos.descripteurs`. Un perceptron jamais entraîné est neutre (comportement inchangé).

| Outil | Perceptrons | Effet |
|---|---|---|
| détourage | `ombre-restee`, `cle-rognee` | seuils du retrait d'ombre ajustés photo par photo |
| butée | `decalage`, `fiabilite` | cran de butée glissé le long de la clé, confiance pondérée |
| pointe | `fiabilite`, `decalage` | pointe glissée le long de la clé, fiabilité rendue |
| creux | `sensibilite`, `fiabilite` | facteur de sensibilité des creux, fiabilité des repères |
| type | `taillee` | taillée / ébauche (décide dès 5 questionnaires) |
| repères | `accroche` | fiabilité de l'accrochage au contour |
| photo | `nettete`, `eclairage` | qualité de la photo |
| orientation | `miroir`, `retournee` | affichage inversé / retourné (questionnaire « Orientation ») |
| alignement | `correction`, `fiabilite` | rotation fine sur le dos de la lame (questionnaire « Orientation ») |
| axe X | `decalage`, `fiabilite` | axe X décalé le long de Y (questionnaire « Axe X ») |
| échelle | `correction`, `fiabilite` | facteur de l'échelle mm de la référence (questionnaire « Échelle en mm ») |

API : `GET /api/learning/perceptrons` (banque), `GET /api/images/:id/perceptrons` (sorties pour une photo).

### Questionnaire du scan (v2)

21 questions en 6 blocs (clé, détourage et ombre, placement, creux et mesures, photo, bilan), avec des précisions
qui s'ouvrent sous chaque erreur signalée (ampleur petit / moyen / grand, zones du détourage, écart d'échelle en %).
L'ampleur multiplie le pas d'apprentissage des perceptrons (× 0,5 / × 1 / × 2) ; « légèrement floue » donne une cible
intermédiaire (0,4). Fond, prise de vue, réversible, marque, profondeur et position des creux, note globale et zones du
détourage sont enregistrés dans `scan_feedback.reponses` pour les prochains réglages.

### Outil 2 — détourage (v2)

- Segmentation construite directement sur le masque de travail de la gomme (plus d'agrandissement puis réduction).
- Préparation des étapes suivantes avant la fin du détourage : segmentation, masque d'affichage, descripteurs des
  perceptrons, cran de butée / pointe ; `GET /api/images/:id/placement` rend repère + butée / pointe en un appel.
- Masque d'affichage : seule la clé est gardée (autres objets retirés), bord adouci sur 1 px, PNG compressé vite.
- Le navigateur compose la clé détourée sur l'aperçu pendant le placement ; durées (ms) affichées et enregistrées
  dans cleservia (`photos.rendu.detourage` : durées, surface de la clé, objets retirés, ombre).

### Outil 3 — orientation (v2)

Droite ajustée sur le dos de la lame (bas de la clé, du cran de butée + 8 % à la pointe − 6 %, moindres carrés
robustes) : lame horizontale, pointe à droite, dents en haut (`mesure/bottom-align.ts`, calculé dans
`GET /api/images/:id/placement` → `affichage`). Perceptrons appliqués : `orientation/miroir`, `orientation/retournee`,
`alignement/correction` (rotation fine), `alignement/fiabilite` ; questionnaire : « pointe trop haute / trop basse »
+ inclinaison. Orientation enregistrée dans cleservia (`photos.rendu.orientation`).

### Outil 4 — cran de butée (v2) et outil interne « à cran »

`mesure/cran.ts` classe chaque marche du profil du haut de la clé en **cran / dent / creux** (montée, tenue côté tête,
niveau de la lame côté pointe, raideur, débord sous la lame, position) ; score = règle fixe, mélangée au perceptron
`cran/est-cran` dès qu'il a appris (réponse « Repère 0 · Butée » du questionnaire). Le cran est cherché deux fois :
sur le repère de la clé, puis sur le repère aligné sur le dos de la lame (outil 3), qui sert ensuite à l'orientation.
Score, confiance et nombre de crans / dents / creux enregistrés dans cleservia (`photos.rendu.butee`).

### Outil 5 — pointe (v2)

Forme du bout mesurée (`mesure/pointe.ts` : effilement, largeur du bout, symétrie, longueur effilée, netteté du bord,
correction) ; bout affiné en pleine résolution le long de la lame (gradient de gris, pas de 0,25 px) avant le calcul
des axes, de l'orientation et de l'échelle. Perceptrons `pointe/fiabilite` et `pointe/decalage` nourris par la forme du
bout ; questionnaire : pointe trop courte / trop longue + écart + forme du bout. Enregistré dans `photos.rendu.pointe`.

### Outil 6 — axe X (v2)

Axe X calculé côté serveur avec le placement (`mesure/axe-x.ts`, rendu par `GET /api/images/:id/placement` → `axe`) :
direction = droite du dos de la lame (outil 3), position = bas de la tête mesuré perpendiculairement à la vraie lame,
origine au cran de butée, longueur jusqu'à la pointe affinée. Perceptrons `axe/decalage` et `axe/fiabilite` nourris
par 6 caractéristiques « dos » (résidu du dos, écart dos − tête, correction d'angle, ombre, part du dos gardée,
largeur ÷ longueur). Le navigateur pose cet axe sans appel `axis-tangent`. Enregistré dans `photos.rendu.axe`.

### Outil 7 — reconnaissance de la référence (v2)

Deux critères de plus dans `references/reference-model.ts` : **cran** (montée et position du cran de butée, outil
« à cran ») et **bout** (forme du bout, outil 5), enregistrés pour chaque profil (`reference_profils.cran_bout`).
Distance pondérée × (1,5 − p) avec p = perceptron `reference/correspondance`, appris à chaque référence confirmée
(cible 1 pour la bonne, 0 pour les trois meilleures autres). Pré-filtre sans signature au-delà de 80 profils
(40 références gardées), signature de la photo mise en cache par version ; durée (ms) rendue et enregistrée dans
`photos.rendu.reference`.

### Outil 8 — échelle en mm (v2)

Calculée côté serveur dans `GET /api/images/:id/placement` → `echelle` (`mesure/echelle.ts`) : référence reconnue
(signature, proportions, cran, bout), puis deux cotes — butée → pointe sur l'axe X, plat → dent mesurée
perpendiculairement à la lame (dos médian → 95e centile des dents). Écart X / Y signalé (cohérent sous 4 %).
Facteur final = facteur appris de la référence (`references_cles.facteur_echelle`, corrigé par l'avis « Échelle en
mm » et son écart en %) × perceptron `echelle/correction`. Le navigateur pose l'échelle en mm sans autre appel ;
résultat enregistré dans `photos.rendu.echelle`.

### Outil 9 — profil dense (v2)

- Fond de chaque creux au sous-pixel (sommet de la parabole par les trois hauteurs autour du minimum) : position et
  profondeur plus fines, en px et en mm.
- Pied des repères : sur la lame, un pied trouvé sous la droite du dos (outil 6 : ombre, halo) y est ramené ; une
  encoche au-dessus du dos reste.
- Cache par version de la photo (8 profils) et profil préparé côté serveur juste après le placement, avec le même axe
  et la même échelle que le navigateur : la requête `dense-profile` qui suit répond sans calcul. Durée, nombre de
  repères et de creux enregistrés dans `photos.rendu.profil`.

### Outil 10 — détection des creux (v2)

- Chaque creux candidat est contrôlé (`mesure/creux-check.ts`, même principe que l'outil « à cran ») : profondeur,
  largeur, proéminence, symétrie des flancs, position, pente. Score = règle fixe, mélangée au perceptron
  `creux/fiabilite` (entrées « creux », jugé creux par creux) ; sous 0,35 le candidat est écarté (`ecartes`).
- Bornes (début / fin) et largeur au sous-pixel (passage interpolé au niveau des trois quarts de la proéminence).
- Sensibilité apprise par forme de lame : `creux/sensibilite` prend les descripteurs « lame » (hauteur ÷ longueur,
  bout, cran, dos) des outils 4, 5 et 6.
- Apprentissage : nombre réel de creux du questionnaire → les creux en trop les plus faibles sont appris faux, les
  autres vrais. Tout est calculé dans le même passage que le profil dense (lot 9, mis en cache).

### Outil 11 — repères des creux (v2)

- Repère automatique de chaque creux : pied sur la droite du dos de la lame (outil 6) à l'aplomb du fond exact
  (sous-pixel, lot 9), haut au fond du creux ; profondeur affichée = hauteur du fond au-dessus du dos, en mm,
  mesurée côté serveur (`hauteurDosPx` / `hauteurDosMm`).
- Perceptron `reperes/position` (entrées « creux ») : décalage du fond le long de la clé, appris par la réponse
  « Position des creux » (décalés vers la tête / la pointe).
- Affichage : calque fixe (axes, profil dense, butée, guides) gardé en cache et redessiné seulement si la vue ou ces
  données changent ; un rendu sans changement des données dessinées ne redessine rien.

### Outil 12 — type de clé (v2)

Type rendu avec le profil dense (`dense-profile` → `type`), décidé par une signature (`mesure/type-cle.ts`) : creux
validés (lot 10) et leur score, profondeur max et écart-type rapportés à la lame, surface retirée, dents et creux
trouvés par l'outil « à cran », score du cran de butée. Règle : taillée à partir de 2 creux validés au score moyen
≥ 0,45 ; le perceptron `type/taillee` (entrées = signature) décide dès 5 questionnaires « Type réel de la clé ».
La pastille s'affiche dès le profil reçu ; la route `kind` réutilise la même signature (cleservia).

### Outil 13 — contrôle qualité de la photo (v2)

Dans le navigateur, dès l'aperçu et avant l'envoi (`frontend/src/lib/quality.ts`, copie de 320 px, quelques ms) :
netteté (variance du laplacien), zones sombres, reflets, luminosité et **bougé** (anisotropie des gradients).
Conseils de reprise affichés (bougé, flou, trop sombre, reflets) sans bloquer l'analyse. La mesure est enregistrée
avec la photo (`POST /api/learning/:id/qualite` → `photos.rendu.qualiteNavigateur`) ; les seuils
(`GET /api/learning/seuils-photo`, `shadow_model` « seuils_photo », historique dans `ponderations`) sont ajustés quand
l'avis « Netteté » / « Éclairage » du questionnaire contredit le contrôle. Les perceptrons `photo/nettete` et
`photo/eclairage` (côté serveur) continuent d'apprendre des mêmes avis.

### Calibrage de la profondeur réelle : 130 sous-outils, 13 perceptrons

Objectif : la **profondeur réelle** de chaque creux, distance du fond au bas de la clé (mm). Chaque outil a 10
sous-outils (`mesure/sous-outils.ts` › `SOUS_OUTILS`) qui mesurent ce qui peut fausser la profondeur à son étape ;
chaque outil a un perceptron `profondeur/<outil>` (régression, 10 entrées) qui en tire un terme de correction (log).
Profondeur réelle = hauteur du fond au-dessus du dos × exp(Σ des 13 termes), bornée à ± 40 % (`profondeurReelleMm`,
`correctionPct` de chaque creux). Les outils 10 (creux) et 11 (repères) mesurent chaque creux, les autres la photo.
Apprentissage : question « Profondeurs réelles des creux (mm) » du questionnaire (une case par creux) → modèle
additif en log, écart réparti entre les outils. Termes nuls (profondeur inchangée) tant que rien n'est appris.

### Adaptation au rapport des scans (27 nov. 2026 : 64 photos, 41 questionnaires)

- Creux exacts 17 / 41, presque toujours **manqués** (24 cas) et rarement en trop (2) ; sensibilité bloquée à sa
  borne 0,5 → borne abaissée à 0,3 (réglages, `findCreux`, recalibrage) ; seuil de contrôle des creux 0,35 → 0,25.
- Butée : 16 « trop vers la tête » contre 4 « trop vers la pointe », décalage bloqué à + 8 % → bornes ± 15 %
  (réglage et perceptron `butee/decalage`).
- Recalibrage v5 au démarrage : sensibilité et décalage recalculés sur toute la table des questionnaires.
- « Certaines photos ont déjà un fond détouré » : canal alpha (PNG / WebP transparents, 3 % à 97 % transparents)
  utilisé directement comme détourage, sans gomme ; le navigateur garde la transparence (PNG).

### Aucune saisie de texte, tout en px par défaut

L'utilisateur ne tape plus rien : le questionnaire n'a plus de champs de texte (référence choisie parmi les propositions,
plus de cotes, de marque, de profondeurs ni de commentaire saisis), les fenêtres « Identifier la clé » et « Catalogues
d'ébauches » et « Apprendre l'ébauche… » (saisie de référence) sont retirées du menu. Toutes les mesures sont en **px
par défaut** : une référence reconnue est seulement proposée, l'échelle en mm se saisit uniquement dans la composante
**Repères** sous la visionneuse (distance réelle X butée → pointe, Y plat → dent).

### Interface épurée (Tailwind + MUI)

Seuls six éléments restent affichés : **Importer** (photo), **Formulaire** (questionnaire cleservia), **Repères
profondeur** (profil dense + profondeur de chaque creux), **Échelle clé** (distances réelles X / Y, seule saisie), **Rapport
des scans** (tous les scans en base : nombre de clés taillées / ébauches, profondeurs, export CSV) et le **type de la clé**
(pastille « Clé taillée · n creux » ou « Ébauche » dans l'en-tête et sur la photo). Menu latéral, barre d'outils, scanner
caméra, sessions, exports, palette, vue 3D, réglages et ajustements manuels sont retirés de l'interface. Chargement :
voile et anneau animé au-dessus de la photo.

### Clé à double profil

Le profil dense cherche aussi les creux sur le bord opposé aux entailles. S'il y en a au moins deux validés, la clé
est reconnue **à double profil** : les deux bords parallèles sont renommés **Bord à dent 1** / **Bord à dent 2** (au
lieu de « Côté dent » / « Côté plat »), et la profondeur de chaque creux des deux profils se mesure **du point le plus
profond du creux jusqu'à la dent la plus haute du bord opposé**. L'en-tête et la photo affichent « Double profil · n
creux » ; le tableau des creux indique le bord de chacun.

### Rapport des scans : tout ce qui est en base

Le rapport des scans affiche le nombre de lignes de chaque table (`GET /api/learning/base`) et, pour chaque scan,
un bouton **Tout afficher** qui charge `GET /api/learning/scans/:id` : photo enregistrée, ligne `photos` (paramètres,
rendu, type, creux, taille des images), ligne `placements` (butée, pointe, axes, mesures complètes) et chaque
questionnaire `scan_feedback`, champ par champ (objets et listes dépliés).

### Marque et référence gravées (outil « marquage »)

Une fois la clé reconnue, `GET /api/images/:id/marquage` lit le marquage gravé (OCR local tesseract.js, 4 orientations)
et le compare au petit JSON `GET /api/marquage/donnees` (`identification/marques-references.ts`) : ~80 marques
(serrures vendues en France, fabricants d'ébauches), 27 équivalences publiées (Silca / JMA / Errebi / Keyline / Ilco…)
et les 85 ébauches plates du catalogue. La lecture est ajustée : confusions O/0, I/1/L, S/5, B/8, Z/2, G/6, une lettre
près, mots coupés recollés. Résultat (marque, référence, serrure, équivalents) affiché dans l'en-tête et dans
« Échelle clé », et noté dans cleservia.

### Outil « double profil »

`mesure/double-profil.ts` applique au **bas** de la lame la même détection que sur le haut (profil dense lissé,
creux par proéminence, contrôle « creux ou pas ») et résume le résultat en 8 caractéristiques (`DOUBLE_FEATURES`). Une
règle (≥ 2 creux validés, profondeur, régularité, étendue) puis le perceptron cleservia **« double/presence »** (dès 3
questionnaires) donnent la probabilité d'un second bord à dent. Le questionnaire « Clé réversible ? » devient « Clé à
double profil (dents sur les deux bords) ? » (champ `doubleProfil`, l'ancien `reversible` reste accepté) et entraîne ce
perceptron.

### Nombre de profils

Le profil dense rend `nbProfils` (1 ou 2) et `profils` (`['haut']` ou `['haut', 'bas']`), décidé par l'outil double
profil. Les repères sont calculés uniquement d'après ce nombre : **1 profil** → creux du haut seulement, repères du côté
plat (droite du dos) au contour du haut ; **2 profils** → creux des deux bords, pied de chaque repère sur le contour du
bas (plus de rappel sur la droite du dos), profondeur jusqu'à la dent la plus haute du bord opposé.

### Détourage et profils robustes (toutes les clés)

Corrigé à partir de trois photos qui échouaient (clé JPM argentée sur fond blanc, clé CES grise scannée, clé City) :
- **Complément par les contours** (`detourage/edge-complete.ts`) : métal brillant de la couleur du fond (tête ronde,
  flanc de lame) récupéré par le contour fermé de la clé (Canny à seuils bas + barrière + remplissage), avec garde-fous
  (fond chargé, zone ouverte, croissance > 3×, ouverture qui retire liserés et angles rentrants).
- **Fond uni clair** (`detourage/border-flood.ts`) : fond relié au bord retiré par diffusion et ajouté au masque de la
  gomme (gomme en miettes sur une clé grise de catalogue) ; trou d'anneau rendu au fond.
- **Bord des repères** (`refineEdgeBehind`) : un flanc clair sur fond blanc n'est plus traversé comme une ombre (une
  ombre est plus sombre que le fond) ; la rainure du milieu n'est plus prise pour le bord.
- **Creux** : le dernier creux avant la pointe et le premier après l'épaulement sont gardés dès que le profil remonte
  vraiment (avant : comparés à la hauteur nominale, faussée par l'épaulement).
- **Double profil** : en bas, seuls comptent les creux d'au moins 60 % de la profondeur médiane du haut ; il faut au
  moins 2 creux en haut et en bas — plus de faux double profil sur le dos plat.

### Stockage sans limite (cleservia)

Les réglages (`shadow_model`, `perceptrons`) et les références ne sont jamais effacés ; les scans sont allégés par paliers
(`prune()` : au démarrage puis toutes les 25 écritures) :

1. **Photo complète** en WebP (qualité 84, ≈ 2× plus léger que l'ancien JPEG 4:4:4 ; plus de seconde copie réduite) pour
   les `CLESERVIA_ORIGINAUX` scans les plus récents (défaut : 4 par Mo de base, soit 3 000 pour 750 Mo) ;
2. **aperçu compressé** (WebP 900 px, ≈ 25 Ko, encore rechargeable) jusqu'à `CLESERVIA_APERCUS` scans (défaut : 10 000 pour 750 Mo) ;
3. au-delà : vignette, mesures, placement et questionnaire seulement (≈ 3 Ko par scan) ;
4. si la base dépasse `CLESERVIA_MAX_MB` (défaut 750 Mo) : les scans les plus anciens sont résumés par jour dans
   `cumul_jours` (jamais purgée : le total de scans reste connu) puis effacés.

L'historique des poids (`ponderations`) garde les 100 dernières lignes par modèle, puis une par jour. Sauvegarde des
réglages : `GET /api/learning/reglages/export` (bouton « Sauvegarder les réglages » du rapport) ; le fichier placé dans
`backend/data/reglages-sauvegarde.json` (ou `CLESERVIA_SAUVEGARDE`) est restauré au démarrage quand la base est neuve ou
moins entraînée. `GET /api/learning/base` rend la taille de la base et le détail des paliers.

### Corrections tirées du listing des scans (27 nov.)

- **Détourage rapide** : sur un fond de studio (blanc uniforme, sans ombre, clé d'une seule pièce), le masque « fond uni »
  suffit et la gomme par coupe minimale (10 à 30 s sur le serveur gratuit) est sautée ; le trou d'anneau reste un trou,
  une grande poche claire enfermée (tête polie) reste de la clé.
- **Marquage** : les miettes de 2 lettres lues sur le métal ne forment plus de fausse marque ni de fausse référence.
- **Références** : l'enregistrement d'un profil de référence échouait (paramètres nuls typés « text ») ; types explicites.
- **Rapport** : nombre de profils (1 / 2) et de creux de chaque scan, décision de l'outil double profil enregistrée.

### Placement des outils (scans JPM, CES, Héraclès du 27 nov.)

- **Cran de butée en deux passes** (`key-ends.ts`) : sur une clé à col (tête → col plus haut que la lame → marche) ou à
  crochet de butée après un col, le col gonflait le « haut de lame » et la butée restait à la jonction tête / lame. Le
  haut de lame est remesuré sur les 60 % côté pointe, puis la marche la plus proche de la pointe est retenue si sa face
  est raide (≥ 15 % de la hauteur de lame en 1,5 % de longueur — le flanc d'une dent ne l'est pas). Un cran raide n'est
  plus remplacé par la jonction tête / col. Recalibrage v6 : décalage global de la butée et perceptrons
  « butee/decalage » / « cran/est-cran » remis à zéro (ils compensaient l'ancien placement).
- **Dent la plus haute** et hauteur nominale : cherchées hors de la zone du cran (retombée de l'épaulement) et du biseau
  de la pointe.
- **Petites photos** (< 1 000 px de côté) agrandies 2,5 × dans le navigateur avant l'envoi : sur une lame de 30 px, les
  creux de 1 à 3 px passaient sous les seuils. Seuil de proéminence des creux : 5 % de la hauteur de lame (6 % avant).

### Chargement par étapes et erreurs lisibles

- **Chargement** (`components/LoadingSteps.tsx`, `lib/etapes.ts`) : carte dans le coin de la visionneuse qui nomme
  l'outil en cours et liste les neuf étapes (préparation, envoi, détourage, orientation, butée et pointe, axe X, profil
  et creux, type de clé, marquage), cochées avec ce qu'elles ont trouvé (durée, angle, confiance, nombre de creux…).
  Sur smartphone : une ligne (étape en cours + avancement). Barre d'avancement dans l'en-tête.
- **Erreurs** (`lib/erreurs.ts`, `components/ErrorPanel.tsx`) : chaque erreur est traduite en « ce qui a échoué / cause
  probable / que faire », avec l'étape concernée, un bouton « Réessayer » quand un nouvel essai peut réussir et le détail
  technique replié. Plus de fenêtre `alert`. Un 502 / 503 / 504 ou une coupure réseau est réessayé deux fois (1,5 s puis
  4 s) pour les lectures et les calculs sur une photo déjà envoyée, avec un message d'attente.
- **Affichage** : la visionneuse ne dessine plus rien quand sa zone fait 0 px (erreur `drawImage` / `InvalidStateError`) ;
  une erreur d'affichage imprévue est montrée en clair. L'appel `/analyze` (rapport texte retiré) n'est plus fait.

### Échelle estimée : profondeur des repères en mm sans échelle saisie

Tant qu'aucune échelle n'est saisie, la colonne des repères affiche une **profondeur estimée** (« ≈ 6,4 », en italique),
avec son incertitude. Dès qu'une distance réelle X ou Y est saisie dans « Échelle clé », la mesure exacte la remplace.

- **Enregistrement** : chaque échelle saisie (`POST /api/learning/:imageId/echelle`) est gardée dans la table
  `echelles_saisies` (une ligne par photo : cotes réelles en mm, mêmes cotes en px — le zoom —, type ébauche / clé
  taillée, nombre de profils, taille de la photo). Une cote invraisemblable (X hors 12–80 mm, Y hors 3–25 mm) n'est pas
  apprise. Les échelles déjà saisies dans les anciens scans sont reprises une fois. La table n'est jamais purgée et
  fait partie de la sauvegarde des réglages.
- **Pondération** (`mesure/echelle-estimee.ts`) : la cote réelle attendue d'une nouvelle clé est la moyenne pondérée des
  cotes saisies ; une clé compte d'autant plus qu'elle a les mêmes proportions (largeur ÷ longueur), le même type et le
  même nombre de profils. Des cotes typiques (28,5 mm × 9,5 mm) servent de départ et comptent pour une demi-saisie.
- **Perceptrons** `echelle-estimee/longueur` et `echelle-estimee/hauteur` (entrées « zoom » : type, double profil,
  proportions, longueur ÷ diagonale de la photo, taille de la photo, longueur en px) : ils apprennent à chaque saisie
  l'écart entre la cote réelle et la moyenne pondérée, et corrigent l'estimation après 3 apprentissages.
- **Conversion** : mm/px = cote estimée ÷ même cote en px sur la photo ; X et Y sont réunis en une seule échelle.
  `GET /api/learning/echelle-estimee` rend l'échelle, les cotes estimées, l'incertitude (± %) et le nombre d'échelles
  ressemblantes qui ont compté.

### Code ébauche : reconnaître une ébauche quel que soit le point de vue

`references/code-ebauche.ts` calcule une empreinte de la silhouette de la clé (34 valeurs) et un code lisible
(« EB-BF855-5C ») faits pour ne pas changer avec la prise de vue :

- silhouette seule (ni couleur, ni reflet, ni texte) : scanner, téléphone, fond clair ou sombre ;
- repère de la clé et rapports de longueurs prises dans le même sens : rotation, taille, photo de biais ;
- largeurs et écarts absolus : recto ou verso ; tête « redressée » avant mesure quand le biais la fait pencher ;
- lame ramenée à sa hauteur d'origine : une clé taillée a le code de son ébauche.

Mesuré sur des silhouettes de synthèse et sur 4 photos réelles retournées, réduites ou écrasées de 18 % : la même
ébauche s'écarte de 0,00 à 0,04, deux ébauches différentes de 0,04 à 0,12 (deux têtes rondes voisines restent proches).
Le code est un critère de plus de la reconnaissance des références (`reference-model.ts`, critère « code », enregistré
avec chaque clé rangée sous sa référence). L'outil marquage le joint à sa réponse et, quand aucune référence n'est
lisible sur la clé, cherche l'ébauche par sa forme dans les références de cleservia.

### Données corrigées par le formulaire

Chaque questionnaire rempli corrige les données du scan **en base** : colonne `corrige` (jsonb) de la table `photos`,
calculée par `apprentissage/correction.ts`.

- **Valeurs remplacées** : type de clé, nombre de creux (0 pour une ébauche déclarée), double profil, marque,
  profondeurs réelles saisies en mm ; l'avis « échelle trop grande / trop petite » (1, 3 ou 5 %) corrige l'échelle
  mm/px et les profondeurs mesurées qui n'ont pas de valeur réelle saisie.
- **Trace** : la mesure d'origine est gardée à côté (`mesure`), avec la liste lisible des corrections
  (« creux : 4 → 5 »), les valeurs confirmées, l'origine de chaque profondeur (saisie, échelle corrigée, mesure) et les
  placements signalés faux sans valeur de remplacement (butée, pointe, axe, orientation, repères).
- **Plusieurs questionnaires** sur le même scan : la réponse la plus récente à chaque question l'emporte.
- **Reprise** : au démarrage, les scans déjà questionnés qui n'ont pas encore de données corrigées sont repris
  (500 au plus par démarrage).
- **Affichage** : le rapport des scans et l'export CSV utilisent les valeurs corrigées, avec l'étiquette « Corrigé par
  le formulaire » (ou « Confirmé ») et le détail des corrections ; « Tout afficher » montre la colonne complète.

### Dix sous-outils du cran de butée (reconnaissance et positionnement)

`mesure/cran-sous-outils.ts` note chaque marche candidate de 0 (pas un cran) à 1 (cran) sous dix angles que l'outil
« à cran » ne regardait pas :

1. épaulement du bas aligné (le bas de la clé fait aussi une marche au même endroit) ;
2. plateau de tête (le haut reste au-dessus de la lame côté tête ; une dent retombe tout de suite) ;
3. fin de tête par la largeur (la marche tombe là où la largeur redevient celle de la lame) ;
4. angle de la face (verticale pour un cran, en pente pour un flanc de dent) ;
5. pied de face plat ;
6. rien de plus haut ensuite (sinon c'est la jonction tête / col, trop vers la tête) ;
7. dos droit ensuite ;
8. stabilité multi-échelle (la marche ne bouge pas quand le profil est lissé) ;
9. accord avec la règle (les deux passes de l'outil butée) ;
10. netteté du bord (la montée se fait en une ou deux colonnes).

- **Reconnaissance** : leur note d'ensemble compte pour 35 % du score de cran de chaque marche (règle fixe, mêlée pour
  moitié au nouveau perceptron `cran/sous-outils`, 10 entrées, entraîné par la réponse « butée » du formulaire).
- **Positionnement** : `affinerCran()` pose la butée au pied de la face (là où le haut rejoint la lame, à 10 % de la
  montée), interpolé entre deux colonnes, dans une fenêtre de ± 1,2 % de la longueur.
- Sur les photos de contrôle (JPM, CES, City, Héraclès, petites et agrandies), le cran retenu est le même qu'avant ; la
  butée glisse de 0 à 1,2 % de la lame vers la pointe, et la jonction tête / col (faux candidat) passe de 0,78–0,81 à
  0,62–0,63 quand le vrai cran reste à 0,87.

### Outil « horizontale » : dix sous-outils pour aligner la lame (simple ou double profil)

`mesure/horizontale.ts` remplace l'appel direct à la droite du dos dans l'orientation, l'axe X et la recherche du cran.
Six sous-outils donnent chacun une direction de la lame, quatre notent le détourage des deux bords :

1. droite du dos ; 2. sommets du bas ; 3. sommets du haut ; 4. bissectrice des sommets ; 5. ligne médiane ;
6. axe principal ; 7. bord du bas net ; 8. bord du haut net ; 9. bas à dents ; 10. accord des droites.

- **Clé à un profil** (le bas est un dos droit) : la droite du dos est gardée telle quelle — c'est la seule que les dents
  ne faussent pas. Résultat identique à avant sur les 7 photos de contrôle.
- **Clé à double profil** (au moins trois sommets francs en bas, bord du bas très irrégulier) : la médiane pondérée des
  trois droites symétriques (bissectrice, ligne médiane, axe principal) remplace le dos, et la ligne du bas devient la
  tangente aux dents les plus basses. Sur des clés de synthèse à double profil, l'écart à la vraie direction passe de
  0,37° en moyenne (jusqu'à 0,53°) avec le dos seul à 0,16° (0,15° au plus quand les deux bords ont les mêmes dents).
- Perceptron `horizontale/dos-fiable` (10 entrées), entraîné par la réponse « orientation » du formulaire.

### Dix sous-outils des deux bords (dent la plus haute, côté plat)

`mesure/bords-sous-outils.ts`, calculé avec le profil dense (`niveaux`) et utilisé par l'affichage :

1. maximum du haut ; 2. centile 98 du haut ; 3. plateau du haut ; 4. sommet large le plus haut ; 5. pic isolé en haut ;
6. minimum du bas ; 7. centile 2 du bas ; 8. droite du dos ; 9. pointe isolée en bas ; 10. parallélisme des deux bords.

La ligne reste sur le maximum (ou le minimum), sauf si ce point est isolé (halo de quelques pixels au-dessus d'une
dent, reste d'ombre sous la lame) : elle passe alors sur le sommet large, le plateau ou la droite du dos. Sur une clé à
double profil, le bas est la dent la plus basse du second bord. Sans point isolé, les lignes sont exactement celles
d'avant (vérifié sur les 7 photos de contrôle).

### Outil « dents » : hauteur de chaque dent, bord du haut et bord du bas

`mesure/dents.ts` : une dent par intervalle entre deux creux validés, plus une à chaque bout de la lame (partie non
taillée) ; sommet au milieu du palier. Hauteur = du sommet à la ligne du bord opposé (côté plat pour le haut ; dent la
plus haute du haut pour une dent du bas, clé à double profil). Rendu avec le profil dense (`dents`), affiché sur la
photo (losanges D1, D2…) et dans le tableau « Hauteur des dents », enregistré avec le placement du scan.

### Modèle réadapté sur les scans corrigés, et stockage dimensionné sur 750 Mo

**Réadaptation** (`apprentissage/reentrainement.ts`, `learning-store.reentrainer`). En service, chaque formulaire ne
donne qu'un petit pas à chaque perceptron. La réadaptation reprend tous les scans corrigés (réponses fusionnées par
scan, descripteurs enregistrés au scan) et réentraîne d'un coup les perceptrons de reconnaissance (cible oui / non :
ombre restée, clé rognée, butée, cran, pointe, creux vrai ou faux, type, double profil, orientation, axe, échelle,
netteté, éclairage). Pour chacun :

1. erreur du modèle en service sur ces scans (perte logarithmique) ;
2. modèle **simple** réentraîné, jugé en validation croisée (sur des scans qu'il n'a pas vus) ;
3. modèle **étendu** (entrées + carrés + produits deux à deux), dès 40 exemples, jugé de même ;
4. remplacement seulement si le réentraîné fait mieux d'au moins 2 % ; **la taille n'augmente que si l'étendu calibre
   nettement mieux que le simple** (5 % et 0,02 de perte). Sinon rien ne change. Moins de 8 exemples : rien ne change.

Les scans d'avant la refonte du cran de butée ne sont pas repris pour la butée et le cran. Les perceptrons de réglage
(décalages appris pas à pas) et ceux de la profondeur réelle ne sont pas réentraînés. Lancée une fois au démarrage,
puis tous les 10 formulaires, ou à la demande (`POST /api/learning/reentrainer`, bouton « Réadapter maintenant » du
rapport des scans) ; résumé par perceptron dans `GET /api/learning/reentrainement` et dans le rapport. Les anciens
poids restent dans l'historique des pondérations ; un modèle étendu continue d'apprendre en service et est repris par
« Sauvegarder les réglages ».

**Stockage** (`apprentissage/stockage.ts`). Les paliers suivent la taille maximale de la base (`CLESERVIA_MAX_MB`,
750 Mo) : photo complète pour les 3 000 derniers scans (150 avant), photo ou aperçu et données d'apprentissage pour
les 10 000 derniers (3 000 avant) ; au-delà, vignette et mesures. Estimation : environ 30 000 scans avant que les plus
anciens ne soient résumés par jour. Le rapport affiche la place estimée restante.

### Réadaptation complète : échelles saisies, retour à la moyenne, calcul qui ne bloque plus

Première réadaptation en service (27 nov.) : 61 scans corrigés utilisés, 743 exemples, 8 perceptrons remplacés sur
18 — mais 112 s de calcul pendant lesquelles le serveur répondait mal. Corrigé et complété :

- **Calcul découpé et quatre fois plus court** (`reentrainement.ts` : matrices à plat, arrêt dès que le gradient est
  négligeable, pause entre deux calculs) : le serveur répond pendant la réadaptation. Un perceptron sans nouvel
  exemple depuis la dernière fois n'est pas recalculé (empreinte de ses exemples), sauf réadaptation demandée.
- **Échelle estimée réadaptée sur toutes les échelles saisies** : pour chaque échelle saisie, la bonne valeur du
  perceptron de l'axe est connue (log de la cote réelle ÷ la cote attendue d'après les échelles des autres scans) ;
  régression jugée en validation croisée, mêmes règles de remplacement.
- **Retour à la moyenne** : un perceptron qui fait pire que la simple moyenne des réponses (aucune entrée ne distingue
  les cas) est ramené à cette moyenne au lieu de garder des poids trompeurs.
- **Descripteurs préservés** (`perceptrons.remember`) : un scan relu après un redémarrage ne perd plus les
  descripteurs de son premier passage (fusion en base au lieu d'un remplacement) — ils servent à l'apprentissage.
- Le rapport indique les scans utilisés sur les scans corrigés et enregistrés. Un scan sans formulaire ni échelle
  saisie ne donne pas de bonne réponse : il ne peut rien apprendre au modèle. Le calibrage de la profondeur réelle
  n'apprend que des profondeurs réelles saisies dans le formulaire.

### Filigrane en travers de la clé (photo de banque d'images)

Scan du 27 nov. (`vue-supérieure-principale-plate-carrée`, 1067 × 1600) : le filigrane pâle écrit en travers de la
photo était pris pour du métal. Le complément par les contours refermait ses lettres en deux « ailes » accrochées à
la lame (6 150 px ajoutés) ; la clé paraissait plus large au milieu, la pointe était placée sur la tête, la butée
n'était pas trouvée et la clé restait penchée.

`detourage/edge-complete.ts` écarte désormais une zone ajoutée quand elle réunit trois signes : elle ne tient à la
clé que par un bout (moins du quart de son pourtour), son pourtour libre est presque partout aussi pâle que le fond,
et elle est remplie de contours (`FILIGRANE`). Une tête brillante perdue ne les réunit pas (pourtour marqué,
intérieur lisse) et reste complétée. Le rapport du détourage indique `filigranePx`.

Sur cette photo : pointe et butée au bon endroit, cran de butée reconnu, 4 creux trouvés. Les 7 photos de référence
donnent un masque identique, au pixel près. Limite : les bouts de lettres qui touchent la clé restent en petites
bosses sur ses flancs à la hauteur du filigrane ; une photo sans filigrane reste préférable pour mesurer.
