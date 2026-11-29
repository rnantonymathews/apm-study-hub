@echo off
title APM Study Hub
cd /d "%~dp0"
echo Starting APM Study Hub on http://localhost:4173 ...
start "" "http://localhost:4173"
node hub/server.mjs
pause
