@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js o'rnatilmagan. nodejs.org dan LTS ni o'rnating. & pause & exit /b 1)
if not exist ".env" (echo .env fayli yo'q. .env.example dan nusxa oling va to'ldiring. & pause & exit /b 1)
:loop
node bot.js
echo Bot to'xtadi. 5 soniyadan keyin qayta ishga tushadi...
timeout /t 5 >nul
goto loop
