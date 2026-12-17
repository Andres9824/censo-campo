"""
Servidor local para revisión comunitaria y edición punto por punto · Censo comunitario.
- Sirve la aplicación completa sin depender de Netlify ni de internet (http://127.0.0.1:8026).
- Guarda cada cambio directamente en disco en app/datos_locales/censo_local.json
  con escritura atómica y copias automáticas de seguridad en datos_locales/historial/.
- Permite exportar en un clic Excel (.xlsx), CSVs, GeoJSON y respaldo JSON consolidado.
"""
import argparse
import csv
import datetime
import json
import math
import mimetypes
import os
import re
import shutil
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

try:
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
except ImportError:
    openpyxl = None

APP_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(os.path.dirname(APP_DIR))
DATA_DIR = os.path.join(APP_DIR, "datos_locales")
HIST_DIR = os.path.join(DATA_DIR, "historial")
FOTOS_LOCALES_DIR = os.path.join(DATA_DIR, "fotos")
EXPORT_DIR = os.path.join(PROJECT_DIR, "02_Bases_Datos_y_Respaldos", "exportaciones_revisadas")
SEED_BACKUP = os.path.join(PROJECT_DIR, "02_Bases_Datos_y_Respaldos", "respaldo_levantamiento_2026-11-24", "respaldo_completo_app.json")
DB_FILE = os.path.join(DATA_DIR, "censo_local.json")
CATASTRO_FILE = os.path.join(DATA_DIR, "catastro_junta.json")

DB_LOCK = threading.Lock()
LAST_HIST_TS = 0.0

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/geo+json", ".geojson")


def ensure_dirs():
    for d in (DATA_DIR, HIST_DIR, FOTOS_LOCALES_DIR, EXPORT_DIR):
        os.makedirs(d, exist_ok=True)
    if not os.path.exists(DB_FILE) and os.path.exists(SEED_BACKUP):
        shutil.copy2(SEED_BACKUP, DB_FILE)


def load_db():
    ensure_dirs()
    if not os.path.exists(DB_FILE):
        return {
            "formulario": {"form_title": "Censo comunitario", "form_id": "censo_comunitario", "version": "20261120_04"},
            "exportado": datetime.datetime.now().isoformat(timespec="seconds"),
            "encuestas": [],
            "eliminadas": [],
        }
    with open(DB_FILE, "r", encoding="utf-8") as f:
        db = json.load(f)
    if "encuestas" not in db:
        db["encuestas"] = []
    if "eliminadas" not in db:
        db["eliminadas"] = []
    return db


def save_db(db, force_snapshot=False):
    global LAST_HIST_TS
    ensure_dirs()
    now = datetime.datetime.now()
    db["ultima_escritura_local"] = now.isoformat(timespec="seconds")
    db["total_encuestas"] = len(db.get("encuestas", []))
    tmp_path = DB_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, DB_FILE)

    # Guardar copia automática en historial como máximo cada 5 minutos (o cuando se fuerce)
    ts = time.time()
    if force_snapshot or (ts - LAST_HIST_TS >= 300):
        LAST_HIST_TS = ts
        snap_name = f"censo_local_{now.strftime('%Y%m%d_%H%M%S')}.json"
        snap_path = os.path.join(HIST_DIR, snap_name)
        try:
            with open(snap_path, "w", encoding="utf-8") as f:
                json.dump(db, f, ensure_ascii=False)
            # Conservar los últimos 40 respaldos automáticos para no llenar el disco
            snaps = sorted(
                [fn for fn in os.listdir(HIST_DIR) if fn.startswith("censo_local_") and fn.endswith(".json")]
            )
            for old_fn in snaps[:-40]:
                try:
                    os.remove(os.path.join(HIST_DIR, old_fn))
                except OSError:
                    pass
        except OSError:
            pass


