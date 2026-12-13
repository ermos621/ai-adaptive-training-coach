@echo off
setlocal
cd /d "%~dp0"

echo.
echo AI Adaptive Training Coach - Apps Script installer
echo ---------------------------------------------------

where pwsh >nul 2>nul
if %errorlevel%==0 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-appsscript.ps1" %*
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-appsscript.ps1" %*
)

set EXITCODE=%errorlevel%
echo.
pause
endlocal & exit /b %EXITCODE%
