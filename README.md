# WebGIS Risiko DBD Kota Bandar Lampung (2019–2023+) — Kelompok 10 SIG

Aplikasi **Sistem Informasi Geografis (SIG) & Full-Stack WebGIS** untuk pemetaan, analisis spasial, dan pemantauan dinamis risiko Demam Berdarah Dengue (DBD) pada **20 Kecamatan di Kota Bandar Lampung**.

> **Link Hosting Publik:** https://sig-pemetaan-persebaran-dbd.vercel.app/

---

## 1. Tema & Masalah yang Diselesaikan

Kota Bandar Lampung merupakan wilayah endemis DBD dengan variasi kepadatan penduduk, sebaran fasilitas kesehatan (Rumah Sakit), serta titik timbulan sampah/sanitasi yang tidak merata antar kecamatan. Proyek ini mengintegrasikan data terbuka multi-sumber dan layer digitasi mandiri ke dalam proyek QGIS (`qgis/SIG UAS.qgz`) dan aplikasi WebGIS berbasis PostgreSQL + Leaflet untuk:
1. Memetakan lokasi studi, sebaran fasilitas kesehatan & sanitasi, kepadatan penduduk, serta kasus DBD mengikuti kaidah simbolisasi **Kraak 7.1**.
2. Menghitung **Skor Risiko DBD Komposit** per kecamatan menggunakan pembobotan spasial:
   - **Kasus DBD (35%)**
   - **Kepadatan Penduduk (25%)**
   - **Curah Hujan Tahunan (15%)**
   - **Lingkungan Sampah & Akses Faskes (25%)** — terdiri dari `60%` skor sanitasi/jarak TPA Bakung + `40%` skor kerentanan akses RS.
3. Menyediakan **WebGIS Dinamis (P5)** dengan *Time Slider* runtun waktu 5+ periode berurutan (`2019–2023`) yang mendukung penambahan periode baru secara langsung (*live demo*) dan tersimpan permanen di PostgreSQL.

---

## 2. Sumber Data, Unit Analisis & Sistem Koordinat (CRS)

- **Unit Analisis:** 20 Kecamatan di Kota Bandar Lampung (`BandarLampung.shp` hasil *Dissolve* 21 poligon -> 20 kecamatan).
- **CRS Pengolahan & Kartografi QGIS:** `EPSG:32748` (WGS 84 / UTM Zone 48S) untuk perhitungan luas (`km²`), jarak terdekat, dan buffer metrik.
- **CRS Penyimpanan Database & WebGIS:** `EPSG:4326` (WGS 84) pada seluruh tabel PostgreSQL dan antarmuka Leaflet.
- **Sumber Data:**
  1. **RBI BIG 1:50.000** (`https://tanahair.indonesia.go.id`): Batas Administrasi Kecamatan, 24 Fasilitas Kesehatan / Rumah Sakit (`RUMAHSAKIT_PT_50K`), 1 TPA Bakung, serta 30 titik Hub Pasar / UPT Pengelolaan Sampah.
  2. **Dinas Kesehatan Kota Bandar Lampung / BPS** (`https://bandarlampungkota.bps.go.id`): Data Kasus DBD per kecamatan 5 periode berurutan (`2019–2023`).
  3. **BPS Kota Bandar Lampung** (`https://bandarlampungkota.bps.go.id`): Data Kepadatan Penduduk (`jiwa/km²`) dan Jumlah Penduduk per kecamatan (`2019–2023`).
  4. **BMKG** (`https://dataonline.bmkg.go.id`): Data Curah Hujan tahunan Kota Bandar Lampung (`2019–2023`).
  5. **Digitasi Mandiri Kelompok 10:** Titik TPS & Sanitasi Permukiman per kecamatan (`titik_sampah_sanitasi`, total 36 titik gabungan RBI + digitasi mandiri).

---

## 3. Fitur SIG & Query Spasial WebGIS

1. **5 Mode Peta (P1–P5) Sesuai Kaidah Kartografi (Kraak 7.1):**
   - **P1 (Lokasi Studi):** Batas 20 kecamatan, label nama kecamatan, RS, dan TPA Bakung.
   - **P2 (Tematik Kualitatif):** Simbologi nominal kategorikal (*hue* tanpa urutan) untuk RSU, RS Khusus/PMI, TPS Pasar, TPS Permukiman, UPT/DLH, dan TPA Bakung.
   - **P3 (Tematik Kuantitatif):** Koroplet sequential untuk Kepadatan Penduduk (*rasio relatif*) dan Simbol Titik Proporsional untuk Total Kasus DBD (*rasio absolut*).
   - **P4 (Hasil Analisis):** Kelas Zonasi Risiko Komposit (*Rendah, Sedang, Tinggi, Sangat Tinggi*) + overlay **Buffer Zona TPS & Sanitasi (`500 m`)** sebagai fokus utama.
   - **P5 (Dinamis Runtun Waktu):** *Time Slider* interaktif, tombol **Putar Tren**, grafik **Chart.js** per kecamatan/kota, serta indikator **Incidence Rate (per 100.000 jiwa)**.
