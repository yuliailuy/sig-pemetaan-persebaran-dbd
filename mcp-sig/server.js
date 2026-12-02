const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');

const { getPool } = require('../api/db');
const {
  findKecamatanContainingPoint,
  computeBufferUnionAndCoverage,
  recalculateAllMetrics,
} = require('../api/spatial');

const PROJECT_METADATA = {
  nama_proyek: 'WebGIS & MCP SIG Risiko DBD Kota Bandar Lampung (Kelompok 10 SIG)',
  crs_penyimpanan: 'EPSG:4326 (WGS 84)',
  crs_analisis_qgis: 'EPSG:32748 (WGS 84 / UTM Zone 48S)',
  unit_analisis: '20 Kecamatan di Kota Bandar Lampung',
  bobot_komposit: {
    kasus_dbd: 0.35,
    kepadatan_penduduk: 0.25,
    curah_hujan: 0.15,
    sanitasi_dan_faskes: 0.25,
  },
  ambang_kelas_risiko: {
    Rendah: '< 2.00',
    Sedang: '2.00 - 2.39',
    Tinggi: '2.40 - 2.74',
    'Sangat Tinggi': '>= 2.75',
  },
};

function okResult(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

function errResult(err) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            ok: false,
            error: err?.message || String(err),
            code: err?.code || 'MCP_SIG_ERROR',
          },
          null,
          2
        ),
      },
    ],
  };
}

async function withTransaction(fn) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const server = new McpServer({
  name: 'k10-sig-dbd-bandarlampung',
  version: '1.0.0',
});

// ==================== MCP RESOURCES ====================
server.resource(
  'metadata-sig',
  'sig://metadata',
  {
    description: 'Metadata sistem koordinat, bobot komposit risiko DBD, dan ambang klasifikasi.',
    mimeType: 'application/json',
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(PROJECT_METADATA, null, 2),
      },
    ],
  })
);

