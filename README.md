# Censo de campo · app offline con panel en vivo y mesa de revisión

App web instalable (PWA) para levantar un **censo de hogares** con el celular, pensada para zonas con poca señal. Nació para un censo de agua potable y saneamiento, y sirve como base para cualquier boleta definida en **XLSForm**.

> Plantilla pública. No incluye respuestas, catastros, ortofotos, capas reales ni direcciones de despliegue.
> Las capas de ejemplo se **generan** con un script (macrolotes inventados) y nunca se versionan.

## Qué hace

- **Formulario XLSForm** convertido a la app (`data/formulario.js`): secciones, saltos, validaciones, preguntas obligatorias y grupos repetidos (personas del hogar).
- **Funciona sin señal:** cada cambio se guarda en el teléfono y se envía a Google Sheets cuando hay cobertura (indicador *En vivo / Enviando / N en cola*).
- **GPS + ubicación del hogar en el mapa:** precisión en vivo, punto del hogar sobre ortofoto (u OpenStreetMap), distancia entre ambos.
- **Códigos automáticos:** macrolote detectado por el punto y código de hogar con las iniciales del encuestador.
- **Panel en vivo** (`monitor.html`) con avance por zona y encuestador.
- **Mesa de revisión local** (`revision.html` + `servidor_local.py`) para corregir punto por punto con la comunidad y exportar una base revisada.
- **Exportación ZIP:** `encuestas.csv`, `personas.csv`, `puntos.geojson`, fotos y `respaldo.json` para consolidar teléfonos.

## Probarlo en tu PC

```bash
cd app
python herramientas/generar_demo.py   # crea data/capas.js con 12 macrolotes de demostración
python -m http.server 8000            # abre http://localhost:8000
```

Sin servidor configurado la app guarda todo en el teléfono y permite exportar el ZIP.
Mesa de revisión local: `python servidor_local.py` (o `Iniciar_Revision_Local.bat`).

## Configurar tu censo

1. **Formulario:** escribe tu boleta en XLSForm y conviértela con `python herramientas/actualizar_formulario.py <tu_formulario.xlsx>`. La app espera algunos campos clave del ejemplo (macrolote, código de hogar, GPS, número de personas, foto de fachada); si los renombras, ajusta `js/app.js`.
2. **Capas:** reemplaza `data/capas.js` con tus macrolotes (`n`, `zona`, `ha`), red y límite. Para trabajar sin señal con ortofoto propia, pon las teselas en `tiles/{z}/{x}/{y}.webp` y su lista en `data/teselas.js`.
3. **Zonas y fechas:** en `data/config.js` (`zonas` y `fechas`).
4. **Servidor:** crea una Hoja de Google › Extensiones › Apps Script, pega `servidor_google/Code.gs` y `catastro.gs`, cambia `ADMIN_PIN` y `CONSULTA_PIN`, ejecuta `autorizar` y despliega como *Aplicación web*. Pega la URL `/exec` en `data/config.js`. Detalle en `servidor_google/INSTRUCCIONES.md`.
5. **Publicar:** `python -I herramientas/preparar_cloudflare.py` arma `publicar_cloudflare/` sin la mesa de revisión ni datos locales; súbela a cualquier hosting https (el GPS exige https).

Para bajar un respaldo completo del servidor: define `CENSO_SERVIDOR` y `CENSO_ADMIN_PIN` y ejecuta `herramientas/descargar_respaldo_servidor.py`.

## Privacidad

Las respuestas incluyen nombres, teléfonos y ubicación de hogares. `.gitignore` excluye capas, teselas, catastro, `datos_locales/`, fotos y respaldos: revisa `git status` antes de cada commit.

## Licencia

MIT. Leaflet conserva su licencia (`app/lib/leaflet/`). Más proyectos en [mi portafolio](https://andres-lema.pages.dev).