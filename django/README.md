# Banque de perceptrons (Django + numpy)

Service autonome et générique : une banque de perceptrons dont **chaque paramètre (poids + biais) est une ligne en base de données**, entraînée par **descente de gradient batch vectorisée en numpy** sur un dataset local fourni par l'utilisateur. Aucun composant de collecte web, aucune donnée externe.

## Structure

```
django/
  manage.py
  requirements.txt
  perceptron_project/     # settings, urls, wsgi (sqlite par défaut : django/db.sqlite3)
  perceptron_bank/
    models.py             # Perceptron (index, label, dim) + Weight (perceptron, position, value)
    training.py           # load_matrix / save_matrix (BDD) + train_bank (GD numpy) + predict_scores
    views.py              # GET /api/bank/  ·  POST /api/predict/
    management/commands/  # seed_perceptrons  ·  train
    tests.py
```

Convention : le perceptron d'index `i` est le classifieur one-vs-rest de la classe `i` (sortie sigmoïde). Le biais est stocké à `position == dim`.

## Installation et mise en route

```bash
cd django
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_perceptrons --count 4000 --dim 16   # 4000 perceptrons, 4000×17 paramètres en base
```

## Entraînement (descente de gradient numpy, paramètres en BDD)

Dataset local au choix :
- `.npz` : `X` (m×dim float) + `y` (m,) — index de classe (0..N-1) ou label (`class-3`…)
- `.csv` : ligne d'en-tête, première colonne = étiquette, les suivantes = features

```bash
python manage.py train --data mon_dataset.npz --epochs 500 --lr 0.5 --lr-decay 0.999 --log-every 50
```

À chaque époque : `P = sigmoid(X·Wᵀ + b)`, gradient moyen `(P−Y)ᵀ·X/m`, mise à jour `W ← W − lr·G` (vectorisé numpy sur toute la banque), puis réécriture des poids en base (`bulk_update`/`bulk_create`).

Exemple de dataset synthétique :

```bash
python - <<'EOF'
import numpy as np
rng = np.random.default_rng(0)
X = np.vstack([rng.normal(2, .3, (50, 16)), rng.normal(-2, .3, (50, 16))])
np.savez("demo.npz", X=X, y=np.array([0]*50 + [1]*50))
EOF
python manage.py train --data demo.npz --epochs 300 --lr 0.5
```

## Prédiction (poids relus en base, forward numpy)

```bash
python manage.py runserver 127.0.0.1:8000
curl -s localhost:8000/api/bank/
curl -s -X POST localhost:8000/api/predict/ -H 'Content-Type: application/json' \
  -d '{"features": [2.1, -1.9, ...], "topk": 5}'
```

Réponse : `{"results": [{"index", "label", "score"}, …]}` triés par score décroissant.

## Tests

```bash
python manage.py test
```

## Variables d'environnement

- `DJANGO_SECRET_KEY` (obligatoire en production), `DJANGO_DEBUG=0`, `DJANGO_ALLOWED_HOSTS=…`
- Base sqlite par défaut ; pour Postgres, remplacez `DATABASES` dans `perceptron_project/settings.py`.
