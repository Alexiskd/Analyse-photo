@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Maison Bouvet - Analyse Photo v3.0

where node >nul 2>nul
if errorlevel 1 (
    echo [ERREUR] Node.js introuvable. Installez Node.js 20 ou plus recent depuis nodejs.org
    pause
    exit /b 1
)

if not exist node_modules (
    echo Installation des dependances...
    call npm install || goto :error
)
if not exist backend\dist\main.js (
    echo Compilation...
    call npm run build || goto :error
)
if not exist profondeur\dist\index.html (
    echo Compilation...
    call npm run build || goto :error
)
if not exist frontend\dist\index.html (
    echo Compilation...
    call npm run build || goto :error
)

start "" http://localhost:3000
call npm start
pause
exit /b 0

:error
echo [ERREUR] Echec de l'installation ou de la compilation.
pause
exit /b 1
