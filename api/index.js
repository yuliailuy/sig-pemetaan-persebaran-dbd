require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { getPool } = require('./db');
const {
  findKecamatanContainingPoint,
  computeBufferUnionAndCoverage,
  recalculateAllMetrics,
} = require('./spatial');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

function sendDbError(res, err) {
  const isConfig = err.code === 'NO_DATABASE_URL' || /ECONNREFUSED|ENOTFOUND|password/i.test(err.message);
  return res.status(isConfig ? 503 : 500).json({
    ok: false,
    error: isConfig
      ? 'Database PostgreSQL belum terhubung. Pastikan DATABASE_URL di .env sudah diisi dan schema_and_data.sql telah dijalankan.'
      : err.message,
    code: err.code || 'SERVER_ERROR',
  });
}

app.get('/api/health', async (_req, res) => {
  try {
    const pool = getPool();
    const { rows } = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM kecamatan) AS kecamatan_count,
        (SELECT COUNT(*)::int FROM dbd_runtun_waktu) AS runtun_count,
        (SELECT COUNT(*)::int FROM faskes_rs) AS faskes_count,
        (SELECT COUNT(*)::int FROM titik_sampah_sanitasi) AS tps_count,
        (SELECT COUNT(DISTINCT periode)::int FROM dbd_runtun_waktu) AS periode_count
    `);
    res.json({ ok: true, database: 'connected', crs: 'EPSG:4326', counts: rows[0] });
  } catch (err) {
    sendDbError(res, err);
  }
});

app.get('/api/bootstrap', async (_req, res) => {
  try {
    const pool = getPool();
    const [kecRes, tsRes, rsRes, tpsRes, tpaRes, bufRes] = await Promise.all([
      pool.query(`SELECT * FROM kecamatan ORDER BY nama_kec`),
      pool.query(`SELECT * FROM dbd_runtun_waktu ORDER BY periode ASC, kode_kec ASC`),
      pool.query(`SELECT * FROM faskes_rs ORDER BY id ASC`),
      pool.query(`SELECT * FROM titik_sampah_sanitasi ORDER BY id ASC`),
      pool.query(`SELECT * FROM tpa_sampah ORDER BY id ASC`),
      pool.query(`SELECT * FROM layer_pendukung ORDER BY kode_layer ASC`),
    ]);

    const periods = [...new Set(tsRes.rows.map((r) => r.periode))].sort();
    res.json({
      ok: true,
      metadata: {
        judul: 'Pemetaan Risiko Demam Berdarah Dengue (DBD) Kota Bandar Lampung',
        crs_penyimpanan: 'EPSG:4326 (WGS 84)',
        crs_analisis_qgis: 'EPSG:32748 (WGS 84 / UTM Zone 48S)',
        unit_analisis: 'Kecamatan (20 Kecamatan)',
        bobot_komposit: {
          kasus_dbd: 0.35,
          kepadatan_penduduk: 0.25,
          curah_hujan: 0.15,
          sanitasi_dan_faskes: 0.25,
        },
        sumber_data: [
          'RBI BIG 1:50.000 (Batas Kecamatan, Rumah Sakit, TPA, Hub Pasar)',
          'Dinas Kesehatan Kota Bandar Lampung (Kasus DBD 2019-2023)',
          'BPS Kota Bandar Lampung (Kepadatan & Jumlah Penduduk 2019-2023)',
          'BMKG (Curah Hujan Tahunan 2019-2023)',
          'Digitasi Mandiri Kelompok 10 (Titik TPS & Sanitasi Permukiman)',
        ],
      },
      periods,
      kecamatan: kecRes.rows,
      runtun_waktu: tsRes.rows,
      faskes_rs: rsRes.rows,
      titik_sampah: tpsRes.rows,
      tpa_sampah: tpaRes.rows,
      layer_pendukung: bufRes.rows,
    });
  } catch (err) {
    sendDbError(res, err);
  }
});

// Query Spasial Real-Time SQL Haversine: jarak terdekat & dalam radius (1 / 2 / 3 km)
app.get('/api/spatial/radius', async (req, res) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusM = Math.min(10000, Math.max(100, Number(req.query.radius_m) || 1000));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ ok: false, error: 'Parameter lat dan lng harus berupa angka valid.' });
    }

    const pool = getPool();
    const [kecRes, rsNearRes, tpsNearRes, tpaNearRes] = await Promise.all([
      pool.query(`SELECT kode_kec, nama_kec, geom_geojson, kelas_risiko, skor_risiko FROM kecamatan`),
      pool.query(
        `SELECT id, nama, kategori, kecamatan, lat, lng, sumber,
                ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
         FROM faskes_rs
         ORDER BY jarak_m ASC`,
        [lat, lng]
      ),
      pool.query(
        `SELECT id, nama, kategori, kecamatan, lat, lng, sumber,
                ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
         FROM titik_sampah_sanitasi
         ORDER BY jarak_m ASC`,
        [lat, lng]
      ),
      pool.query(
        `SELECT id, nama, kategori, kecamatan, lat, lng, sumber,
                ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
         FROM tpa_sampah
         ORDER BY jarak_m ASC`,
        [lat, lng]
      ),
    ]);

    const containing = findKecamatanContainingPoint(lat, lng, kecRes.rows);
    const rsAll = rsNearRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));
    const tpsAll = tpsNearRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));
    const tpaAll = tpaNearRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));

    res.json({
      ok: true,
      query: { lat, lng, radius_m: radiusM },
      kecamatan: containing,
      nearest_rs: rsAll[0] || null,
      nearest_tps: tpsAll[0] || null,
      tpa_bakung: tpaAll[0] || null,
      rs_dalam_radius: rsAll.filter((r) => r.jarak_m <= radiusM),
      tps_dalam_radius: tpsAll.filter((r) => r.jarak_m <= radiusM),
      tpa_dalam_radius: tpaAll.filter((r) => r.jarak_m <= radiusM),
    });
  } catch (err) {
    sendDbError(res, err);
  }
});

// Hitung ulang dinamis buffer zonasi via Turf.js (utama: titik TPS, opsional: Faskes RS)
app.post('/api/spatial/buffer', async (req, res) => {
  try {
    const target = req.body?.target === 'faskes' ? 'faskes' : 'tps';
    const defaultRad = target === 'tps' ? 500 : 1000;
    const radiusM = Math.min(5000, Math.max(200, Number(req.body?.radius_m) || defaultRad));
    const pool = getPool();
    const tableName = target === 'faskes' ? 'faskes_rs' : 'titik_sampah_sanitasi';
    const [kecRes, ptRes] = await Promise.all([
      pool.query(`SELECT kode_kec, nama_kec, geom_geojson, cakupan_tps_500m_pct, cakupan_rs_1km_pct FROM kecamatan`),
      pool.query(`SELECT id, nama, lat, lng FROM ${tableName}`),
    ]);
    const result = computeBufferUnionAndCoverage(kecRes.rows, ptRes.rows, radiusM);
    res.json({
      ok: true,
      target,
      radius_m: radiusM,
      luas_km2: result.luasKm2,
      geometry: result.unionGeom,
      coverage_by_kode: result.coverageByKode,
    });
  } catch (err) {
    sendDbError(res, err);
  }
});

// ==================== CRUD TITIK SAMPAH / TPS & SANITASI ====================
app.post('/api/titik-sampah', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const { nama, kategori, lat, lng, keterangan, sumber, is_simulasi = true } = req.body || {};
    if (!nama || !kategori || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
      return res.status(400).json({ ok: false, error: 'Nama, kategori, lat, dan lng wajib diisi.' });
    }
    await client.query('BEGIN');
    const { rows: kecRows } = await client.query(`SELECT kode_kec, nama_kec, geom_geojson FROM kecamatan`);
    const detected = findKecamatanContainingPoint(Number(lat), Number(lng), kecRows);
    const kodeKec = detected ? detected.kode_kec : null;
    const kecNama = detected ? detected.nama_kec : 'Di Luar Batas Kota';

    const { rows } = await client.query(
      `INSERT INTO titik_sampah_sanitasi (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, keterangan, is_simulasi)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        String(nama).trim(),
        String(kategori).trim(),
        kodeKec,
        kecNama,
        Number(lat),
        Number(lng),
        sumber ? String(sumber).trim() : 'Input WebGIS (Digitasi Langsung)',
        keterangan ? String(keterangan).trim() : 'Ditambahkan melalui WebGIS',
        Boolean(is_simulasi),
      ]
    );
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.status(201).json({ ok: true, feature: rows[0], detected_kecamatan: detected });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.put('/api/titik-sampah/:id', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const { nama, kategori, lat, lng, keterangan } = req.body || {};
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'ID tidak valid.' });

    await client.query('BEGIN');
    const existingRes = await client.query(`SELECT * FROM titik_sampah_sanitasi WHERE id = $1`, [id]);
    if (!existingRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Titik sampah tidak ditemukan.' });
    }
    const cur = existingRes.rows[0];
    const nextLat = Number.isFinite(Number(lat)) ? Number(lat) : cur.lat;
    const nextLng = Number.isFinite(Number(lng)) ? Number(lng) : cur.lng;
    const { rows: kecRows } = await client.query(`SELECT kode_kec, nama_kec, geom_geojson FROM kecamatan`);
    const detected = findKecamatanContainingPoint(nextLat, nextLng, kecRows);

    const { rows } = await client.query(
      `UPDATE titik_sampah_sanitasi
       SET nama = $1, kategori = $2, lat = $3, lng = $4, kode_kec = $5, kecamatan = $6, keterangan = $7
       WHERE id = $8 RETURNING *`,
      [
        nama ? String(nama).trim() : cur.nama,
        kategori ? String(kategori).trim() : cur.kategori,
        nextLat,
        nextLng,
        detected ? detected.kode_kec : cur.kode_kec,
        detected ? detected.nama_kec : cur.kecamatan,
        keterangan !== undefined ? String(keterangan).trim() : cur.keterangan,
        id,
      ]
    );
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, feature: rows[0], detected_kecamatan: detected });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.delete('/api/titik-sampah/:id', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'ID tidak valid.' });
    await client.query('BEGIN');
    const del = await client.query(`DELETE FROM titik_sampah_sanitasi WHERE id = $1 RETURNING id`, [id]);
    if (!del.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Titik sampah tidak ditemukan.' });
    }
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, deleted_id: id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

