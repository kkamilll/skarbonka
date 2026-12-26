@echo off
title Skarbonka - nie zamykaj tego okna, gdy korzystasz z aplikacji
cd /d "%~dp0"
node server/index.js --open
if errorlevel 1 (
  echo.
  echo Nie udalo sie uruchomic. Sprawdz, czy masz Node.js 22.13 lub nowszy: https://nodejs.org
  pause
)