def load_catastro():
    if os.path.exists(CATASTRO_FILE):
        try:
            with open(CATASTRO_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return []


def load_capas_zonas():
    """Lee el mapa macrolote -> zona desde data/capas.js."""
    capas_path = os.path.join(APP_DIR, "data", "capas.js")
    ml_zona = {}
    if os.path.exists(capas_path):
        try:
            with open(capas_path, "r", encoding="utf-8") as f:
                txt = f.read()
            m = re.search(r"window\.CAPAS\s*=\s*(\{.*\})\s*;?\s*$", txt, re.S)
            if m:
                capas = json.loads(m.group(1))
                for feat in capas.get("macrolotes", {}).get("features", []):
                    pr = feat.get("properties", {})
                    if "n" in pr and "zona" in pr:
                        ml_zona[int(pr["n"])] = pr["zona"]
        except Exception:
            pass
    return ml_zona


def load_formulario():
    form_path = os.path.join(APP_DIR, "data", "formulario.js")
    with open(form_path, "r", encoding="utf-8") as f:
        txt = f.read()
    m = re.search(r"window\.FORM\s*=\s*(\{.*\})\s*;?\s*$", txt, re.S)
    return json.loads(m.group(1)) if m else {"survey": [], "choices": {}, "settings": {}}


def haversine_m(a, b):
    if not a or not b or a.get("lat") is None or b.get("lat") is None:
        return ""
    R = 6371000.0
    rad = math.pi / 180.0
    lat1, lon1 = float(a["lat"]), float(a["lon"])
    lat2, lon2 = float(b["lat"]), float(b["lon"])
    dlat = (lat2 - lat1) * rad
    dlon = (lon2 - lon1) * rad
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1 * rad) * math.cos(lat2 * rad) * math.sin(dlon / 2) ** 2
    return round(2 * R * math.asin(math.sqrt(h)))


def ts_local_iso(ms):
    if not ms:
        return ""
    try:
        dt = datetime.datetime.fromtimestamp(float(ms) / 1000.0)
        return dt.strftime("%Y-%m-%dT%H:%M:%S")
    except Exception:
        return str(ms)


