@echo off
chcp 65001 >nul
title Bot BLASWA (jangan ditutup)
cd /d "%~dp0"
where node >nul 2>nul || set "PATH=%~dp0..;%PATH%"
if not exist node_modules (
  echo Memasang komponen pertama kali...
  call npm install --no-fund --no-audit
)
call npm run wa
pause
