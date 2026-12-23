@echo off
title Titik Rancang Estimator 2027
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js tidak ditemukan. Pasang Node.js LTS dari https://nodejs.org lalu jalankan lagi berkas ini.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Memasang dependensi untuk pertama kali, mohon tunggu...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Pemasangan dependensi gagal. Periksa koneksi internet, lalu coba lagi.
    pause
    exit /b 1
  )
)

echo Menyalakan server di http://localhost:3100 ...
start "Server Titik Rancang" /min cmd /c "npm run dev -- -p 3100 && pause"
timeout /t 6 /nobreak >nul
start http://localhost:3100
echo Aplikasi dibuka di peramban. Server berjalan di jendela kecil; tutup jendela itu untuk berhenti.
timeout /t 3 /nobreak >nul