// ==================== CRUD FASKES / RUMAH SAKIT ====================
app.post('/api/faskes', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const { nama, kategori, lat, lng, is_simulasi = true } = req.body || {};
    if (!nama || !kategori || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
      return res.status(400).json({ ok: false, error: 'Nama, kategori, lat, dan lng wajib diisi.' });
    }
    await client.query('BEGIN');
    const { rows: kecRows } = await client.query(`SELECT kode_kec, nama_kec, geom_geojson FROM kecamatan`);
    const detected = findKecamatanContainingPoint(Number(lat), Number(lng), kecRows);
    const { rows } = await client.query(
      `INSERT INTO faskes_rs (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, is_simulasi)
       VALUES ($1, $2, $3, $4, $5, $6, 'Input WebGIS (Faskes Baru)', $7) RETURNING *`,
      [
        String(nama).trim(),
        String(kategori).trim(),
        detected ? detected.kode_kec : null,
        detected ? detected.nama_kec : 'Di Luar Batas Kota',
        Number(lat),
        Number(lng),
        Boolean(is_simulasi),
      ]
    );
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.status(201).json({ ok: true, feature: rows[0], detected_kecamatan: detected });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.put('/api/faskes/:id', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const { nama, kategori, lat, lng } = req.body || {};
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'ID tidak valid.' });
    await client.query('BEGIN');
    const curRes = await client.query(`SELECT * FROM faskes_rs WHERE id = $1`, [id]);
    if (!curRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Faskes tidak ditemukan.' });
    }
    const cur = curRes.rows[0];
    const nextLat = Number.isFinite(Number(lat)) ? Number(lat) : cur.lat;
    const nextLng = Number.isFinite(Number(lng)) ? Number(lng) : cur.lng;
    const { rows: kecRows } = await client.query(`SELECT kode_kec, nama_kec, geom_geojson FROM kecamatan`);
    const detected = findKecamatanContainingPoint(nextLat, nextLng, kecRows);
    const { rows } = await client.query(
      `UPDATE faskes_rs
       SET nama = $1, kategori = $2, lat = $3, lng = $4, kode_kec = $5, kecamatan = $6
       WHERE id = $7 RETURNING *`,
      [
        nama ? String(nama).trim() : cur.nama,
        kategori ? String(kategori).trim() : cur.kategori,
        nextLat,
        nextLng,
        detected ? detected.kode_kec : cur.kode_kec,
        detected ? detected.nama_kec : cur.kecamatan,
        id,
      ]
    );
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, feature: rows[0], detected_kecamatan: detected });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.delete('/api/faskes/:id', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'ID tidak valid.' });
    await client.query('BEGIN');
    const del = await client.query(`DELETE FROM faskes_rs WHERE id = $1 RETURNING id`, [id]);
    if (!del.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Faskes tidak ditemukan.' });
    }
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, deleted_id: id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

