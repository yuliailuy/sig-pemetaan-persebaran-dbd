# -*- coding: utf-8 -*-
"""
Stage 1 & Stage 2 PyQGIS Pipeline — Project Akhir SIG 2026 (Kelompok 10)
Pemetaan Risiko DBD Kota Bandar Lampung (2019-2023)

Menjalankan:
1. Pre-processing batas kecamatan (Dissolve 21 -> 20 kecamatan, EPSG:32748),
   reproyeksi layer titik (Faskes RS, Titik Sampah/Sanitasi, TPA Bakung),
   join data runtun waktu 5 periode (DBD, Kepadatan Penduduk, Curah Hujan),
   perhitungan Incidence Rate (per 100.000 jiwa), analisis jarak terdekat RS & TPA,
   buffer layanan RS 1 km & buffer dampak TPA 3 km, serta skor risiko komposit.
2. Menyimpan seluruh layer bersih ke GeoPackage (EPSG:32748) & GeoJSON (EPSG:4326).
3. Membangun proyek QGIS 'SIG UAS.qgz' dengan Map Theme & simbologi Kraak 7.1
   serta 5 Print Layout A4 Landscape (grid koordinat EPSG:4326) dan ekspor PNG 300 DPI + PDF.
"""

import csv
import json
import math
import os
import sys

from qgis.core import (
    QgsApplication,
    QgsCategorizedSymbolRenderer,
    QgsClassificationQuantile,
    QgsCoordinateReferenceSystem,
    QgsCoordinateTransform,
    QgsCoordinateTransformContext,
    QgsExpression,
    QgsFeature,
    QgsField,
    QgsFillSymbol,
    QgsGeometry,
    QgsGraduatedSymbolRenderer,
    QgsLayerTreeLayer,
    QgsLayerTreeModel,
    QgsLayoutExporter,
    QgsLayoutItemLabel,
    QgsLayoutItemLegend,
    QgsLayoutItemMap,
    QgsLayoutItemMapGrid,
    QgsLayoutItemPicture,
    QgsLayoutItemScaleBar,
    QgsLayoutItemShape,
    QgsLayoutMeasurement,
    QgsLayoutPoint,
    QgsLayoutSize,
    QgsLegendStyle,
    QgsMapLayerLegendUtils,
    QgsMapThemeCollection,
    QgsMarkerSymbol,
    QgsPalLayerSettings,
    QgsPointXY,
    QgsPrintLayout,
    QgsProject,
    QgsProperty,
    QgsRectangle,
    QgsRendererCategory,
    QgsRendererRange,
    QgsSimpleFillSymbolLayer,
    QgsSimpleLineSymbolLayer,
    QgsSimpleMarkerSymbolLayer,
    QgsSingleSymbolRenderer,
    QgsTextBufferSettings,
    QgsTextFormat,
    QgsUnitTypes,
    QgsVectorDataProvider,
    QgsVectorFileWriter,
    QgsVectorLayer,
    QgsVectorLayerSimpleLabeling,
)
from qgis.PyQt.QtCore import QMetaType, Qt, QVariant
from qgis.PyQt.QtGui import QColor, QFont

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW_DIR = os.path.join(ROOT_DIR, "data_raw")
QGIS_DIR = os.path.join(ROOT_DIR, "qgis")
EXPORT_DIR = os.path.join(QGIS_DIR, "exports")
GEOJSON_DIR = os.path.join(ROOT_DIR, "geojson")

os.makedirs(EXPORT_DIR, exist_ok=True)
os.makedirs(GEOJSON_DIR, exist_ok=True)

GPKG_PATH = os.path.join(QGIS_DIR, "SIG_UAS_BandarLampung.gpkg")
QGZ_PATH = os.path.join(QGIS_DIR, "SIG UAS.qgz")

CRS_UTM = QgsCoordinateReferenceSystem("EPSG:32748")
CRS_WGS = QgsCoordinateReferenceSystem("EPSG:4326")


