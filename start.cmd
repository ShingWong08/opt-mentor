@echo off
rem Starts OPTMentor and opens it in the default browser. Double-click to run.
title OPTMentor
cd /d "%~dp0"

python -c "import sys; sys.exit(sys.version_info < (3, 10))" 2>nul
if errorlevel 9009 (
    echo Python was not found. Install Python 3.10 or newer from https://www.python.org/downloads/
    echo and tick "Add python.exe to PATH" in the installer.
    pause
    exit /b 1
)
if errorlevel 1 (
    echo OPTMentor needs Python 3.10 or newer. This computer has:
    python --version
    pause
    exit /b 1
)

python server.py --open
if errorlevel 1 pause
