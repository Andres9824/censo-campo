"""Regenera data/formulario.js a partir del XLSForm.

Uso (desde la carpeta de la app):
    python herramientas/actualizar_formulario.py ../formulario_censo.xlsx

Cada vez que cambie el XLSForm, ejecute esto y vuelva a publicar la carpeta.
Cambie también 'version' en la hoja settings para que el cambio quede registrado en los datos.
"""
import json, sys, os, openpyxl

src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'formularios_xlsform', 'formulario_censo.xlsx')
out = os.path.join(os.path.dirname(__file__), '..', 'data', 'formulario.js')
wb = openpyxl.load_workbook(src)

def rows(ws):
    it = ws.iter_rows(values_only=True)
    head = [str(h).strip() if h else None for h in next(it)]
    for r in it:
        if any(v not in (None, '') for v in r):
            yield {h: (str(v).strip() if v is not None else '') for h, v in zip(head, r) if h}

survey = list(rows(wb['survey']))
choices = {}
for c in rows(wb['choices']):
    choices.setdefault(c['list_name'], []).append({'name': c['name'], 'label': c['label']})
settings = next(rows(wb['settings']))
root = {'children': []}; stack = [root]
for r in survey:
    t = r.get('type', '')
    if t in ('begin_group', 'begin_repeat'):
        node = dict(r, type=t.replace('begin_', ''), children=[]); stack[-1]['children'].append(node); stack.append(node)
    elif t in ('end_group', 'end_repeat'):
        stack.pop()
    else:
        parts = t.split(); node = dict(r, type=parts[0])
        if len(parts) > 1: node['list'] = parts[1]
        stack[-1]['children'].append(node)
form = {'settings': settings, 'survey': root['children'], 'choices': choices}
with open(out, 'w', encoding='utf8') as f:
    f.write('window.FORM=' + json.dumps(form, ensure_ascii=False, indent=0) + ';\n')
print('Formulario actualizado:', settings.get('form_title'), 'versión', settings.get('version'))