def build_flat_tables(encuestas):
    """Construye las tablas planas de Encuestas y Personas (compatibles con XLSForm y el servidor)."""
    form = load_formulario()
    ml_zona = load_capas_zonas()
    choices = form.get("choices", {})
    meta_types = {"start", "end", "today", "deviceid", "username", "audit"}

    col_defs = []

    def walk(nodes):
        for n in nodes:
            ntype = n.get("type", "")
            nname = n.get("name", "")
            if ntype == "group":
                walk(n.get("children", []))
                continue
            if ntype in ("repeat", "note", "calculate") or ntype in meta_types:
                continue
            if ntype == "geopoint":
                col_defs.append((nname, lambda d, r, nm=nname: f"{d[nm]['lat']} {d[nm]['lon']} {d[nm].get('alt') or 0} {d[nm].get('acc') or 0}" if isinstance(d.get(nm), dict) and d[nm].get("lat") is not None else ""))
                col_defs.append((nname + "_latitud", lambda d, r, nm=nname: d.get(nm, {}).get("lat", "") if isinstance(d.get(nm), dict) else ""))
                col_defs.append((nname + "_longitud", lambda d, r, nm=nname: d.get(nm, {}).get("lon", "") if isinstance(d.get(nm), dict) else ""))
                col_defs.append((nname + "_altitud", lambda d, r, nm=nname: d.get(nm, {}).get("alt", "") if isinstance(d.get(nm), dict) else ""))
                col_defs.append((nname + "_precision_m", lambda d, r, nm=nname: d.get(nm, {}).get("acc", "") if isinstance(d.get(nm), dict) else ""))
                col_defs.append(("hogar_latitud", lambda d, r: d.get("a3_hogar", {}).get("lat", "") if isinstance(d.get("a3_hogar"), dict) else ""))
                col_defs.append(("hogar_longitud", lambda d, r: d.get("a3_hogar", {}).get("lon", "") if isinstance(d.get("a3_hogar"), dict) else ""))
                col_defs.append(("hogar_metodo", lambda d, r: d.get("a3_hogar", {}).get("metodo", "") if isinstance(d.get("a3_hogar"), dict) else ""))
                col_defs.append(("distancia_gps_hogar_m", lambda d, r: haversine_m(d.get("a3_gps"), d.get("a3_hogar"))))
                col_defs.append(("macrolote_segun_punto", lambda d, r: d.get("_ml_auto", "")))
                col_defs.append(("a1_macrolote", lambda d, r: d.get("a1_macrolote", "")))
                col_defs.append(("a2_codigo", lambda d, r: d.get("a2_codigo", "")))
                continue
            col_defs.append((nname, lambda d, r, nm=nname: d.get(nm, "")))
            if ntype == "select_multiple":
                lst = choices.get(n.get("list", ""), [])
                for ch in lst:
                    cname = ch["name"]
                    col_defs.append((
                        f"{nname}/{cname}",
                        lambda d, r, nm=nname, cn=cname: "" if not d.get(nm) else (1 if cn in str(d.get(nm, "")).split() else 0),
                    ))

    for top in form.get("survey", []):
        if top.get("type") == "group":
            walk(top.get("children", []))

    def get_jefe(d):
        pers = d.get("c3_personas") or []
        for p in pers:
            if p.get("p_parentesco") == "jefe":
                return p.get("p_nombre", "")
        return pers[0].get("p_nombre", "") if pers else ""

    full_cols = [
        ("instanceID", lambda d, r: r.get("id", "")),
        ("revisado_comuneros", lambda d, r: "SI" if r.get("revisado_comuneros") else "NO"),
        ("nota_revision", lambda d, r: r.get("nota_revision", "")),
        ("estado", lambda d, r: r.get("estado", "")),
        ("zona_del_dia", lambda d, r: r.get("zona_dia") or ""),
        ("zona_macrolote", lambda d, r: ml_zona.get(int(d["a1_macrolote"]), "") if str(d.get("a1_macrolote", "")).isdigit() else ""),
        ("jefe_hogar_calculado", lambda d, r: get_jefe(d)),
        ("propietario_consolidado", lambda d, r: d.get("c5_propietario") or d.get("b4_propietario") or ""),
        ("informante_consolidado", lambda d, r: d.get("g1_nombre") or d.get("fuente_nombre") or ""),
        ("start", lambda d, r: d.get("start", "")),
        ("end", lambda d, r: d.get("end", "")),
        ("today", lambda d, r: d.get("today", "")),
        ("deviceid", lambda d, r: d.get("deviceid", "")),
        ("version_formulario", lambda d, r: form.get("settings", {}).get("version", "")),
        *col_defs,
        ("n_personas_registradas", lambda d, r: len(d.get("c3_personas") or [])),
        ("ultima_modificacion", lambda d, r: ts_local_iso(r.get("modificado")) or r.get("modificado_iso", "")),
        ("usuario_app", lambda d, r: r.get("usuario", "")),
    ]

    enc_table = [[c[0] for c in full_cols]]
    per_table = [[
        "instanceID", "a1_macrolote", "zona_macrolote", "a2_codigo",
        "p_num", "p_nombre", "p_parentesco", "p_sexo", "p_edad",
        "p_conadis", "p_conadis_tipo", "encuestador",
    ]]

    features = []
    for r in encuestas:
        d = r.get("data") or {}
        enc_table.append([fn(d, r) if fn(d, r) is not None else "" for _, fn in full_cols])
        ml = d.get("a1_macrolote", "")
        zn = ml_zona.get(int(ml), "") if str(ml).isdigit() else ""
        for idx, p in enumerate(d.get("c3_personas") or []):
            per_table.append([
                r.get("id", ""), ml, zn, d.get("a2_codigo", ""),
                idx + 1, p.get("p_nombre", ""), p.get("p_parentesco", ""),
                p.get("p_sexo", ""), p.get("p_edad", ""),
                p.get("p_conadis", ""), p.get("p_conadis_tipo", ""),
                r.get("encuestador", ""),
            ])
        pt = d.get("a3_hogar") or d.get("a3_gps")
        if isinstance(pt, dict) and pt.get("lat") is not None and pt.get("lon") is not None:
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(pt["lon"]), float(pt["lat"])]},
                "properties": {
                    "instanceID": r.get("id", ""),
                    "revisado_comuneros": bool(r.get("revisado_comuneros")),
                    "nota_revision": r.get("nota_revision", ""),
                    "estado": r.get("estado", ""),
                    "resultado_visita": d.get("resultado_visita", ""),
                    "macrolote": ml,
                    "zona": zn,
                    "jefe_hogar": get_jefe(d),
                    "propietario": d.get("c5_propietario") or d.get("b4_propietario") or "",
                    "tenencia_vivienda": d.get("c5_tenencia", ""),
                    "informante": d.get("g1_nombre") or d.get("fuente_nombre") or "",
                    "personas_hogar": d.get("c1_personas", ""),
                    "agua_junta": d.get("d1_junta", ""),
                    "medidor_tenencia": d.get("d2_medidor", ""),
                    "medidor_numero": d.get("d2_n_medidor", ""),
                    "medidor_dueno": d.get("d2_dueno", ""),
                    "servicio_higienico": d.get("d3_higienico", ""),
                    "calle_referencia": d.get("a4_calle", ""),
                    "observaciones": d.get("observaciones", ""),
                    "encuestador": r.get("encuestador", ""),
                },
            })

    return enc_table, per_table, {"type": "FeatureCollection", "features": features}


