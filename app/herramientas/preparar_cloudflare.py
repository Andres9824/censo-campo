# Prepara la carpeta ..\publicar_cloudflare con la app de campo para Cloudflare Pages.
# Deja fuera todo lo que es solo de la PC o privado:
#   - datos_locales (base revisada, fotos), herramientas (tienen el PIN), servidor_local.py
#   - la mesa de revisión local (revision.html, css/revision.css, js/revision.js)
#   - data/catastro_local.js: nombres de dueños de medidor junta de agua; en campo se sirven solo desde el servidor
# Uso: python -I herramientas/preparar_cloudflare.py
import os, re, shutil, sys

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESTINO = os.path.join(os.path.dirname(APP), 'publicar_cloudflare')
HEADERS = os.path.join(os.path.dirname(APP), '_headers')

FUERA_DIRS = {'datos_locales', 'herramientas', '__pycache__', '.netlify', '.git'}
FUERA_ARCH = {'servidor_local.py', 'netlify.toml', 'LEEME.md', 'revision.html',
              os.path.join('css', 'revision.css'), os.path.join('js', 'revision.js'),
              os.path.join('data', 'catastro_local.js')}
QUITAR_SW = ['revision.html', 'css/revision.css', 'js/revision.js', 'data/catastro_local.js']


def main():
    if not os.path.isfile(os.path.join(APP, 'index.html')):
        sys.exit('No se encontró index.html en ' + APP)
    if os.path.isdir(DESTINO):
        shutil.rmtree(DESTINO)
    n = 0
    for raiz, dirs, archivos in os.walk(APP):
        dirs[:] = [d for d in dirs if d not in FUERA_DIRS]
        rel_dir = os.path.relpath(raiz, APP)
        for a in archivos:
            rel = os.path.normpath(os.path.join(rel_dir, a))
            if rel in FUERA_ARCH or a.endswith(('.bat', '.pyc')):
                continue
            os.makedirs(os.path.join(DESTINO, rel_dir), exist_ok=True)
            shutil.copy2(os.path.join(raiz, a), os.path.join(DESTINO, rel))
            n += 1
    # el service worker no debe pedir archivos que no se publican (si no, falla su instalación)
    sw = os.path.join(DESTINO, 'sw.js')
    txt = open(sw, encoding='utf-8').read()
    for f in QUITAR_SW:
        txt = re.sub(r"\s*'" + re.escape(f) + r"',", '', txt)
    open(sw, 'w', encoding='utf-8').write(txt)
    # index.html no carga el catastro local (solo lo usa la mesa de revisión en la PC)
    ix = os.path.join(DESTINO, 'index.html')
    h = open(ix, encoding='utf-8').read()
    h = re.sub(r'\s*<script src="data/catastro_local\.js"></script>', '', h)
    open(ix, 'w', encoding='utf-8').write(h)
    if os.path.isfile(HEADERS):
        shutil.copy2(HEADERS, os.path.join(DESTINO, '_headers'))
    # control: ningún archivo privado quedó en la carpeta
    for f in ['revision.html', 'data/catastro_local.js', 'servidor_local.py', 'datos_locales', 'herramientas']:
        if os.path.exists(os.path.join(DESTINO, f)):
            sys.exit('ERROR: quedó ' + f)
    print(f'Listo: {n} archivos en {DESTINO}')


if __name__ == '__main__':
    main()
