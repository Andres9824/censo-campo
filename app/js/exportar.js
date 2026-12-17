// Exportación: ZIP con encuestas.csv, personas.csv, puntos.geojson, fotos/ y respaldo.json
(function () {
  const F = window.FORM;
  function columnas() {
    const cols = [];
    const walk = nodes => nodes.forEach(n => {
      if (n.type === 'group') return walk(n.children);
      if (n.type === 'repeat' || n.type === 'note' || n.type === 'calculate' || Form.META_TYPES.includes(n.type)) return;
      if (n.type === 'geopoint') {
        cols.push({ h: n.name, f: d => d[n.name] ? `${d[n.name].lat} ${d[n.name].lon} ${d[n.name].alt ?? 0} ${d[n.name].acc}` : '' });
        cols.push({ h: n.name + '_latitud', f: d => d[n.name]?.lat ?? '' }, { h: n.name + '_longitud', f: d => d[n.name]?.lon ?? '' },
          { h: n.name + '_altitud', f: d => d[n.name]?.alt ?? '' }, { h: n.name + '_precision_m', f: d => d[n.name]?.acc ?? '' });
        cols.push({ h: 'hogar_latitud', f: d => d.a3_hogar?.lat ?? '' }, { h: 'hogar_longitud', f: d => d.a3_hogar?.lon ?? '' },
          { h: 'hogar_metodo', f: d => d.a3_hogar?.metodo ?? '' },
          { h: 'distancia_gps_hogar_m', f: d => d.a3_gps && d.a3_hogar ? Math.round(Mapa.distancia(d.a3_gps, d.a3_hogar)) : '' },
          { h: 'macrolote_segun_punto', f: d => d._ml_auto ?? '' });
        return;
      }
      if (n.type === 'image') { cols.push({ h: n.name, f: (d, r, u) => d[n.name] ? (u ? (u[n.name] || '') : fotoNombre(r, n.name)) : '' }); return; }
      cols.push({ h: n.name, f: d => d[n.name] ?? '' });
      if (n.type === 'select_multiple') (F.choices[n.list] || []).forEach(c =>
        cols.push({ h: `${n.name}/${c.name}`, f: d => d[n.name] === undefined || d[n.name] === '' ? '' : (String(d[n.name]).split(' ').includes(c.name) ? 1 : 0) }));
    });
    Form.PAGES.forEach(p => walk(p.children));
    return [
      { h: 'instanceID', f: (d, r) => r.id }, { h: 'estado', f: (d, r) => r.estado },
      { h: 'zona_del_dia', f: (d, r) => r.zona_dia ?? '' }, { h: 'zona_macrolote', f: d => zonaDe(d.a1_macrolote) },
      { h: 'start', f: d => d.start ?? '' }, { h: 'end', f: d => d.end ?? '' }, { h: 'today', f: d => d.today ?? '' },
      { h: 'deviceid', f: d => d.deviceid ?? '' }, { h: 'version_formulario', f: () => F.settings.version },
      ...cols,
      { h: 'n_personas_registradas', f: d => (d.c3_personas || []).length },
      { h: 'ultima_modificacion', f: (d, r) => fechaLocal(r.modificado) },
    ];
  }
  const fechaLocal = ms => { if (!ms) return ''; const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  // fila para el servidor: [[columna, valor], ...]; urls = enlaces de fotos ya subidas
  // + datos_json: copia completa (sin la foto en base64) para que el administrador pueda reabrirla y corregirla
  function fila(r, urls) {
    urls = urls || {};
    const d = Object.assign({}, r.data);
    ['g6_foto_fachada'].forEach(c => { if (d[c]) d[c] = urls[c] || (String(d[c]).startsWith('http') ? d[c] : ''); });
    return columnas().map(c => [c.h, c.f(r.data, r, urls)]).concat([['datos_json', JSON.stringify(d)]]);
  }
  const zonaDe = ml => (CAPAS.macrolotes.features.find(f => f.properties.n === Number(ml)) || {}).properties?.zona ?? '';
  const fotoNombre = (r, campo) => `fotos/${('ML' + (r.data.a1_macrolote ?? 'x')).replace(/[^\w-]/g, '_')}_${campo}_${r.id.slice(0, 6)}.jpg`;
  const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = rows => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const b64ToBytes = dataUrl => { const b = atob(dataUrl.split(',')[1]); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

  async function zip(recs, nombre) {
    const cols = columnas();
    const main = [cols.map(c => c.h), ...recs.map(r => cols.map(c => c.f(r.data, r)))];
    const per = [['instanceID', 'a1_macrolote', 'a2_codigo', 'p_num', 'p_nombre', 'p_parentesco', 'p_sexo', 'p_edad', 'p_conadis', 'p_conadis_tipo']];
    recs.forEach(r => (r.data.c3_personas || []).forEach((p, i) => per.push([r.id, r.data.a1_macrolote ?? '', r.data.a2_codigo ?? '', i + 1, p.p_nombre ?? '', p.p_parentesco ?? '', p.p_sexo ?? '', p.p_edad ?? '', p.p_conadis ?? '', p.p_conadis_tipo ?? ''])));
    const feats = recs.filter(r => r.data.a3_hogar || r.data.a3_gps).map(r => {
      const p = r.data.a3_hogar || r.data.a3_gps;
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: {
        instanceID: r.id, codigo: r.data.a2_codigo ?? '', macrolote: r.data.a1_macrolote ?? '', zona: zonaDe(r.data.a1_macrolote),
        resultado: r.data.resultado_visita ?? '', uso: r.data.b1_uso ?? '', personas: r.data.c1_personas ?? '',
        servicio_higienico: r.data.d3_higienico ?? '', encuestador: r.encuestador, estado: r.estado,
        fuente_punto: r.data.a3_hogar ? 'hogar_' + r.data.a3_hogar.metodo : 'gps', precision_gps_m: r.data.a3_gps?.acc ?? '' } };
    });
    const files = [
      { name: 'encuestas.csv', data: csv(main) },
      { name: 'personas.csv', data: csv(per) },
      { name: 'puntos.geojson', data: JSON.stringify({ type: 'FeatureCollection', features: feats }) },
      { name: 'respaldo.json', data: JSON.stringify({ formulario: F.settings, exportado: new Date().toISOString(), encuestas: recs }) },
      { name: 'LEEME.txt', data: 'Censo comunitario - exportación de la app de campo.\r\n\r\nencuestas.csv: una fila por visita (columnas con los nombres del XLSForm).\r\npersonas.csv: una fila por persona (C3), unida por instanceID.\r\npuntos.geojson: punto del hogar (o GPS si no se ubicó en la ortofoto), WGS84.\r\nfotos/: fotografías de la fachada.\r\nrespaldo.json: copia completa; se puede importar en otra copia de la app para consolidar.\r\n' },
    ];
    recs.forEach(r => ['g6_foto_fachada'].forEach(c => { if (r.data[c]) files.push({ name: fotoNombre(r, c), data: b64ToBytes(r.data[c]) }); }));
    const blob = Zip.make(files);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return blob.size;
  }
  window.Exportar = { zip, zonaDe, fila, fotoNombre };
})();
