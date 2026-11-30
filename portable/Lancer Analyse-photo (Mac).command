#!/bin/bash
# Analyse Photo clé plate — version portable (Mac) : aucune installation, rien en ligne.
CLE="$(cd "$(dirname "$0")" && pwd)"
# Fichiers copiés depuis internet : marque de quarantaine retirée (sinon macOS bloque Node et ses modules).
xattr -dr com.apple.quarantine "$CLE/runtime" "$CLE/app" 2>/dev/null
case "$(uname -m)" in
  arm64) NODE="$CLE/runtime/mac-arm64/node" ;;
  *) NODE="$CLE/runtime/mac-x64/node" ;;
esac
chmod +x "$NODE" 2>/dev/null
if [ ! -x "$NODE" ]; then
  echo "[ERREUR] $NODE introuvable : copiez le dossier complet de la clé."
  read -r -p "Entrée pour fermer"
  exit 1
fi
exec "$NODE" "$CLE/app/lanceur.cjs"
