# WEBGIS PEMETAAN RISIKO DEMAM BERDARAH DENGUE (DBD) KOTA BANDAR LAMPUNG
### Kelompok 10 – Sistem Informasi Geografis (SIG)

Aplikasi Sistem Informasi Geografis (SIG) berbasis WebGIS untuk pemetaan persebaran kasus Demam Berdarah Dengue (DBD), analisis faktor lingkungan, serta visualisasi tingkat risiko DBD di 20 kecamatan Kota Bandar Lampung. Project ini mengintegrasikan pengolahan data spasial menggunakan QGIS dengan aplikasi WebGIS berbasis Leaflet, Node.js, Express, dan PostgreSQL.

> **Link Hosting:** (https://sig-pemetaan-persebaran-dbd.vercel.app/).

---

## 1. Latar Belakang dan Tujuan

Demam Berdarah Dengue (DBD) merupakan salah satu permasalahan kesehatan masyarakat yang perlu diperhatikan, termasuk di Kota Bandar Lampung. Persebaran kasus DBD dapat berkaitan dengan kondisi wilayah, kepadatan penduduk, curah hujan, serta kondisi lingkungan dan ketersediaan fasilitas kesehatan.

Project ini dibuat untuk membantu menyajikan informasi persebaran DBD secara geografis melalui peta digital. Pengolahan dilakukan dengan memanfaatkan data administrasi kecamatan, data kasus DBD, kepadatan penduduk, curah hujan, fasilitas kesehatan, serta titik sampah dan sanitasi.

Tujuan project:
1. Memetakan persebaran kasus DBD pada 20 kecamatan Kota Bandar Lampung.
2. Menampilkan informasi kepadatan penduduk dan curah hujan.
3. Memetakan lokasi fasilitas kesehatan, titik sampah/sanitasi, dan TPA.
4. Melakukan analisis spasial berupa buffer, jarak, dan cakupan wilayah.
5. Menghasilkan klasifikasi tingkat risiko DBD berdasarkan beberapa indikator.
6. Menyediakan WebGIS interaktif untuk menampilkan dan mengelola data secara dinamis.

---

## 2. Data yang Digunakan

### A. Wilayah dan Unit Analisis

- Wilayah penelitian: Kota Bandar Lampung.
- Unit analisis: 20 kecamatan.
- Data batas administrasi berasal dari pengolahan data spasial batas kecamatan.
- File batas wilayah: `data_raw/BandarLampung.shp`.

### B. Data Pendukung

| No. | Jenis Data | Jumlah/Periode |
|---|---|---|
| 1 | Batas administrasi kecamatan | 20 kecamatan |
| 2 | Fasilitas kesehatan/rumah sakit | 24 titik |
| 3 | Titik sampah dan sanitasi | 36 titik |
| 4 | Tempat Pembuangan Akhir (TPA) | 1 titik |
| 5 | Kasus DBD | 2019–2023 |
| 6 | Kepadatan dan jumlah penduduk | 2019–2023 |
| 7 | Curah hujan | 2019–2023 |

### C. Sumber Data

Data yang digunakan dalam project berasal dari beberapa sumber, yaitu:

1. Badan Informasi Geospasial (BIG), untuk data batas administrasi dan data fasilitas pendukung.
2. Badan Pusat Statistik (BPS) Kota Bandar Lampung, untuk data kependudukan.
3. Dinas Kesehatan Kota Bandar Lampung dan data statistik yang digunakan dalam pengolahan kasus DBD.
4. BMKG, sebagai sumber data curah hujan.
5. Digitasi dan pengolahan mandiri Kelompok 10 untuk melengkapi data titik sampah dan sanitasi.

**Periode data utama yang digunakan adalah 2019–2023.**

---

## 3. Sistem Koordinat (CRS)

Project menggunakan dua sistem koordinat sesuai kebutuhan pengolahan dan penyajian data.

| Penggunaan | Sistem Koordinat |
|---|---|
| Pengolahan dan kartografi QGIS | EPSG:32748 – WGS 84 / UTM Zone 48S |
| Data GeoJSON dan WebGIS | EPSG:4326 – WGS 84 |

EPSG:32748 digunakan dalam pengolahan spasial berbasis satuan meter, seperti perhitungan jarak dan buffer. Sementara itu, EPSG:4326 digunakan untuk penyimpanan dan penyajian data geografis pada WebGIS.

---

## 4. Analisis dan Pengolahan Data SIG

Pengolahan data dilakukan menggunakan QGIS dengan beberapa tahapan analisis spasial.

### A. Pengolahan Data Wilayah

- Pengolahan batas administrasi kecamatan.
- Penggabungan geometri wilayah menggunakan proses Dissolve.
- Penyesuaian sistem koordinat.
- Pengolahan atribut wilayah dan data pendukung.

### B. Analisis Buffer

Analisis buffer dilakukan untuk melihat cakupan jarak dari beberapa objek geografis, yaitu:

- Buffer titik sampah dan sanitasi sebesar 500 meter.
- Buffer fasilitas kesehatan sebesar 1 kilometer.
- Buffer TPA sebesar 3 kilometer.

Hasil buffer digunakan untuk membantu menganalisis keterjangkauan dan cakupan wilayah berdasarkan lokasi fasilitas serta titik lingkungan.

### C. Analisis Risiko DBD

Penilaian risiko menggunakan empat komponen utama:

| Indikator | Bobot |
|---|---:|
| Kasus DBD | 35% |
| Kepadatan penduduk | 25% |
| Curah hujan | 15% |
| Faktor sampah dan fasilitas kesehatan | 25% |

Komponen sampah dan fasilitas kesehatan dihitung menggunakan pembobotan:

- Skor sampah dan sanitasi: 60%.
- Skor akses fasilitas kesehatan: 40%.

Hasil perhitungan menghasilkan skor risiko komposit yang dikelompokkan menjadi empat kelas:

1. Rendah.
2. Sedang.
3. Tinggi.
4. Sangat Tinggi.

Penghitungan dan pengelompokan tersebut diterapkan pada data analisis kecamatan dan digunakan dalam penyajian peta risiko.

---

## 5. Hasil Pemetaan P1–P5

Project menghasilkan lima jenis peta yang disusun berdasarkan tujuan analisis.

### P1 – Peta Lokasi Studi

Menampilkan wilayah administrasi Kota Bandar Lampung, batas kecamatan, lokasi fasilitas kesehatan, dan lokasi TPA.

### P2 – Peta Tematik Kualitatif

Menampilkan persebaran objek berdasarkan kategori, seperti fasilitas kesehatan, titik sampah/sanitasi, dan TPA.

### P3 – Peta Tematik Kuantitatif

Menampilkan informasi kepadatan penduduk dan jumlah kasus DBD melalui simbolisasi peta tematik.

### P4 – Peta Hasil Analisis Risiko

Menampilkan klasifikasi tingkat risiko DBD berdasarkan hasil perhitungan skor komposit serta overlay buffer titik sampah dan sanitasi.

### P5 – Peta Dinamis Runtun Waktu

Menampilkan perkembangan indikator DBD berdasarkan data periode 2019–2023. Pada aplikasi WebGIS, P5 dilengkapi dengan pengaturan periode, visualisasi grafik, dan indikator Incidence Rate.

### Preview Hasil Peta QGIS

| P1 — Lokasi Studi | P2 — Tematik Kualitatif |
|---|---|
| ![P1 Lokasi Studi](qgis/exports/P1_Lokasi_Studi.png) | ![P2 Tematik Kualitatif](qgis/exports/P2_Tematik_Kualitatif.png) |

| P3 — Tematik Kuantitatif | P4 — Hasil Analisis & Buffer |
|---|---|
| ![P3 Tematik Kuantitatif](qgis/exports/P3_Tematik_Kuantitatif.png) | ![P4 Hasil Analisis Risiko](qgis/exports/P4_Hasil_Analisis_Risiko.png) |

| P5 — Cuplikan Dinamis Incidence Rate (2023) |
|---|
| ![P5 Dinamis IR 2023](qgis/exports/P5_Dinamis_IR_2023.png) |

Hasil peta diekspor dalam format PNG dengan resolusi 300 DPI dan PDF.

---

## 6. Fitur Aplikasi WebGIS

Aplikasi WebGIS dikembangkan untuk menampilkan data spasial dan menyediakan interaksi dengan pengguna.

### A. Visualisasi Peta Interaktif

- Menampilkan batas administrasi kecamatan.
- Menampilkan lokasi fasilitas kesehatan.
- Menampilkan titik sampah dan sanitasi.
- Menampilkan lokasi TPA.
- Menampilkan lima mode peta P1–P5.
- Menampilkan informasi wilayah melalui interaksi pada peta.

### B. Visualisasi Data dan Grafik

- Menampilkan informasi kasus DBD.
- Menampilkan kepadatan penduduk.
- Menampilkan curah hujan.
- Menampilkan grafik perkembangan data berdasarkan periode.
- Menampilkan indikator Incidence Rate per 100.000 penduduk.

### C. Fitur Query Spasial

Aplikasi menyediakan pencarian fasilitas berdasarkan lokasi yang dipilih pada peta, meliputi:

- Pencarian fasilitas kesehatan terdekat.
- Pencarian titik sampah/sanitasi terdekat.
- Perhitungan jarak ke TPA.
- Pencarian objek dalam radius tertentu.

Query spasial tersedia melalui endpoint `GET /api/spatial/radius` dan menggunakan perhitungan jarak Haversine.

### D. Analisis Buffer Dinamis

Fitur buffer digunakan untuk menghitung cakupan wilayah berdasarkan titik fasilitas kesehatan maupun titik sampah dan sanitasi.

Perhitungan spasial menggunakan library Turf.js, termasuk proses buffer, penggabungan geometri, intersection, dan identifikasi titik dalam wilayah kecamatan.

### E. Pengelolaan Data (CRUD)

Aplikasi menyediakan pengelolaan data yang terhubung dengan PostgreSQL, meliputi:

- Menambah, mengubah, dan menghapus data titik sampah/sanitasi.
- Menambah, mengubah, dan menghapus data fasilitas kesehatan.
- Menambahkan periode data.
- Mengubah data kasus DBD, penduduk, kepadatan, dan curah hujan.
- Menghapus periode data simulasi.
- Melakukan reset data simulasi.

Perubahan data tertentu akan diikuti dengan proses perhitungan ulang indikator dan skor risiko.

---

## 7. Teknologi yang Digunakan

| Teknologi | Kegunaan |
|---|---|
| QGIS | Pengolahan dan analisis data spasial |
| PostgreSQL | Penyimpanan dan pengelolaan database |
| Node.js | Lingkungan backend |
| Express.js | Pembuatan REST API |
| Leaflet.js | Visualisasi peta interaktif |
| Turf.js | Analisis geometri dan spasial |
| Chart.js | Visualisasi grafik |
| HTML | Struktur halaman website |
| CSS | Pengaturan tampilan antarmuka |
| JavaScript | Logika dan interaksi aplikasi |

---

## 8. Struktur Folder Project

```text
K-10 SIG/
│
├── api/
│   ├── db.js
│   ├── index.js
│   └── spatial.js
│
├── database/
│   ├── build_sql.js
│   └── schema_and_data.sql
│
├── data_raw/
│   ├── BandarLampung.shp
│   ├── BandarLampung.dbf
│   ├── BandarLampung.shx
│   ├── BandarLampung.prj
│   ├── Data_DBD_Bandar_Lampung_2019_2023_QGIS_3.csv
│   ├── Data_Kepadatan_Penduduk_Bandar_Lampung_2019_2023_QGIS_4.csv
│   ├── Data_Curah_Hujan_Bandar_Lampung_2019_2023_QGIS.csv
│   ├── geojson/
│   ├── SIG UAS.qgz
│   └── SIG_UAS_BandarLampung.gpkg
│
├── geojson/
│   ├── buffer_faskes_1km.geojson
│   ├── buffer_tpa_3km.geojson
│   ├── buffer_tps_500m.geojson
│   ├── centroid_dbd.geojson
│   ├── faskes_rs.geojson
│   ├── hasil_analisis_dbd.csv
│   ├── kecamatan_dbd_lengkap.geojson
│   ├── titik_sampah_sanitasi.geojson
│   └── tpa_sampah.geojson
│
├── public/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   └── app.js
│   └── index.html
│
├── qgis/
│   ├── exports/
│   │   ├── P1_Lokasi_Studi.png
│   │   ├── P2_Tematik_Kualitatif.png
│   │   ├── P3_Tematik_Kuantitatif.png
│   │   ├── P4_Hasil_Analisis_Risiko.png
│   │   ├── P5_Dinamis_IR_2023.png
│   │   └── File PDF hasil ekspor P1–P5
│   │
│   ├── scripts/
│   │   └── build_qgis_project.py
│   ├── SIG UAS.qgz
│   ├── SIG_UAS_BandarLampung.gpkg
│   └── north_arrow_clean.svg
│
├── .vscode/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── README.md
├── server.js
├── start_webgis.bat
└── vercel.json
```

**Keterangan:**
- `data_raw/` berisi data mentah hasil pengumpulan dan pengolahan awal.
- `geojson/` berisi data geografis hasil pengolahan yang digunakan aplikasi.
- `qgis/` berisi project QGIS, script pengolahan, serta hasil ekspor peta.
- `public/` berisi file antarmuka WebGIS.
- `api/` berisi backend dan endpoint aplikasi.
- `database/` berisi struktur dan data awal database.

---

## 9. Instalasi dan Menjalankan Aplikasi

### A. Persiapan

Pastikan perangkat sudah memiliki:

- Node.js versi 18 atau lebih baru.
- PostgreSQL.
- pgAdmin atau alat pengelola PostgreSQL lainnya.
- Visual Studio Code.

### B. Membuat Database

1. Jalankan PostgreSQL.
2. Buat database baru dengan nama `sig_dbd_bandarlampung`.
3. Buka pgAdmin atau SQL Editor.
4. Jalankan isi file:

```text
database/schema_and_data.sql
```

5. Pastikan tabel dan data awal berhasil dimasukkan.

Database project menggunakan enam tabel utama:

- `kecamatan`
- `dbd_runtun_waktu`
- `faskes_rs`
- `titik_sampah_sanitasi`
- `tpa_sampah`
- `layer_pendukung`

### C. Mengatur Environment

Salin file `.env.example` menjadi `.env`, kemudian sesuaikan konfigurasi database:

```env
PORT=3000
DATABASE_URL=postgresql://postgres:password@localhost:5432/sig_dbd_bandarlampung
PG_SSL=false
```

Sesuaikan username, password, host, dan nama database dengan konfigurasi PostgreSQL masing-masing.

**Catatan:** File `.env` berisi konfigurasi pribadi dan tidak boleh diunggah ke repository publik. Gunakan `.env.example` sebagai contoh konfigurasi.

### D. Instalasi Dependensi

Buka terminal pada folder utama project, kemudian jalankan:

```bash
npm install
```

### E. Menjalankan Aplikasi

Jalankan:

```bash
npm start
```

Atau gunakan file:

```text
start_webgis.bat
```

Setelah server berjalan, buka browser dan akses:

```text
http://localhost:3000
```

---

## 10. Endpoint API

Berikut endpoint yang tersedia berdasarkan implementasi backend project.

| Method | Endpoint | Kegunaan |
|---|---|---|
| GET | `/api/health` | Memeriksa status API |
| GET | `/api/bootstrap` | Mengambil data awal WebGIS |
| GET | `/api/spatial/radius` | Query jarak dan radius fasilitas |
| POST | `/api/spatial/buffer` | Analisis buffer dinamis |
| POST | `/api/titik-sampah` | Menambahkan titik sampah/sanitasi |
| PUT | `/api/titik-sampah/:id` | Mengubah titik sampah/sanitasi |
| DELETE | `/api/titik-sampah/:id` | Menghapus titik sampah/sanitasi |
| POST | `/api/faskes` | Menambahkan fasilitas kesehatan |
| PUT | `/api/faskes/:id` | Mengubah fasilitas kesehatan |
| DELETE | `/api/faskes/:id` | Menghapus fasilitas kesehatan |
| POST | `/api/periode` | Menambahkan periode data |
| PUT | `/api/periode/:periode/:kode_kec` | Mengubah data periode kecamatan |
| DELETE | `/api/periode/:periode` | Menghapus periode |
| POST | `/api/simulasi/reset` | Mengatur ulang data simulasi |

---

## 11. Integrasi MCP SIG (`mcp-sig/`)

Project ini dilengkapi **MCP Server SIG** (`mcp-sig/server.js`) berbasis `@modelcontextprotocol/sdk` (transport `stdio`) yang terhubung langsung ke database PostgreSQL dan modul spasial `api/spatial.js`.

1. **Instalasi dependensi MCP SIG:**
   ```bash
   cd mcp-sig
   npm install
   ```
2. **Menjalankan MCP Server:**
   ```bash
   npm run mcp
   ```
3. **Tools MCP yang tersedia:**
   - `get_status_sig` — memeriksa koneksi PostgreSQL dan ringkasan jumlah fitur.
   - `get_risiko_kecamatan` — mengambil skor & kelas risiko DBD per kecamatan.
   - `get_tren_dbd` — mengambil data runtun waktu kasus DBD & Incidence Rate.
   - `query_radius_spasial` — query SQL `hitung_jarak_meter` & Point-in-Polygon.
   - `hitung_buffer_zonasi` — menghitung union buffer Turf.js (TPS / Faskes) & cakupan kecamatan.
   - `tambah_titik_sig` — menambah titik TPS/Faskes ke PostgreSQL dengan deteksi kecamatan & hitung ulang skor otomatis.
   - `reset_simulasi_sig` — mereset data simulasi uji (`is_simulasi = TRUE`) ke baseline 2019–2023.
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

---

## 12. Anggota Kelompok

**Kelompok 10 – Sistem Informasi Geografis**

| No. | Nama | NPM | Tanggung Jawab |
|---|---|---|---|
| 1 | Chayyarra Igda P | 2417051063 | Data Spasial dan QGIS |
| 2 | Karina Aini | 2417051063 | Backend dan Database |
| 3 | Yulia Nuritnasari | 2457051008 | Frontend WebGIS |

---

## 13. Penutup

Project WebGIS Pemetaan Risiko DBD Kota Bandar Lampung merupakan penerapan Sistem Informasi Geografis untuk mengintegrasikan data kesehatan, kependudukan, curah hujan, dan kondisi lingkungan ke dalam bentuk informasi geografis.

Melalui pengolahan data menggunakan QGIS dan pengembangan aplikasi WebGIS, informasi persebaran kasus DBD dapat ditampilkan secara lebih terstruktur dan interaktif. Hasil pemetaan dan analisis diharapkan dapat membantu pengguna memahami kondisi persebaran DBD serta faktor-faktor yang berkaitan dengan tingkat risiko pada setiap kecamatan.

---

**Kelompok 10 – Project Akhir Sistem Informasi Geografis (SIG)**  
**Kota Bandar Lampung**
