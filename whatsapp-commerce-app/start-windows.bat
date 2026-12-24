@echo off
rem Starts ChatShop with a double click. It runs until this window is closed.
title ChatShop
cd /d "%~dp0"
if not exist package.json goto zip
node -v >nul 2>nul
if errorlevel 1 goto missing
node scripts\check-node.js
if errorlevel 1 goto old
echo.
echo   Starting ChatShop. The first time this takes about a minute.
echo   Leave this window open while you use the app. To stop the app, close it.
echo.
set npm_config_update_notifier=false
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 goto failed
call npm start --silent -- --open
goto end

:zip
echo.
echo   Please unpack the zip file first: right-click it and choose "Extract All".
echo   Then double-click this file again in the new folder.
goto end

:missing
echo.
echo   ChatShop needs Node.js, which is free.
:old
echo   The download page opens now. Install it, then double-click this file again.
start "" https://nodejs.org/en/download
goto end

:failed
echo.
echo   The parts of the app could not be downloaded. Check your internet connection,
echo   then double-click this file again.

:end
echo.
pause
