@echo off
title Highway Pulse - Ask program
cd /d "%~dp0"
set PY=
py -3 --version >nul 2>nul && set PY=py -3
if not defined PY python --version >nul 2>nul && set PY=python
if not defined PY goto nopython
%PY% -c "import duckdb" >nul 2>nul
if errorlevel 1 goto install
goto run

:install
echo Installing the DuckDB package, one time only...
%PY% -m pip install --user duckdb
if errorlevel 1 goto nopip
goto run

:run
%PY% ask_server.py
echo.
pause
exit /b 0

:nopython
echo Python was not found on this PC.
echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH", then run this file again.
pause
exit /b 1

:nopip
echo DuckDB could not be installed. Check the internet connection, or ask IT to allow "pip install duckdb".
pause
exit /b 1
