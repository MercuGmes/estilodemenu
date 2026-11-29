@echo off
set PM2_HOME=%~dp0.pm2
echo Mostrando logs de Mercu Bot (Ctrl+C para salir)...
node "%~dp0node_modules\pm2\bin\pm2" logs mercu-bot
