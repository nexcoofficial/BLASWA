@echo off
chcp 65001 >nul
title Update bot BLASWA
cd /d "%~dp0"
rem Node.js portable ada di folder atas (node-v26...). Pakai itu kalau belum ada di PATH.
where node >nul 2>nul || for /d %%D in ("%~dp0..\node-v*" "%~dp0..") do if exist "%%~D\node.exe" set "PATH=%%~D;%PATH%"

echo.
echo  UPDATE BOT BLASWA
echo  Data toko, produk, lead, dan login WhatsApp TIDAK dihapus.
echo  Pastikan jendela bot (npm run wa) sudah DITUTUP dulu.
echo.
pause

set "TMPDIR=%TEMP%\blaswa-update"
echo Mengunduh versi terbaru dari GitHub...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop';" ^
  "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;" ^
  "$t='%TMPDIR%'; if(Test-Path $t){Remove-Item $t -Recurse -Force}; New-Item -ItemType Directory $t | Out-Null;" ^
  "Invoke-WebRequest 'https://github.com/nexcoofficial/BLASWA/archive/refs/heads/main.zip' -OutFile \"$t\main.zip\" -UseBasicParsing;" ^
  "Expand-Archive \"$t\main.zip\" $t"
if errorlevel 1 (
  echo.
  echo GAGAL mengunduh. Cek internet lalu coba lagi.
  pause
  exit /b 1
)

echo Memasang file baru...
robocopy "%TMPDIR%\BLASWA-main" "%~dp0." /E /XD data node_modules /XF .env /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo GAGAL menyalin file. Pastikan jendela bot sudah ditutup, lalu coba lagi.
  pause
  exit /b 1
)
rmdir /s /q "%TMPDIR%" 2>nul

echo Memasang komponen (npm install)...
call npm install --no-fund --no-audit
if errorlevel 1 (
  echo GAGAL npm install. Kirim foto layar ini ke Claude.
  pause
  exit /b 1
)

echo.
echo  SELESAI. Bot dinyalakan lagi...
echo.
call npm run wa
pause
