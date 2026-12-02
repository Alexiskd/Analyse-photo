# Cléservia Scan

À partir d'une seule photo d'une clé plate, l'app :

1. trouve la clé, la détoure et l'oriente toute seule (tête à gauche, pointe à droite, dents en haut) ;
2. pose l'échelle et les repères (cran de butée, pointe, côté bas lame, côté haut lame) ;
3. donne la profondeur réelle de chaque creux en mm, au millième, du fond du creux au côté bas de la lame ;
4. dit si c'est une ébauche (0 ou 1 creux) ou une clé taillée (2 creux ou plus) ;
5. enregistre le scan dans la base `cleservia`.

Site : <https://gobaispace.store> (service Render `analyse-photo`, déployé à chaque fusion sur `main`).

## Organisation

```
shared/      code commun au navigateur et au serveur, sans dépendance
  types.ts     contrat de l'API et vocabulaire du scan
  reference.ts regroupement des variantes de saisie d'une référence
  mesure/      fonctions pures : échelle px → mm, creux, règle ébauche / taillée, placement, modèle
  vision/      fonctions pures : détourage, orientation, repères (exécutées dans le Web Worker)
  test/        tests de tout ce qui précède
backend/     API NestJS + Postgres
  src/auth       connexion des comptes existants (JWT en cookie httpOnly), restriction par IP
  src/scan       enregistrement des scans, modèle, reprise des anciens scans
  src/catalogue  références d'ébauches et gabarits Silca
  src/rapport    liste des scans, export CSV, téléchargement des données
  src/db         accès à la base et migrations (ajouts seulement)
frontend/    React + TypeScript (Vite)
  src/auth, src/scan, src/catalogue, src/rapport
```

Le traitement de la photo est 100 % local au navigateur (Web Worker, aucune API externe). Le serveur ne reçoit que
la photo redressée et les mesures.

## Commandes

```
npm install        # dépendances des deux espaces de travail
npm run build      # typage + build du frontend, compilation du backend
npm start          # lance le serveur (API + site compilé)
npm test           # tests des fonctions pures et du backend
```

## Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `DATABASE_URL` | Base Postgres `cleservia` (obligatoire). |
| `IP_AUTORISEES` | Adresses IP autorisées, séparées par des virgules. Non définie : `90.127.137.6`. |
| `JWT_SECRET` | Clé de signature des sessions. Non définie : clé gardée dans la table `auth_config`. |
| `ADMIN_PASSWORD` | Mot de passe de secours du compte administrateur (facultatif). |
| `PORT` | Port d'écoute (fourni par Render). |

## Base de données

Les migrations ajoutent seulement (`backend/src/db/migrations.ts`) : jamais de suppression de table, de colonne ou
de ligne, jamais de renommage ; un test le vérifie. La refonte ajoute deux tables : `scan_mesures` (mesures de chaque
scan) et `modele_scan` (le modèle). Les tables de l'ancienne app qui ne servent plus restent en base.

## Modèle

Un seul modèle, simple et explicable (`shared/mesure/modele.ts`) : la moyenne des écarts entre le placement
automatique et le placement validé (cran de butée, pointe, côté bas et côté haut de lame), plus un facteur du seuil
de détection des creux. Il est mis à jour à chaque validation, jamais réentraîné au démarrage.
