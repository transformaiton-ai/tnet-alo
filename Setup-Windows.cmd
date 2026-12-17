@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0install.ps1" (
  echo Extract the entire ZIP first, then double-click Setup-Windows.cmd.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo Setup did not finish. See the error above.
  pause
  exit /b 1
)
