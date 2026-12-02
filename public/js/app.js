/* ==========================================================================
   WebGIS Risiko DBD Kota Bandar Lampung (Kelompok 10 SIG)
   Leaflet + Turf.js + Chart.js — Seluruh data dimuat dari PostgreSQL REST API
   ========================================================================== */


const BASEMAPS = {
  positron_nolabels: L.tileLayer(
    'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png',
    {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 20,
    }
  ),

  esri_gray: L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: '&copy; Esri World Light Gray Canvas',
      maxZoom: 16,
    }
  ),

  osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  }),

  satellite: L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: '&copy; Esri World Imagery',
      maxZoom: 19,
    }
  ),
};

const KATEGORI_OPTIONS = {
  titik_sampah: [
    'TPS Permukiman',
    'TPS Pasar / Komersial',
    'Fasilitas Pengelolaan Sampah',
  ],
  faskes: ['Rumah Sakit Umum', 'Rumah Sakit Khusus'],
};

const state = {
  map: null,
  activeBasemapKey: 'positron_nolabels',
  mode: 'P4', // P1, P2, P3, P4, P5
  p3Variant: 'kepadatan', // kepadatan | kasus_prop | both
  p5Indicator: 'ir_per_100rb', // ir_per_100rb | kasus_dbd | kepadatan_penduduk
  p5PeriodIndex: 0,
  playTimer: null,
  radiusMode: false,
  pickCoordMode: false,
  selectedKecCode: null,
  chart: null,
  data: {
    metadata: null,
    periods: [],
    kecamatan: [],
    runtun_waktu: [],
    faskes_rs: [],
    titik_sampah: [],
    tpa_sampah: [],
    layer_pendukung: [],
  },
  dynamicTpsBuffer: null,
  dynamicRsBuffer: null,
  layers: {
    kecamatan: L.layerGroup(),
    labels: L.layerGroup(),
    propSymbols: L.layerGroup(),
    bufferTps: L.layerGroup(),
    bufferRs: L.layerGroup(),
    bufferTpa: L.layerGroup(),
    faskes: L.layerGroup(),
    tps: L.layerGroup(),
    tpa: L.layerGroup(),
    radiusOverlay: L.layerGroup(),
    pickMarker: L.layerGroup(),
  },
};

function $(id) {
  return document.getElementById(id);
}

