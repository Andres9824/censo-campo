@echo off
chcp 65001 >nul
title Censo comunitario - Mesa local de revision
cd /d "%~dp0"
echo Iniciando la mesa local de revision del censo...
python servidor_local.py
pause
