@echo off
rem Double-click to open IRIS. The first start installs what it needs into this folder, after asking.
setlocal
set "HERE=%~dp0"
if "%HERE:~0,2%"=="\\" (echo IRIS cannot run from a network folder. Copy the IRIS folder to a drive of this PC. Your pictures can stay on the network. & pause & exit /b 1)
cd /d "%~dp0"
if not exist "setup\setup.ps1" (echo Unpack the whole ZIP file first, then start IRIS.cmd from the unpacked folder. & pause & exit /b 1)
set "REV=" & set "HAVE="
set /p REV=<"setup\revision"
if exist "runtime\ready" for /f "usebackq tokens=2" %%r in ("runtime\ready") do set "HAVE=%%r"
if "%HAVE%"=="%REV%" goto start
powershell -NoProfile -ExecutionPolicy Bypass -File "setup\setup.ps1"
if errorlevel 1 (echo. & pause & exit /b 1)
:start
set "PY="
for /d %%d in (runtime\cpython-3.12.*) do if exist "%%~fd\pythonw.exe" set "PY=%%~fd\pythonw.exe"
if not defined PY (echo The IRIS runtime is incomplete. Run setup\repair.cmd. & pause & exit /b 1)
rem Only the packages in .\runtime count, never what other Python programs left on this PC.
set "PYTHONNOUSERSITE=1" & set "PYTHONPATH=" & set "PYTHONHOME="
start "" "%PY%" -s -m iris --open
