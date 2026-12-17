"""
Descarga el respaldo íntegro del levantamiento Censo comunitario desde el servidor
de Google Apps Script / Google Sheets y genera todos los archivos de respaldo local.
"""
import concurrent.futures
import csv
import datetime
import io
import json
import os
import re
import time
import urllib.request
import zipfile
import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

URL_SERVIDOR = os.environ.get("CENSO_SERVIDOR", "")  # URL /exec de tu Apps Script
ADMIN_CREDS = {"rol": "admin", "usuario": "admin", "pin": os.environ.get("CENSO_ADMIN_PIN", "")}

BASE_DIR = os.environ.get("CENSO_BASE_DIR", os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))
BACKUP_DIR = os.path.join(BASE_DIR, "respaldos", "respaldo_" + datetime.date.today().isoformat())
LOCAL_DATA_DIR = os.path.join(BASE_DIR, "app", "datos_locales")


def api_call(accion, retries=4, **extra):
    payload = dict(ADMIN_CREDS)
    payload["accion"] = accion
    payload.update(extra)
    data = json.dumps(payload).encode("utf-8")
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                URL_SERVIDOR,
                data=data,
                headers={"Content-Type": "text/plain;charset=utf-8"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                js = json.loads(resp.read().decode("utf-8"))
            if not js.get("ok"):
                raise RuntimeError(js.get("error") or f"Error en accion={accion}")
            return js
        except Exception as e:
            last_err = e
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"Fallo {accion} tras {retries} intentos: {last_err}")


def parse_num(v):
    if v is None:
        return None
    s = str(v).strip().replace(" ", "").replace(",", ".")
    if s == "":
        return None
    try:
        f = float(s)
        return int(f) if f.is_integer() and "." not in s else f
    except ValueError:
        return None


def parse_ts_ms(s):
    if not s:
        return int(time.time() * 1000)
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?", str(s))
    if m:
        dt = datetime.datetime(
            int(m.group(1)),
            int(m.group(2)),
            int(m.group(3)),
            int(m.group(4)),
            int(m.group(5)),
            int(m.group(6) or 0),
        )
        return int(dt.timestamp() * 1000)
    return int(time.time() * 1000)


def reconstruct_from_row(row_dict, personas_by_id):
    """Si alguna encuesta antigua no tuviera datos_json, reconstruye data desde la tabla."""
    skip_cols = {
        "instanceID", "estado", "zona_del_dia", "zona_macrolote", "version_formulario",
        "a3_gps_latitud", "a3_gps_longitud", "a3_gps_altitud", "a3_gps_precision_m",
        "hogar_latitud", "hogar_longitud", "hogar_metodo", "distancia_gps_hogar_m",
        "macrolote_segun_punto", "n_personas_registradas", "ultima_modificacion",
        "usuario_app", "recibido_servidor", "editado_admin", "a3_gps",
    }
    d = {}
    for k, v in row_dict.items():
        if k in skip_cols or "/" in k or v == "" or v is None:
            continue
        if k in ("a1_macrolote", "a5_superficie", "c1_personas", "c6_anios", "c7_cuantas", "d7_inodoros", "e4_frecuencia"):
            nv = parse_num(v)
            d[k] = int(nv) if nv is not None else v
        else:
            d[k] = v

    hlat = parse_num(row_dict.get("hogar_latitud"))
    hlon = parse_num(row_dict.get("hogar_longitud"))
    if hlat is not None and hlon is not None:
        d["a3_hogar"] = {
            "lat": round(float(hlat), 7),
            "lon": round(float(hlon), 7),
            "metodo": row_dict.get("hogar_metodo") or "manual",
            "t": parse_ts_ms(row_dict.get("ultima_modificacion")),
        }
    glat = parse_num(row_dict.get("a3_gps_latitud"))
    glon = parse_num(row_dict.get("a3_gps_longitud"))
    if glat is not None and glon is not None:
        gacc = parse_num(row_dict.get("a3_gps_precision_m"))
        galt = parse_num(row_dict.get("a3_gps_altitud"))
        d["a3_gps"] = {
            "lat": round(float(glat), 7),
            "lon": round(float(glon), 7),
            "alt": round(float(galt), 1) if galt is not None else None,
            "acc": round(float(gacc), 1) if gacc is not None else 0,
            "t": parse_ts_ms(row_dict.get("start")),
        }
    ml_auto = parse_num(row_dict.get("macrolote_segun_punto"))
    if ml_auto is not None:
        d["_ml_auto"] = int(ml_auto)

    pers = personas_by_id.get(row_dict["instanceID"], [])
    if pers:
        d["c3_personas"] = []
        for p in pers:
            edad = parse_num(p.get("p_edad"))
            d["c3_personas"].append({
                "p_nombre": p.get("p_nombre", ""),
                "p_parentesco": p.get("p_parentesco", ""),
                "p_sexo": p.get("p_sexo", ""),
                "p_edad": int(edad) if edad is not None else p.get("p_edad", ""),
                "p_conadis": p.get("p_conadis", ""),
                "p_conadis_tipo": p.get("p_conadis_tipo", ""),
            })
    return d


