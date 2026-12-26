@echo off
title Vigilum testnet
wsl.exe -d Ubuntu-24.04 -u root -- true <nul >nul 2>&1
if errorlevel 1 (
  echo Ubuntu 24.04 staat nog niet op deze pc. Open PowerShell als administrator en voer uit:
  echo   wsl --install -d Ubuntu-24.04
  echo Herstart daarna de pc, en open dit bestand opnieuw.
) else (
  wsl.exe -d Ubuntu-24.04 -u root --cd "%~dp0." -- bash ./start.sh
)
echo.
pause
