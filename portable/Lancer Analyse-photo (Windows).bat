@echo off
chcp 65001 >nul
rem Analyse Photo clé plate — version portable (Windows) : aucune installation, rien en ligne.
cd /d "%~dp0"
if not exist "runtime\win-x64\node.exe" (
  echo [ERREUR] runtime\win-x64\node.exe introuvable : copiez le dossier complet de la cle.
  pause
  exit /b 1
)
start "Analyse Photo cle plate" /min "runtime\win-x64\node.exe" "app\lanceur.cjs"
