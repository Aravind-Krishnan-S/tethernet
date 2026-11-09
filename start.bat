@echo off
rem Starts Tethernet. Double-click this file. Needs Node 22.13+ (https://nodejs.org).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo First run: installing parts Tethernet needs...
  call npm install --omit=dev || (echo Install failed. & pause & exit /b 1)
)
echo Tethernet is starting. Leave this window open; close it to stop.
node --disable-warning=ExperimentalWarning server/index.js
pause
