const { point, feature } = require('@turf/helpers');
const booleanPointInPolygon = require('@turf/boolean-point-in-polygon').default;
const turfBuffer = require('@turf/buffer').default;
const turfUnion = require('@turf/union').default;
const turfIntersect = require('@turf/intersect').default;
const turfArea = require('@turf/area').default;

const turf = {
  point,
  feature,
  booleanPointInPolygon,
  buffer: turfBuffer,
  union: turfUnion,
  intersect: turfIntersect,
  area: turfArea,
};

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371.0;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function findKecamatanContainingPoint(lat, lng, kecamatanRows) {
  const pt = turf.point([Number(lng), Number(lat)]);
  for (const kec of kecamatanRows) {
    try {
      const feature = turf.feature(kec.geom_geojson);
      if (turf.booleanPointInPolygon(pt, feature)) {
        return { kode_kec: kec.kode_kec, nama_kec: kec.nama_kec };
      }
    } catch (_) {
      // Abaikan jika geometri tidak valid
    }
  }
  return null;
}

function computeBufferUnionAndCoverage(kecamatanRows, pointRows, radiusMeters = 1000) {
  const radiusKm = Math.max(0.1, Number(radiusMeters) / 1000);
  if (!pointRows.length) {
    return {
      unionGeom: null,
      luasKm2: 0,
      coverageByKode: Object.fromEntries(kecamatanRows.map((k) => [k.kode_kec, 0])),
    };
  }

  let unionFeature = null;
  for (const ptRow of pointRows) {
    const buf = turf.buffer(turf.point([Number(ptRow.lng), Number(ptRow.lat)]), radiusKm, {
      units: 'kilometers',
      steps: 24,
    });
    if (!unionFeature) {
      unionFeature = buf;
    } else {
      try {
        unionFeature = turf.union(unionFeature, buf);
      } catch (_) {
        // Fallback jika union gagal pada geometri kompleks
      }
    }
  }

  const luasKm2 = unionFeature ? Number((turf.area(unionFeature) / 1e6).toFixed(2)) : 0;
  const coverageByKode = {};

  for (const kec of kecamatanRows) {
    let pct = 0;
    if (unionFeature) {
      try {
        const kecFeat = turf.feature(kec.geom_geojson);
        const kecArea = turf.area(kecFeat);
        const inter = turf.intersect(kecFeat, unionFeature);
        if (inter && kecArea > 0) {
          pct = Number(((turf.area(inter) / kecArea) * 100).toFixed(1));
        }
      } catch (_) {
        pct = Number(kec.cakupan_rs_1km_pct || 0);
      }
    }
    coverageByKode[kec.kode_kec] = Math.min(100, Math.max(0, pct));
  }

  return {
    unionGeom: unionFeature ? unionFeature.geometry : null,
    luasKm2,
    coverageByKode,
  };
}

function quantileScores(entries, numClasses = 4) {
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const n = sorted.length || 1;
  const out = {};
  sorted.forEach((item, idx) => {
    out[item.kode_kec] = Math.min(numClasses, Math.floor((idx * numClasses) / n) + 1);
  });
  return out;
}

