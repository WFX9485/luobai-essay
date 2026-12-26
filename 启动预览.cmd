@echo off
chcp 936 >nul
cd /d "%~dp0"
echo Starting local preview (Cloudflare Workers + D1)...
echo.
echo Local: http://localhost:3000
echo Close this window to stop the server.
echo.
start "" http://localhost:3000
call npm run dev
pause