def main():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    os.makedirs(LOCAL_DATA_DIR, exist_ok=True)
    os.makedirs(os.path.join(LOCAL_DATA_DIR, "historial"), exist_ok=True)

    print("1/4 Descargando panel, catastro de usuarios y tablas completas...")
    panel_js = api_call("panel")
    tabla_js = api_call("tabla")
    catastro_js = api_call("catastro")

    enc_rows = tabla_js["encuestas"]
    per_rows = tabla_js["personas"]
    enc_headers = enc_rows[0]
    per_headers = per_rows[0]

    print(f"    Encuestas en tabla: {len(enc_rows) - 1} | Personas en tabla: {len(per_rows) - 1} | Catastro de usuarios: {len(catastro_js.get('registros', []))}")

    # Indexar filas y personas por instanceID
    rows_by_id = {}
    ordered_ids = []
    for r in enc_rows[1:]:
        d = {enc_headers[i]: (r[i] if i < len(r) else "") for i in range(len(enc_headers))}
        iid = d["instanceID"]
        rows_by_id[iid] = d
        ordered_ids.append(iid)

    personas_by_id = {}
    for p in per_rows[1:]:
        pd = {per_headers[i]: (p[i] if i < len(p) else "") for i in range(len(per_headers))}
        personas_by_id.setdefault(pd["instanceID"], []).append(pd)

    print(f"2/4 Descargando JSON individual (datos_json) de las {len(ordered_ids)} encuestas...")
    obtener_results = {}
    reconstructed_count = 0

    def fetch_one(iid):
        try:
            return iid, api_call("obtener", retries=3, id=iid), None
        except Exception as err:
            return iid, None, str(err)

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(fetch_one, iid) for iid in ordered_ids]
        for f in concurrent.futures.as_completed(futs):
            iid, res, err = f.result()
            done += 1
            if res and "datos" in res:
                obtener_results[iid] = res
            else:
                obtener_results[iid] = {"error": err}
            if done % 50 == 0 or done == len(ordered_ids):
                print(f"    Progreso obtener: {done}/{len(ordered_ids)}")

    # Construir lista completa de registros nativos de la app
    registros_app = []
    fotos_index = []
    for iid in ordered_ids:
        row_d = rows_by_id[iid]
        obt = obtener_results.get(iid, {})
        if "datos" in obt:
            datos = obt["datos"]
            estado = obt.get("estado") or row_d.get("estado") or "borrador"
            encuestador = obt.get("encuestador") or row_d.get("encuestador") or datos.get("encuestador") or ""
            usuario = obt.get("usuario") or row_d.get("usuario_app") or datos.get("username") or ""
            zd_raw = obt.get("zona_dia") or row_d.get("zona_del_dia")
        else:
            reconstructed_count += 1
            datos = reconstruct_from_row(row_d, personas_by_id)
            estado = row_d.get("estado") or "borrador"
            encuestador = row_d.get("encuestador") or ""
            usuario = row_d.get("usuario_app") or ""
            zd_raw = row_d.get("zona_del_dia")

        zd_num = parse_num(zd_raw)
        zona_dia = int(zd_num) if zd_num in (1, 2, 3) else None
        mod_ms = parse_ts_ms(row_d.get("ultima_modificacion") or row_d.get("recibido_servidor"))
        creado_ms = parse_ts_ms(row_d.get("start") or row_d.get("ultima_modificacion"))

        rec = {
            "id": iid,
            "_v": 1,
            "estado": "finalizada" if estado == "finalizada" else "borrador",
            "creado": creado_ms,
            "modificado": mod_ms,
            "modificado_iso": row_d.get("ultima_modificacion") or "",
            "recibido_servidor": row_d.get("recibido_servidor") or "",
            "editado_admin": row_d.get("editado_admin") or "",
            "usuario": usuario,
            "encuestador": encuestador,
            "zona_dia": zona_dia,
            "revisado_comuneros": False,
            "nota_revision": "",
            "data": datos,
        }
        registros_app.append(rec)

        foto_url = str(datos.get("g6_foto_fachada") or row_d.get("g6_foto_fachada") or "")
        if foto_url:
            m_id = re.search(r"/d/([a-zA-Z0-9_-]+)", foto_url) or re.search(r"[?&]id=([a-zA-Z0-9_-]+)", foto_url)
            drive_id = m_id.group(1) if m_id else ""
            ml_txt = re.sub(r"[^\w-]", "_", f"ML{datos.get('a1_macrolote', 'x')}")
            local_name = f"{ml_txt}_g6_foto_fachada_{iid[:6]}.jpg"
            jefe = next((p.get("p_nombre", "") for p in (datos.get("c3_personas") or []) if p.get("p_parentesco") == "jefe"), "")
            fotos_index.append({
                "instanceID": iid,
                "macrolote": datos.get("a1_macrolote", ""),
                "propietario": datos.get("c5_propietario") or datos.get("b4_propietario") or "",
                "jefe_hogar": jefe,
                "informante": datos.get("g1_nombre") or datos.get("fuente_nombre") or "",
                "nombre_archivo_esperado": local_name,
                "drive_file_id": drive_id,
                "url_drive": foto_url,
            })

    print(f"    Registros listos: {len(registros_app)} (reconstruidos desde tabla sin datos_json: {reconstructed_count}, con foto en Drive: {len(fotos_index)})")

    now_iso = datetime.datetime.now().isoformat(timespec="seconds")

    # 1. Guardar respaldo_completo_app.json
    respaldo_payload = {
        "formulario": {"form_title": "Censo comunitario", "form_id": "censo_comunitario", "version": "20261120_04"},
        "exportado": now_iso,
        "fuente_hoja": panel_js.get("hoja", ""),
        "total_encuestas": len(registros_app),
        "total_personas": len(per_rows) - 1,
        "encuestas": registros_app,
    }
    respaldo_json_path = os.path.join(BACKUP_DIR, "respaldo_completo_app.json")
    with open(respaldo_json_path, "w", encoding="utf-8") as f:
        json.dump(respaldo_payload, f, ensure_ascii=False, indent=2)

    # También sembrar la base de datos local de la app (si no existe aún, para no pisar cambios futuros)
    local_db_path = os.path.join(LOCAL_DATA_DIR, "censo_local.json")
    if not os.path.exists(local_db_path):
        with open(local_db_path, "w", encoding="utf-8") as f:
            json.dump(respaldo_payload, f, ensure_ascii=False, indent=2)

    # Sembrar copia inicial en historial local
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    with open(os.path.join(LOCAL_DATA_DIR, "historial", f"respaldo_inicial_servidor_{stamp}.json"), "w", encoding="utf-8") as f:
        json.dump(respaldo_payload, f, ensure_ascii=False)

    # Guardar catastro de usuarios local en datos_locales y como script JS local para uso 100% sin internet
    catastro_regs = catastro_js.get("registros", [])
    with open(os.path.join(LOCAL_DATA_DIR, "catastro_junta.json"), "w", encoding="utf-8") as f:
        json.dump(catastro_regs, f, ensure_ascii=False, indent=2)
    with open(os.path.join(BASE_DIR, "app", "data", "catastro_local.js"), "w", encoding="utf-8") as f:
        f.write("// Catastro de usuarios embebido localmente para revisión sin conexión\n")
        f.write("window.CATASTRO_USUARIOS_LOCAL = ")
        json.dump(catastro_regs, f, ensure_ascii=False)
        f.write(";\n")

    # 2. Guardar CSVs crudos con BOM UTF-8
    print("3/4 Generando CSVs, GeoJSON y libro Excel consolidado...")
    enc_csv_path = os.path.join(BACKUP_DIR, "encuestas_bruto_servidor.csv")
    per_csv_path = os.path.join(BACKUP_DIR, "personas_bruto_servidor.csv")
    for path, rows in [(enc_csv_path, enc_rows), (per_csv_path, per_rows)]:
        with open(path, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f)
            w.writerows(rows)

    # 3. Guardar GeoJSON rico para SIG
    features = []
    for rec in registros_app:
        d = rec["data"]
        row_d = rows_by_id.get(rec["id"], {})
        pt = d.get("a3_hogar") or d.get("a3_gps")
        if not pt or pt.get("lat") is None or pt.get("lon") is None:
            continue
        pers = d.get("c3_personas") or []
        jefe = next((p.get("p_nombre", "") for p in pers if p.get("p_parentesco") == "jefe"), "")
        if not jefe and pers:
            jefe = pers[0].get("p_nombre", "")
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [float(pt["lon"]), float(pt["lat"])]},
            "properties": {
                "instanceID": rec["id"],
                "estado": rec["estado"],
                "resultado_visita": d.get("resultado_visita", ""),
                "macrolote": d.get("a1_macrolote", ""),
                "zona": row_d.get("zona_macrolote", ""),
                "codigo": d.get("a2_codigo", ""),
                "jefe_hogar": jefe,
                "propietario": d.get("c5_propietario") or d.get("b4_propietario") or "",
                "tenencia_vivienda": d.get("c5_tenencia", ""),
                "informante": d.get("g1_nombre") or d.get("fuente_nombre") or "",
                "telefono_informante": d.get("g3_telefono") or d.get("b4_contacto") or "",
                "personas_hogar": d.get("c1_personas", ""),
                "agua_junta": d.get("d1_junta", ""),
                "medidor_tenencia": d.get("d2_medidor", ""),
                "medidor_numero": d.get("d2_n_medidor", ""),
                "medidor_dueno": d.get("d2_dueno", ""),
                "servicio_higienico": d.get("d3_higienico", ""),
                "calle_referencia": d.get("a4_calle", ""),
                "uso_edificacion": d.get("b1_uso") or d.get("b1_terreno") or "",
                "observaciones": d.get("observaciones", ""),
                "encuestador": rec["encuestador"],
                "fuente_punto": ("hogar_" + str(d["a3_hogar"].get("metodo", "manual"))) if d.get("a3_hogar") else "gps",
                "precision_gps_m": d.get("a3_gps", {}).get("acc", ""),
                "foto_drive": d.get("g6_foto_fachada", ""),
            },
        })
    geojson_obj = {"type": "FeatureCollection", "features": features}
    geojson_path = os.path.join(BACKUP_DIR, "puntos_censo_comunitario.geojson")
    with open(geojson_path, "w", encoding="utf-8") as f:
        json.dump(geojson_obj, f, ensure_ascii=False, indent=2)

    # 4. Generar Excel consolidado de respaldo
    wb = openpyxl.Workbook()
    ws_res = wb.active
    ws_res.title = "Resumen"
    header_fill = PatternFill("solid", fgColor="1E293B")
    header_font = Font(bold=True, color="FFFFFF")

    by_res = {}
    by_est = {}
    by_zona = {}
    for rec in registros_app:
        rv = rec["data"].get("resultado_visita") or "sin_resultado"
        by_res[rv] = by_res.get(rv, 0) + 1
        by_est[rec["estado"]] = by_est.get(rec["estado"], 0) + 1
        zn = str(rows_by_id[rec["id"]].get("zona_macrolote") or "Sin zona")
        by_zona[zn] = by_zona.get(zn, 0) + 1

    resumen_rows = [
        ["RESPALDO ÍNTEGRO · CENSO COMUNITARIO", ""],
        ["Fecha y hora de descarga", now_iso],
        ["Hoja Google Sheets origen", panel_js.get("hoja", "")],
        ["Total encuestas activas", len(registros_app)],
        ["Total personas registradas", len(per_rows) - 1],
        ["Total puntos geolocalizados", len(features)],
        ["Total fotografías en Google Drive", len(fotos_index)],
        ["", ""],
        ["POR ESTADO", "CANTIDAD"],
        *[[k, v] for k, v in sorted(by_est.items())],
        ["", ""],
        ["POR RESULTADO DE VISITA", "CANTIDAD"],
        *[[k, v] for k, v in sorted(by_res.items(), key=lambda x: -x[1])],
        ["", ""],
        ["POR ZONA", "CANTIDAD"],
        *[[f"Zona {k}" if k.isdigit() else k, v] for k, v in sorted(by_zona.items())],
    ]
    for r in resumen_rows:
        ws_res.append(r)
    ws_res["A1"].font = Font(bold=True, size=13)
    ws_res.column_dimensions["A"].width = 38
    ws_res.column_dimensions["B"].width = 65

    def add_table_sheet(title, rows):
        ws = wb.create_sheet(title)
        for r in rows:
            ws.append(r)
        ws.freeze_panes = "A2"
        for cell in ws[1]:
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")
        if rows:
            ws.auto_filter.ref = ws.dimensions
        return ws

    add_table_sheet("Encuestas", enc_rows)
    add_table_sheet("Personas", per_rows)
    fotos_rows = [["instanceID", "macrolote", "propietario", "jefe_hogar", "informante", "nombre_archivo_esperado", "drive_file_id", "url_drive"]] + [
        [x["instanceID"], x["macrolote"], x["propietario"], x["jefe_hogar"], x["informante"], x["nombre_archivo_esperado"], x["drive_file_id"], x["url_drive"]]
        for x in fotos_index
    ]
    add_table_sheet("Indice_Fotos_Drive", fotos_rows)

    xlsx_path = os.path.join(BACKUP_DIR, "Base_Censo_RESPALDO_2026-11-24.xlsx")
    wb.save(xlsx_path)

    # 5. Empaquetar también un archivo ZIP estándar compatible con la app
    print("4/4 Empaquetando archivo ZIP de respaldo...")
    zip_path = os.path.join(BACKUP_DIR, "censo_comunitario_respaldo_2026-11-24.zip")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(enc_csv_path, arcname="encuestas.csv")
        zf.write(per_csv_path, arcname="personas.csv")
        zf.write(geojson_path, arcname="puntos.geojson")
        zf.write(respaldo_json_path, arcname="respaldo.json")
        zf.write(xlsx_path, arcname="Base_Censo_RESPALDO_2026-11-24.xlsx")
        zf.writestr(
            "LEEME.txt",
            f"RESPALDO CENSO COMUNITARIO\r\nExportado: {now_iso}\r\n"
            f"Encuestas: {len(registros_app)}\r\nPersonas: {len(per_rows) - 1}\r\nPuntos en mapa: {len(features)}\r\n\r\n"
            "- respaldo.json: copia completa reabrible e importable en la app local.\r\n"
            "- Base_Censo_RESPALDO_2026-11-24.xlsx: libro Excel con Resumen, Encuestas, Personas e Indice_Fotos_Drive.\r\n"
            "- encuestas.csv / personas.csv: tablas planas del servidor.\r\n"
            "- puntos.geojson: capa geográfica WGS84 con atributos clave de cada hogar.\r\n",
        )

    print("¡RESPALDO COMPLETADO EXITOSAMENTE!")
    for fn in sorted(os.listdir(BACKUP_DIR)):
        fp = os.path.join(BACKUP_DIR, fn)
        print(f"  - {fn}: {os.path.getsize(fp):,} bytes")


if __name__ == "__main__":
    main()