function showToast(message, type = 'info') {
  const box = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const raw = await res.text();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (_) {
    throw new Error(
      `Server mengembalikan respons non-JSON (HTTP ${res.status}). Pastikan backend Node.js/Express aktif.`
    );
  }
  if (!res.ok || payload.ok === false) {
    const err = new Error(payload.error || `Gagal menghubungi API (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return payload;
}

function formatNum(n, dec = 0) {
  return Number(n || 0).toLocaleString('id-ID', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function getTimeSeriesMap() {
  const map = new Map();
  for (const row of state.data.runtun_waktu) {
    map.set(`${row.kode_kec}::${row.periode}`, row);
  }
  return map;
}

function getKecAggregate(kodeKec) {
  const rows = state.data.runtun_waktu.filter((r) => r.kode_kec === kodeKec);
  const totalDbd = rows.reduce((s, r) => s + Number(r.kasus_dbd || 0), 0);
  const avgPadat = rows.length
    ? rows.reduce((s, r) => s + Number(r.kepadatan_penduduk || 0), 0) / rows.length
    : 0;
  const avgIr = rows.length
    ? rows.reduce((s, r) => s + Number(r.ir_per_100rb || 0), 0) / rows.length
    : 0;
  return { totalDbd, avgPadat, avgIr, rows };
}

function colorForRisk(kelas) {
  if (kelas === 'Sangat Tinggi') return '#bd0026';
  if (kelas === 'Tinggi') return '#fd8d3c';
  if (kelas === 'Sedang') return '#fecc5c';
  return '#ffffb2';
}

function colorForDensity(val) {
  if (val > 12350) return '#b91c1c';
  if (val > 6900) return '#f97316';
  if (val > 4230) return '#fdba74';
  return '#fef9c3';
}

function colorForIR(val) {
  if (val > 100) return '#1e3a8a';
  if (val > 60) return '#2563eb';
  if (val > 30) return '#93c5fd';
  return '#eff6ff';
}

function colorForNominalKec(idx) {
  const palette = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3', '#e0e7ff', '#f3e8ff'];
  return palette[idx % palette.length];
}

function initMap() {
  state.map = L.map('map', {
    center: [-5.415, 105.262],
    zoom: 12,
    zoomControl: false,
  });
  L.control.zoom({ position: 'bottomleft' }).addTo(state.map);
  L.control.scale({ position: 'bottomleft', imperial: false }).addTo(state.map);

  BASEMAPS[state.activeBasemapKey].addTo(state.map);

  Object.values(state.layers).forEach((grp) => grp.addTo(state.map));

  state.map.on('click', handleMapClick);
}

async function handleMapClick(e) {
  const { lat, lng } = e.latlng;

  if (state.pickCoordMode) {
    $('ptLat').value = lat.toFixed(6);
    $('ptLng').value = lng.toFixed(6);
    state.layers.pickMarker.clearLayers();
    L.circleMarker([lat, lng], {
      radius: 8,
      color: '#0f766e',
      fillColor: '#14b8a6',
      fillOpacity: 0.85,
      weight: 2,
    })
      .bindPopup(`Titik dipilih: ${lat.toFixed(5)}, ${lng.toFixed(5)}`)
      .addTo(state.layers.pickMarker)
      .openPopup();
    state.pickCoordMode = false;
    $('map').style.cursor = '';
    $('btnPickCoord').textContent = 'Pilih Koordinat dari Peta (Auto-Kecamatan)';
    showToast('Koordinat berhasil diambil dari peta.', 'success');
    return;
  }

  if (state.radiusMode) {
    const radiusM = Number($('radiusSelect').value || 1000);
    await runRadiusQuery(lat, lng, radiusM);
  }
}

async function runRadiusQuery(lat, lng, radiusM) {
  try {
    const res = await apiFetch(
      `/api/spatial/radius?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&radius_m=${radiusM}`
    );
    state.layers.radiusOverlay.clearLayers();

    L.circle([lat, lng], {
      radius: radiusM,
      color: '#0f766e',
      fillColor: '#14b8a6',
      fillOpacity: 0.14,
      weight: 2,
      dashArray: '6 4',
    }).addTo(state.layers.radiusOverlay);

    L.circleMarker([lat, lng], {
      radius: 6,
      color: '#ffffff',
      fillColor: '#0f766e',
      fillOpacity: 1,
      weight: 2,
    })
      .bindPopup(
        `<strong>Titik Query Spasial</strong><br>Kecamatan: ${
          res.kecamatan ? res.kecamatan.nama_kec : 'Di Luar Wilayah Studi'
        }<br>Radius: ${formatNum(radiusM)} m`
      )
      .addTo(state.layers.radiusOverlay)
      .openPopup();

    if (res.nearest_rs) {
      L.polyline(
        [
          [lat, lng],
          [res.nearest_rs.lat, res.nearest_rs.lng],
        ],
        { color: '#dc2626', weight: 2.2, dashArray: '5 4' }
      ).addTo(state.layers.radiusOverlay);
    }

    const rsItems = res.rs_dalam_radius
      .slice(0, 5)
      .map((r) => `<li>${r.nama} (${formatNum(r.jarak_m)} m)</li>`)
      .join('');
    const tpsItems = res.tps_dalam_radius
      .slice(0, 5)
      .map((t) => `<li>${t.nama} (${formatNum(t.jarak_m)} m)</li>`)
      .join('');

    $('radiusResultBox').innerHTML = `
      <div><strong>Kecamatan (Point-in-Polygon):</strong> ${
        res.kecamatan ? res.kecamatan.nama_kec : 'Di Luar Batas Kota'
      }</div>
      <div><strong>RS Terdekat:</strong> ${
        res.nearest_rs ? `${res.nearest_rs.nama} (${formatNum(res.nearest_rs.jarak_m)} m)` : '-'
      }</div>
      <div><strong>TPS Terdekat:</strong> ${
        res.nearest_tps ? `${res.nearest_tps.nama} (${formatNum(res.nearest_tps.jarak_m)} m)` : '-'
      }</div>
      <div><strong>Jarak ke TPA Bakung:</strong> ${
        res.tpa_bakung ? `${formatNum(res.tpa_bakung.jarak_m / 1000, 2)} km` : '-'
      }</div>
      <div style="margin-top:6px;"><strong>Dalam Radius ${formatNum(radiusM)} m:</strong> ${
      res.rs_dalam_radius.length
    } RS & ${res.tps_dalam_radius.length} TPS</div>
      ${rsItems ? `<ul style="margin:4px 0 0 16px;">${rsItems}</ul>` : ''}
      ${tpsItems ? `<ul style="margin:4px 0 0 16px;">${tpsItems}</ul>` : ''}
    `;
    showToast(`Query SQL Haversine selesai (${res.rs_dalam_radius.length} RS dalam radius).`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadBootstrapData(fitBounds = false) {
  try {
    const payload = await apiFetch('/api/bootstrap');
    $('dbErrorBanner').classList.add('hidden');
    state.data = payload;

    if (state.p5PeriodIndex >= payload.periods.length) {
      state.p5PeriodIndex = Math.max(0, payload.periods.length - 1);
    } else if (fitBounds && payload.periods.length > 0) {
      state.p5PeriodIndex = payload.periods.length - 1;
    }

    updateKPIs();
    populateTimeControls();
    populatePeriodCrudControls();
    renderAllMapLayers();
    renderCrudPointList();
    renderTrendChart();

    if (state.selectedKecCode) {
      openDetailDrawer(state.selectedKecCode);
    }

    if (fitBounds && state.data.kecamatan.length) {
      const fc = turf.featureCollection(
        state.data.kecamatan.map((k) => turf.feature(k.geom_geojson))
      );
      const b = turf.bbox(fc);
      state.map.fitBounds(
        [
          [b[1], b[0]],
          [b[3], b[2]],
        ],
        { padding: [40, 40] }
      );
    }
  } catch (err) {
    $('dbErrorBanner').classList.remove('hidden');
    $('dbErrorMessage').textContent = err.message;
    showToast(err.message, 'error');
  }
}

function updateKPIs() {
  const kec = state.data.kecamatan;
  $('kpiKecamatan').textContent = kec.length;
  $('kpiHighRisk').textContent = kec.filter((k) => k.kelas_risiko === 'Sangat Tinggi').length;
  $('kpiPoints').textContent = `${state.data.faskes_rs.length} / ${state.data.titik_sampah.length}`;
  $('cntFaskes').textContent = state.data.faskes_rs.length;
  $('cntTps').textContent = state.data.titik_sampah.length;
  $('statusSubtitle').textContent = `${kec.length} Kecamatan · ${state.data.periods.length} Periode · CRS EPSG:4326`;
}

function renderAllMapLayers() {
  const { kecamatan, faskes_rs, titik_sampah, tpa_sampah, layer_pendukung } = state.data;
  const tsMap = getTimeSeriesMap();
  const activePeriode = state.data.periods[state.p5PeriodIndex];

  state.layers.kecamatan.clearLayers();
  state.layers.labels.clearLayers();
  state.layers.propSymbols.clearLayers();
  state.layers.bufferTps.clearLayers();
  state.layers.bufferRs.clearLayers();
  state.layers.bufferTpa.clearLayers();
  state.layers.faskes.clearLayers();
  state.layers.tps.clearLayers();
  state.layers.tpa.clearLayers();

  // 1. Poligon Kecamatan
  if ($('chkKecamatan').checked) {
    kecamatan.forEach((kec, idx) => {
      const agg = getKecAggregate(kec.kode_kec);
      const tsRow = tsMap.get(`${kec.kode_kec}::${activePeriode}`) || {};
      let fillColor = '#dbeafe';
      let fillOpacity = 0.65;

      if (state.mode === 'P1') {
        fillColor = colorForNominalKec(idx);
        fillOpacity = 0.52;
      } else if (state.mode === 'P2') {
        fillColor = '#f1f5f9';
        fillOpacity = 0.45;
      } else if (state.mode === 'P3') {
        if (state.p3Variant === 'kasus_prop') {
          fillColor = '#f8fafc';
          fillOpacity = 0.55;
        } else {
          fillColor = colorForDensity(agg.avgPadat);
          fillOpacity = 0.72;
        }
      } else if (state.mode === 'P4') {
        fillColor = colorForRisk(kec.kelas_risiko);
        fillOpacity = 0.7;
      } else if (state.mode === 'P5') {
        if (state.p5Indicator === 'ir_per_100rb') {
          fillColor = colorForIR(Number(tsRow.ir_per_100rb || 0));
          fillOpacity = 0.75;
        } else if (state.p5Indicator === 'kepadatan_penduduk') {
          fillColor = colorForDensity(Number(tsRow.kepadatan_penduduk || 0));
          fillOpacity = 0.75;
        } else {
          fillColor = '#f8fafc';
          fillOpacity = 0.55;
        }
      }

      const baseStrokeColor = state.selectedKecCode === kec.kode_kec ? '#0f172a' : '#334155';
      const baseWeight = state.selectedKecCode === kec.kode_kec ? 2.5 : 1.2;
      const geoLayer = L.geoJSON(
        { type: 'Feature', geometry: kec.geom_geojson, properties: kec },
        {
          style: {
            color: baseStrokeColor,
            weight: baseWeight,
            fillColor,
            fillOpacity,
          },
        }
      );

      geoLayer.on('mouseover', () => {
        geoLayer.setStyle({
          color: '#0f172a',
          weight: 2.5,
          fillOpacity: Math.min(0.88, fillOpacity + 0.12),
        });
      });

      geoLayer.on('mouseout', () => {
        geoLayer.setStyle({
          color: baseStrokeColor,
          weight: baseWeight,
          fillOpacity,
        });
      });

      geoLayer.on('click', (ev) => {
        if (state.radiusMode || state.pickCoordMode) return;
        L.DomEvent.stopPropagation(ev);
        openDetailDrawer(kec.kode_kec);
      });

      geoLayer.bindTooltip(buildKecTooltip(kec, agg, tsRow, activePeriode), { sticky: true });
      geoLayer.addTo(state.layers.kecamatan);

      if ($('chkLabels').checked) {
        L.marker([kec.centroid_lat, kec.centroid_lng], {
          interactive: false,
          icon: L.divIcon({
            className: 'kec-label',
            html: `<span>${kec.nama_kec}</span>`,
            iconSize: [120, 18],
            iconAnchor: [60, 9],
          }),
        }).addTo(state.layers.labels);
      }

      // Simbol Proporsional untuk Rasio Absolut (P3 Kasus atau P5 Kasus)
      const showPropP3 = state.mode === 'P3' && state.p3Variant !== 'kepadatan';
      const showPropP5 = state.mode === 'P5' && state.p5Indicator === 'kasus_dbd';
      if (showPropP3 || showPropP5) {
        const val = showPropP5 ? Number(tsRow.kasus_dbd || 0) : agg.totalDbd;
        const maxVal = showPropP5 ? 220 : 540;
        const radius = Math.max(5, Math.min(24, Math.sqrt(val / maxVal) * 24));
        L.circleMarker([kec.centroid_lat, kec.centroid_lng], {
          radius,
          color: '#ffffff',
          weight: 1.5,
          fillColor: '#1d4ed8',
          fillOpacity: 0.78,
        })
          .bindTooltip(
            `<strong>${kec.nama_kec}</strong><br>${
              showPropP5 ? `Kasus DBD (${activePeriode})` : 'Total Kasus DBD'
            }: <strong>${formatNum(val)}</strong> kasus`
          )
          .on('click', (ev) => {
            if (state.radiusMode || state.pickCoordMode) return;
            L.DomEvent.stopPropagation(ev);
            openDetailDrawer(kec.kode_kec);
          })
          .addTo(state.layers.propSymbols);
      }
    });
  }

  // 2. Layer Buffer TPS (Utama), Buffer RS & Buffer TPA
  if ($('chkBufferTps').checked) {
    const tpsBufGeom =
      state.dynamicTpsBuffer?.geometry ||
      layer_pendukung.find((l) => l.kode_layer === 'buffer_tps_500m')?.geom_geojson;
    if (tpsBufGeom) {
      L.geoJSON(
        { type: 'Feature', geometry: tpsBufGeom },
        {
          interactive: false,
          style: {
            color: '#5b21b6',
            weight: 1.8,
            dashArray: '5 4',
            fillColor: '#7c3aed',
            fillOpacity: 0.16,
          },
        }
      ).addTo(state.layers.bufferTps);
    }
  }

  if ($('chkBufferRs').checked) {
    const bufGeom =
      state.dynamicRsBuffer?.geometry ||
      layer_pendukung.find((l) => l.kode_layer === 'buffer_faskes_1km')?.geom_geojson;
    if (bufGeom) {
      L.geoJSON(
        { type: 'Feature', geometry: bufGeom },
        {
          interactive: false,
          style: {
            color: '#0284c7',
            weight: 1.6,
            dashArray: '5 4',
            fillColor: '#0ea5e9',
            fillOpacity: 0.14,
          },
        }
      ).addTo(state.layers.bufferRs);
    }
  }

  if ($('chkBufferTpa').checked) {
    const tpaBuf = layer_pendukung.find((l) => l.kode_layer === 'buffer_tpa_3km')?.geom_geojson;
    if (tpaBuf) {
      L.geoJSON(
        { type: 'Feature', geometry: tpaBuf },
        {
          interactive: false,
          style: {
            color: '#991b1b',
            weight: 1.5,
            dashArray: '4 4',
            fillColor: '#ef4444',
            fillOpacity: 0.12,
          },
        }
      ).addTo(state.layers.bufferTpa);
    }
  }

  // 3. Faskes RS
  if ($('chkFaskes').checked) {
    faskes_rs.forEach((r) => {
      const isUmum = r.kategori === 'Rumah Sakit Umum';
      L.circleMarker([r.lat, r.lng], {
        radius: isUmum ? 6.5 : 5.5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: isUmum ? '#dc2626' : '#0284c7',
        fillOpacity: 0.95,
      })
        .bindPopup(
          `<strong>${r.nama}</strong><br>Kategori: ${r.kategori}<br>Kecamatan: ${r.kecamatan}<br>Sumber: ${r.sumber}<br>CRS: EPSG:4326`
        )
        .addTo(state.layers.faskes);
    });
  }

  // 4. Titik Sampah / TPS
  if ($('chkTps').checked) {
    titik_sampah.forEach((t) => {
      let col = '#ea580c';
      if (t.kategori === 'TPS Permukiman') col = '#854d0e';
      else if (t.kategori === 'Fasilitas Pengelolaan Sampah') col = '#7c3aed';
      L.circleMarker([t.lat, t.lng], {
        radius: 5.5,
        color: '#0f172a',
        weight: 1.2,
        fillColor: col,
        fillOpacity: 0.92,
      })
        .bindPopup(
          `<strong>${t.nama}</strong><br>Kategori: ${t.kategori}<br>Kecamatan: ${t.kecamatan}<br>Sumber: ${t.sumber}<br>${
            t.keterangan || ''
          }`
        )
        .addTo(state.layers.tps);
    });
  }

  // 5. TPA Bakung
  if ($('chkTpa').checked) {
    tpa_sampah.forEach((a) => {
      L.circleMarker([a.lat, a.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#7f1d1d',
        fillOpacity: 1,
      })
        .bindPopup(
          `<strong>${a.nama}</strong><br>Kategori: ${a.kategori}<br>Kecamatan: ${a.kecamatan}<br>Sumber: ${a.sumber}`
        )
        .addTo(state.layers.tpa);
    });
  }

  updateLegend();
  updateP5Summary();
}

function buildKecTooltip(kec, agg, tsRow, activePeriode) {
  if (state.mode === 'P5') {
    return `<strong>${kec.nama_kec} (${activePeriode || '-'})</strong><br>
      Kasus DBD: ${formatNum(tsRow.kasus_dbd)} kasus<br>
      Incidence Rate: ${formatNum(tsRow.ir_per_100rb, 2)} / 100 rb<br>
      Kepadatan: ${formatNum(tsRow.kepadatan_penduduk, 1)} jiwa/km²`;
  }
  return `<strong>${kec.nama_kec}</strong><br>
    Risiko Komposit: <strong>${kec.kelas_risiko}</strong> (${kec.skor_risiko})<br>
    Total DBD: ${formatNum(agg.totalDbd)} kasus · Kepadatan: ${formatNum(agg.avgPadat, 0)} jiwa/km²`;
}

function setMode(nextMode) {
  state.mode = nextMode;
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === nextMode);
  });

  $('p3VariantBox').classList.toggle('hidden', nextMode !== 'P3');

  if (nextMode === 'P1') {
    $('modeInfoTitle').textContent = 'P1 — Peta Lokasi Studi (Nominal)';
    $('modeInfoDesc').textContent =
      'Menampilkan batas administrasi 20 kecamatan Kota Bandar Lampung, sebaran Rumah Sakit, dan TPA Bakung sebagai orientasi wilayah.';
    $('chkFaskes').checked = true;
    $('chkTps').checked = false;
    $('chkBufferTps').checked = false;
    $('chkBufferRs').checked = false;
  } else if (nextMode === 'P2') {
    $('modeInfoTitle').textContent = 'P2 — Peta Tematik Kualitatif (Nominal)';
    $('modeInfoDesc').textContent =
      'Simbologi kategorikal (hue tanpa urutan) untuk Rumah Sakit Umum/Khusus, TPS Pasar, TPS Permukiman (Digitasi), UPT/DLH, dan TPA Bakung.';
    $('chkFaskes').checked = true;
    $('chkTps').checked = true;
    $('chkBufferTps').checked = false;
    $('chkBufferRs').checked = false;
  } else if (nextMode === 'P3') {
    $('modeInfoTitle').textContent = 'P3 — Peta Tematik Kuantitatif (Kraak 7.1)';
    $('modeInfoDesc').textContent =
      'Rasio relatif (kepadatan penduduk jiwa/km²) dipetakan dengan koroplet, sedangkan rasio absolut (total kasus DBD) dengan simbol titik proporsional.';
    $('chkFaskes').checked = false;
    $('chkTps').checked = false;
    $('chkBufferTps').checked = false;
    $('chkBufferRs').checked = false;
  } else if (nextMode === 'P4') {
    $('modeInfoTitle').textContent = 'P4 — Hasil Analisis Risiko & Buffer Titik TPS';
    $('modeInfoDesc').textContent =
      'Zonasi Risiko DBD Komposit 4 kelas ordinal (35% DBD + 25% Kepadatan + 15% Hujan + 25% Sanitasi & Faskes) dengan fokus buffer zona TPS (500 m).';
    $('chkFaskes').checked = false;
    $('chkTps').checked = true;
    $('chkBufferTps').checked = true;
    $('chkBufferRs').checked = false;
  } else if (nextMode === 'P5') {
    $('modeInfoTitle').textContent = 'P5 — Peta Dinamis Runtun Waktu';
    $('modeInfoDesc').textContent =
      'Visualisasi perubahan spasial antarperiode (2019–2023+) lengkap dengan time slider, pemutar tren, dan input periode baru dari PostgreSQL.';
    $('chkFaskes').checked = false;
    $('chkTps').checked = false;
    $('chkBufferTps').checked = false;
    $('chkBufferRs').checked = false;
    activateTab('tabDynamic');
  }

  renderAllMapLayers();
}

function updateLegend() {
  const content = $('legendContent');
  const title = $('legendTitle');
  const foot = $('legendFootnote');
  const activePeriode = state.data.periods[state.p5PeriodIndex] || '-';

  let html = '';
  if (state.mode === 'P1') {
    title.textContent = 'Legenda — P1 Lokasi Studi';
    html += `<div class="legend-item"><span class="legend-swatch" style="background:#dbeafe"></span> Batas 20 Kecamatan</div>`;
  } else if (state.mode === 'P2') {
    title.textContent = 'Legenda — P2 Kualitatif (Nominal)';
  } else if (state.mode === 'P3') {
    title.textContent = 'Legenda — P3 Kuantitatif (Kraak 7.1)';
    if (state.p3Variant !== 'kasus_prop') {
      html += `
        <div style="font-weight:600;margin-bottom:3px;">Kepadatan Penduduk (jiwa/km²)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#fef9c3"></span> &le; 4.230 (Rendah)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#fdba74"></span> 4.231 – 6.900 (Sedang)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#f97316"></span> 6.901 – 12.350 (Padat)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#b91c1c"></span> &gt; 12.350 (Sangat Padat)</div>
      `;
    }
    if (state.p3Variant !== 'kepadatan') {
      html += `
        <div style="font-weight:600;margin:5px 0 3px;">Total Kasus DBD (Proporsional)</div>
        <div class="legend-item"><span class="legend-dot" style="width:9px;height:9px;background:#1d4ed8"></span> 74 – 132 kasus</div>
        <div class="legend-item"><span class="legend-dot" style="width:14px;height:14px;background:#1d4ed8"></span> 133 – 227 kasus</div>
        <div class="legend-item"><span class="legend-dot" style="width:19px;height:19px;background:#1d4ed8"></span> 228 – 537 kasus</div>
      `;
    }
  } else if (state.mode === 'P4') {
    title.textContent = 'Legenda — P4 Risiko DBD Komposit';
    html += `
      <div class="legend-item"><span class="legend-swatch" style="background:#ffffb2"></span> Rendah (&lt; 2,00)</div>
      <div class="legend-item"><span class="legend-swatch" style="background:#fecc5c"></span> Sedang (2,00 – 2,39)</div>
      <div class="legend-item"><span class="legend-swatch" style="background:#fd8d3c"></span> Tinggi (2,40 – 2,74)</div>
      <div class="legend-item"><span class="legend-swatch" style="background:#bd0026"></span> Sangat Tinggi (&ge; 2,75)</div>
    `;
  } else if (state.mode === 'P5') {
    title.textContent = `Legenda — P5 Dinamis (${activePeriode})`;
    if (state.p5Indicator === 'ir_per_100rb') {
      html += `
        <div style="font-weight:600;margin-bottom:3px;">Incidence Rate (per 100 rb jiwa)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#eff6ff"></span> &le; 30,0 (Rendah)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#93c5fd"></span> 30,1 – 60,0 (Sedang)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#2563eb"></span> 60,1 – 100,0 (Tinggi)</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#1e3a8a"></span> &gt; 100,0 (Sangat Tinggi)</div>
      `;
    } else if (state.p5Indicator === 'kepadatan_penduduk') {
      html += `
        <div style="font-weight:600;margin-bottom:3px;">Kepadatan Penduduk (${activePeriode})</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#fef9c3"></span> &le; 4.230 jiwa/km²</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#fdba74"></span> 4.231 – 6.900 jiwa/km²</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#f97316"></span> 6.901 – 12.350 jiwa/km²</div>
        <div class="legend-item"><span class="legend-swatch" style="background:#b91c1c"></span> &gt; 12.350 jiwa/km²</div>
      `;
    } else {
      html += `
        <div style="font-weight:600;margin-bottom:3px;">Kasus DBD (${activePeriode}) — Proporsional</div>
        <div class="legend-item"><span class="legend-dot" style="width:9px;height:9px;background:#1d4ed8"></span> &le; 30 kasus</div>
        <div class="legend-item"><span class="legend-dot" style="width:14px;height:14px;background:#1d4ed8"></span> 31 – 90 kasus</div>
        <div class="legend-item"><span class="legend-dot" style="width:19px;height:19px;background:#1d4ed8"></span> &gt; 90 kasus</div>
      `;
    }
  }

  if ($('chkFaskes').checked) {
    html += `
      <div class="legend-item" style="margin-top:4px;"><span class="legend-dot" style="width:10px;height:10px;background:#dc2626"></span> Rumah Sakit Umum</div>
      <div class="legend-item"><span class="legend-dot" style="width:10px;height:10px;background:#0284c7"></span> Rumah Sakit Khusus / PMI</div>
    `;
  }
  if ($('chkTps').checked) {
    html += `
      <div class="legend-item"><span class="legend-dot" style="width:10px;height:10px;background:#ea580c"></span> TPS Pasar / Komersial</div>
      <div class="legend-item"><span class="legend-dot" style="width:10px;height:10px;background:#854d0e"></span> TPS Permukiman (Digitasi)</div>
      <div class="legend-item"><span class="legend-dot" style="width:10px;height:10px;background:#7c3aed"></span> Fasilitas Pengelolaan Sampah</div>
    `;
  }
  if ($('chkTpa').checked) {
    html += `<div class="legend-item"><span class="legend-dot" style="width:11px;height:11px;background:#7f1d1d"></span> TPA Bakung</div>`;
  }
  if ($('chkBufferTps').checked) {
    html += `<div class="legend-item"><span class="legend-swatch" style="background:rgba(124,58,237,0.18);border:1.5px dashed #5b21b6"></span> Buffer Zona TPS (${$('lblBufTpsRadius').textContent})</div>`;
  }
  if ($('chkBufferRs').checked) {
    html += `<div class="legend-item"><span class="legend-swatch" style="background:rgba(14,165,233,0.2);border:1.5px dashed #0284c7"></span> Buffer Layanan RS (${$('lblBufRadius').textContent})</div>`;
  }

  content.innerHTML = html;
  foot.textContent = 'CRS: EPSG:4326 · Sumber: BIG, BPS, Dinkes, BMKG';
}

function populateTimeControls() {
  const periods = state.data.periods;
  const slider = $('p5TimeSlider');
  slider.min = 0;
  slider.max = Math.max(0, periods.length - 1);
  slider.value = state.p5PeriodIndex;

  $('p5Ticks').innerHTML = periods.map((p) => `<span>${p}</span>`).join('');
  updateP5Summary();
}

function updateP5Summary() {
  const periods = state.data.periods;
  if (!periods.length) return;
  const active = periods[state.p5PeriodIndex];
  $('p5CurrentPeriod').textContent = active;
  $('p5TimeSlider').value = state.p5PeriodIndex;

  const rows = state.data.runtun_waktu.filter((r) => r.periode === active);
  const isSim = rows.some((r) => r.is_simulasi);
  $('p5PeriodBadge').classList.toggle('hidden', !isSim);

  const totalKasus = rows.reduce((s, r) => s + Number(r.kasus_dbd || 0), 0);
  const avgIr = rows.length
    ? rows.reduce((s, r) => s + Number(r.ir_per_100rb || 0), 0) / rows.length
    : 0;
  const topKec = [...rows].sort((a, b) => Number(b.ir_per_100rb) - Number(a.ir_per_100rb))[0];
  const topName = topKec
    ? state.data.kecamatan.find((k) => k.kode_kec === topKec.kode_kec)?.nama_kec || topKec.kode_kec
    : '-';

  $('p5SummaryBox').innerHTML = `
    <strong>Ringkasan Periode ${active}${isSim ? ' (SIMULASI)' : ''}:</strong><br>
    Total Kasus Kota: <strong>${formatNum(totalKasus)}</strong> kasus ·
    Rata-rata IR: <strong>${formatNum(avgIr, 1)}</strong> / 100 rb jiwa.<br>
    Tertinggi: <strong>${topName}</strong> (${formatNum(topKec?.ir_per_100rb || 0, 1)} / 100 rb).
  `;
}

function renderTrendChart() {
  const ctx = $('trendChart');
  if (!ctx) return;
  const periods = state.data.periods;
  const scopeCode = state.selectedKecCode;

  if (scopeCode) {
    const kec = state.data.kecamatan.find((k) => k.kode_kec === scopeCode);
    $('chartTitle').textContent = `Tren ${kec ? kec.nama_kec : scopeCode}`;
    $('btnResetChartScope').classList.remove('hidden');
  } else {
    $('chartTitle').textContent = 'Tren Kota Bandar Lampung';
    $('btnResetChartScope').classList.add('hidden');
  }

  const values = periods.map((per) => {
    const rows = state.data.runtun_waktu.filter(
      (r) => r.periode === per && (!scopeCode || r.kode_kec === scopeCode)
    );
    if (!rows.length) return 0;
    if (state.p5Indicator === 'kasus_dbd') {
      return rows.reduce((s, r) => s + Number(r.kasus_dbd || 0), 0);
    }
    if (state.p5Indicator === 'kepadatan_penduduk') {
      return Number(
        (rows.reduce((s, r) => s + Number(r.kepadatan_penduduk || 0), 0) / rows.length).toFixed(1)
      );
    }
    return Number(
      (rows.reduce((s, r) => s + Number(r.ir_per_100rb || 0), 0) / rows.length).toFixed(2)
    );
  });

  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: periods,
      datasets: [
        {
          label:
            state.p5Indicator === 'kasus_dbd'
              ? 'Kasus DBD'
              : state.p5Indicator === 'kepadatan_penduduk'
              ? 'Kepadatan (jiwa/km²)'
              : 'IR (per 100 rb)',
          data: values,
          borderColor: '#0f766e',
          backgroundColor: 'rgba(15, 118, 110, 0.14)',
          fill: true,
          tension: 0.25,
          pointRadius: 4,
          pointBackgroundColor: '#0f766e',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { font: { size: 10 } } },
        x: { ticks: { font: { size: 10 } } },
      },
    },
  });
}

function openDetailDrawer(kodeKec) {
  const kec = state.data.kecamatan.find((k) => k.kode_kec === kodeKec);
  if (!kec) return;
  state.selectedKecCode = kodeKec;

  const agg = getKecAggregate(kodeKec);
  const badge = $('drawerRiskBadge');
  badge.textContent = `${kec.kelas_risiko} (${kec.skor_risiko})`;
  badge.style.background = colorForRisk(kec.kelas_risiko);
  badge.style.color = kec.kelas_risiko === 'Sangat Tinggi' ? '#ffffff' : '#0f172a';

  $('drawerTitle').textContent = `Kec. ${kec.nama_kec}`;

  const covTpsDisplay =
    state.dynamicTpsBuffer?.coverage_by_kode?.[kodeKec] !== undefined
      ? state.dynamicTpsBuffer.coverage_by_kode[kodeKec]
      : kec.cakupan_tps_500m_pct;

  const covDisplay =
    state.dynamicRsBuffer?.coverage_by_kode?.[kodeKec] !== undefined
      ? state.dynamicRsBuffer.coverage_by_kode[kodeKec]
      : kec.cakupan_rs_1km_pct;

  $('drawerBody').innerHTML = `
    <table class="stat-table">
      <tr><td>Luas Wilayah</td><td>${formatNum(kec.luas_km2, 2)} km²</td></tr>
      <tr><td>Total Kasus DBD</td><td>${formatNum(agg.totalDbd)} kasus</td></tr>
      <tr><td>Rata-rata IR DBD</td><td>${formatNum(agg.avgIr, 1)} / 100 rb</td></tr>
      <tr><td>Rata-rata Kepadatan</td><td>${formatNum(agg.avgPadat, 0)} jiwa/km²</td></tr>
      <tr><td>Titik TPS & TPA</td><td>${kec.jml_tps_tpa} titik</td></tr>
      <tr><td>Cakupan Buffer TPS</td><td>${formatNum(covTpsDisplay, 1)}%</td></tr>
      <tr><td>Jarak ke TPA Bakung</td><td>${formatNum(kec.jarak_tpa_km, 2)} km</td></tr>
      <tr><td>Jumlah RS di Wilayah</td><td>${kec.jml_faskes} RS</td></tr>
      <tr><td>Jarak RS Terdekat</td><td>${formatNum(kec.jarak_rs_km, 2)} km</td></tr>
      <tr><td>Cakupan Buffer RS</td><td>${formatNum(covDisplay, 1)}%</td></tr>
    </table>
    <div style="font-size:11px;background:#f8fafc;padding:8px;border-radius:8px;border:1px solid rgba(15,23,42,0.08);">
      <strong>Rincian Skor Komposit:</strong><br>
      DBD (35%): <strong>${kec.skor_dbd}</strong> · Padat (25%): <strong>${kec.skor_padat}</strong> ·
      Hujan (15%): <strong>${kec.skor_hujan}</strong> · P4 Sanitasi & Faskes (25%): <strong>${kec.skor_p4}</strong><br>
      <span style="color:#475569;">Sumber: ${kec.sumber_data} | CRS: EPSG:4326</span>
    </div>
  `;

  $('detailDrawer').classList.remove('hidden');
  renderTrendChart();
  renderAllMapLayers();
}

function activateTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-pane').forEach((p) => {
    p.classList.toggle('active', p.id === tabId);
  });
}

function syncPointCategoryOptions() {
  const type = $('ptLayerType').value;
  const sel = $('ptKategori');
  sel.innerHTML = KATEGORI_OPTIONS[type]
    .map((k) => `<option value="${k}">${k}</option>`)
    .join('');
}

function renderCrudPointList() {
  const filter = $('ptListFilter').value;
  const items = filter === 'faskes' ? state.data.faskes_rs : state.data.titik_sampah;
  const container = $('pointList');

  container.innerHTML = items
    .map(
      (item) => `
      <div class="crud-item">
        <div>
          <div class="crud-item-title">${item.nama} ${item.is_simulasi ? '<span class="sim-badge">UJI</span>' : ''}</div>
          <div class="crud-item-meta">${item.kategori} · Kec. ${item.kecamatan}</div>
        </div>
        <div class="crud-item-actions">
          <button class="icon-btn" onclick="focusPoint(${item.lat}, ${item.lng})">Lihat</button>
          <button class="icon-btn" onclick="editPoint('${filter}', ${item.id})">Edit</button>
          <button class="icon-btn danger" onclick="deletePoint('${filter}', ${item.id})">Hapus</button>
        </div>
      </div>
    `
    )
    .join('');
}

window.focusPoint = function (lat, lng) {
  state.map.setView([lat, lng], 15);
};

window.editPoint = function (type, id) {
  const list = type === 'faskes' ? state.data.faskes_rs : state.data.titik_sampah;
  const item = list.find((x) => x.id === id);
  if (!item) return;

  $('ptLayerType').value = type;
  syncPointCategoryOptions();
  $('ptEditId').value = String(item.id);
  $('ptKategori').value = item.kategori;
  $('ptNama').value = item.nama;
  $('ptLat').value = item.lat;
  $('ptLng').value = item.lng;
  $('ptKeterangan').value = item.keterangan || '';
  $('btnSavePoint').textContent = 'Simpan Perubahan';
  $('btnCancelEditPoint').classList.remove('hidden');
  activateTab('tabCrud');
};

window.deletePoint = async function (type, id) {
  if (!confirm('Hapus titik fitur ini dari PostgreSQL? Skor risiko akan dihitung ulang otomatis.')) {
    return;
  }
  const endpoint = type === 'faskes' ? `/api/faskes/${id}` : `/api/titik-sampah/${id}`;
  try {
    await apiFetch(endpoint, { method: 'DELETE' });
    showToast('Titik dihapus & skor kecamatan diperbarui.', 'success');
    await loadBootstrapData(false);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function populatePeriodCrudControls() {
  const periods = state.data.periods;
  const kecs = state.data.kecamatan;

  $('epPeriode').innerHTML = periods.map((p) => `<option value="${p}">${p}</option>`).join('');
  $('delPeriodeSelect').innerHTML = periods.map((p) => `<option value="${p}">${p}</option>`).join('');
  $('epKecamatan').innerHTML = kecs
    .map((k) => `<option value="${k.kode_kec}">${k.nama_kec}</option>`)
    .join('');

  if (periods.length) $('epPeriode').value = periods[periods.length - 1];
  if (periods.length) $('delPeriodeSelect').value = periods[periods.length - 1];
  syncEditPeriodInputs();
}

function syncEditPeriodInputs() {
  const per = $('epPeriode').value;
  const kec = $('epKecamatan').value;
  const row = state.data.runtun_waktu.find((r) => r.periode === per && r.kode_kec === kec);
  if (row) {
    $('epKasus').value = row.kasus_dbd;
    $('epPenduduk').value = row.jumlah_penduduk;
    $('epHujan').value = row.curah_hujan_mm;
  }
}

function bindEvents() {
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.subtab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.subtab).classList.add('active');
    });
  });

  $('basemapSelect').addEventListener('change', (e) => {
    state.map.removeLayer(BASEMAPS[state.activeBasemapKey]);
    state.activeBasemapKey = e.target.value;
    BASEMAPS[state.activeBasemapKey].addTo(state.map);
  });

  $('btnTogglePanel').addEventListener('click', () => {
    $('leftPanel').classList.toggle('collapsed');
  });

  $('btnCloseDrawer').addEventListener('click', () => {
    state.selectedKecCode = null;
    $('detailDrawer').classList.add('hidden');
    renderTrendChart();
    renderAllMapLayers();
  });

  $('btnResetChartScope').addEventListener('click', () => {
    state.selectedKecCode = null;
    $('detailDrawer').classList.add('hidden');
    renderTrendChart();
    renderAllMapLayers();
  });

  $('p3MetricSelect').addEventListener('change', (e) => {
    state.p3Variant = e.target.value;
    renderAllMapLayers();
  });

  [
    'chkKecamatan',
    'chkFaskes',
    'chkTps',
    'chkTpa',
    'chkBufferTps',
    'chkBufferRs',
    'chkBufferTpa',
    'chkLabels',
  ].forEach((id) => {
    $(id).addEventListener('change', renderAllMapLayers);
  });

  $('p5IndicatorSelect').addEventListener('change', (e) => {
    state.p5Indicator = e.target.value;
    renderAllMapLayers();
    renderTrendChart();
  });

  $('p5TimeSlider').addEventListener('input', (e) => {
    state.p5PeriodIndex = Number(e.target.value);
    if (state.mode !== 'P5') setMode('P5');
    else renderAllMapLayers();
  });

  $('btnPrevPeriod').addEventListener('click', () => {
    if (!state.data.periods.length) return;
    state.p5PeriodIndex = (state.p5PeriodIndex - 1 + state.data.periods.length) % state.data.periods.length;
    setMode('P5');
  });

  $('btnNextPeriod').addEventListener('click', () => {
    if (!state.data.periods.length) return;
    state.p5PeriodIndex = (state.p5PeriodIndex + 1) % state.data.periods.length;
    setMode('P5');
  });

  $('btnPlayPause').addEventListener('click', () => {
    if (state.playTimer) {
      clearInterval(state.playTimer);
      state.playTimer = null;
      $('btnPlayPause').innerHTML = '&#9654; Putar Tren';
      return;
    }
    if (state.mode !== 'P5') setMode('P5');
    $('btnPlayPause').innerHTML = '&#10074;&#10074; Jeda';
    state.playTimer = setInterval(() => {
      if (!state.data.periods.length) return;
      state.p5PeriodIndex = (state.p5PeriodIndex + 1) % state.data.periods.length;
      renderAllMapLayers();
    }, 1400);
  });

  const toggleRadius = () => {
    state.radiusMode = !state.radiusMode;
    state.pickCoordMode = false;
    $('btnQuickRadius').classList.toggle('active', state.radiusMode);
    $('btnToggleRadiusMode').textContent = state.radiusMode
      ? 'Mode Klik Aktif (Klik Peta)'
      : 'Aktifkan Klik Peta';
    $('map').style.cursor = state.radiusMode ? 'crosshair' : '';
    if (state.radiusMode) {
      activateTab('tabSpatial');
      showToast('Klik lokasi mana saja di peta untuk query radius SQL.', 'info');
    }
  };

  $('btnQuickRadius').addEventListener('click', toggleRadius);
  $('btnToggleRadiusMode').addEventListener('click', toggleRadius);

  $('btnClearRadius').addEventListener('click', () => {
    state.layers.radiusOverlay.clearLayers();
    $('radiusResultBox').textContent = 'Hasil query radius dibersihkan.';
  });

  $('btnRecomputeBuffer').addEventListener('click', async () => {
    const target = $('bufferTargetSelect').value || 'tps';
    const radiusM = Number($('bufferRadiusSelect').value || 500);
    try {
      const res = await apiFetch('/api/spatial/buffer', {
        method: 'POST',
        body: JSON.stringify({ target, radius_m: radiusM }),
      });
      const labelRad = radiusM >= 1000 ? `${radiusM / 1000} km` : `${radiusM} m`;
      if (target === 'faskes') {
        state.dynamicRsBuffer = res;
        $('lblBufRadius').textContent = labelRad;
        $('chkBufferRs').checked = true;
      } else {
        state.dynamicTpsBuffer = res;
        $('lblBufTpsRadius').textContent = labelRad;
        $('chkBufferTps').checked = true;
      }
      const targetName = target === 'faskes' ? 'Faskes RS' : 'Titik TPS & Sanitasi';
      $('bufferSummaryBox').innerHTML = `
        <strong>Buffer ${targetName} (${formatNum(radiusM)} m) dihitung ulang!</strong><br>
        Total Luas Zona Buffer: <strong>${formatNum(res.luas_km2, 2)} km²</strong>.
      `;
      renderAllMapLayers();
      if (state.selectedKecCode) openDetailDrawer(state.selectedKecCode);
      showToast(`Buffer ${targetName} ${radiusM} m diperbarui via Turf.js.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('ptLayerType').addEventListener('change', syncPointCategoryOptions);
  $('ptListFilter').addEventListener('change', renderCrudPointList);

  $('btnPickCoord').addEventListener('click', () => {
    state.pickCoordMode = true;
    state.radiusMode = false;
    $('btnQuickRadius').classList.remove('active');
    $('map').style.cursor = 'crosshair';
    $('btnPickCoord').textContent = 'Klik Titik di Peta Sekarang...';
    showToast('Klik peta untuk menentukan koordinat titik baru.', 'info');
  });

  $('btnCancelEditPoint').addEventListener('click', resetPointForm);

  $('pointForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('ptEditId').value;
    const type = $('ptLayerType').value;
    const payload = {
      nama: $('ptNama').value.trim(),
      kategori: $('ptKategori').value,
      lat: Number($('ptLat').value),
      lng: Number($('ptLng').value),
      keterangan: $('ptKeterangan').value.trim(),
      is_simulasi: true,
    };

    const base = type === 'faskes' ? '/api/faskes' : '/api/titik-sampah';
    const url = editId ? `${base}/${editId}` : base;
    const method = editId ? 'PUT' : 'POST';

    try {
      const res = await apiFetch(url, { method, body: JSON.stringify(payload) });
      const kecLabel = res.detected_kecamatan
        ? `Kec. ${res.detected_kecamatan.nama_kec}`
        : 'Di luar batas kota';
      showToast(`Data tersimpan ke PostgreSQL (${kecLabel}) & skor diperbarui.`, 'success');
      resetPointForm();
      state.layers.pickMarker.clearLayers();
      $('ptListFilter').value = type;
      if (type === 'titik_sampah') $('chkTps').checked = true;
      else $('chkFaskes').checked = true;
      await loadBootstrapData(false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('newPeriodForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const periode = $('npPeriode').value.trim();
    const mult = Number($('npMultiplier').value || 1.0);
    const latestPer = state.data.periods[state.data.periods.length - 1] || '2023';

    const items = state.data.kecamatan.map((k) => {
      const baseRow = state.data.runtun_waktu.find(
        (r) => r.kode_kec === k.kode_kec && r.periode === latestPer
      );
      const baseCases = Number(baseRow?.kasus_dbd || 10);
      const nextCases = Math.max(1, Math.round(baseCases * mult));
      const nextPdd = Math.round(Number(baseRow?.jumlah_penduduk || 50000) * 1.012);
      return {
        kode_kec: k.kode_kec,
        kasus_dbd: nextCases,
        jumlah_penduduk: nextPdd,
        curah_hujan_mm: Number(baseRow?.curah_hujan_mm || 1850),
      };
    });

    try {
      await apiFetch('/api/periode', {
        method: 'POST',
        body: JSON.stringify({ periode, items, is_simulasi: true }),
      });
      showToast(`Periode ${periode} ditambahkan ke PostgreSQL! Time slider P5 diperbarui.`, 'success');
      await loadBootstrapData(false);
      const idx = state.data.periods.indexOf(periode);
      if (idx >= 0) state.p5PeriodIndex = idx;
      setMode('P5');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('epPeriode').addEventListener('change', syncEditPeriodInputs);
  $('epKecamatan').addEventListener('change', syncEditPeriodInputs);

  $('editPeriodCellForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const per = $('epPeriode').value;
    const kec = $('epKecamatan').value;
    try {
      await apiFetch(`/api/periode/${encodeURIComponent(per)}/${encodeURIComponent(kec)}`, {
        method: 'PUT',
        body: JSON.stringify({
          kasus_dbd: Number($('epKasus').value),
          jumlah_penduduk: Number($('epPenduduk').value),
          curah_hujan_mm: Number($('epHujan').value),
        }),
      });
      showToast(`Nilai ${kec} (${per}) berhasil diupdate di PostgreSQL.`, 'success');
      await loadBootstrapData(false);
      const idx = state.data.periods.indexOf(per);
      if (idx >= 0) state.p5PeriodIndex = idx;
      renderAllMapLayers();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btnDeletePeriode').addEventListener('click', async () => {
    const per = $('delPeriodeSelect').value;
    if (!confirm(`Hapus seluruh data periode ${per} dari PostgreSQL?`)) return;
    try {
      await apiFetch(`/api/periode/${encodeURIComponent(per)}`, { method: 'DELETE' });
      showToast(`Periode ${per} berhasil dihapus.`, 'success');
      await loadBootstrapData(false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btnResetSimulasi').addEventListener('click', async () => {
    if (!confirm('Hapus seluruh titik & periode simulasi uji, dan kembalikan data asli 2019–2023?')) {
      return;
    }
    try {
      await apiFetch('/api/simulasi/reset', { method: 'POST' });
      showToast('Data simulasi direset ke baseline 2019–2023.', 'success');
      await loadBootstrapData(false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btnRetryConnect').addEventListener('click', () => loadBootstrapData(true));
}

function resetPointForm() {
  $('ptEditId').value = '';
  $('ptNama').value = '';
  $('ptLat').value = '';
  $('ptLng').value = '';
  $('ptKeterangan').value = '';
  $('btnSavePoint').textContent = 'Simpan ke PostgreSQL';
  $('btnCancelEditPoint').classList.add('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
  initMap();
  syncPointCategoryOptions();
  bindEvents();
  setMode('P4');
  loadBootstrapData(true);
});
