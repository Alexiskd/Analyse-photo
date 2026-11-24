# Service de suppression d'arrière-plan pour Analyse Photo clé plate.
# rembg (https://github.com/danielgatis/rembg, licence MIT) en serveur HTTP : POST /api/remove.
# Sur Render : nouveau « Web Service » Docker, Root Directory = rembg.
# Puis, sur le service principal : REMBG_URL = adresse de ce service (ex. http://analyse-photo-rembg:10000
# en réseau privé Render, ou https://analyse-photo-rembg.onrender.com).
FROM danielgatis/rembg:latest

# Modèles téléchargés à la construction : pas d'attente au premier envoi de photo.
RUN python -c "from rembg import new_session; new_session('isnet-general-use'); new_session('u2netp')"

ENV OMP_NUM_THREADS=1
EXPOSE 7000
ENTRYPOINT []
CMD ["sh", "-c", "rembg s --host 0.0.0.0 --port ${PORT:-7000}"]