def exportar_a_disco(db):
    ensure_dirs()
    stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
    encuestas = db.get("encuestas", [])
    enc_table, per_table, geojson_obj = build_flat_tables(encuestas)
    archivos = []

    enc_csv = os.path.join(EXPORT_DIR, f"encuestas_revisadas_{stamp}.csv")
    per_csv = os.path.join(EXPORT_DIR, f"personas_revisadas_{stamp}.csv")
    for path, rows in ((enc_csv, enc_table), (per_csv, per_table)):
        with open(path, "w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f).writerows(rows)
        archivos.append(os.path.basename(path))

    geo_path = os.path.join(EXPORT_DIR, f"puntos_revisados_{stamp}.geojson")
    with open(geo_path, "w", encoding="utf-8") as f:
        json.dump(geojson_obj, f, ensure_ascii=False, indent=2)
    archivos.append(os.path.basename(geo_path))

    json_path = os.path.join(EXPORT_DIR, f"respaldo_revisado_{stamp}.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    archivos.append(os.path.basename(json_path))

    if openpyxl is not None:
        wb = openpyxl.Workbook()
        ws_r = wb.active
        ws_r.title = "Resumen"
        rev_cnt = sum(1 for r in encuestas if r.get("revisado_comuneros"))
        ws_r.append(["BASE CENSAL · EXPORTACIÓN REVISADA", ""])
        ws_r.append(["Fecha de exportación", datetime.datetime.now().isoformat(timespec="seconds")])
        ws_r.append(["Total encuestas activas", len(encuestas)])
        ws_r.append(["Revisadas con comuneros", f"{rev_cnt} de {len(encuestas)}"])
        ws_r.append(["Total personas registradas", len(per_table) - 1])
        ws_r.append(["Total puntos geolocalizados", len(geojson_obj["features"])])
        ws_r["A1"].font = Font(bold=True, size=13)
        ws_r.column_dimensions["A"].width = 36
        ws_r.column_dimensions["B"].width = 48

        hfill = PatternFill("solid", fgColor="1E293B")
        hfont = Font(bold=True, color="FFFFFF")
        for title, rows in (("Encuestas", enc_table), ("Personas", per_table)):
            ws = wb.create_sheet(title)
            for row in rows:
                ws.append(row)
            ws.freeze_panes = "A2"
            for cell in ws[1]:
                cell.fill = hfill
                cell.font = hfont
                cell.alignment = Alignment(horizontal="center", vertical="center")
            if rows:
                ws.auto_filter.ref = ws.dimensions

        xlsx_path = os.path.join(EXPORT_DIR, f"Base_Censo_REVISADA_{stamp}.xlsx")
        wb.save(xlsx_path)
        archivos.append(os.path.basename(xlsx_path))

    return EXPORT_DIR, archivos


class LocalAppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def log_message(self, fmt, *args):
        # Silenciar el log por cada tesela de mapa para mantener limpia la consola
        if args and isinstance(args[0], str) and ("/tiles/" in args[0] or "/lib/" in args[0]):
            return
        super().log_message(fmt, *args)

    def end_headers(self):
        p = urllib.parse.urlparse(self.path).path
        if p.startswith("/tiles/") or p.startswith("/lib/"):
            self.send_header("Cache-Control", "public, max-age=86400")
        else:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def send_json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/estado":
            with DB_LOCK:
                db = load_db()
            encs = db.get("encuestas", [])
            return self.send_json({
                "ok": True,
                "modo": "local",
                "archivo_bd": DB_FILE,
                "carpeta_exportaciones": EXPORT_DIR,
                "total_encuestas": len(encs),
                "revisadas": sum(1 for r in encs if r.get("revisado_comuneros")),
                "eliminadas": len(db.get("eliminadas", [])),
                "ultima_escritura": db.get("ultima_escritura_local") or db.get("exportado") or "",
            })

        if path == "/api/datos":
            with DB_LOCK:
                db = load_db()
            return self.send_json({
                "ok": True,
                "encuestas": db.get("encuestas", []),
                "eliminadas": db.get("eliminadas", []),
                "catastro": load_catastro(),
                "ultima_escritura": db.get("ultima_escritura_local") or db.get("exportado") or "",
            })

        if path.startswith("/fotos_locales/"):
            # Busca una foto local por prefijo de ID (primeros 6 caracteres) o nombre exacto
            req_name = os.path.basename(urllib.parse.unquote(path[len("/fotos_locales/"):]))
            m = re.match(r"^([a-zA-Z0-9-]+)\.(jpg|jpeg|png|webp)$", req_name, re.I)
            if m and os.path.isdir(FOTOS_LOCALES_DIR):
                key6 = m.group(1)[:6].lower()
                for fn in os.listdir(FOTOS_LOCALES_DIR):
                    low = fn.lower()
                    if low == req_name.lower() or f"_{key6}." in low or low.startswith(key6):
                        full_fp = os.path.join(FOTOS_LOCALES_DIR, fn)
                        if os.path.isfile(full_fp):
                            with open(full_fp, "rb") as imgf:
                                data = imgf.read()
                            ctype = mimetypes.guess_type(full_fp)[0] or "image/jpeg"
                            self.send_response(200)
                            self.send_header("Content-Type", ctype)
                            self.send_header("Content-Length", str(len(data)))
                            self.end_headers()
                            self.wfile.write(data)
                            return
            self.send_response(404)
            self.end_headers()
            return

        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self.read_json_body()
        except Exception as e:
            return self.send_json({"ok": False, "error": f"JSON inválido: {e}"}, 400)

        if path == "/api/guardar":
            enc = body.get("encuesta")
            lote = body.get("encuestas")
            if not enc and not isinstance(lote, list):
                return self.send_json({"ok": False, "error": "Falta encuesta o encuestas"}, 400)
            with DB_LOCK:
                db = load_db()
                by_id = {r["id"]: i for i, r in enumerate(db["encuestas"]) if "id" in r}
                items = [enc] if enc else lote
                for item in items:
                    if not item or not item.get("id"):
                        continue
                    iid = item["id"]
                    item["modificado"] = item.get("modificado") or int(time.time() * 1000)
                    item["modificado_iso"] = ts_local_iso(item["modificado"])
                    if iid in by_id:
                        db["encuestas"][by_id[iid]] = item
                    else:
                        by_id[iid] = len(db["encuestas"])
                        db["encuestas"].append(item)
                save_db(db, force_snapshot=bool(lote))
            return self.send_json({
                "ok": True,
                "total_encuestas": len(db["encuestas"]),
                "revisadas": sum(1 for r in db["encuestas"] if r.get("revisado_comuneros")),
                "ultima_escritura": db.get("ultima_escritura_local"),
            })

        if path == "/api/eliminar":
            iid = body.get("id")
            if not iid:
                return self.send_json({"ok": False, "error": "Falta id"}, 400)
            with DB_LOCK:
                db = load_db()
                keep, removed = [], []
                for r in db["encuestas"]:
                    if r.get("id") == iid:
                        r["eliminado_en"] = datetime.datetime.now().isoformat(timespec="seconds")
                        removed.append(r)
                    else:
                        keep.append(r)
                db["encuestas"] = keep
                db["eliminadas"] = db.get("eliminadas", []) + removed
                save_db(db, force_snapshot=True)
            return self.send_json({"ok": True, "eliminadas": len(db["eliminadas"]), "total_encuestas": len(db["encuestas"])})

        if path == "/api/restaurar":
            iid = body.get("id")
            with DB_LOCK:
                db = load_db()
                keep_del, restored = [], []
                for r in db.get("eliminadas", []):
                    if r.get("id") == iid:
                        r.pop("eliminado_en", None)
                        restored.append(r)
                    else:
                        keep_del.append(r)
                db["eliminadas"] = keep_del
                db["encuestas"].extend(restored)
                save_db(db, force_snapshot=True)
            return self.send_json({"ok": True, "restauradas": len(restored), "total_encuestas": len(db["encuestas"])})

        if path == "/api/exportar_disco":
            with DB_LOCK:
                db = load_db()
                save_db(db, force_snapshot=True)
            carpeta, archivos = exportar_a_disco(db)
            return self.send_json({"ok": True, "carpeta": carpeta, "archivos": archivos})

        return self.send_json({"ok": False, "error": f"Ruta no encontrada: {path}"}, 404)


def check_existing_healthy(host, port):
    import urllib.request
    check_host = "127.0.0.1" if host == "0.0.0.0" else host
    try:
        with urllib.request.urlopen(f"http://{check_host}:{port}/api/estado", timeout=1.5) as r:
            js = json.loads(r.read().decode("utf-8"))
            return bool(js.get("ok"))
    except Exception:
        return False


def main():
    parser = argparse.ArgumentParser(description="Servidor local Censo comunitario")
    parser.add_argument("--port", type=int, default=8026, help="Puerto local (por defecto 8026)")
    parser.add_argument("--host", default="127.0.0.1", help="Host a escuchar (127.0.0.1 o 0.0.0.0)")
    parser.add_argument("--no-browser", action="store_true", help="No abrir el navegador automáticamente")
    args = parser.parse_args()

    ensure_dirs()
    port = args.port

    # Si ya hay una instancia sana corriendo en ese puerto, solo abrir el navegador
    if check_existing_healthy(args.host, port):
        url = f"http://127.0.0.1:{port}/revision.html"
        print(f"La Mesa de Revisión ya está activa en {url}")
        if not args.no_browser:
            webbrowser.open(url)
        return

    server = None
    for candidate in range(port, port + 15):
        try:
            server = ThreadingHTTPServer((args.host, candidate), LocalAppHandler)
            port = candidate
            break
        except OSError:
            continue

    if server is None:
        print("No se encontró un puerto libre entre 8026 y 8040.")
        sys.exit(1)

    url = f"http://127.0.0.1:{port}/revision.html"
    print("=" * 68)
    print("  CENSO COMUNITARIO · MESA LOCAL DE REVISIÓN Y EDICIÓN")
    print("=" * 68)
    print(f"  Dirección en su navegador : {url}")
    print(f"  App clásica de campo      : http://127.0.0.1:{port}/index.html")
    print(f"  Base de datos en disco    : {DB_FILE}")
    print(f"  Carpeta de exportaciones  : {EXPORT_DIR}")
    print("  (No cierre esta ventana mientras esté revisando los puntos)")
    print("=" * 68)

    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrando servidor local...")
        server.server_close()


if __name__ == "__main__":
    main()
