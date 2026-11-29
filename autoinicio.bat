@echo off
rem Lo ejecuta la tarea programada "Mercu Bot" al iniciar sesion en Windows.
rem Espera unos segundos a que haya red y arranca el bot con PM2.
cd /d "%~dp0"
set PM2_HOME=%~dp0.pm2
ping -n 21 127.0.0.1 >nul
node "%~dp0node_modules\pm2\bin\pm2" start ecosystem.config.cjs
node "%~dp0node_modules\pm2\bin\pm2" save
