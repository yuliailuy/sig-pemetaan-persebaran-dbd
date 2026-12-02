/**
 * Generator Schema & Seed SQL PostgreSQL untuk WebGIS Risiko DBD Bandar Lampung
 * Membaca seluruh layer bersih EPSG:4326 dari folder ../geojson/
 * dan menghasilkan database/schema_and_data.sql
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const GEOJSON_DIR = path.join(ROOT_DIR, 'geojson');
const OUT_SQL = path.join(__dirname, 'schema_and_data.sql');

function readGeoJSON(filename) {
  const filePath = path.join(GEOJSON_DIR, filename);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return "'" + String(val).replace(/'/g, "''") + "'";
}

function sqlNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? String(n) : String(fallback);
}

function main() {
  const kecGJ = readGeoJSON('kecamatan_dbd_lengkap.geojson');
  const cenGJ = readGeoJSON('centroid_dbd.geojson');
  const rsGJ = readGeoJSON('faskes_rs.geojson');
  const tpsGJ = readGeoJSON('titik_sampah_sanitasi.geojson');
  const tpaGJ = readGeoJSON('tpa_sampah.geojson');
  const bufTpsGJ = readGeoJSON('buffer_tps_500m.geojson');
  const bufRsGJ = readGeoJSON('buffer_faskes_1km.geojson');
  const bufTpaGJ = readGeoJSON('buffer_tpa_3km.geojson');

  const centroidByNamobj = {};
  for (const feat of cenGJ.features) {
    const code = String(feat.properties.NAMOBJ).trim().toUpperCase();
    const [lng, lat] = feat.geometry.coordinates;
    centroidByNamobj[code] = { lat, lng };
  }

  const kecByNama = {};
  for (const feat of kecGJ.features) {
    const code = String(feat.properties.NAMOBJ).trim().toUpperCase();
    const nama = String(feat.properties.Kecamatan).trim();
    kecByNama[nama.toLowerCase()] = code;
    kecByNama[code.toLowerCase()] = code;
  }

  const lines = [];
  lines.push('-- ============================================================================');
  lines.push('-- DATABASE WEBGIS RISIKO DBD KOTA BANDAR LAMPUNG (2019-2023+)');
  lines.push('-- Kelompok 10 SIG — Project Akhir SIG 2026');
  lines.push('-- CRS Geometri: WGS 84 (EPSG:4326) | Dihasilkan otomatis oleh database/build_sql.js');
  lines.push('-- ============================================================================');
  lines.push('');
  lines.push('DROP TABLE IF EXISTS dbd_runtun_waktu CASCADE;');
  lines.push('DROP TABLE IF EXISTS faskes_rs CASCADE;');
  lines.push('DROP TABLE IF EXISTS titik_sampah_sanitasi CASCADE;');
  lines.push('DROP TABLE IF EXISTS tpa_sampah CASCADE;');
  lines.push('DROP TABLE IF EXISTS layer_pendukung CASCADE;');
  lines.push('DROP TABLE IF EXISTS kecamatan CASCADE;');
  lines.push('');

  lines.push(`CREATE TABLE kecamatan (
  kode_kec TEXT PRIMARY KEY,
  nama_kec TEXT NOT NULL,
  luas_km2 DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  centroid_lng DOUBLE PRECISION NOT NULL,
  geom_geojson JSONB NOT NULL,
  jml_faskes INTEGER NOT NULL DEFAULT 0,
  jarak_rs_km DOUBLE PRECISION NOT NULL DEFAULT 0,
  cakupan_rs_1km_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
  jml_tps_tpa INTEGER NOT NULL DEFAULT 0,
  jarak_tpa_km DOUBLE PRECISION NOT NULL DEFAULT 0,
  cakupan_tps_500m_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
  skor_dbd INTEGER NOT NULL DEFAULT 1,
  skor_padat INTEGER NOT NULL DEFAULT 1,
  skor_hujan INTEGER NOT NULL DEFAULT 2,
  skor_sampah INTEGER NOT NULL DEFAULT 2,
  skor_faskes INTEGER NOT NULL DEFAULT 2,
  skor_p4 DOUBLE PRECISION NOT NULL DEFAULT 2.0,
  skor_risiko DOUBLE PRECISION NOT NULL DEFAULT 2.0,
  kelas_risiko TEXT NOT NULL DEFAULT 'Sedang',
  sumber_data TEXT NOT NULL DEFAULT 'RBI BIG 1:50.000, BPS, Dinas Kesehatan, BMKG',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`);
  lines.push('');

  lines.push(`CREATE TABLE dbd_runtun_waktu (
  id SERIAL PRIMARY KEY,
  kode_kec TEXT NOT NULL REFERENCES kecamatan(kode_kec) ON DELETE CASCADE,
  periode TEXT NOT NULL,
  kasus_dbd INTEGER NOT NULL DEFAULT 0,
  jumlah_penduduk INTEGER NOT NULL DEFAULT 0,
  kepadatan_penduduk DOUBLE PRECISION NOT NULL DEFAULT 0,
  curah_hujan_mm DOUBLE PRECISION NOT NULL DEFAULT 0,
  ir_per_100rb DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_simulasi BOOLEAN NOT NULL DEFAULT FALSE,
  sumber_data TEXT NOT NULL DEFAULT 'Dinas Kesehatan & BPS Kota Bandar Lampung',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kode_kec, periode)
);`);
  lines.push('');

  lines.push(`CREATE TABLE faskes_rs (
  id SERIAL PRIMARY KEY,
  nama TEXT NOT NULL,
  kategori TEXT NOT NULL,
  kode_kec TEXT REFERENCES kecamatan(kode_kec) ON DELETE SET NULL,
  kecamatan TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  sumber TEXT NOT NULL DEFAULT 'RBI BIG 1:50.000',
  is_simulasi BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`);
  lines.push('');

  lines.push(`CREATE TABLE titik_sampah_sanitasi (
  id SERIAL PRIMARY KEY,
  nama TEXT NOT NULL,
  kategori TEXT NOT NULL,
  kode_kec TEXT REFERENCES kecamatan(kode_kec) ON DELETE SET NULL,
  kecamatan TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  sumber TEXT NOT NULL DEFAULT 'Digitasi Mandiri',
  keterangan TEXT,
  is_simulasi BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`);
  lines.push('');

  lines.push(`CREATE TABLE tpa_sampah (
  id SERIAL PRIMARY KEY,
  nama TEXT NOT NULL,
  kategori TEXT NOT NULL,
  kode_kec TEXT REFERENCES kecamatan(kode_kec) ON DELETE SET NULL,
  kecamatan TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  sumber TEXT NOT NULL DEFAULT 'RBI BIG 1:50.000'
);`);
  lines.push('');

  lines.push(`CREATE TABLE layer_pendukung (
  kode_layer TEXT PRIMARY KEY,
  nama_layer TEXT NOT NULL,
  radius_m INTEGER NOT NULL,
  luas_km2 DOUBLE PRECISION NOT NULL,
  geom_geojson JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`);
  lines.push('');

  lines.push(`CREATE INDEX idx_runtun_periode ON dbd_runtun_waktu(periode);
CREATE INDEX idx_runtun_kode ON dbd_runtun_waktu(kode_kec);
CREATE INDEX idx_faskes_kode ON faskes_rs(kode_kec);
CREATE INDEX idx_tps_kode ON titik_sampah_sanitasi(kode_kec);`);
  lines.push('');

  lines.push(`-- Fungsi SQL Haversine untuk Query Jarak Terdekat & Pencarian Radius (meter)
CREATE OR REPLACE FUNCTION hitung_jarak_meter(
  lat1 DOUBLE PRECISION,
  lon1 DOUBLE PRECISION,
  lat2 DOUBLE PRECISION,
  lon2 DOUBLE PRECISION
) RETURNS DOUBLE PRECISION AS $$
DECLARE
  r CONSTANT DOUBLE PRECISION := 6371000.0;
  dlat DOUBLE PRECISION;
  dlon DOUBLE PRECISION;
  a DOUBLE PRECISION;
BEGIN
  dlat := RADIANS(lat2 - lat1);
  dlon := RADIANS(lon2 - lon1);
  a := SIN(dlat / 2) * SIN(dlat / 2)
     + COS(RADIANS(lat1)) * COS(RADIANS(lat2)) * SIN(dlon / 2) * SIN(dlon / 2);
  RETURN 2 * r * ASIN(LEAST(1.0, SQRT(a)));
END;
$$ LANGUAGE plpgsql IMMUTABLE;`);
  lines.push('');

  lines.push('-- 1. SEED DATA KECAMATAN (20 UNIT ANALISIS)');
  for (const feat of kecGJ.features) {
    const p = feat.properties;
    const code = String(p.NAMOBJ).trim().toUpperCase();
    const cen = centroidByNamobj[code] || { lat: -5.42, lng: 105.26 };
    const geomJson = JSON.stringify(feat.geometry);
    lines.push(
      `INSERT INTO kecamatan (kode_kec, nama_kec, luas_km2, centroid_lat, centroid_lng, geom_geojson, jml_faskes, jarak_rs_km, cakupan_rs_1km_pct, jml_tps_tpa, jarak_tpa_km, cakupan_tps_500m_pct, skor_dbd, skor_padat, skor_hujan, skor_sampah, skor_faskes, skor_p4, skor_risiko, kelas_risiko) VALUES (${sqlStr(code)}, ${sqlStr(p.Kecamatan)}, ${sqlNum(p.luas_km2)}, ${sqlNum(cen.lat)}, ${sqlNum(cen.lng)}, ${sqlStr(geomJson)}::jsonb, ${sqlNum(p.jml_faskes)}, ${sqlNum(p.jarak_rs_km)}, ${sqlNum(p.cakupan_rs_1km_pct)}, ${sqlNum(p.jml_tps_tpa)}, ${sqlNum(p.jarak_tpa_km)}, ${sqlNum(p.cakupan_tps_500m_pct)}, ${sqlNum(p.skor_dbd)}, ${sqlNum(p.skor_padat)}, ${sqlNum(p.skor_hujan)}, ${sqlNum(p.skor_sampah)}, ${sqlNum(p.skor_faskes)}, ${sqlNum(p.skor_p4)}, ${sqlNum(p.skor_risiko)}, ${sqlStr(p.kelas_risiko)});`
    );
  }
  lines.push('');

  lines.push('-- 2. SEED DATA RUNTUN WAKTU (5 PERIODE: 2019-2023 x 20 KECAMATAN = 100 BARIS)');
  for (const feat of kecGJ.features) {
    const p = feat.properties;
    const code = String(p.NAMOBJ).trim().toUpperCase();
    for (const yr of [2019, 2020, 2021, 2022, 2023]) {
      const dbd = Number(p[`dbd_${yr}`] || 0);
      const pdd = Number(p[`penduduk_${yr}`] || 0);
      const pad = Number(p[`kepadatan_${yr}`] || 0);
      const ch = Number(p[`ch_${yr}`] || 0);
      const ir = Number(p[`ir_${yr}`] || (pdd > 0 ? ((dbd / pdd) * 100000).toFixed(2) : 0));
      lines.push(
        `INSERT INTO dbd_runtun_waktu (kode_kec, periode, kasus_dbd, jumlah_penduduk, kepadatan_penduduk, curah_hujan_mm, ir_per_100rb, is_simulasi) VALUES (${sqlStr(code)}, ${sqlStr(String(yr))}, ${sqlNum(dbd)}, ${sqlNum(pdd)}, ${sqlNum(pad)}, ${sqlNum(ch)}, ${sqlNum(ir)}, FALSE);`
      );
    }
  }
  lines.push('');

  lines.push('-- 3. SEED DATA FASKES / RUMAH SAKIT (24 TITIK)');
  for (const feat of rsGJ.features) {
    const p = feat.properties;
    const [lng, lat] = feat.geometry.coordinates;
    const kecNama = String(p.kecamatan || '').trim();
    const kodeKec = kecByNama[kecNama.toLowerCase()] || null;
    lines.push(
      `INSERT INTO faskes_rs (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, is_simulasi) VALUES (${sqlStr(p.NAMOBJ)}, ${sqlStr(p.REMARK)}, ${sqlStr(kodeKec)}, ${sqlStr(kecNama)}, ${sqlNum(lat)}, ${sqlNum(lng)}, 'RBI BIG 1:50.000 (RUMAHSAKIT_PT_50K)', FALSE);`
    );
  }
  lines.push('');

  lines.push('-- 4. SEED DATA TITIK SAMPAH / TPS & SANITASI (36 TITIK)');
  for (const feat of tpsGJ.features) {
    const p = feat.properties;
    const [lng, lat] = feat.geometry.coordinates;
    const kecNama = String(p.kecamatan || '').trim();
    const kodeKec = (p.NAMOBJ ? String(p.NAMOBJ).trim().toUpperCase() : null) || kecByNama[kecNama.toLowerCase()] || null;
    lines.push(
      `INSERT INTO titik_sampah_sanitasi (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, keterangan, is_simulasi) VALUES (${sqlStr(p.nama)}, ${sqlStr(p.kategori)}, ${sqlStr(kodeKec)}, ${sqlStr(kecNama)}, ${sqlNum(lat)}, ${sqlNum(lng)}, ${sqlStr(p.sumber)}, ${sqlStr(p.keterangan)}, FALSE);`
    );
  }
  lines.push('');

  lines.push('-- 5. SEED DATA TPA BAKUNG (1 TITIK)');
  for (const feat of tpaGJ.features) {
    const p = feat.properties;
    const [lng, lat] = feat.geometry.coordinates;
    const kecNama = String(p.kecamatan || '').trim();
    const kodeKec = kecByNama[kecNama.toLowerCase()] || null;
    lines.push(
      `INSERT INTO tpa_sampah (nama, kategori, kode_kec, kecamatan, lat, lng, sumber) VALUES (${sqlStr(p.NAMOBJ)}, ${sqlStr(p.REMARK)}, ${sqlStr(kodeKec)}, ${sqlStr(kecNama)}, ${sqlNum(lat)}, ${sqlNum(lng)}, 'RBI BIG 1:50.000');`
    );
  }
  lines.push('');

  lines.push('-- 6. SEED LAYER PENDUKUNG (BUFFER ZONA TPS 500 M [UTAMA], BUFFER TPA 3 KM, BUFFER RS 1 KM)');
  if (bufTpsGJ.features.length > 0) {
    const btps = bufTpsGJ.features[0];
    lines.push(
      `INSERT INTO layer_pendukung (kode_layer, nama_layer, radius_m, luas_km2, geom_geojson) VALUES ('buffer_tps_500m', ${sqlStr(btps.properties.nama)}, ${sqlNum(btps.properties.radius_m)}, ${sqlNum(btps.properties.luas_km2)}, ${sqlStr(JSON.stringify(btps.geometry))}::jsonb);`
    );
  }
  if (bufRsGJ.features.length > 0) {
    const bf = bufRsGJ.features[0];
    lines.push(
      `INSERT INTO layer_pendukung (kode_layer, nama_layer, radius_m, luas_km2, geom_geojson) VALUES ('buffer_faskes_1km', ${sqlStr(bf.properties.nama)}, ${sqlNum(bf.properties.radius_m)}, ${sqlNum(bf.properties.luas_km2)}, ${sqlStr(JSON.stringify(bf.geometry))}::jsonb);`
    );
  }
  if (bufTpaGJ.features.length > 0) {
    const bt = bufTpaGJ.features[0];
    lines.push(
      `INSERT INTO layer_pendukung (kode_layer, nama_layer, radius_m, luas_km2, geom_geojson) VALUES ('buffer_tpa_3km', ${sqlStr(bt.properties.nama)}, ${sqlNum(bt.properties.radius_m)}, ${sqlNum(bt.properties.luas_km2)}, ${sqlStr(JSON.stringify(bt.geometry))}::jsonb);`
    );
  }
  lines.push('');

  fs.writeFileSync(OUT_SQL, lines.join('\n'), 'utf8');
  console.log(`Generated ${OUT_SQL} (${lines.length} lines)`);
}

main();
