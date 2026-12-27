@echo off
title Vigilum testnet
wsl.exe -d Ubuntu-24.04 -u root -- true <nul >nul 2>&1
if errorlevel 1 (
  echo Ubuntu 24.04 is not on this PC yet. Open PowerShell as administrator and run:
  echo   wsl --install -d Ubuntu-24.04
  echo Then restart the PC, and open this file again.
) else (
  wsl.exe -d Ubuntu-24.04 -u root --cd "%~dp0." -- bash ./start.sh
)
echo.
pause