def read_csv_dict(path, key_col="NAMOBJ"):
    rows = {}
    with open(path, encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            rows[row[key_col].strip().upper()] = row
    return rows


def to_float(val, default=0.0):
    try:
        return float(val)
    except Exception:
        return default


def to_int(val, default=0):
    try:
        return int(round(float(val)))
    except Exception:
        return default


def quantile_scores(values_by_key, num_classes=4):
    """Assign 1..4 quantile rank scores matching sorted order (5 items per bin for 20 kec)."""
    ordered = sorted(values_by_key.items(), key=lambda x: x[1])
    scores = {}
    n = len(ordered)
    for idx, (k, _) in enumerate(ordered):
        bin_idx = min(num_classes, int(idx * num_classes // n) + 1)
        scores[k] = bin_idx
    return scores


def write_layer_to_gpkg(layer, gpkg_path, layer_name, overwrite_file=False):
    opts = QgsVectorFileWriter.SaveVectorOptions()
    opts.driverName = "GPKG"
    opts.layerName = layer_name
    opts.fileEncoding = "UTF-8"
    if overwrite_file or not os.path.exists(gpkg_path):
        opts.actionOnExistingFile = QgsVectorFileWriter.CreateOrOverwriteFile
    else:
        opts.actionOnExistingFile = QgsVectorFileWriter.CreateOrOverwriteLayer
    err, msg, _, _ = QgsVectorFileWriter.writeAsVectorFormatV3(
        layer, gpkg_path, QgsProject.instance().transformContext(), opts
    )
    if err != QgsVectorFileWriter.NoError:
        raise RuntimeError(f"Failed writing GPKG layer {layer_name}: {msg}")


def export_layer_geojson_4326(layer, out_path):
    opts = QgsVectorFileWriter.SaveVectorOptions()
    opts.driverName = "GeoJSON"
    opts.fileEncoding = "UTF-8"
    opts.ct = QgsCoordinateTransform(layer.crs(), CRS_WGS, QgsProject.instance())
    opts.layerOptions = ["RFC7946=YES", "COORDINATE_PRECISION=6"]
    err, msg, _, _ = QgsVectorFileWriter.writeAsVectorFormatV3(
        layer, out_path, QgsProject.instance().transformContext(), opts
    )
    if err != QgsVectorFileWriter.NoError:
        raise RuntimeError(f"Failed writing GeoJSON {out_path}: {msg}")


def stage1_process():
    print("=== TAHAP 1: PRE-PROCESSING & ANALISIS SPASIAL ===")

    # 1. Load raw shapefile and dissolve by NAMOBJ (21 -> 20 kecamatan)
    shp_path = os.path.join(RAW_DIR, "BandarLampung.shp")
    raw_kec = QgsVectorLayer(shp_path, "raw_kec", "ogr")
    assert raw_kec.isValid(), "BandarLampung.shp invalid"

    # Also load CSV tables
    csv_dbd = read_csv_dict(os.path.join(RAW_DIR, "Data_DBD_Bandar_Lampung_2019_2023_QGIS_3.csv"))
    csv_pad = read_csv_dict(os.path.join(RAW_DIR, "Data_Kepadatan_Penduduk_Bandar_Lampung_2019_2023_QGIS_4.csv"))
    csv_ch = read_csv_dict(os.path.join(RAW_DIR, "Data_Curah_Hujan_Bandar_Lampung_2019_2023_QGIS.csv"))

    # Group & dissolve geometries by NAMOBJ in EPSG:32748
    ct_to_utm = QgsCoordinateTransform(raw_kec.crs(), CRS_UTM, QgsProject.instance())
    geoms_by_namobj = {}
    for feat in raw_kec.getFeatures():
        namobj = str(feat["NAMOBJ"]).strip().upper()
        g = QgsGeometry(feat.geometry())
        if raw_kec.crs() != CRS_UTM:
            g.transform(ct_to_utm)
        if not g.isGeosValid():
            g = g.makeValid()
        geoms_by_namobj.setdefault(namobj, []).append(g)

    dissolved_geoms = {}
    for namobj, glist in geoms_by_namobj.items():
        merged = QgsGeometry.unaryUnion(glist)
        if not merged.isGeosValid():
            merged = merged.makeValid()
        dissolved_geoms[namobj] = merged
    print(f"Dissolved BandarLampung.shp: {raw_kec.featureCount()} -> {len(dissolved_geoms)} kecamatan (EPSG:32748)")

    # 2. Load point layers into memory layers in EPSG:32748
    # 2a. Faskes RS from raw GPKG or rumahsakitkota.geojsonl (use clean GPKG faskes_rs which preserves kecamatan mapping)
    raw_gpkg = os.path.join(RAW_DIR, "SIG_UAS_BandarLampung.gpkg")
    src_faskes = QgsVectorLayer(f"{raw_gpkg}|layername=faskes_rs", "faskes_src", "ogr")
    src_tps = QgsVectorLayer(f"{raw_gpkg}|layername=titik_sampah_sanitasi", "tps_src", "ogr")
    src_tpa = QgsVectorLayer(f"{raw_gpkg}|layername=tpa_sampah", "tpa_src", "ogr")
    assert src_faskes.isValid() and src_tps.isValid() and src_tpa.isValid()

    def clone_to_memory(src_lyr, name, geom_type="Point"):
        mem = QgsVectorLayer(f"{geom_type}?crs=EPSG:32748", name, "memory")
        pr = mem.dataProvider()
        fields = [f for f in src_lyr.fields() if f.name().lower() != "fid"]
        pr.addAttributes(fields)
        mem.updateFields()
        ct = QgsCoordinateTransform(src_lyr.crs(), CRS_UTM, QgsProject.instance())
        feats = []
        for f in src_lyr.getFeatures():
            nf = QgsFeature(mem.fields())
            g = QgsGeometry(f.geometry())
            if src_lyr.crs() != CRS_UTM:
                g.transform(ct)
            nf.setGeometry(g)
            nf.setAttributes([f[fld.name()] for fld in fields])
            feats.append(nf)
        pr.addFeatures(feats)
        mem.updateExtents()
        return mem

    faskes_lyr = clone_to_memory(src_faskes, "faskes_rs")
    tps_lyr = clone_to_memory(src_tps, "titik_sampah_sanitasi")
    tpa_lyr = clone_to_memory(src_tpa, "tpa_sampah")

    # 3. Buffer 500 m around Titik TPS/Sanitasi (Fokus Utama), Buffer 3 km TPA Bakung, & Buffer 1 km Faskes RS
    tps_buffers = [f.geometry().buffer(500.0, 24) for f in tps_lyr.getFeatures()]
    tps_buffer_union = QgsGeometry.unaryUnion(tps_buffers)
    if not tps_buffer_union.isGeosValid():
        tps_buffer_union = tps_buffer_union.makeValid()

    buf_tps_lyr = QgsVectorLayer("MultiPolygon?crs=EPSG:32748", "buffer_tps_500m", "memory")
    buf_tps_pr = buf_tps_lyr.dataProvider()
    buf_tps_pr.addAttributes([
        QgsField("nama", QMetaType.Type.QString),
        QgsField("radius_m", QMetaType.Type.Int),
        QgsField("luas_km2", QMetaType.Type.Double),
    ])
    buf_tps_lyr.updateFields()
    btps = QgsFeature(buf_tps_lyr.fields())
    btps.setGeometry(tps_buffer_union)
    btps.setAttributes(["Zona Pengaruh TPS & Sanitasi (Radius 500 m)", 500, round(tps_buffer_union.area() / 1e6, 2)])
    buf_tps_pr.addFeatures([btps])
    buf_tps_lyr.updateExtents()

    rs_buffers = [f.geometry().buffer(1000.0, 24) for f in faskes_lyr.getFeatures()]
    rs_buffer_union = QgsGeometry.unaryUnion(rs_buffers)
    if not rs_buffer_union.isGeosValid():
        rs_buffer_union = rs_buffer_union.makeValid()

    buf_rs_lyr = QgsVectorLayer("MultiPolygon?crs=EPSG:32748", "buffer_faskes_1km", "memory")
    buf_rs_pr = buf_rs_lyr.dataProvider()
    buf_rs_pr.addAttributes([
        QgsField("nama", QMetaType.Type.QString),
        QgsField("radius_m", QMetaType.Type.Int),
        QgsField("luas_km2", QMetaType.Type.Double),
    ])
    buf_rs_lyr.updateFields()
    bf = QgsFeature(buf_rs_lyr.fields())
    bf.setGeometry(rs_buffer_union)
    bf.setAttributes(["Zona Layanan Faskes RS (Radius 1 km)", 1000, round(rs_buffer_union.area() / 1e6, 2)])
    buf_rs_pr.addFeatures([bf])
    buf_rs_lyr.updateExtents()

    tpa_geom = next(tpa_lyr.getFeatures()).geometry()
    tpa_buf_geom = tpa_geom.buffer(3000.0, 32)
    buf_tpa_lyr = QgsVectorLayer("Polygon?crs=EPSG:32748", "buffer_tpa_3km", "memory")
    buf_tpa_pr = buf_tpa_lyr.dataProvider()
    buf_tpa_pr.addAttributes([
        QgsField("nama", QMetaType.Type.QString),
        QgsField("radius_m", QMetaType.Type.Int),
        QgsField("luas_km2", QMetaType.Type.Double),
    ])
    buf_tpa_lyr.updateFields()
    btf = QgsFeature(buf_tpa_lyr.fields())
    btf.setGeometry(tpa_buf_geom)
    btf.setAttributes(["Zona Dampak TPA Bakung (Radius 3 km)", 3000, round(tpa_buf_geom.area() / 1e6, 2)])
    buf_tpa_pr.addFeatures([btf])
    buf_tpa_lyr.updateExtents()

    # 4. Spatial metrics per kecamatan
    faskes_geoms = [f.geometry() for f in faskes_lyr.getFeatures()]
    tps_geoms = [f.geometry() for f in tps_lyr.getFeatures()]

    metrics = {}
    for namobj, geom in sorted(dissolved_geoms.items()):
        luas_km2 = round(geom.area() / 1e6, 2)
        dbd_row = csv_dbd[namobj]
        pad_row = csv_pad[namobj]
        ch_row = csv_ch[namobj]

        kec_name = pad_row["Kecamatan"].strip()
        dbd_vals = [to_int(dbd_row[f"dbd_{y}"]) for y in range(2019, 2024)]
        tot_dbd = sum(dbd_vals)
        rata_dbd = round(tot_dbd / 5.0, 2)

        pad_vals = [to_float(pad_row[f"kepadatan_{y}"]) for y in range(2019, 2024)]
        rata_pad = round(sum(pad_vals) / 5.0, 1)
        pdd_vals = [to_int(pad_row[f"penduduk_{y}"]) for y in range(2019, 2024)]
        rata_pdd = int(round(sum(pdd_vals) / 5.0))

        ch_vals = [to_float(ch_row[f"ch_{y}"]) for y in range(2019, 2024)]
        rata_ch_thn = round(sum(ch_vals) / 5.0, 2)
        rata_ch_bln = round(rata_ch_thn / 12.0, 2)

        ir_vals = [
            round((dbd_vals[i] / pdd_vals[i]) * 100000.0, 2) if pdd_vals[i] > 0 else 0.0
            for i in range(5)
        ]
        rata_ir = round(sum(ir_vals) / 5.0, 2)

        centroid = geom.centroid()
        jml_faskes = sum(1 for fg in faskes_geoms if geom.contains(fg))
        jarak_rs_km = round(min(centroid.distance(fg) for fg in faskes_geoms) / 1000.0, 2)
        jml_tps_tpa = sum(1 for tg in tps_geoms if geom.contains(tg)) + (1 if geom.contains(tpa_geom) else 0)
        jarak_tpa_km = round(centroid.distance(tpa_geom) / 1000.0, 2)

        # Coverage % of TPS 500 m buffer (utama) and RS 1 km buffer
        inter_tps = geom.intersection(tps_buffer_union)
        cakupan_tps_500m_pct = round((inter_tps.area() / geom.area()) * 100.0, 1) if geom.area() > 0 else 0.0
        inter = geom.intersection(rs_buffer_union)
        cakupan_rs_1km_pct = round((inter.area() / geom.area()) * 100.0, 1) if geom.area() > 0 else 0.0

        metrics[namobj] = {
            "NAMOBJ": namobj,
            "Kecamatan": kec_name,
            "luas_km2": luas_km2,
            "dbd": dbd_vals,
            "total_dbd_2019_2023": tot_dbd,
            "rata2_dbd": rata_dbd,
            "pad": pad_vals,
            "rata2_kepadatan": rata_pad,
            "pdd": pdd_vals,
            "rata2_penduduk": rata_pdd,
            "ch": ch_vals,
            "rata2_ch_tahunan": rata_ch_thn,
            "rata2_ch_bulanan": rata_ch_bln,
            "ir": ir_vals,
            "rata2_ir": rata_ir,
            "jml_faskes": jml_faskes,
            "jarak_rs_km": jarak_rs_km,
            "jml_tps_tpa": jml_tps_tpa,
            "jarak_tpa_km": jarak_tpa_km,
            "cakupan_tps_500m_pct": cakupan_tps_500m_pct,
            "cakupan_rs_1km_pct": cakupan_rs_1km_pct,
        }

    # Quantile scores matching existing project methodology
    skor_dbd_map = quantile_scores({k: v["total_dbd_2019_2023"] for k, v in metrics.items()}, 4)
    skor_pad_map = quantile_scores({k: v["rata2_kepadatan"] for k, v in metrics.items()}, 4)

    for k, m in metrics.items():
        m["skor_dbd"] = skor_dbd_map[k]
        m["skor_padat"] = skor_pad_map[k]
        m["skor_hujan"] = 2  # Sedang (1500 - 2500 mm/thn)

        # Skor faskes (kerentanan akses faskes)
        if m["jml_faskes"] >= 2:
            sf = 1
        elif m["jml_faskes"] == 1:
            sf = 2
        elif m["jarak_rs_km"] <= 1.0:
            sf = 2
        elif m["jarak_rs_km"] <= 3.0:
            sf = 3
        else:
            sf = 4
        m["skor_faskes"] = sf

        # Skor sampah (kedekatan TPA <= 3.5 km -> 4; tps >= 2 atau kepadatan >= 18000 -> 3; else 2)
        if m["jarak_tpa_km"] <= 3.5:
            ss = 4
        elif m["jml_tps_tpa"] >= 2 or m["rata2_kepadatan"] >= 18000:
            ss = 3
        else:
            ss = 2
        m["skor_sampah"] = ss

        m["skor_p4"] = round(0.6 * ss + 0.4 * sf, 2)
        sr = round(0.35 * m["skor_dbd"] + 0.25 * m["skor_padat"] + 0.15 * m["skor_hujan"] + 0.25 * m["skor_p4"], 2)
        m["skor_risiko"] = sr
        if sr >= 2.75:
            kr = "Sangat Tinggi"
        elif sr >= 2.40:
            kr = "Tinggi"
        elif sr >= 2.00:
            kr = "Sedang"
        else:
            kr = "Rendah"
        m["kelas_risiko"] = kr

    # 5. Build final kecamatan polygon layer & centroid_dbd layer
    kec_fields = [
        QgsField("NAMOBJ", QMetaType.Type.QString),
        QgsField("Kecamatan", QMetaType.Type.QString),
        QgsField("luas_km2", QMetaType.Type.Double),
        QgsField("dbd_2019", QMetaType.Type.Int),
        QgsField("dbd_2020", QMetaType.Type.Int),
        QgsField("dbd_2021", QMetaType.Type.Int),
        QgsField("dbd_2022", QMetaType.Type.Int),
        QgsField("dbd_2023", QMetaType.Type.Int),
        QgsField("total_dbd_2019_2023", QMetaType.Type.Int),
        QgsField("rata2_dbd", QMetaType.Type.Double),
        QgsField("kepadatan_2019", QMetaType.Type.Double),
        QgsField("kepadatan_2020", QMetaType.Type.Double),
        QgsField("kepadatan_2021", QMetaType.Type.Double),
        QgsField("kepadatan_2022", QMetaType.Type.Double),
        QgsField("kepadatan_2023", QMetaType.Type.Double),
        QgsField("rata2_kepadatan", QMetaType.Type.Double),
        QgsField("penduduk_2019", QMetaType.Type.Int),
        QgsField("penduduk_2020", QMetaType.Type.Int),
        QgsField("penduduk_2021", QMetaType.Type.Int),
        QgsField("penduduk_2022", QMetaType.Type.Int),
        QgsField("penduduk_2023", QMetaType.Type.Int),
        QgsField("rata2_penduduk", QMetaType.Type.Int),
        QgsField("ch_2019", QMetaType.Type.Double),
        QgsField("ch_2020", QMetaType.Type.Double),
        QgsField("ch_2021", QMetaType.Type.Double),
        QgsField("ch_2022", QMetaType.Type.Double),
        QgsField("ch_2023", QMetaType.Type.Double),
        QgsField("rata2_ch_tahunan", QMetaType.Type.Double),
        QgsField("rata2_ch_bulanan", QMetaType.Type.Double),
        QgsField("ir_2019", QMetaType.Type.Double),
        QgsField("ir_2020", QMetaType.Type.Double),
        QgsField("ir_2021", QMetaType.Type.Double),
        QgsField("ir_2022", QMetaType.Type.Double),
        QgsField("ir_2023", QMetaType.Type.Double),
        QgsField("rata2_ir", QMetaType.Type.Double),
        QgsField("jml_faskes", QMetaType.Type.Int),
        QgsField("jarak_rs_km", QMetaType.Type.Double),
        QgsField("cakupan_rs_1km_pct", QMetaType.Type.Double),
        QgsField("jml_tps_tpa", QMetaType.Type.Int),
        QgsField("jarak_tpa_km", QMetaType.Type.Double),
        QgsField("cakupan_tps_500m_pct", QMetaType.Type.Double),
        QgsField("skor_dbd", QMetaType.Type.Int),
        QgsField("skor_padat", QMetaType.Type.Int),
        QgsField("skor_hujan", QMetaType.Type.Int),
        QgsField("skor_sampah", QMetaType.Type.Int),
        QgsField("skor_faskes", QMetaType.Type.Int),
        QgsField("skor_p4", QMetaType.Type.Double),
        QgsField("skor_risiko", QMetaType.Type.Double),
        QgsField("kelas_risiko", QMetaType.Type.QString),
    ]

    kec_lyr = QgsVectorLayer("MultiPolygon?crs=EPSG:32748", "kecamatan_dbd_lengkap", "memory")
    kec_pr = kec_lyr.dataProvider()
    kec_pr.addAttributes(kec_fields)
    kec_lyr.updateFields()

    cen_lyr = QgsVectorLayer("Point?crs=EPSG:32748", "centroid_dbd", "memory")
    cen_pr = cen_lyr.dataProvider()
    cen_pr.addAttributes([
        QgsField("NAMOBJ", QMetaType.Type.QString),
        QgsField("Kecamatan", QMetaType.Type.QString),
        QgsField("total_dbd_2019_2023", QMetaType.Type.Int),
        QgsField("rata2_dbd", QMetaType.Type.Double),
        QgsField("rata2_ir", QMetaType.Type.Double),
    ])
    cen_lyr.updateFields()

    kec_feats = []
    cen_feats = []
    csv_rows = []
    for namobj, m in sorted(metrics.items()):
        geom = dissolved_geoms[namobj]
        attrs = [
            m["NAMOBJ"], m["Kecamatan"], m["luas_km2"],
            *m["dbd"], m["total_dbd_2019_2023"], m["rata2_dbd"],
            *m["pad"], m["rata2_kepadatan"],
            *m["pdd"], m["rata2_penduduk"],
            *m["ch"], m["rata2_ch_tahunan"], m["rata2_ch_bulanan"],
            *m["ir"], m["rata2_ir"],
            m["jml_faskes"], m["jarak_rs_km"], m["cakupan_rs_1km_pct"],
            m["jml_tps_tpa"], m["jarak_tpa_km"], m["cakupan_tps_500m_pct"],
            m["skor_dbd"], m["skor_padat"], m["skor_hujan"],
            m["skor_sampah"], m["skor_faskes"], m["skor_p4"],
            m["skor_risiko"], m["kelas_risiko"],
        ]
        f = QgsFeature(kec_lyr.fields())
        f.setGeometry(geom)
        f.setAttributes(attrs)
        kec_feats.append(f)

        pos = geom.pointOnSurface()
        cf = QgsFeature(cen_lyr.fields())
        cf.setGeometry(pos)
        cf.setAttributes([m["NAMOBJ"], m["Kecamatan"], m["total_dbd_2019_2023"], m["rata2_dbd"], m["rata2_ir"]])
        cen_feats.append(cf)

        csv_rows.append(dict(zip([fld.name() for fld in kec_fields], attrs)))

    kec_pr.addFeatures(kec_feats)
    kec_lyr.updateExtents()
    cen_pr.addFeatures(cen_feats)
    cen_lyr.updateExtents()

    # 6. Write GeoPackage (EPSG:32748)
    write_layer_to_gpkg(kec_lyr, GPKG_PATH, "kecamatan_dbd_lengkap", overwrite_file=True)
    write_layer_to_gpkg(faskes_lyr, GPKG_PATH, "faskes_rs")
    write_layer_to_gpkg(tps_lyr, GPKG_PATH, "titik_sampah_sanitasi")
    write_layer_to_gpkg(tpa_lyr, GPKG_PATH, "tpa_sampah")
    write_layer_to_gpkg(buf_tps_lyr, GPKG_PATH, "buffer_tps_500m")
    write_layer_to_gpkg(buf_rs_lyr, GPKG_PATH, "buffer_faskes_1km")
    write_layer_to_gpkg(buf_tpa_lyr, GPKG_PATH, "buffer_tpa_3km")
    write_layer_to_gpkg(cen_lyr, GPKG_PATH, "centroid_dbd")
    print(f"Saved GeoPackage: {GPKG_PATH}")

    # 7. Export GeoJSONs (EPSG:4326) & CSV
    export_layer_geojson_4326(kec_lyr, os.path.join(GEOJSON_DIR, "kecamatan_dbd_lengkap.geojson"))
    export_layer_geojson_4326(faskes_lyr, os.path.join(GEOJSON_DIR, "faskes_rs.geojson"))
    export_layer_geojson_4326(tps_lyr, os.path.join(GEOJSON_DIR, "titik_sampah_sanitasi.geojson"))
    export_layer_geojson_4326(tpa_lyr, os.path.join(GEOJSON_DIR, "tpa_sampah.geojson"))
    export_layer_geojson_4326(buf_tps_lyr, os.path.join(GEOJSON_DIR, "buffer_tps_500m.geojson"))
    export_layer_geojson_4326(buf_rs_lyr, os.path.join(GEOJSON_DIR, "buffer_faskes_1km.geojson"))
    export_layer_geojson_4326(buf_tpa_lyr, os.path.join(GEOJSON_DIR, "buffer_tpa_3km.geojson"))
    export_layer_geojson_4326(cen_lyr, os.path.join(GEOJSON_DIR, "centroid_dbd.geojson"))

    csv_out = os.path.join(GEOJSON_DIR, "hasil_analisis_dbd.csv")
    with open(csv_out, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(csv_rows[0].keys()))
        writer.writeheader()
        writer.writerows(csv_rows)
    print(f"Exported GeoJSON (EPSG:4326) & CSV to: {GEOJSON_DIR}")


def make_label_settings(field_name="Kecamatan", size_pt=7.5, bold=True, color="#1f2937"):
    pal = QgsPalLayerSettings()
    pal.fieldName = field_name
    pal.enabled = True
    fmt = QgsTextFormat()
    font = QFont("Arial", int(size_pt))
    font.setPointSizeF(size_pt)
    font.setBold(bold)
    fmt.setFont(font)
    fmt.setSize(size_pt)
    fmt.setColor(QColor(color))
    buf = QgsTextBufferSettings()
    buf.setEnabled(True)
    buf.setSize(0.9)
    buf.setColor(QColor("#ffffff"))
    fmt.setBuffer(buf)
    pal.setFormat(fmt)
    return QgsVectorLayerSimpleLabeling(pal)


def style_p1_lokasi(layer):
    # Single neutral administrative fill with crisp dark border + labels
    sym = QgsFillSymbol.createSimple({
        "color": "#e2ecf5",
        "outline_color": "#334155",
        "outline_width": "0.35",
    })
    layer.setRenderer(QgsSingleSymbolRenderer(sym))
    layer.setLabeling(make_label_settings("Kecamatan", 7.8, True, "#0f172a"))
    layer.setLabelsEnabled(True)


def style_p2_faskes(layer):
    cats = []
    specs = [
        ("Rumah Sakit Umum", "cross2", "#dc2626", "4.0", "Rumah Sakit Umum"),
        ("Rumah Sakit Khusus", "circle", "#0284c7", "3.4", "Rumah Sakit Khusus / PMI"),
    ]
    for val, shape, color, sz, label in specs:
        sym = QgsMarkerSymbol.createSimple({
            "name": shape,
            "color": color,
            "outline_color": "#ffffff" if shape == "circle" else color,
            "outline_width": "0.4" if shape == "circle" else "0.7",
            "size": sz,
        })
        cats.append(QgsRendererCategory(val, sym, label))
    layer.setRenderer(QgsCategorizedSymbolRenderer("REMARK", cats))


def style_p2_tps(layer):
    cats = []
    specs = [
        ("TPS Pasar / Komersial", "square", "#ea580c", "2.9", "TPS Pasar / Komersial"),
        ("TPS Permukiman", "diamond", "#854d0e", "3.2", "TPS Permukiman (Digitasi)"),
        ("Fasilitas Pengelolaan Sampah", "pentagon", "#7c3aed", "3.6", "Fasilitas Pengelolaan Sampah (UPT/DLH)"),
    ]
    for val, shape, color, sz, label in specs:
        sym = QgsMarkerSymbol.createSimple({
            "name": shape,
            "color": color,
            "outline_color": "#1e293b",
            "outline_width": "0.3",
            "size": sz,
        })
        cats.append(QgsRendererCategory(val, sym, label))
    layer.setRenderer(QgsCategorizedSymbolRenderer("kategori", cats))


def style_tpa(layer):
    sym = QgsMarkerSymbol.createSimple({
        "name": "triangle",
        "color": "#991b1b",
        "outline_color": "#ffffff",
        "outline_width": "0.4",
        "size": "4.6",
    })
    layer.setRenderer(QgsSingleSymbolRenderer(sym))
    layer.setLabeling(make_label_settings("'TPA Bakung'", 7.5, True, "#7f1d1d"))
    layer.setLabelsEnabled(True)


def style_p3_kepadatan(layer):
    ranges = [
        QgsRendererRange(0, 4230, QgsFillSymbol.createSimple({"color": "#fef9c3", "outline_color": "#334155", "outline_width": "0.3"}), "3.070 – 4.230 jiwa/km² (Rendah)"),
        QgsRendererRange(4230.01, 6900, QgsFillSymbol.createSimple({"color": "#fdba74", "outline_color": "#334155", "outline_width": "0.3"}), "4.231 – 6.900 jiwa/km² (Sedang)"),
        QgsRendererRange(6900.01, 12350, QgsFillSymbol.createSimple({"color": "#f97316", "outline_color": "#334155", "outline_width": "0.3"}), "6.901 – 12.350 jiwa/km² (Padat)"),
        QgsRendererRange(12350.01, 30000, QgsFillSymbol.createSimple({"color": "#b91c1c", "outline_color": "#334155", "outline_width": "0.3"}), "12.351 – 20.611 jiwa/km² (Sangat Padat)"),
    ]
    layer.setRenderer(QgsGraduatedSymbolRenderer("rata2_kepadatan", ranges))
    layer.setLabeling(make_label_settings("Kecamatan", 7.2, True, "#111827"))
    layer.setLabelsEnabled(True)


def style_p3b_dbd_proportional(layer):
    # Kraak 7.1: Rasio Absolut -> Simbol Titik Proporsional (Range-graded size)
    ranges = [
        QgsRendererRange(70, 135, QgsMarkerSymbol.createSimple({"name": "circle", "color": "30,64,175,185", "outline_color": "#ffffff", "outline_width": "0.45", "size": "3.2"}), "74 – 132 kasus (Rendah)"),
        QgsRendererRange(135.01, 190, QgsMarkerSymbol.createSimple({"name": "circle", "color": "30,64,175,185", "outline_color": "#ffffff", "outline_width": "0.45", "size": "5.2"}), "133 – 187 kasus (Sedang)"),
        QgsRendererRange(190.01, 230, QgsMarkerSymbol.createSimple({"name": "circle", "color": "30,64,175,185", "outline_color": "#ffffff", "outline_width": "0.45", "size": "7.4"}), "188 – 227 kasus (Tinggi)"),
        QgsRendererRange(230.01, 600, QgsMarkerSymbol.createSimple({"name": "circle", "color": "30,64,175,185", "outline_color": "#ffffff", "outline_width": "0.45", "size": "9.8"}), "228 – 537 kasus (Sangat Tinggi)"),
    ]
    r = QgsGraduatedSymbolRenderer("total_dbd_2019_2023", ranges)
    layer.setRenderer(r)


def style_p4_risiko(layer):
    ranges = [
        QgsRendererRange(0, 1.999, QgsFillSymbol.createSimple({"color": "#16a34a", "outline_color": "#1e293b", "outline_width": "0.3"}), "Rendah (< 2,00)"),
        QgsRendererRange(2.00, 2.399, QgsFillSymbol.createSimple({"color": "#fde047", "outline_color": "#1e293b", "outline_width": "0.3"}), "Sedang (2,00 – 2,39)"),
        QgsRendererRange(2.40, 2.749, QgsFillSymbol.createSimple({"color": "#fb923c", "outline_color": "#1e293b", "outline_width": "0.3"}), "Tinggi (2,40 – 2,74)"),
        QgsRendererRange(2.75, 5.00, QgsFillSymbol.createSimple({"color": "#dc2626", "outline_color": "#1e293b", "outline_width": "0.3"}), "Sangat Tinggi (>= 2,75)"),
    ]
    layer.setRenderer(QgsGraduatedSymbolRenderer("skor_risiko", ranges))
    layer.setLabeling(make_label_settings("Kecamatan", 7.2, True, "#0f172a"))
    layer.setLabelsEnabled(True)


def style_p5_ir_2023(layer):
    # Rasio Relatif: Incidence Rate DBD per 100.000 penduduk (2023)
    ranges = [
        QgsRendererRange(0, 10.0, QgsFillSymbol.createSimple({"color": "#eff6ff", "outline_color": "#334155", "outline_width": "0.3"}), "< 10,0 per 100 rb jiwa (Rendah)"),
        QgsRendererRange(10.01, 20.0, QgsFillSymbol.createSimple({"color": "#93c5fd", "outline_color": "#334155", "outline_width": "0.3"}), "10,1 – 20,0 per 100 rb jiwa (Sedang)"),
        QgsRendererRange(20.01, 30.0, QgsFillSymbol.createSimple({"color": "#2563eb", "outline_color": "#334155", "outline_width": "0.3"}), "20,1 – 30,0 per 100 rb jiwa (Tinggi)"),
        QgsRendererRange(30.01, 200.0, QgsFillSymbol.createSimple({"color": "#1e3a8a", "outline_color": "#334155", "outline_width": "0.3"}), "> 30,0 per 100 rb jiwa (Sangat Tinggi)"),
    ]
    layer.setRenderer(QgsGraduatedSymbolRenderer("ir_2023", ranges))
    layer.setLabeling(make_label_settings("Kecamatan", 7.2, True, "#0f172a"))
    layer.setLabelsEnabled(True)


def style_buffer_tps(layer):
    sym = QgsFillSymbol.createSimple({
        "color": "124,58,237,38",
        "outline_color": "#5b21b6",
        "outline_style": "dash",
        "outline_width": "0.5",
    })
    layer.setRenderer(QgsSingleSymbolRenderer(sym))


def style_buffer_rs(layer):
    sym = QgsFillSymbol.createSimple({
        "color": "14,165,233,35",
        "outline_color": "#0284c7",
        "outline_style": "dash",
        "outline_width": "0.45",
    })
    layer.setRenderer(QgsSingleSymbolRenderer(sym))


def apply_label_format(lbl, size_pt, bold=False, color="#0f172a"):
    fmt = QgsTextFormat()
    font = QFont("Arial", int(round(size_pt)))
    font.setPointSizeF(size_pt)
    font.setBold(bold)
    fmt.setFont(font)
    fmt.setSize(size_pt)
    fmt.setColor(QColor(color))
    lbl.setTextFormat(fmt)


def build_layout(project, layout_name, theme_name, title, subtitle, meta_text, legend_layers, extent_rect):
    lm = project.layoutManager()
    existing = lm.layoutByName(layout_name)
    if existing:
        lm.removeLayout(existing)

    layout = QgsPrintLayout(project)
    layout.initializeDefaults()
    layout.setName(layout_name)
    page = layout.pageCollection().page(0)
    page.setPageSize("A4", page.Orientation.Landscape)  # 297 x 210 mm

    # Outer frame
    outer = QgsLayoutItemShape(layout)
    outer.setShapeType(QgsLayoutItemShape.Shape.Rectangle)
    outer.attemptMove(QgsLayoutPoint(5, 5, QgsUnitTypes.LayoutMillimeters))
    outer.attemptResize(QgsLayoutSize(287, 200, QgsUnitTypes.LayoutMillimeters))
    outer.setSymbol(QgsFillSymbol.createSimple({"color": "#ffffff", "outline_color": "#0f172a", "outline_width": "0.45"}))
    layout.addLayoutItem(outer)

    # Title
    lbl_title = QgsLayoutItemLabel(layout)
    lbl_title.setText(title)
    apply_label_format(lbl_title, 13.0, bold=True, color="#0f172a")
    lbl_title.setHAlign(Qt.AlignmentFlag.AlignHCenter)
    lbl_title.setVAlign(Qt.AlignmentFlag.AlignVCenter)
    lbl_title.attemptMove(QgsLayoutPoint(8, 6.5, QgsUnitTypes.LayoutMillimeters))
    lbl_title.attemptResize(QgsLayoutSize(281, 7.5, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(lbl_title)

    # Subtitle
    lbl_sub = QgsLayoutItemLabel(layout)
    lbl_sub.setText(subtitle)
    apply_label_format(lbl_sub, 8.8, bold=False, color="#475569")
    lbl_sub.setHAlign(Qt.AlignmentFlag.AlignHCenter)
    lbl_sub.setVAlign(Qt.AlignmentFlag.AlignVCenter)
    lbl_sub.attemptMove(QgsLayoutPoint(8, 14, QgsUnitTypes.LayoutMillimeters))
    lbl_sub.attemptResize(QgsLayoutSize(281, 5.5, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(lbl_sub)

    # Map Frame (left margin allows EPSG:4326 degree ticks without clipping!)
    map_item = QgsLayoutItemMap(layout)
    map_item.setId("Map 1")
    map_item.attemptMove(QgsLayoutPoint(17, 22, QgsUnitTypes.LayoutMillimeters))
    map_item.attemptResize(QgsLayoutSize(190, 174, QgsUnitTypes.LayoutMillimeters))
    map_item.setFrameEnabled(True)
    map_item.setFrameStrokeColor(QColor("#0f172a"))
    map_item.setFrameStrokeWidth(QgsLayoutMeasurement(0.35, QgsUnitTypes.LayoutMillimeters))
    map_item.setBackgroundEnabled(True)
    map_item.setBackgroundColor(QColor("#f8fafc"))
    map_item.setCrs(CRS_UTM)
    map_item.zoomToExtent(extent_rect)
    map_item.setFollowVisibilityPreset(True)
    map_item.setFollowVisibilityPresetName(theme_name)

    # EPSG:4326 Degree Grid on Left and Bottom
    grid = QgsLayoutItemMapGrid("Grid_WGS84", map_item)
    grid.setEnabled(True)
    grid.setCrs(CRS_WGS)
    grid.setStyle(QgsLayoutItemMapGrid.GridStyle.FrameAnnotationsOnly)
    grid.setFrameStyle(QgsLayoutItemMapGrid.FrameStyle.InteriorTicks)
    grid.setFrameWidth(1.5)
    grid.setIntervalX(0.05)
    grid.setIntervalY(0.05)
    grid.setAnnotationEnabled(True)
    grid.setAnnotationFormat(QgsLayoutItemMapGrid.AnnotationFormat.DegreeMinute)
    grid.setAnnotationPrecision(0)
    grid.setAnnotationDisplay(QgsLayoutItemMapGrid.DisplayMode.HideAll, QgsLayoutItemMapGrid.BorderSide.Top)
    grid.setAnnotationDisplay(QgsLayoutItemMapGrid.DisplayMode.HideAll, QgsLayoutItemMapGrid.BorderSide.Right)
    grid.setAnnotationDisplay(QgsLayoutItemMapGrid.DisplayMode.ShowAll, QgsLayoutItemMapGrid.BorderSide.Left)
    grid.setAnnotationDisplay(QgsLayoutItemMapGrid.DisplayMode.ShowAll, QgsLayoutItemMapGrid.BorderSide.Bottom)
    grid.setAnnotationDirection(QgsLayoutItemMapGrid.AnnotationDirection.Vertical, QgsLayoutItemMapGrid.BorderSide.Left)
    grid.setAnnotationDirection(QgsLayoutItemMapGrid.AnnotationDirection.Horizontal, QgsLayoutItemMapGrid.BorderSide.Bottom)
    grid_font = QFont("Arial", 7)
    grid_font.setPointSizeF(6.8)
    grid.setAnnotationFont(grid_font)
    grid.setAnnotationFontColor(QColor("#334155"))
    grid.setAnnotationFrameDistance(1.2)
    map_item.grids().addGrid(grid)
    layout.addLayoutItem(map_item)

    # Right Side Panel (aligned top=22mm, bottom=196mm -> height=174mm, x=210..289mm -> width=79mm)
    panel = QgsLayoutItemShape(layout)
    panel.setShapeType(QgsLayoutItemShape.Shape.Rectangle)
    panel.attemptMove(QgsLayoutPoint(210, 22, QgsUnitTypes.LayoutMillimeters))
    panel.attemptResize(QgsLayoutSize(79, 174, QgsUnitTypes.LayoutMillimeters))
    panel.setSymbol(QgsFillSymbol.createSimple({"color": "#ffffff", "outline_color": "#0f172a", "outline_width": "0.35"}))
    layout.addLayoutItem(panel)

    # North Arrow (clean U label + clean SVG arrow without overlapping N)
    lbl_u = QgsLayoutItemLabel(layout)
    lbl_u.setText("U")
    apply_label_format(lbl_u, 9.5, bold=True, color="#0f172a")
    lbl_u.setHAlign(Qt.AlignmentFlag.AlignHCenter)
    lbl_u.attemptMove(QgsLayoutPoint(244.5, 24, QgsUnitTypes.LayoutMillimeters))
    lbl_u.attemptResize(QgsLayoutSize(10, 4.5, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(lbl_u)

    north_svg = os.path.join(QGIS_DIR, "north_arrow_clean.svg")
    if not os.path.exists(north_svg):
        with open(north_svg, "w", encoding="utf-8") as f:
            f.write(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
                '<polygon points="32,4 48,54 32,42" fill="#0f172a"/>'
                '<polygon points="32,4 16,54 32,42" fill="#ffffff" stroke="#0f172a" stroke-width="2.5" stroke-linejoin="round"/>'
                '</svg>'
            )
    pic = QgsLayoutItemPicture(layout)
    pic.setPicturePath(north_svg)
    pic.attemptMove(QgsLayoutPoint(242.5, 29, QgsUnitTypes.LayoutMillimeters))
    pic.attemptResize(QgsLayoutSize(14, 15, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(pic)

    # Legend (autoUpdateModel=False -> strictly filtered to relevant layers!)
    legend = QgsLayoutItemLegend(layout)
    legend.setTitle("Legenda")
    legend.setLinkedMap(map_item)
    legend.setAutoUpdateModel(False)
    root_group = legend.model().rootGroup()
    root_group.clear()
    for lyr in legend_layers:
        node = root_group.addLayer(lyr)
        # Hide redundant layer name if single-layer map, keep clean subgroup titles
    legend.setStyleFont(QgsLegendStyle.Style.Title, QFont("Arial", 10, QFont.Weight.Bold))
    legend.setStyleFont(QgsLegendStyle.Style.Subgroup, QFont("Arial", 8, QFont.Weight.Bold))
    legend.setStyleFont(QgsLegendStyle.Style.SymbolLabel, QFont("Arial", 8))
    legend.setSymbolWidth(5.5)
    legend.setSymbolHeight(3.4)
    legend.setBoxSpace(1.5)
    legend.attemptMove(QgsLayoutPoint(213, 47, QgsUnitTypes.LayoutMillimeters))
    legend.attemptResize(QgsLayoutSize(73, 92, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(legend)

    # Scale Bar
    sb = QgsLayoutItemScaleBar(layout)
    sb.setLinkedMap(map_item)
    sb.setStyle("Single Box")
    sb.setUnits(QgsUnitTypes.DistanceUnit.DistanceKilometers)
    sb.setUnitLabel("km")
    sb.setNumberOfSegments(4)
    sb.setNumberOfSegmentsLeft(0)
    sb.setUnitsPerSegment(2.0)
    sb.setFont(QFont("Arial", 7))
    sb.setHeight(2.6)
    sb.attemptMove(QgsLayoutPoint(215, 144, QgsUnitTypes.LayoutMillimeters))
    sb.attemptResize(QgsLayoutSize(68, 12, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(sb)

    # Metadata Box (explicit line breaks, safe padding)
    lbl_meta = QgsLayoutItemLabel(layout)
    lbl_meta.setText(meta_text)
    apply_label_format(lbl_meta, 6.9, bold=False, color="#334155")
    lbl_meta.attemptMove(QgsLayoutPoint(213, 160, QgsUnitTypes.LayoutMillimeters))
    lbl_meta.attemptResize(QgsLayoutSize(73, 33, QgsUnitTypes.LayoutMillimeters))
    layout.addLayoutItem(lbl_meta)

    lm.addLayout(layout)

    # Export PNG 300 DPI + PDF
    exporter = QgsLayoutExporter(layout)
    img_settings = QgsLayoutExporter.ImageExportSettings()
    img_settings.dpi = 300
    png_out = os.path.join(EXPORT_DIR, f"{layout_name}.png")
    res_img = exporter.exportToImage(png_out, img_settings)
    if res_img != QgsLayoutExporter.ExportResult.Success:
        raise RuntimeError(f"PNG export failed for {layout_name}: {res_img}")

    pdf_settings = QgsLayoutExporter.PdfExportSettings()
    pdf_out = os.path.join(EXPORT_DIR, f"{layout_name}.pdf")
    res_pdf = exporter.exportToPdf(pdf_out, pdf_settings)
    if res_pdf != QgsLayoutExporter.ExportResult.Success:
        raise RuntimeError(f"PDF export failed for {layout_name}: {res_pdf}")
    print(f"Exported {layout_name}.png (300 DPI) & .pdf")


def stage2_qgis_project():
    print("\n=== TAHAP 2: KARTOGRAFI P1-P5 & PRINT LAYOUT ===")
    project = QgsProject.instance()
    project.clear()
    project.setCrs(CRS_UTM)
    project.setTitle("SIG UAS K-10 - Pemetaan Risiko DBD Kota Bandar Lampung (2019-2023)")

    # Load layers from GeoPackage with relative path later or load & save inside QGIS_DIR
    os.chdir(QGIS_DIR)
    rel_gpkg = "./SIG_UAS_BandarLampung.gpkg"

    lyr_p1 = QgsVectorLayer(f"{rel_gpkg}|layername=kecamatan_dbd_lengkap", "P1 - Batas Kecamatan Bandar Lampung", "ogr")
    lyr_p3 = QgsVectorLayer(f"{rel_gpkg}|layername=kecamatan_dbd_lengkap", "P3 - Kepadatan Penduduk (jiwa/km²)", "ogr")
    lyr_p3b = QgsVectorLayer(f"{rel_gpkg}|layername=centroid_dbd", "P3 - Jumlah Kasus DBD 2019–2023 (Proporsional)", "ogr")
    lyr_p4 = QgsVectorLayer(f"{rel_gpkg}|layername=kecamatan_dbd_lengkap", "P4 - Zonasi Risiko DBD Komposit", "ogr")
    lyr_p5 = QgsVectorLayer(f"{rel_gpkg}|layername=kecamatan_dbd_lengkap", "P5 - Incidence Rate DBD 2023 (per 100 rb)", "ogr")

    lyr_buf_tps = QgsVectorLayer(f"{rel_gpkg}|layername=buffer_tps_500m", "Buffer Zona TPS & Sanitasi (Radius 500 m)", "ogr")
    lyr_buf_rs = QgsVectorLayer(f"{rel_gpkg}|layername=buffer_faskes_1km", "Buffer Layanan Faskes (Radius 1 km)", "ogr")
    lyr_faskes = QgsVectorLayer(f"{rel_gpkg}|layername=faskes_rs", "Faskes / Rumah Sakit (24 titik)", "ogr")
    lyr_tps = QgsVectorLayer(f"{rel_gpkg}|layername=titik_sampah_sanitasi", "Titik Sampah / TPS & Sanitasi (36 titik)", "ogr")
    lyr_tpa = QgsVectorLayer(f"{rel_gpkg}|layername=tpa_sampah", "TPA Bakung", "ogr")

    all_layers = [lyr_tpa, lyr_tps, lyr_faskes, lyr_p3b, lyr_buf_tps, lyr_buf_rs, lyr_p5, lyr_p4, lyr_p3, lyr_p1]
    for lyr in all_layers:
        assert lyr.isValid(), f"Invalid layer: {lyr.name()}"

    # Apply Kraak 7.1 symbology
    style_p1_lokasi(lyr_p1)
    style_p2_faskes(lyr_faskes)
    style_p2_tps(lyr_tps)
    style_tpa(lyr_tpa)
    style_p3_kepadatan(lyr_p3)
    style_p3b_dbd_proportional(lyr_p3b)
    style_p4_risiko(lyr_p4)
    style_p5_ir_2023(lyr_p5)
    style_buffer_tps(lyr_buf_tps)
    style_buffer_rs(lyr_buf_rs)

    root = project.layerTreeRoot()
    for lyr in all_layers:
        project.addMapLayer(lyr, False)
        root.addLayer(lyr)

    # Register 5 Map Themes
    mtc = project.mapThemeCollection()
    tree_model = QgsLayerTreeModel(root)

    def register_theme(theme_name, visible_layers):
        vis_ids = {l.id() for l in visible_layers}
        for child in root.children():
            if isinstance(child, QgsLayerTreeLayer):
                child.setItemVisibilityChecked(child.layerId() in vis_ids)
        rec = QgsMapThemeCollection.createThemeFromCurrentState(root, tree_model)
        mtc.insert(theme_name, rec)

    register_theme("P1_Lokasi_Studi", [lyr_p1, lyr_faskes, lyr_tpa])
    register_theme("P2_Tematik_Kualitatif", [lyr_p1, lyr_faskes, lyr_tps, lyr_tpa])
    register_theme("P3_Tematik_Kuantitatif", [lyr_p3, lyr_p3b])
    register_theme("P4_Hasil_Analisis_Risiko", [lyr_p4, lyr_buf_tps, lyr_tps, lyr_tpa])
    register_theme("P5_Dinamis_IR_2023", [lyr_p5])

    # Set default visible state to P4 (Buffer TPS 500 m)
    for child in root.children():
        if isinstance(child, QgsLayerTreeLayer):
            child.setItemVisibilityChecked(child.layerId() in {lyr_p4.id(), lyr_buf_tps.id(), lyr_tps.id(), lyr_tpa.id()})

    # Compute padded extent rectangle matching 190x174 aspect ratio
    ext = lyr_p1.extent()
    cx = ext.center().x()
    cy = ext.center().y()
    w = ext.width() * 1.14
    h = ext.height() * 1.14
    target_ratio = 190.0 / 174.0
    if w / h > target_ratio:
        h = w / target_ratio
    else:
        w = h * target_ratio
    extent_rect = QgsRectangle(cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0)

    # Build all 5 A4 Landscape Print Layouts
    build_layout(
        project,
        "P1_Lokasi_Studi",
        "P1_Lokasi_Studi",
        "PETA LOKASI STUDI KOTA BANDAR LAMPUNG",
        "Batas Administrasi 20 Kecamatan, Sebaran Rumah Sakit, dan TPA Bakung",
        "Sistem Koordinat: WGS 84 / UTM Zone 48S (EPSG:32748)\n"
        "Grid Tepi: Koordinat Geografis (EPSG:4326)\n"
        "Sumber: RBI BIG 1:50.000 (Batas Kecamatan, RS, TPA)\n"
        "Kelompok 10 SIG — Project Akhir 2026",
        [lyr_tpa, lyr_faskes, lyr_p1],
        extent_rect,
    )

    build_layout(
        project,
        "P2_Tematik_Kualitatif",
        "P2_Tematik_Kualitatif",
        "PETA TEMATIK KUALITATIF FASKES & TITIK SANITASI",
        "Klasifikasi Nominal Kategori Rumah Sakit, TPA Bakung, dan Titik Sampah/TPS (61 Titik)",
        "Sistem Koordinat: EPSG:32748 | Grid: EPSG:4326\n"
        "Simbologi: Kategorikal Nominal (Kraak 7.1)\n"
        "Sumber: RBI BIG 1:50K (24 RS, 1 TPA, 30 Hub/UPT)\n"
        "& Digitasi Mandiri TPS/Sanitasi (6 titik)",
        [lyr_tpa, lyr_faskes, lyr_tps, lyr_p1],
        extent_rect,
    )

    build_layout(
        project,
        "P3_Tematik_Kuantitatif",
        "P3_Tematik_Kuantitatif",
        "PETA KEPADATAN PENDUDUK & KASUS DBD (2019–2023)",
        "Koroplet Kepadatan Penduduk (Rasio Relatif) & Simbol Proporsional Kasus DBD (Rasio Absolut)",
        "Sistem Koordinat: EPSG:32748 | Grid: EPSG:4326\n"
        "Simbologi Kraak 7.1: Value (jiwa/km²) + Size (kasus)\n"
        "Sumber: BPS & Dinas Kesehatan Kota Bandar Lampung\n"
        "Periode Runtun Waktu: 2019–2023 (5 Tahun)",
        [lyr_p3b, lyr_p3],
        extent_rect,
    )

    build_layout(
        project,
        "P4_Hasil_Analisis_Risiko",
        "P4_Hasil_Analisis_Risiko",
        "PETA ZONASI RISIKO DBD & BUFFER TITIK TPS (500 M)",
        "Analisis Skor Berbobot Komposit (DBD 35%, Padat 25%, Hujan 15%, Sanitasi & Faskes 25%)",
        "Sistem Koordinat: EPSG:32748 | Grid: EPSG:4326\n"
        "Metode: Skor Berbobot Ordinal + Buffer 500 m TPS\n"
        "Kelas: Rendah (<2,00) | Sedang | Tinggi | Sangat Tinggi\n"
        "Sumber: RBI BIG 50K, BPS, Dinkes, BMKG, Digitasi TPS",
        [lyr_tpa, lyr_tps, lyr_buf_tps, lyr_p4],
        extent_rect,
    )

    build_layout(
        project,
        "P5_Dinamis_IR_2023",
        "P5_Dinamis_IR_2023",
        "PETA DINAMIS INCIDENCE RATE DBD (PERIODE 2023)",
        "Angka Kejadian DBD per 100.000 Penduduk — Cuplikan Runtun Waktu 2019–2023 (WebGIS Slider)",
        "Sistem Koordinat: EPSG:32748 | Grid: EPSG:4326\n"
        "Indikator: Rasio Relatif IR = (Kasus / Penduduk) x 100 rb\n"
        "Data Dinamis 5 Periode: 2019–2023 (+ Live Input WebGIS)\n"
        "Sumber: Dinas Kesehatan & BPS Kota Bandar Lampung",
        [lyr_p5],
        extent_rect,
    )

    assert project.write(QGZ_PATH), f"Failed saving {QGZ_PATH}"
    print(f"Saved QGIS project: {QGZ_PATH}")


if __name__ == "__main__":
    QgsApplication.setPrefixPath("C:/Program Files/QGIS 3.44.13/apps/qgis-ltr", True)
    qgs = QgsApplication([], False)
    qgs.initQgis()
    try:
        stage1_process()
        stage2_qgis_project()
    finally:
        qgs.exitQgis()