2. **Query Spasial SQL Haversine (`GET /api/spatial/radius`):**
   - Klik lokasi mana saja di peta untuk menjalankan fungsi PostgreSQL `hitung_jarak_meter(lat1, lon1, lat2, lon2)` mencari TPS terdekat, RS terdekat, jarak ke TPA Bakung, serta seluruh fasilitas dalam radius `1 km / 2 km / 3 km`.
3. **Buffer Dinamis & Point-in-Polygon (`@turf/turf`):**
   - Hitung ulang poligon *union* buffer **Titik TPS & Sanitasi** (`250 m – 1500 m`, fokus utama) maupun **Faskes RS** serta persentase cakupan wilayah tiap kecamatan secara real-time (`POST /api/spatial/buffer`).
   - Deteksi otomatis nama kecamatan (`turf.booleanPointInPolygon`) saat menambah/mengubah titik lewat peta maupun form.
4. **CRUD Lengkap Tersimpan ke PostgreSQL:**
   - Tambah, Edit, Hapus titik TPS/Sanitasi & Faskes RS (otomatis menghitung ulang skor risiko & kelas prioritas kecamatan).
   - Tambah periode baru (misal `2024`), ubah angka kasus/penduduk/hujan per kecamatan, hapus periode uji, serta tombol **Reset Simulasi**.

---

## 4. Preview Peta QGIS (300 DPI)

| P1 — Lokasi Studi | P2 — Tematik Kualitatif |
|---|---|
| ![P1 Lokasi Studi](qgis/exports/P1_Lokasi_Studi.png) | ![P2 Tematik Kualitatif](qgis/exports/P2_Tematik_Kualitatif.png) |

| P3 — Tematik Kuantitatif | P4 — Hasil Analisis & Buffer |
|---|---|
| ![P3 Tematik Kuantitatif](qgis/exports/P3_Tematik_Kuantitatif.png) | ![P4 Hasil Analisis Risiko](qgis/exports/P4_Hasil_Analisis_Risiko.png) |

| P5 — Cuplikan Dinamis Incidence Rate (2023) |
|---|
| ![P5 Dinamis IR 2023](qgis/exports/P5_Dinamis_IR_2023.png) |

---

## 5. Struktur Folder Project

```text
K-10 SIG/
├── api/
│   ├── db.js                  # Koneksi Pool PostgreSQL (Support SSL Cloud & Lokal)
│   ├── index.js               # Express REST API (Bootstrap, Spatial Query, CRUD)
│   └── spatial.js             # Turf.js Point-in-Polygon, Buffer Union, & Recalculate Skor
├── database/
│   ├── build_sql.js           # Generator schema_and_data.sql dari folder geojson/
│   └── schema_and_data.sql    # DDL PostgreSQL + Fungsi hitung_jarak_meter + Seed Data
├── data_raw/                  # Salinan data mentah asli (SHP, CSV, GeoJSONL)
├── geojson/                   # Layer bersih EPSG:4326 & hasil_analisis_dbd.csv
├── mcp-sig/
│   ├── package.json           # Dependensi MCP Server SIG (@modelcontextprotocol/sdk)
│   ├── server.js              # MCP Server SIG (stdio) terhubung PostgreSQL & Turf.js
│   └── mcp.example.json       # Contoh konfigurasi mcpServers untuk AI client
├── public/
│   ├── css/style.css          # Desain Map-First Glassmorphism UI
│   ├── js/app.js              # Logika Leaflet, Time Slider P5, Chart.js, Query & CRUD
│   └── index.html             # Halaman utama WebGIS
├── qgis/
│   ├── exports/               # Output PNG 300 DPI & PDF untuk P1–P5
│   ├── scripts/
│   │   └── build_qgis_project.py  # Skrip PyQGIS Tahap 1 & Tahap 2
│   ├── SIG UAS.qgz            # Proyek QGIS 3.44 lengkap dengan Map Theme & Print Layout
│   └── SIG_UAS_BandarLampung.gpkg # GeoPackage bersih (EPSG:32748)
├── .env.example
├── .gitignore
├── package.json
├── server.js                  # Entry point Node.js lokal / Render
├── start_webgis.bat           # Launcher cepat Windows
└── vercel.json                # Konfigurasi deploy Vercel
```