server.resource(
  'ringkasan-kecamatan',
  'sig://kecamatan/ringkasan',
  {
    description: 'Ringkasan skor risiko DBD komposit untuk 20 kecamatan dari PostgreSQL.',
    mimeType: 'application/json',
  },
  async (uri) => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT kode_kec, nama_kec, luas_km2, jml_faskes, jarak_rs_km, cakupan_rs_1km_pct,
              jml_tps_tpa, jarak_tpa_km, cakupan_tps_500m_pct, skor_risiko, kelas_risiko
       FROM kecamatan
       ORDER BY skor_risiko DESC, nama_kec ASC`
    );
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(rows, null, 2),
        },
      ],
    };
  }
);

// ==================== MCP TOOLS ====================
server.tool(
  'get_status_sig',
  'Cek koneksi database PostgreSQL SIG DBD dan ringkasan jumlah data spasial aktif.',
  {},
  async () => {
    try {
      const pool = getPool();
      const { rows } = await pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM kecamatan) AS kecamatan_count,
          (SELECT COUNT(*)::int FROM dbd_runtun_waktu) AS runtun_count,
          (SELECT COUNT(*)::int FROM faskes_rs) AS faskes_count,
          (SELECT COUNT(*)::int FROM titik_sampah_sanitasi) AS tps_count,
          (SELECT COUNT(*)::int FROM tpa_sampah) AS tpa_count,
          (SELECT ARRAY_AGG(DISTINCT periode ORDER BY periode) FROM dbd_runtun_waktu) AS periods
      `);
      return okResult({
        ok: true,
        database: 'connected',
        crs: 'EPSG:4326',
        summary: rows[0],
      });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'get_risiko_kecamatan',
  'Ambil data zonasi risiko DBD komposit per kecamatan (bisa difilter berdasarkan kelas risiko atau nama kecamatan).',
  {
    kelas_risiko: z
      .enum(['Rendah', 'Sedang', 'Tinggi', 'Sangat Tinggi'])
      .optional()
      .describe('Filter berdasarkan kelas risiko P4'),
    nama_kec: z
      .string()
      .optional()
      .describe('Filter nama kecamatan (pencarian sebagian, tidak peka huruf besar/kecil)'),
  },
  async ({ kelas_risiko, nama_kec }) => {
    try {
      const pool = getPool();
      const conditions = [];
      const params = [];

      if (kelas_risiko) {
        params.push(kelas_risiko);
        conditions.push(`kelas_risiko = $${params.length}`);
      }
      if (nama_kec && nama_kec.trim()) {
        params.push(`%${nama_kec.trim()}%`);
        conditions.push(`nama_kec ILIKE $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await pool.query(
        `SELECT kode_kec, nama_kec, luas_km2, centroid_lat, centroid_lng,
                jml_faskes, jarak_rs_km, cakupan_rs_1km_pct,
                jml_tps_tpa, jarak_tpa_km, cakupan_tps_500m_pct,
                skor_dbd, skor_padat, skor_hujan, skor_sampah, skor_faskes, skor_p4,
                skor_risiko, kelas_risiko
         FROM kecamatan
         ${whereSql}
         ORDER BY skor_risiko DESC, nama_kec ASC`,
        params
      );
      return okResult({ ok: true, count: rows.length, kecamatan: rows });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'get_tren_dbd',
  'Ambil data runtun waktu kasus DBD, kepadatan penduduk, curah hujan, dan Incidence Rate (P5).',
  {
    periode: z.string().optional().describe('Periode tahun, misal "2023"'),
    nama_kec: z.string().optional().describe('Filter nama kecamatan (opsional)'),
  },
  async ({ periode, nama_kec }) => {
    try {
      const pool = getPool();
      const conditions = [];
      const params = [];

      if (periode && periode.trim()) {
        params.push(periode.trim());
        conditions.push(`r.periode = $${params.length}`);
      }
      if (nama_kec && nama_kec.trim()) {
        params.push(`%${nama_kec.trim()}%`);
        conditions.push(`k.nama_kec ILIKE $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await pool.query(
        `SELECT r.periode, r.kode_kec, k.nama_kec, r.kasus_dbd, r.jumlah_penduduk,
                r.kepadatan_penduduk, r.curah_hujan_mm, r.ir_per_100rb, r.is_simulasi
         FROM dbd_runtun_waktu r
         JOIN kecamatan k ON k.kode_kec = r.kode_kec
         ${whereSql}
         ORDER BY r.periode ASC, r.ir_per_100rb DESC`,
        params
      );

      const totalKasus = rows.reduce((s, r) => s + Number(r.kasus_dbd || 0), 0);
      const avgIr = rows.length
        ? Number((rows.reduce((s, r) => s + Number(r.ir_per_100rb || 0), 0) / rows.length).toFixed(2))
        : 0;

      return okResult({
        ok: true,
        count: rows.length,
        total_kasus: totalKasus,
        rata_rata_ir_per_100rb: avgIr,
        records: rows,
      });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'query_radius_spasial',
  'Jalankan query spasial PostgreSQL (hitung_jarak_meter) & Point-in-Polygon untuk mencari kecamatan, RS terdekat, TPS terdekat, jarak TPA Bakung, dan fasilitas dalam radius.',
  {
    lat: z.number().min(-90).max(90).describe('Latitude WGS 84 (contoh Bandar Lampung: -5.415)'),
    lng: z.number().min(-180).max(180).describe('Longitude WGS 84 (contoh Bandar Lampung: 105.262)'),
    radius_m: z
      .number()
      .min(100)
      .max(10000)
      .default(1000)
      .describe('Radius pencarian dalam meter (100 - 10000, default 1000)'),
  },
  async ({ lat, lng, radius_m }) => {
    try {
      const pool = getPool();
      const [kecRes, rsRes, tpsRes, tpaRes] = await Promise.all([
        pool.query(`SELECT kode_kec, nama_kec, geom_geojson, kelas_risiko, skor_risiko FROM kecamatan`),
        pool.query(
          `SELECT id, nama, kategori, kecamatan, lat, lng,
                  ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
           FROM faskes_rs ORDER BY jarak_m ASC`,
          [lat, lng]
        ),
        pool.query(
          `SELECT id, nama, kategori, kecamatan, lat, lng,
                  ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
           FROM titik_sampah_sanitasi ORDER BY jarak_m ASC`,
          [lat, lng]
        ),
        pool.query(
          `SELECT id, nama, kategori, kecamatan, lat, lng,
                  ROUND(hitung_jarak_meter($1, $2, lat, lng)::numeric, 1) AS jarak_m
           FROM tpa_sampah ORDER BY jarak_m ASC`,
          [lat, lng]
        ),
      ]);

      const containing = findKecamatanContainingPoint(lat, lng, kecRes.rows);
      const rsAll = rsRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));
      const tpsAll = tpsRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));
      const tpaAll = tpaRes.rows.map((r) => ({ ...r, jarak_m: Number(r.jarak_m) }));

      return okResult({
        ok: true,
        query: { lat, lng, radius_m },
        kecamatan: containing,
        nearest_rs: rsAll[0] || null,
        nearest_tps: tpsAll[0] || null,
        tpa_bakung: tpaAll[0] || null,
        rs_dalam_radius: rsAll.filter((r) => r.jarak_m <= radius_m),
        tps_dalam_radius: tpsAll.filter((r) => r.jarak_m <= radius_m),
      });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'hitung_buffer_zonasi',
  'Hitung ulang union buffer zonasi via Turf.js untuk Titik TPS atau Faskes RS serta persentase cakupan wilayah tiap kecamatan.',
  {
    target: z.enum(['tps', 'faskes']).default('tps').describe('Target titik buffer: tps atau faskes'),
    radius_m: z
      .number()
      .min(200)
      .max(5000)
      .optional()
      .describe('Radius buffer dalam meter (default 500 untuk tps, 1000 untuk faskes)'),
  },
  async ({ target, radius_m }) => {
    try {
      const effectiveRadius = radius_m ?? (target === 'faskes' ? 1000 : 500);
      const tableName = target === 'faskes' ? 'faskes_rs' : 'titik_sampah_sanitasi';
      const pool = getPool();

      const [kecRes, ptRes] = await Promise.all([
        pool.query(`SELECT kode_kec, nama_kec, geom_geojson, cakupan_tps_500m_pct, cakupan_rs_1km_pct FROM kecamatan ORDER BY nama_kec`),
        pool.query(`SELECT id, nama, lat, lng FROM ${tableName}`),
      ]);

      const result = computeBufferUnionAndCoverage(kecRes.rows, ptRes.rows, effectiveRadius);
      const cakupanKecamatan = kecRes.rows.map((k) => ({
        kode_kec: k.kode_kec,
        nama_kec: k.nama_kec,
        cakupan_pct: result.coverageByKode[k.kode_kec] ?? 0,
      }));

      return okResult({
        ok: true,
        target,
        radius_m: effectiveRadius,
        jumlah_titik: ptRes.rows.length,
        luas_zona_buffer_km2: result.luasKm2,
        cakupan_per_kecamatan: cakupanKecamatan,
      });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'tambah_titik_sig',
  'Tambah titik TPS/Sanitasi atau Faskes RS ke PostgreSQL dengan deteksi kecamatan otomatis dan hitung ulang skor risiko DBD.',
  {
    tipe: z.enum(['titik_sampah', 'faskes']).describe('Jenis layer target'),
    nama: z.string().min(2).describe('Nama fasilitas atau titik TPS'),
    kategori: z.string().min(2).describe('Kategori titik (misal: "TPS Permukiman" atau "Rumah Sakit Umum")'),
    lat: z.number().min(-90).max(90).describe('Latitude WGS 84'),
    lng: z.number().min(-180).max(180).describe('Longitude WGS 84'),
    keterangan: z.string().optional().describe('Catatan tambahan (untuk titik_sampah)'),
    is_simulasi: z.boolean().default(true).describe('Tandai sebagai data uji/simulasi agar mudah di-reset'),
  },
  async ({ tipe, nama, kategori, lat, lng, keterangan, is_simulasi }) => {
    try {
      const result = await withTransaction(async (client) => {
        const { rows: kecRows } = await client.query(`SELECT kode_kec, nama_kec, geom_geojson FROM kecamatan`);
        const detected = findKecamatanContainingPoint(lat, lng, kecRows);
        const kodeKec = detected ? detected.kode_kec : null;
        const kecNama = detected ? detected.nama_kec : 'Di Luar Batas Kota';

        let inserted;
        if (tipe === 'faskes') {
          const { rows } = await client.query(
            `INSERT INTO faskes_rs (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, is_simulasi)
             VALUES ($1, $2, $3, $4, $5, $6, 'Input MCP SIG', $7) RETURNING *`,
            [nama.trim(), kategori.trim(), kodeKec, kecNama, lat, lng, Boolean(is_simulasi)]
          );
          inserted = rows[0];
        } else {
          const { rows } = await client.query(
            `INSERT INTO titik_sampah_sanitasi (nama, kategori, kode_kec, kecamatan, lat, lng, sumber, keterangan, is_simulasi)
             VALUES ($1, $2, $3, $4, $5, $6, 'Input MCP SIG', $7, $8) RETURNING *`,
            [
              nama.trim(),
              kategori.trim(),
              kodeKec,
              kecNama,
              lat,
              lng,
              keterangan ? keterangan.trim() : 'Ditambahkan melalui MCP SIG',
              Boolean(is_simulasi),
            ]
          );
          inserted = rows[0];
        }

        await recalculateAllMetrics(client);

        let updatedKec = null;
        if (kodeKec) {
          const { rows } = await client.query(
            `SELECT kode_kec, nama_kec, skor_risiko, kelas_risiko FROM kecamatan WHERE kode_kec = $1`,
            [kodeKec]
          );
          updatedKec = rows[0] || null;
        }
        return { feature: inserted, detected_kecamatan: detected, updated_kecamatan: updatedKec };
      });

      return okResult({ ok: true, ...result });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.tool(
  'reset_simulasi_sig',
  'Hapus seluruh data simulasi uji (is_simulasi = TRUE) di PostgreSQL dan kembalikan skor ke baseline 2019-2023.',
  {
    confirm: z.boolean().describe('Set true untuk mengonfirmasi penghapusan data simulasi'),
  },
  async ({ confirm }) => {
    if (!confirm) {
      return okResult({
        ok: false,
        message: 'Aksi dibatalkan. Kirim confirm: true untuk mereset data simulasi.',
      });
    }
    try {
      const removed = await withTransaction(async (client) => {
        const d1 = await client.query(`DELETE FROM titik_sampah_sanitasi WHERE is_simulasi = TRUE`);
        const d2 = await client.query(`DELETE FROM faskes_rs WHERE is_simulasi = TRUE`);
        const d3 = await client.query(`DELETE FROM dbd_runtun_waktu WHERE is_simulasi = TRUE`);
        await recalculateAllMetrics(client);
        return {
          titik_sampah: d1.rowCount,
          faskes_rs: d2.rowCount,
          periode_rows: d3.rowCount,
        };
      });
      return okResult({ ok: true, removed });
    } catch (err) {
      return errResult(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('MCP SIG Bandar Lampung berjalan di stdio.');
}

main().catch((err) => {
  console.error('Gagal menjalankan MCP SIG:', err);
  process.exit(1);
});
