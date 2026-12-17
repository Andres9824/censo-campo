// Renderizador del formulario (lee data/formulario.js, generado desde el XLSForm).
(function () {
  const F = window.FORM;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const META_TYPES = ['start', 'end', 'today', 'deviceid', 'username', 'audit'];

  // ---- estructura: páginas = grupos de primer nivel; se agregan A1 y A2 junto al GPS
  const PAGES = [];
  for (const n of F.survey) {
    if (n.type === 'group') PAGES.push(n);
  }
  (function inyectarA1A2() {
    const a = PAGES.find(p => p.name === 'sec_a'); if (!a) return;
    const i = a.children.findIndex(c => c.type === 'geopoint');
    a.children.splice(i + 1, 0,
      { type: 'macrolote', name: 'a1_macrolote', label: 'A1. N° de macrolote (1 a 59)', hint: 'Se llena solo con el punto del hogar; corríjalo si no coincide con el terreno. Si el punto está fuera del área, queda en 0.', required: 'yes' });
  })();

  // ---- estado de la encuesta abierta
  let rec = null, otros = [], onChange = () => {};
  const data = () => rec.data;

  function V(name, ctx) {
    if (ctx && ctx.inst && Object.prototype.hasOwnProperty.call(ctx.inst, name)) return ctx.inst[name] ?? '';
    if (ctx && name === 'p_num') return ctx.index + 1;
    const v = data()[name];
    if (v && typeof v === 'object' && !Array.isArray(v) && 'lat' in v) return `${v.lat} ${v.lon} ${v.alt ?? 0} ${v.acc ?? 0}`;
    return v ?? '';
  }
  function ev(src, ctx, self) {
    try { return Expr.compile(src)(n => V(n, ctx), self ?? '', ctx ? ctx.index + 1 : 1); }
    catch (e) { console.warn(e); return true; }
  }
  const relevant = (node, ctx) => !node.relevant || Expr.truthy(ev(node.relevant, ctx));
  const pageRelevant = p => relevant(p, null);
  function isRequired(node, ctx) {
    const r = (node.required || '').trim();
    if (!r || r === 'no') return false;
    if (r === 'yes' || r === 'true()') return true;
    return Expr.truthy(ev(r, ctx));
  }
  const vacio = v => v === '' || v == null || (Array.isArray(v) && !v.length);
  const interp = (txt, ctx) => esc(txt).replace(/\$\{([^}]+)\}/g, (_, n) => esc(V(n, ctx)));

  function repeatCount(node, ctx) {
    const n = Number(ev(node.repeat_count, ctx));
    return isNaN(n) ? 0 : Math.max(0, Math.min(30, Math.floor(n)));
  }
  function ensureRepeat(node) {
    const n = repeatCount(node, null);
    let arr = data()[node.name]; if (!Array.isArray(arr)) arr = data()[node.name] = [];
    while (arr.length < n) {
      const inst = {};
      for (const c of node.children) if (c.default) inst[c.name] = c.type === 'integer' ? Number(c.default) : c.default;
      arr.push(inst);
    }
    if (arr.length > n) arr.length = n;
    return arr;
  }

  // ---- validación
  function checkNode(node, ctx) {
    if (['note', 'calculate'].includes(node.type)) return null;
    if (!relevant(node, ctx)) return null;
    if (node.type === 'repeat') {
      const arr = ensureRepeat(node); const errs = [];
      arr.forEach((inst, i) => node.children.forEach(c => { const e = checkNode(c, { inst, index: i }); if (e) errs.push(e); }));
      return errs.length ? errs : null;
    }
    const v = node.type === 'geopoint' ? data().a3_hogar : (ctx ? ctx.inst[node.name] : data()[node.name]);
    if (vacio(v)) return isRequired(node, ctx) ? { node, ctx, msg: node.type === 'geopoint' ? 'Toque el mapa para ubicar el hogar.' : 'Esta pregunta es obligatoria.' } : null;
    if (node.type === 'geopoint') return null;
    if (node.type === 'integer' && !/^-?\d+$/.test(String(v))) return { node, ctx, msg: 'Escriba un número entero.' };
    if (node.constraint && !Expr.truthy(ev(node.constraint, ctx, v))) return { node, ctx, msg: node.constraint_message || 'Respuesta no válida.' };
    if (node.type === 'macrolote' && !(Number(v) >= 0 && Number(v) <= 59)) return { node, ctx, msg: 'Elija un macrolote entre 1 y 59, o 0 si está fuera del área.' };
    return null;
  }
  function validatePage(p) {
    if (!pageRelevant(p)) return [];
    const out = [];
    for (const c of p.children) { const e = checkNode(c, null); if (e) out.push(...[].concat(e)); }
    return out;
  }

  // ---- limpieza de respuestas no relevantes (como hace Kobo al enviar)
  function limpiar() {
    const d = data();
    const walk = (nodes, ctx, parentOn, store) => {
      for (const n of nodes) {
        const on = parentOn && relevant(n, ctx);
        if (n.type === 'group') { walk(n.children, ctx, on, store); continue; }
        if (n.type === 'repeat') {
          if (!on) { delete store[n.name]; continue; }
          ensureRepeat(n).forEach((inst, i) => walk(n.children, { inst, index: i }, true, inst));
          continue;
        }
        if (!on && n.name && !META_TYPES.includes(n.type)) {
          delete store[n.name];
          if (n.type === 'geopoint') delete d.a3_hogar;
        }
        if (n.type === 'calculate' && ctx) store[n.name] = ctx.index + 1;
      }
    };
    for (const p of PAGES) walk([p], null, true, d);
  }

  // ---- widgets
  function qWrap(node, ctx, inner, err) {
    const req = isRequired(node, ctx);
    return `<div class="q${err ? ' err' : ''}" data-q="${esc(node.name)}">
      <div class="q-label">${interp(node.label, ctx)}${req ? '<span class="req">*</span>' : ''}</div>
      ${node.hint ? `<div class="q-hint">${interp(node.hint, ctx)}</div>` : ''}
      ${inner}
      ${err ? `<div class="q-msg">${esc(err)}</div>` : ''}</div>`;
  }
  function key(node, ctx) { return ctx ? `${node.name}@${ctx.index}` : node.name; }

  function renderNode(node, ctx, errs) {
    if (!relevant(node, ctx)) return '';
    const err = (errs.find(e => e.node === node && (e.ctx?.index ?? -1) === (ctx?.index ?? -1)) || {}).msg;
    const k = key(node, ctx);
    const v = ctx ? ctx.inst[node.name] : data()[node.name];
    switch (node.type) {
      case 'note': {
        const aviso = node.name === 'aviso_texto';
        return `<div class="note${aviso ? ' aviso' : ''}">${interp(node.label, ctx)}</div>`;
      }
      case 'calculate': return '';
      case 'text': {
        const ap = node.appearance || '';
        if (ap.includes('multiline')) return qWrap(node, ctx, `<textarea data-k="${k}">${esc(v)}</textarea>`, err);
        const num = ap.includes('numbers');
        return qWrap(node, ctx, `<input type="${num ? 'tel' : 'text'}" ${num ? 'inputmode="numeric"' : 'autocapitalize="words"'} data-k="${k}" value="${esc(v)}">`, err);
      }
      case 'integer':
        return qWrap(node, ctx, `<input type="number" inputmode="numeric" pattern="[0-9]*" data-k="${k}" data-int="1" value="${esc(v)}">`, err);
      case 'select_one': case 'select_multiple': {
        const multi = node.type === 'select_multiple';
        const sel = String(v ?? '').split(' ').filter(Boolean);
        const opts = (F.choices[node.list] || []).map(c => {
          const on = multi ? sel.includes(c.name) : String(v) === c.name;
          return `<label class="opt${on ? ' on' : ''}"><input type="${multi ? 'checkbox' : 'radio'}" name="${k}" data-k="${k}" data-multi="${multi ? 1 : ''}" value="${esc(c.name)}"${on ? ' checked' : ''}><span>${esc(c.label)}</span></label>`;
        }).join('');
        return qWrap(node, ctx, `<div class="opts ${esc(node.appearance || '')}">${opts}</div>`, err);
      }
      case 'macrolote': {
        const auto = data()._ml_auto;
        const o = ['<option value="">— Elija —</option>', `<option value="0"${v !== '' && v != null && Number(v) === 0 ? ' selected' : ''}>0 · Fuera de los macrolotes</option>`].concat(CAPAS.macrolotes.features.map(f => f.properties).sort((a, b) => a.n - b.n)
          .map(p => `<option value="${p.n}"${Number(v) === p.n ? ' selected' : ''}>Macrolote ${p.n} · Zona ${p.zona}</option>`)).join('');
        const zona = (CAPAS.macrolotes.features.find(f => f.properties.n === Number(v)) || {}).properties?.zona;
        const chip = (v !== '' && v != null && Number(v) === 0) ? '<div style="margin-top:8px"><span class="ml-chip z0">Fuera de los macrolotes</span> <span class="small muted">El punto se guarda igual.</span></div>' : v ? `<div style="margin-top:8px"><span class="ml-chip z${zona || 0}">Macrolote ${esc(v)} · ${esc(Mapa.ZONA_TXT[zona] || '')}</span>${auto && Number(auto) !== Number(v) ? ' <span class="small muted">(el punto cae en el ' + auto + ')</span>' : ''}</div>` : '';
        return qWrap(node, ctx, `<select data-k="${k}" data-int="1" id="selMacrolote">${o}</select><div id="mlChip">${chip}</div>`, err);
      }
      case 'geopoint': return renderGeo(node, err);
      case 'image': {
        const img = !v ? '' : String(v).startsWith('http') ? `<div class="small" style="margin-bottom:8px"><a href="${esc(v)}" target="_blank" rel="noopener">Ver la foto guardada en Drive</a></div>` : `<img class="photo-prev" src="${v}" alt="">`;
        return qWrap(node, ctx, `${img}<div class="row">
            <label class="btn blue" style="text-align:center">${v ? 'Volver a tomar' : 'Tomar fotografía'}<input type="file" accept="image/*" capture="environment" data-k="${k}" data-img="1" data-max="${(node.parameters || '').match(/max-pixels=(\d+)/)?.[1] || 1024}" hidden></label>
            ${v ? `<button class="btn ghost" data-delimg="${k}">Quitar</button>` : ''}</div>`, err);
      }
      case 'repeat': {
        return renderTabla(node, errs);
      }
      default:
        return qWrap(node, ctx, `<input type="text" data-k="${k}" value="${esc(v)}">`, err);
    }
  }

  // Personas del hogar como tabla: una fila por persona, una columna por pregunta
  const CORTO = { p_nombre: 'Nombres y apellidos', p_parentesco: 'Parentesco', p_sexo: 'Sexo', p_edad: 'Edad', p_conadis: 'Carnet CONADIS', p_conadis_tipo: '¿Qué discapacidad?' };
  function renderTabla(node, errs) {
    const arr = ensureRepeat(node);
    if (!arr.length) return `<div class="note">${esc(node.label)}: se completa cuando responda C1.</div>`;
    const cols = node.children.filter(ch => !['note', 'calculate'].includes(ch.type));
    const celda = (ch, inst, i) => {
      const c = { inst, index: i };
      if (!relevant(ch, c)) return '<td class="na">—</td>';
      const k = key(ch, c), v = inst[ch.name];
      const e = errs.find(x => x.node === ch && x.ctx?.index === i);
      let inner;
      if (ch.type === 'select_one') {
        inner = `<select data-k="${k}"><option value="">—</option>${(F.choices[ch.list] || []).map(o => `<option value="${esc(o.name)}"${String(v) === o.name ? ' selected' : ''}>${esc(o.label.replace(/^\d+\.\s*/, ''))}</option>`).join('')}</select>`;
      } else if (ch.type === 'integer') {
        inner = `<input type="number" inputmode="numeric" pattern="[0-9]*" data-k="${k}" data-int="1" value="${esc(v)}">`;
      } else {
        inner = `<input type="text" autocapitalize="words" data-k="${k}" value="${esc(v)}">`;
      }
      return `<td class="c-${esc(ch.name)}${e ? ' err' : ''}"${e ? ` title="${esc(e.msg)}"` : ''}>${inner}</td>`;
    };
    const filas = arr.map((inst, i) => `<tr><th>${i + 1}</th>${cols.map(ch => celda(ch, inst, i)).join('')}</tr>`).join('');
    const malos = errs.filter(x => cols.includes(x.node) && x.ctx);
    const req = cols.some(ch => isRequired(ch, null));
    return `<div class="q${malos.length ? ' err' : ''}" data-q="${esc(node.name)}">
      <div class="q-label">${esc(node.label)}${req ? '<span class="req">*</span>' : ''}</div>
      <div class="q-hint">Una fila por persona. Deslice la tabla hacia los lados si no ve todas las columnas.</div>
      <div class="ptabla-wrap"><table class="ptabla"><thead><tr><th>#</th>${cols.map(ch => `<th class="c-${esc(ch.name)}">${esc(CORTO[ch.name] || ch.label)}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table></div>
      ${malos.length ? `<div class="q-msg">Falta completar ${malos.length === 1 ? '1 casilla' : malos.length + ' casillas'} (en rojo).</div>` : ''}
      <div class="small muted" style="margin-top:6px">Las filas salen del número de personas en C1. Si cambia C1, la tabla se ajusta.</div></div>`;
  }

  function findNode(k) {
    const [name, idx] = k.split('@');
    let found = null, rep = null;
    const walk = (nodes, r) => nodes.forEach(n => {
      if (n.name === name && !found) { found = n; rep = r; }
      if (n.children) walk(n.children, n.type === 'repeat' ? n : r);
    });
    walk(PAGES, null);
    return { node: found, rep, idx: idx === undefined ? null : Number(idx) };
  }
  function setVal(k, val) {
    const { node, rep, idx } = findNode(k);
    if (rep && idx !== null) ensureRepeat(rep)[idx][node.name] = val;
    else data()[node.name] = val;
    return node;
  }

  // ---- Ubicación: GPS en vivo (referencia) + pin manual del hogar (obligatorio)
  let geo = { map: null, watch: null, live: null, gpsMk: null, accC: null, pin: null, centrado: false };
  function accClass(a) { return a <= 5 ? 'good' : a <= 15 ? 'mid' : 'bad'; }
  function hogarTxt() {
    const h = data().a3_hogar, g = data().a3_gps;
    if (!h) return '<span class="muted">Todavía no se ubicó el hogar: toque el techo de la vivienda en el mapa.</span>';
    const dist = g ? Math.round(Mapa.distancia(g, h)) : null;
    return `<b style="color:var(--green)">Hogar ubicado</b> · <span class="coords">${h.lat.toFixed(6)}, ${h.lon.toFixed(6)}</span>${dist !== null ? ` · a ${dist} m de su ubicación GPS` : ''}${dist > 60 ? ' <b style="color:var(--red)">Revise: el pin está lejos de donde está usted.</b>' : ''}`;
  }
  function renderGeo(node, err) {
    return qWrap(node, null, `
      <div id="gpsLive" class="small" style="margin-bottom:8px"><span class="muted">Buscando su ubicación…</span></div>
      <div class="map" id="geoMap"></div>
      <div class="map-tools">
        <button class="btn blue" id="btnPinGps">Poner el pin en mi ubicación</button>
        <button class="btn ghost" id="btnMiUbic">Centrar en mí</button>
        <button class="btn ghost" id="btnCentrar">Ver el hogar</button>
      </div>
      <div id="hogarInfo" class="small">${hogarTxt()}</div>`, err);
  }
  function stopWatch() { if (geo.watch !== null) { navigator.geolocation.clearWatch(geo.watch); geo.watch = null; } }
  function mountGeo(root) {
    const el = root.querySelector('#geoMap'); if (!el) return;
    if (geo.map) { geo.map.remove(); geo.map = null; }
    const map = geo.map = Mapa.base(el);
    geo.gpsMk = geo.accC = geo.pin = null; geo.centrado = false;
    const live = root.querySelector('#gpsLive');
    const drawGps = p => {
      const ll = [p.lat, p.lon];
      if (!Mapa.enZona(p.lat, p.lon)) {   // fuera de la zona: no se dibuja ni mueve el mapa
        if (geo.gpsMk) { geo.gpsMk.remove(); geo.accC.remove(); geo.gpsMk = geo.accC = null; }
        return;
      }
      if (!geo.gpsMk) { geo.gpsMk = L.marker(ll, { icon: Mapa.gpsIcon, interactive: false, zIndexOffset: 500 }).addTo(map); geo.accC = L.circle(ll, { radius: p.acc, color: '#1a73e8', weight: 1, fillOpacity: .12, interactive: false }).addTo(map); }
      else { geo.gpsMk.setLatLng(ll); geo.accC.setLatLng(ll).setRadius(p.acc); }
    };
    if (geo.live) drawGps(geo.live);
    const setPin = (lat, lon, metodo) => {
      data().a3_hogar = { lat: +lat.toFixed(7), lon: +lon.toFixed(7), metodo, t: Date.now() };
      if (geo.live) data().a3_gps = Object.assign({}, geo.live);   // ubicación del encuestador al marcar (referencia)
      if (!geo.pin) {
        geo.pin = L.marker([lat, lon], { icon: Mapa.pinIcon('#d62839'), draggable: true, zIndexOffset: 1000 }).addTo(map);
        geo.pin.on('dragend', e => { const p = e.target.getLatLng(); setPin(p.lat, p.lng, 'manual'); });
      } else geo.pin.setLatLng([lat, lon]);
      actualizarMacrolote();
      refreshGeoText(root);
      const q = root.querySelector('.q[data-q="a3_gps"]'); if (q) { q.classList.remove('err'); const m = q.querySelector('.q-msg'); if (m) m.remove(); }
      onChange();
    };
    const h = data().a3_hogar;
    if (h) {
      geo.pin = L.marker([h.lat, h.lon], { icon: Mapa.pinIcon('#d62839'), draggable: true, zIndexOffset: 1000 }).addTo(map);
      geo.pin.on('dragend', e => { const p = e.target.getLatLng(); setPin(p.lat, p.lng, 'manual'); });
    }
    map.on('click', e => setPin(e.latlng.lat, e.latlng.lng, 'manual'));
    const liveEnZona = () => geo.live && Mapa.enZona(geo.live.lat, geo.live.lon);
    const fueraTxt = () => {
      const c = L.latLngBounds(CAPAS.bounds).getCenter();
      const km = Mapa.distancia(geo.live, { lat: c.lat, lon: c.lng }) / 1000;
      return `Usted está fuera de la zona del censo (a ${km < 10 ? km.toFixed(1) : Math.round(km)} km). Ubique el hogar tocando el mapa.`;
    };
    const verHogar = () => {
      const p = data().a3_hogar || (liveEnZona() ? geo.live : null);
      if (p) map.setView([p.lat, p.lon], 20);
      else if (data().a1_macrolote) { const c = Mapa.centroMacrolote(Number(data().a1_macrolote)); if (c) map.setView(c, 18); }
      else if (rec.zona_dia) map.fitBounds(L.geoJSON({ type: 'FeatureCollection', features: CAPAS.macrolotes.features.filter(f => f.properties.zona === rec.zona_dia) }).getBounds());
    };
    verHogar();
    setTimeout(() => map.invalidateSize(), 60);
    root.querySelector('#btnCentrar').onclick = e => { e.preventDefault(); if (!data().a3_hogar) return App.toast('Aún no hay pin del hogar.'); verHogar(); };
    root.querySelector('#btnMiUbic').onclick = e => { e.preventDefault(); if (!geo.live) return App.toast('Todavía no llega la señal GPS.'); if (!liveEnZona()) return App.toast(fueraTxt()); map.setView([geo.live.lat, geo.live.lon], 20); };
    root.querySelector('#btnPinGps').onclick = e => {
      e.preventDefault();
      if (!geo.live) return App.toast('Todavía no llega la señal GPS. Puede tocar el mapa para ubicar el hogar.');
      if (!liveEnZona()) return App.toast(fueraTxt());
      setPin(geo.live.lat, geo.live.lon, 'gps'); map.setView([geo.live.lat, geo.live.lon], 20);
      App.toast('Pin puesto en su ubicación. Muévalo sobre el techo del hogar si hace falta.');
    };
    // GPS en vivo: se enciende solo al abrir la sección y se apaga al salir
    if (!('geolocation' in navigator)) { live.innerHTML = '<span style="color:var(--red)">Este teléfono no permite usar el GPS en el navegador. Ubique el hogar tocando el mapa.</span>'; return; }
    stopWatch();
    geo.watch = navigator.geolocation.watchPosition(pos => {
      const c = pos.coords;
      geo.live = { lat: +c.latitude.toFixed(7), lon: +c.longitude.toFixed(7), alt: c.altitude != null ? +c.altitude.toFixed(1) : null, acc: +c.accuracy.toFixed(1), t: pos.timestamp };
      drawGps(geo.live);
      if (!liveEnZona()) { live.innerHTML = `<span class="muted">GPS activo, pero ${fueraTxt().charAt(0).toLowerCase() + fueraTxt().slice(1)} El punto azul aparece al entrar a la zona.</span>`; return; }
      live.innerHTML = `<span class="gps-dot" style="display:inline-block;width:12px;height:12px;vertical-align:-1px;margin-right:6px"></span>Su ubicación en vivo <span class="acc ${accClass(geo.live.acc)}">± ${Math.round(geo.live.acc)} m</span> <span class="muted">· solo como referencia: el punto que vale es el pin que usted pone</span>`;
      if (!geo.centrado && !data().a3_hogar) { map.setView([geo.live.lat, geo.live.lon], 19); geo.centrado = true; }
    }, err => {
      live.innerHTML = `<span style="color:var(--red)">Sin GPS (${esc(err.message)}).</span> <span class="muted">Active la ubicación y dé permiso a la app; mientras tanto puede ubicar el hogar tocando el mapa.</span>`;
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  }
  function refreshGeoText(root) {
    root.querySelector('#hogarInfo').innerHTML = hogarTxt();
    const sel = root.querySelector('#selMacrolote');
    if (sel) {
      sel.value = data().a1_macrolote ?? '';
      const mlNode = PAGES.find(p => p.name === 'sec_a').children.find(c => c.type === 'macrolote');
      const t2 = document.createElement('div'); t2.innerHTML = renderNode(mlNode, null, []);
      root.querySelector('#mlChip').innerHTML = t2.querySelector('#mlChip').innerHTML;
    }
  }
  // El macrolote sale del pin manual del hogar (el GPS es solo referencia)
  function actualizarMacrolote() {
    const p = data().a3_hogar; if (!p) return;
    const m = Mapa.macroloteEn(p.lat, p.lon);
    data()._ml_auto = m ? m.n : 0;
    if (!data()._ml_manual) data().a1_macrolote = m ? m.n : 0;
  }

  // ---- D2: dueño del medidor según el catastro de usuarios (no se autocompleta: el encuestador decide y puede copiar el nombre)
  function pintarCatastro(root) {
    const q = root.querySelector('.q[data-q="d2_dueno"]'); if (!q) return;
    let box = q.querySelector('.catastro');
    if (!box) { box = document.createElement('div'); box.className = 'catastro'; q.insertBefore(box, q.querySelector('.q-msg')); }
    const num = Sync.normNum(data().d2_n_medidor);
    if (!num) { box.innerHTML = '<span class="muted">Escriba el N° de medidor arriba para ver el dueño según el catastro de usuarios.</span>'; return; }
    if (!Sync.catastroListo()) { box.innerHTML = '<span class="muted">El catastro de usuarios todavía no está en este teléfono: ábralo una vez con señal.</span>'; return; }
    const r = Sync.buscarCatastro(num);
    if (!r) { box.innerHTML = `<span class="muted">El N° ${esc(num)} no aparece en el catastro de usuarios.</span>`; return; }
    box.innerHTML = `<div class="cat-k">Según catastro de usuarios · N° ${esc(r.num)}</div>
      <div class="cat-n">${esc(r.nombre)}</div>
      <div class="cat-s">${r.macrolote !== '' ? 'Macrolote ' + esc(r.macrolote) + ' · ' : ''}${esc(r.ref)}</div>
      <button class="btn ghost cat-b" type="button">Copiar nombre</button>`;
    box.querySelector('.cat-b').onclick = async e => {
      e.preventDefault();
      let ok = false;
      try { await navigator.clipboard.writeText(r.nombre); ok = true; } catch {
        const t = document.createElement('textarea'); t.value = r.nombre; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
        try { ok = document.execCommand('copy'); } catch {} t.remove();
      }
      if (!ok) {   // sin permiso de portapapeles: deja el nombre seleccionado para copiarlo con el menú del teléfono
        const n = box.querySelector('.cat-n'), rg = document.createRange(); rg.selectNodeContents(n);
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
      }
      App.toast(ok ? 'Nombre copiado. Si coincide, péguelo en la casilla.' : 'Nombre seleccionado: toque «Copiar» en el menú del teléfono.');
    };
  }

  // ---- montaje de una página
  function render(root, page, errs = []) {
    stopWatch();
    const sx = root.querySelector('.ptabla-wrap')?.scrollLeft || 0;
    const html =`<div class="group-title">${esc(page.label)}</div>` + page.children.map(c => renderNode(c, null, errs)).join('');
    root.innerHTML = html;
    const tw = root.querySelector('.ptabla-wrap'); if (tw && sx) tw.scrollLeft = sx;
    mountGeo(root);
    pintarCatastro(root);
    root.querySelectorAll('[data-k]').forEach(inp => {
      const k = inp.dataset.k;
      if (inp.dataset.img) {
        inp.addEventListener('change', async () => {
          const f = inp.files[0]; if (!f) return;
          App.toast('Procesando foto…');
          setVal(k, await resizeImage(f, Number(inp.dataset.max) || 1024));
          onChange(true);
        });
        return;
      }
      if (inp.type === 'radio' || inp.type === 'checkbox') {
        inp.addEventListener('change', () => {
          if (inp.dataset.multi) {
            const node = findNode(k).node;
            const vals = [...root.querySelectorAll(`[data-k="${k}"]:checked`)].map(x => x.value);
            const order = (F.choices[node.list] || []).map(c => c.name);
            setVal(k, order.filter(o => vals.includes(o)).join(' '));
          } else setVal(k, inp.value);
          onChange(true);
        });
        return;
      }
      const commit = rerender => {
        let val = inp.value.trim();
        if (inp.dataset.int && val !== '') val = /^-?\d+$/.test(val) ? Number(val) : val;
        const node = setVal(k, val);
        if (node.name === 'd2_n_medidor') pintarCatastro(root);
        if (node.name === 'a1_macrolote') data()._ml_manual = val !== '' && Number(val) !== Number(data()._ml_auto);
        onChange(rerender);
      };
      // en la tabla de personas no se repinta la página (así no se pierde el teclado al pasar de casilla)
      // (las listas sí repintan: p. ej., «Sí» en carnet del CONADIS abre la casilla de la discapacidad)
      const enTabla = inp.closest('.ptabla') && inp.tagName !== 'SELECT';
      inp.addEventListener('input', () => commit(false));
      inp.addEventListener('change', () => { commit(!enTabla); if (enTabla && inp.value.trim() !== '') inp.closest('td').classList.remove('err'); });
    });
    root.querySelectorAll('[data-delimg]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); setVal(b.dataset.delimg, ''); onChange(true); }));
  }

  function resizeImage(file, max) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = rej; img.src = url;
    });
  }

  window.Form = {
    PAGES, META_TYPES,
    open(r, others, cb) { rec = r; otros = others; onChange = cb; },
    render, validatePage, pageRelevant, limpiar, stopWatch,
    allErrors() { return PAGES.flatMap(p => validatePage(p).map(e => ({ ...e, page: p }))); },
    teardown() { stopWatch(); if (geo.map) { geo.map.remove(); geo.map = null; } },
  };
})();