// ==================== CRUD DATA RUNTUN WAKTU P5 (DEMO LIVE) ====================
app.post('/api/periode', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const { periode, items, is_simulasi = true, sumber_data } = req.body || {};
    const perStr = String(periode || '').trim();
    if (!/^\d{4}(-\d{2})?(-\d{2})?$/.test(perStr)) {
      return res.status(400).json({
        ok: false,
        error: 'Format periode harus YYYY (misal 2024), YYYY-MM, atau YYYY-MM-DD.',
      });
    }
    if (!Array.isArray(items) || !items.length) {
      return res.status(400).json({ ok: false, error: 'Daftar items per kecamatan tidak boleh kosong.' });
    }

    await client.query('BEGIN');
    const { rows: kecRows } = await client.query(`SELECT kode_kec, luas_km2 FROM kecamatan`);
    const luasMap = Object.fromEntries(kecRows.map((k) => [k.kode_kec, Number(k.luas_km2)]));

    for (const item of items) {
      const code = String(item.kode_kec || '').trim().toUpperCase();
      if (!luasMap[code]) continue;
      const kasus = Math.max(0, Math.round(Number(item.kasus_dbd || 0)));
      const penduduk = Math.max(1, Math.round(Number(item.jumlah_penduduk || 50000)));
      const kepadatan = Number.isFinite(Number(item.kepadatan_penduduk))
        ? Number(item.kepadatan_penduduk)
        : Number((penduduk / luasMap[code]).toFixed(1));
      const curahHujan = Number.isFinite(Number(item.curah_hujan_mm))
        ? Number(item.curah_hujan_mm)
        : 1850.0;
      const ir = Number(((kasus / penduduk) * 100000).toFixed(2));

      await client.query(
        `INSERT INTO dbd_runtun_waktu
           (kode_kec, periode, kasus_dbd, jumlah_penduduk, kepadatan_penduduk, curah_hujan_mm, ir_per_100rb, is_simulasi, sumber_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (kode_kec, periode) DO UPDATE SET
           kasus_dbd = EXCLUDED.kasus_dbd,
           jumlah_penduduk = EXCLUDED.jumlah_penduduk,
           kepadatan_penduduk = EXCLUDED.kepadatan_penduduk,
           curah_hujan_mm = EXCLUDED.curah_hujan_mm,
           ir_per_100rb = EXCLUDED.ir_per_100rb,
           is_simulasi = EXCLUDED.is_simulasi,
           sumber_data = EXCLUDED.sumber_data`,
        [
          code,
          perStr,
          kasus,
          penduduk,
          kepadatan,
          curahHujan,
          ir,
          Boolean(is_simulasi),
          sumber_data ? String(sumber_data) : 'Input Dinamis WebGIS (SIMULASI)',
        ]
      );
    }

    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.status(201).json({ ok: true, periode: perStr, updated_count: items.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.put('/api/periode/:periode/:kode_kec', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const periode = String(req.params.periode).trim();
    const kodeKec = String(req.params.kode_kec).trim().toUpperCase();
    const { kasus_dbd, jumlah_penduduk, kepadatan_penduduk, curah_hujan_mm } = req.body || {};

    await client.query('BEGIN');
    const curRes = await client.query(
      `SELECT r.*, k.luas_km2 FROM dbd_runtun_waktu r
       JOIN kecamatan k ON k.kode_kec = r.kode_kec
       WHERE r.periode = $1 AND r.kode_kec = $2`,
      [periode, kodeKec]
    );
    if (!curRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Data periode kecamatan tidak ditemukan.' });
    }
    const cur = curRes.rows[0];
    const nextKasus = Number.isFinite(Number(kasus_dbd)) ? Math.max(0, Math.round(Number(kasus_dbd))) : cur.kasus_dbd;
    const nextPdd = Number.isFinite(Number(jumlah_penduduk))
      ? Math.max(1, Math.round(Number(jumlah_penduduk)))
      : cur.jumlah_penduduk;
    const nextPad = Number.isFinite(Number(kepadatan_penduduk))
      ? Number(kepadatan_penduduk)
      : Number((nextPdd / Number(cur.luas_km2)).toFixed(1));
    const nextCh = Number.isFinite(Number(curah_hujan_mm)) ? Number(curah_hujan_mm) : cur.curah_hujan_mm;
    const nextIr = Number(((nextKasus / nextPdd) * 100000).toFixed(2));

    const { rows } = await client.query(
      `UPDATE dbd_runtun_waktu
       SET kasus_dbd = $1, jumlah_penduduk = $2, kepadatan_penduduk = $3, curah_hujan_mm = $4, ir_per_100rb = $5
       WHERE periode = $6 AND kode_kec = $7 RETURNING *`,
      [nextKasus, nextPdd, nextPad, nextCh, nextIr, periode, kodeKec]
    );
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, record: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.delete('/api/periode/:periode', async (req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const periode = String(req.params.periode).trim();
    const { rows: countRes } = await client.query(`SELECT COUNT(DISTINCT periode)::int AS cnt FROM dbd_runtun_waktu`);
    if (countRes[0].cnt <= 5) {
      return res.status(400).json({
        ok: false,
        error: 'Minimal harus tersisa 5 periode runtun waktu berurutan sesuai syarat proyek.',
      });
    }
    await client.query('BEGIN');
    const del = await client.query(`DELETE FROM dbd_runtun_waktu WHERE periode = $1 RETURNING id`, [periode]);
    if (!del.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: `Periode ${periode} tidak ditemukan.` });
    }
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({ ok: true, deleted_periode: periode, deleted_rows: del.rows.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.post('/api/simulasi/reset', async (_req, res) => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const d1 = await client.query(`DELETE FROM titik_sampah_sanitasi WHERE is_simulasi = TRUE`);
    const d2 = await client.query(`DELETE FROM faskes_rs WHERE is_simulasi = TRUE`);
    const d3 = await client.query(`DELETE FROM dbd_runtun_waktu WHERE is_simulasi = TRUE`);
    await recalculateAllMetrics(client);
    await client.query('COMMIT');
    res.json({
      ok: true,
      removed: {
        titik_sampah: d1.rowCount,
        faskes_rs: d2.rowCount,
        periode_rows: d3.rowCount,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    sendDbError(res, err);
  } finally {
    client.release();
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'Endpoint API tidak ditemukan.' });
});

module.exports = app;
