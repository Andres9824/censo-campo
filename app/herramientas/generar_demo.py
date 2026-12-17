"""Genera capas de DEMOSTRACIÓN (macrolotes, red y límite inventados) para probar la app.

Uso:  python herramientas/generar_demo.py

Escribe data/capas.js, data/teselas.js y data/catastro_local.js (vacío: sin ortofoto propia la app usa OpenStreetMap).
Para un censo real, reemplace data/capas.js con sus propias capas; esos archivos no se suben al repositorio.
"""
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
LAT0, LON0 = -0.2000, -78.5000   # punto arbitrario
M_LAT, M_LON = 1 / 110_574, 1 / 111_320
LADO, CALLE, COLS, FILAS = 100, 15, 4, 3   # macrolotes de 100 m


def p(x, y):
    return [round(LON0 + x * M_LON, 6), round(LAT0 + y * M_LAT, 6)]


def rect(x0, y0, x1, y1):
    return [[p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1), p(x0, y0)]]


def main():
    DATA.mkdir(exist_ok=True)
    paso = LADO + CALLE
    ancho, alto = COLS * paso - CALLE, FILAS * paso - CALLE
    macrolotes, n = [], 0
    for fila in range(FILAS):
        for col in range(COLS):
            n += 1
            zona = 1 if col < 2 and fila < 2 else (2 if col >= 2 else 3)
            x0, y0 = col * paso, fila * paso
            macrolotes.append({"type": "Feature", "properties": {"n": n, "zona": zona, "ha": round(LADO * LADO / 10_000, 2)},
                               "geometry": {"type": "Polygon", "coordinates": rect(x0, y0, x0 + LADO, y0 + LADO)}})
    red = []
    for col in range(1, COLS):
        x = col * paso - CALLE / 2
        red.append({"type": "Feature", "properties": {}, "geometry": {"type": "LineString", "coordinates": [p(x, 0), p(x, alto)]}})
    for fila in range(1, FILAS):
        y = fila * paso - CALLE / 2
        red.append({"type": "Feature", "properties": {}, "geometry": {"type": "LineString", "coordinates": [p(0, y), p(ancho, y)]}})
    limite = [{"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": rect(-10, -10, ancho + 10, alto + 10)}}]
    sw, ne = p(-10, -10), p(ancho + 10, alto + 10)
    capas = {
        "macrolotes": {"type": "FeatureCollection", "features": macrolotes},
        "red": {"type": "FeatureCollection", "features": red},
        "limite": {"type": "FeatureCollection", "features": limite},
        "bounds": [[sw[1], sw[0]], [ne[1], ne[0]]],
    }
    (DATA / "capas.js").write_text("window.CAPAS=" + json.dumps(capas, separators=(",", ":")) + ";\n", encoding="utf-8")
    (DATA / "teselas.js").write_text("window.TESELAS=[];\n", encoding="utf-8")
    cat = DATA / "catastro_local.js"
    if not cat.exists():
        cat.write_text("// Catastro de usuarios para la revisión sin conexión (lo llena descargar_respaldo_servidor.py).\nwindow.CATASTRO_USUARIOS_LOCAL = [];\n", encoding="utf-8")
    print(f"Listo: {len(macrolotes)} macrolotes de demostración en {DATA / 'capas.js'}")


if __name__ == "__main__":
    main()