---

## 6. Cara Instalasi Lokal & Import Database SQL

### A. Menjalankan `schema_and_data.sql` di Supabase / Neon / PostgreSQL Lokal
1. **Via Supabase (Direkomendasikan untuk Deploy Online):**
   - Buat project baru di [Supabase](https://supabase.com).
   - Buka menu **SQL Editor** -> klik **New Query**.
   - Salin seluruh isi file `database/schema_and_data.sql` lalu klik **Run**.
   - Pastikan 6 tabel (`kecamatan`, `dbd_runtun_waktu`, `faskes_rs`, `titik_sampah_sanitasi`, `tpa_sampah`, `layer_pendukung`) dan fungsi `hitung_jarak_meter` berhasil terbuat.
   - Ambil **Connection String (Transaction/Session Pooler)** dari **Project Settings -> Database**.
2. **Via PostgreSQL Lokal (Laragon / pgAdmin):**
   ```bash
   createdb -U postgres sig_dbd_bandarlampung
   psql -U postgres -d sig_dbd_bandarlampung -f database/schema_and_data.sql
   ```

### B. Menjalankan WebGIS di Komputer Lokal (VS Code)
1. Buka folder `K-10 SIG` di VS Code.
2. Salin `.env.example` menjadi `.env`, lalu isi `DATABASE_URL` Anda:
   ```env
   PORT=3000
   DATABASE_URL=postgresql://postgres:password@localhost:5432/sig_dbd_bandarlampung
   PG_SSL=false
   ```
   *(Untuk Supabase/Neon, ubah `PG_SSL=true`)*
3. Instal dependensi & jalankan server:
   ```bash
   npm install
   npm start
   ```
   Atau klik dua kali `start_webgis.bat` di Windows.
4. Buka browser ke `http://localhost:3000`.

---

## 7. Langkah Deploy Online (Vercel + Supabase/Neon)

1. Push folder `K-10 SIG` ke repository GitHub kelompok Anda.
2. Login ke [Vercel](https://vercel.com), klik **Add New Project**, lalu pilih repository tersebut.
3. Pada bagian **Environment Variables**, tambahkan:
   - `DATABASE_URL` = Connection string Supabase/Neon Anda (gunakan port pooler `6543` jika Supabase).
   - `PG_SSL` = `true`
4. Klik **Deploy**. File `vercel.json` otomatis mengarahkan `/api/*` ke `api/index.js` dan file statis ke `public/`.
5. Uji endpoint `/api/health` dan `/api/bootstrap` pada domain Vercel Anda, lalu tempel link publiknya di bagian atas `README.md`.

---

## 8. Integrasi MCP SIG (`mcp-sig/`)

Proyek ini dilengkapi **MCP Server SIG** (`mcp-sig/server.js`) berbasis `@modelcontextprotocol/sdk` (transport `stdio`) yang terhubung langsung ke database PostgreSQL dan modul spasial `api/spatial.js`.

1. **Instalasi dependensi MCP SIG:**
   ```bash
   cd mcp-sig
   npm install
   ```
2. **Menjalankan / menguji MCP Server:**
   ```bash
   npm run mcp
   ```
3. **Tools MCP yang tersedia:**
   - `get_status_sig` — cek koneksi PostgreSQL & ringkasan jumlah fitur.
   - `get_risiko_kecamatan` — ambil skor & kelas risiko DBD per kecamatan.
   - `get_tren_dbd` — ambil data runtun waktu kasus DBD & Incidence Rate (P5).
   - `query_radius_spasial` — query SQL `hitung_jarak_meter` & Point-in-Polygon.
   - `hitung_buffer_zonasi` — hitung union buffer Turf.js (TPS / Faskes) & cakupan kecamatan.
   - `tambah_titik_sig` — tambah titik TPS/Faskes ke PostgreSQL dengan deteksi kecamatan & hitung ulang skor otomatis.
   - `reset_simulasi_sig` — reset data simulasi uji (`is_simulasi = TRUE`) ke baseline 2019–2023.
4. **Contoh konfigurasi AI Client (`mcp-sig/mcp.example.json`):**
   ```json
   {
     "mcpServers": {
       "sig-dbd-bandarlampung": {
         "command": "node",
         "args": ["d:/SEMES 5/K-10 SIG/mcp-sig/server.js"]
       }
     }
   }
   ```
