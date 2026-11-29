@echo off
set PM2_HOME=%~dp0.pm2
node "%~dp0node_modules\pm2\bin\pm2" restart mercu-bot
node "%~dp0node_modules\pm2\bin\pm2" save
pause
