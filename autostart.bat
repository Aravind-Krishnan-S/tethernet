@echo off
rem Makes Tethernet start when you sign in to Windows. Runs as you; no administrator needed.
rem Undo with:  autostart.bat remove
cd /d "%~dp0"
if /i "%1"=="remove" (powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove) else (powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-autostart.ps1)
pause
