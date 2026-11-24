# Service Django — détourage par l'API Claude (tableau numpy JSON)

Service Python séparé, appelé par l'app NestJS si `DJANGO_CUTOUT_URL` est défini. Sinon, l'app fait le même calcul en JavaScript (`backend/src/analysis/claude-cutout.ts`).

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/health` | Santé |
| POST | `/api/ndarray` | `file` (+ `pixels`, 400 par défaut) → `{shape: [h, w, 3], dtype: "uint8", data}` (équivalent `ndarray.tolist()`) |
| POST | `/api/cutout` | `file` (+ `pixels`, 400 par défaut, 4 096 au plus) → `{input, mask, filter, note}` (tableaux numpy `[h, w]`) |

La photo est réduite, car ses millions de pixels ne tiendraient pas dans une requête à Claude. Le masque renvoyé est ensuite affiné au pixel par l'app NestJS (gomme locale), puis affiché.

## Render

- Service web Python, dossier racine `django-cutout`.
- Build : `pip install -r requirements.txt`.
- Start : `gunicorn cutout_service.wsgi --timeout 300 --workers 1`.
- Variables :
  - `CLAUDE_API_KEY` (obligatoire) ;
  - `DJANGO_SECRET_KEY` ;
  - `DJANGO_ALLOWED_HOSTS` (par ex. `analyse-photo-cutout.onrender.com`) ;
  - `CLAUDE_MODEL` (optionnel).
- Dans le service NestJS, définir `DJANGO_CUTOUT_URL=https://<service>.onrender.com`.

## Tests

```bash
python -m unittest discover -s cutout/tests
```
