@echo off
title WebGIS Risiko DBD Bandar Lampung - K-10 SIG
cd /d "%~dp0"

if not exist ".env" (
  echo [INFO] File .env belum ditemukan. Menyalin dari .env.example...
  copy ".env.example" ".env" >nul
  echo [PENTING] Silakan isi DATABASE_URL di file .env terlebih dahulu jika belum terhubung.
)

if not exist "node_modules" (
  echo [INFO] Menginstal dependensi Node.js...
  call npm install
)

echo [INFO] Menjalankan server WebGIS di http://localhost:3000 ...
start "" "http://localhost:3000"
node server.js
pause
