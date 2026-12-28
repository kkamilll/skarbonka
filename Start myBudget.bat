@echo off
title myBudget - keep this window open while you use the app
cd /d "%~dp0"
node server/index.js --open
if errorlevel 1 (
  echo.
  echo Could not start. Check that you have Node.js 22.13 or newer: https://nodejs.org
  pause
)
