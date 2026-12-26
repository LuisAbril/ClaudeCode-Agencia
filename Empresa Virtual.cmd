@echo off
title Empresa Virtual
cd /d "%~dp0"
rem Si ya esta abierta, solo hay que mostrar la pagina.
curl -s -o nul --max-time 2 http://127.0.0.1:4810/ && (start "" http://127.0.0.1:4810 & exit /b)
echo Abriendo tu empresa. Deja esta ventana abierta mientras la uses.
node src/servidor/abrir.mjs
pause