async function recalculateAllMetrics(client) {
  const { rows: kecRows } = await client.query(
    `SELECT kode_kec, nama_kec, luas_km2, centroid_lat, centroid_lng, geom_geojson
     FROM kecamatan ORDER BY nama_kec`
  );
  const { rows: rsRows } = await client.query(`SELECT id, kode_kec, lat, lng FROM faskes_rs`);
  const { rows: tpsRows } = await client.query(`SELECT id, kode_kec, lat, lng FROM titik_sampah_sanitasi`);
  const { rows: tpaRows } = await client.query(`SELECT id, kode_kec, lat, lng FROM tpa_sampah`);
  const { rows: tsAgg } = await client.query(`
    SELECT kode_kec,
           COALESCE(SUM(kasus_dbd), 0) AS total_dbd,
           COALESCE(AVG(kepadatan_penduduk), 0) AS rata_kepadatan,
           COALESCE(AVG(curah_hujan_mm), 1954.84) AS rata_ch
    FROM dbd_runtun_waktu
    GROUP BY kode_kec
  `);

  const aggByKode = Object.fromEntries(tsAgg.map((r) => [r.kode_kec, r]));
  const tpsBufferInfo = computeBufferUnionAndCoverage(kecRows, tpsRows, 500);
  const rsBufferInfo = computeBufferUnionAndCoverage(kecRows, rsRows, 1000);

  if (tpsBufferInfo.unionGeom) {
    await client.query(
      `UPDATE layer_pendukung
       SET luas_km2 = $1, geom_geojson = $2::jsonb, updated_at = NOW()
       WHERE kode_layer = 'buffer_tps_500m'`,
      [tpsBufferInfo.luasKm2, JSON.stringify(tpsBufferInfo.unionGeom)]
    );
  }
  if (rsBufferInfo.unionGeom) {
    await client.query(
      `UPDATE layer_pendukung
       SET luas_km2 = $1, geom_geojson = $2::jsonb, updated_at = NOW()
       WHERE kode_layer = 'buffer_faskes_1km'`,
      [rsBufferInfo.luasKm2, JSON.stringify(rsBufferInfo.unionGeom)]
    );
  }

  const dbdEntries = kecRows.map((k) => ({
    kode_kec: k.kode_kec,
    value: Number(aggByKode[k.kode_kec]?.total_dbd || 0),
  }));
  const padEntries = kecRows.map((k) => ({
    kode_kec: k.kode_kec,
    value: Number(aggByKode[k.kode_kec]?.rata_kepadatan || 0),
  }));

  const skorDbdMap = quantileScores(dbdEntries, 4);
  const skorPadMap = quantileScores(padEntries, 4);

  for (const kec of kecRows) {
    const code = kec.kode_kec;
    const agg = aggByKode[code] || { total_dbd: 0, rata_kepadatan: 0, rata_ch: 1954.84 };
    const jmlFaskes = rsRows.filter((r) => r.kode_kec === code).length;
    const jmlTps =
      tpsRows.filter((t) => t.kode_kec === code).length +
      tpaRows.filter((a) => a.kode_kec === code).length;

    const jarakRsKm = rsRows.length
      ? Number(
          Math.min(
            ...rsRows.map((r) => haversineKm(kec.centroid_lat, kec.centroid_lng, r.lat, r.lng))
          ).toFixed(2)
        )
      : 99.0;

    const jarakTpaKm = tpaRows.length
      ? Number(
          Math.min(
            ...tpaRows.map((a) => haversineKm(kec.centroid_lat, kec.centroid_lng, a.lat, a.lng))
          ).toFixed(2)
        )
      : 99.0;

    const cakupanTpsPct = tpsBufferInfo.coverageByKode[code] ?? 0;
    const cakupanPct = rsBufferInfo.coverageByKode[code] ?? 0;
    const skorDbd = skorDbdMap[code] || 1;
    const skorPadat = skorPadMap[code] || 1;
    const rataCh = Number(agg.rata_ch || 1954.84);
    const skorHujan = rataCh >= 3000 ? 4 : rataCh >= 2500 ? 3 : rataCh >= 1500 ? 2 : 1;

    let skorFaskes = 2;
    if (jmlFaskes >= 2) skorFaskes = 1;
    else if (jmlFaskes === 1) skorFaskes = 2;
    else if (jarakRsKm <= 1.0) skorFaskes = 2;
    else if (jarakRsKm <= 3.0) skorFaskes = 3;
    else skorFaskes = 4;

    let skorSampah = 2;
    if (jarakTpaKm <= 3.5) skorSampah = 4;
    else if (jmlTps >= 2 || Number(agg.rata_kepadatan) >= 18000) skorSampah = 3;
    else skorSampah = 2;

    const skorP4 = Number((0.6 * skorSampah + 0.4 * skorFaskes).toFixed(2));
    const skorRisiko = Number(
      (0.35 * skorDbd + 0.25 * skorPadat + 0.15 * skorHujan + 0.25 * skorP4).toFixed(2)
    );

    let kelasRisiko = 'Rendah';
    if (skorRisiko >= 2.75) kelasRisiko = 'Sangat Tinggi';
    else if (skorRisiko >= 2.4) kelasRisiko = 'Tinggi';
    else if (skorRisiko >= 2.0) kelasRisiko = 'Sedang';

    await client.query(
      `UPDATE kecamatan
       SET jml_faskes = $1,
           jarak_rs_km = $2,
           cakupan_rs_1km_pct = $3,
           jml_tps_tpa = $4,
           jarak_tpa_km = $5,
           cakupan_tps_500m_pct = $6,
           skor_dbd = $7,
           skor_padat = $8,
           skor_hujan = $9,
           skor_sampah = $10,
           skor_faskes = $11,
           skor_p4 = $12,
           skor_risiko = $13,
           kelas_risiko = $14,
           updated_at = NOW()
       WHERE kode_kec = $15`,
      [
        jmlFaskes,
        jarakRsKm,
        cakupanPct,
        jmlTps,
        jarakTpaKm,
        cakupanTpsPct,
        skorDbd,
        skorPadat,
        skorHujan,
        skorSampah,
        skorFaskes,
        skorP4,
        skorRisiko,
        kelasRisiko,
        code,
      ]
    );
  }
}

module.exports = {
  haversineKm,
  findKecamatanContainingPoint,
  computeBufferUnionAndCoverage,
  recalculateAllMetrics,
};
