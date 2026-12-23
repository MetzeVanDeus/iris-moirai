@echo off
rem Reinstalls IRIS's own Python and libraries. Your data folder is not touched.
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "setup\setup.ps1" -Repair
echo. & pause
