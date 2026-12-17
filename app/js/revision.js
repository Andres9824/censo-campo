/* Lógica principal · Mesa de Revisión Comunitaria Local · Censo comunitario
   Permite revisar punto por punto con los comuneros, ver ficha completa al pasar el mouse,
   editar cualquier respuesta con reglas XLSForm y mover puntos con precisión sobre la ortofoto. */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const normTxt = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const normNum = v => String(v ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 3 | 8)).toString(16);
  }));

  // ---------- Preparar estructura XLSForm compatible con Exportar.zip ----------
  const F = window.FORM;
  const META_TYPES = ['start', 'end', 'today', 'deviceid', 'username', 'audit'];
  const PAGES = (F.survey || []).filter(n => n.type === 'group').map(g => JSON.parse(JSON.stringify(g)));
  (function injectA1A2() {
    const secA = PAGES.find(p => p.name === 'sec_a');
    if (!secA) return;
    const i = secA.children.findIndex(c => c.type === 'geopoint');
    if (i >= 0 && !secA.children.some(c => c.name === 'a1_macrolote')) {
      secA.children.splice(
        i + 1,
        0,
        {
          type: 'macrolote',
          name: 'a1_macrolote',
          label: 'A1. N° de macrolote (1 a 59)',
          hint: 'Se detecta automáticamente según el punto del hogar; puede ajustarlo manualmente.',
          required: 'yes',
        },
        {
          type: 'text',
          name: 'a2_codigo',
          label: 'Código de referencia del hogar (opcional)',
          hint: 'Ej. ML27-H01',
          required: '',
        }
      );
    }
  })();
  window.Form = { PAGES, META_TYPES };

  // Diccionarios de etiquetas de listas XLSForm
  const CHOICES_MAP = {};
  Object.entries(F.choices || {}).forEach(([listName, arr]) => {
    CHOICES_MAP[listName] = Object.fromEntries(arr.map(c => [c.name, c.label.replace(/^\d+\.\s*/, '')]));
  });
  const chLabel = (listName, val) => {
    if (val == null || val === '') return '';
    const m = CHOICES_MAP[listName] || {};
    return String(val).split(/\s+/).filter(Boolean).map(v => m[v] || v).join(', ');
  };

  const RES_COLOR = {
    completa: '#16a34a',
    incompleta: '#eab308',
    desocupada: '#64748b',
    terreno: '#a16207',
    nadie: '#7c3aed',
    rechazo: '#dc2626',
    '': '#94a3b8',
  };
  const MED_COLOR = {
    propio: '#2563eb',
    compartido: '#f59e0b',
    no_tiene: '#dc2626',
    '': '#94a3b8',
  };
  const HIG_COLOR = {
    red: '#16a34a',
    septico: '#d97706',
    biodigestor: '#0d9488',
    quebrada: '#dc2626',
    letrina: '#9333ea',
    bano_seco: '#78716c',
    reciclaje: '#0284c7',
    no_tiene: '#be123c',
    '': '#94a3b8',
  };
  const ZONA_COLOR = { 1: '#ff6f61', 2: '#35d07f', 3: '#4da6ff' };
  const ZONA_NOMBRE = { 1: 'Zona 1', 2: 'Zona 2', 3: 'Zona 3', ...((window.CONFIG && CONFIG.zonas) || {}), 0: 'Fuera de macrolotes' };

  // Mapa macrolote -> zona
  const ML_ZONA = {};
  (CAPAS.macrolotes?.features || []).forEach(f => {
    ML_ZONA[Number(f.properties.n)] = Number(f.properties.zona);
  });

  // Catastro de usuarios indexado
  let catastroRaw = Array.isArray(window.CATASTRO_USUARIOS_LOCAL) ? window.CATASTRO_USUARIOS_LOCAL : [];
  let catastroByNum = new Map();
  function rebuildCatastroIndex() {
    catastroByNum = new Map();
    catastroRaw.forEach(r => {
      const k = normNum(r[0]);
      if (k) catastroByNum.set(k, { num: String(r[0]), nombre: r[1] || '', macrolote: r[2] ?? '', ref: r[3] || '' });
    });
  }
  rebuildCatastroIndex();

  // ---------- Estado global ----------
  let encuestas = [];
  let eliminadas = [];
  let filtradas = [];
  let selectedId = null;
  let dirty = false;
  let activeSecFilter = 'todo';
  let servidorLocalActivo = false;

  // Estado de mover / crear punto en el mapa
  let moveMode = null; // null | { type: 'move' | 'new', id, origLat, origLon, lat, lon, marker, line }

  const filters = {
    q: '',
    zona: '',
    ml: '',
    res: '',
    rev: '',
    color: 'resultado',
    labels: true,
    orden: 'ml',
  };

  // ---------- Notificaciones ----------
  let toastTimer = null;
  function toast(msg, ms = 3200) {
    const el = $('#toastBox');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function setDiskIndicator(state, text) {
    const dot = $('#diskDot');
    const lbl = $('#diskText');
    dot.className = 'status-dot ' + (state === 'ok' ? 'ok' : state === 'saving' ? 'saving' : 'err');
    lbl.textContent = text;
  }

  // ---------- Extracción de información rica de cada punto ----------
  function coordsDe(r) {
    const d = r.data || {};
    const h = d.a3_hogar;
    const g = d.a3_gps;
    if (h && h.lat != null && h.lon != null && !isNaN(Number(h.lat)) && !isNaN(Number(h.lon))) {
      return { lat: Number(h.lat), lon: Number(h.lon), fuente: 'hogar', metodo: h.metodo || 'manual' };
    }
    if (g && g.lat != null && g.lon != null && !isNaN(Number(g.lat)) && !isNaN(Number(g.lon))) {
      return { lat: Number(g.lat), lon: Number(g.lon), fuente: 'gps', metodo: 'gps' };
    }
    return null;
  }

  function zonaDeML(ml) {
    if (ml === 0 || ml === '0') return 0;
    const n = Number(ml);
    return ML_ZONA[n] || '';
  }

  function resumenPunto(r) {
    const d = r.data || {};
    const ml = d.a1_macrolote !== undefined && d.a1_macrolote !== null && d.a1_macrolote !== '' ? Number(d.a1_macrolote) : '';
    const zona = zonaDeML(ml);
    const res = d.resultado_visita || '';
    const resTxt = chLabel('resultado', res) || 'Sin resultado';
    const personasArr = Array.isArray(d.c3_personas) ? d.c3_personas : [];
    const nPersonas = d.c1_personas !== undefined && d.c1_personas !== '' ? Number(d.c1_personas) : (personasArr.length || '');

    // 1. Jefe/a de hogar
    const pJefe = personasArr.find(p => p.p_parentesco === 'jefe');
    let jefe = '';
    let jefeDetalle = '';
    if (pJefe && pJefe.p_nombre) {
      jefe = pJefe.p_nombre.trim();
      const sx = pJefe.p_sexo === 'h' ? 'H' : pJefe.p_sexo === 'm' ? 'M' : '';
      const ed = pJefe.p_edad !== undefined && pJefe.p_edad !== '' ? `${pJefe.p_edad}a` : '';
      jefeDetalle = [sx, ed].filter(Boolean).join(', ');
    } else if (personasArr.length && personasArr[0].p_nombre) {
      jefe = personasArr[0].p_nombre.trim();
      jefeDetalle = '1ª pers. en lista';
    }

    // 2. Propietario/a
    const tenViv = chLabel('tenencia_viv', d.c5_tenencia);
    const tenLote = chLabel('tenencia_lote', d.a5_lote);
    let propietario = '';
    let propietarioExtra = '';
    if (d.c5_propietario && String(d.c5_propietario).trim()) {
      propietario = String(d.c5_propietario).trim();
      if (tenViv) propietarioExtra = tenViv;
    } else if (d.b4_propietario && String(d.b4_propietario).trim()) {
      propietario = String(d.b4_propietario).trim();
      propietarioExtra = d.b4_contacto ? `Tel: ${d.b4_contacto}` : 'Según vecinos/comuneros';
    } else if (d.c5_tenencia === 'propia') {
      propietario = jefe || (d.g1_nombre ? String(d.g1_nombre).trim() : 'Vivienda propia');
      propietarioExtra = 'Vivienda propia';
    } else if (tenViv) {
      propietarioExtra = tenViv;
    }

    // 3. Persona que informó
    let informante = '';
    let informanteExtra = '';
    if (d.g1_nombre && String(d.g1_nombre).trim()) {
      informante = String(d.g1_nombre).trim();
      if (d.g3_telefono) informanteExtra = `Tel: ${d.g3_telefono}`;
    } else if (d.fuente_nombre && String(d.fuente_nombre).trim()) {
      informante = String(d.fuente_nombre).trim();
      if (d.fuente_info) informanteExtra = chLabel('fuente', d.fuente_info);
    } else if (d.fuente_info) {
      informante = chLabel('fuente', d.fuente_info);
    }

    // 4. Medidor y agua
    const medTipo = d.d2_medidor || '';
    const medTipoTxt = chLabel('medidor', medTipo);
    const medNum = d.d2_n_medidor ? String(d.d2_n_medidor).trim() : '';
    const medDueno = d.d2_dueno ? String(d.d2_dueno).trim() : '';
    const catMatch = medNum ? (catastroByNum.get(normNum(medNum)) || null) : null;
    const aguaJunta = d.d1_junta === 'si' ? 'Sí (junta de agua)' : d.d1_junta === 'no' ? `No (${chLabel('agua', d.d1_fuente) || 'otra fuente'})` : '';

    // 5. Uso y saneamiento
    const usoTxt = res === 'terreno'
      ? (d.b1_terreno === 'otro' && d.b1_terreno_otro ? d.b1_terreno_otro : chLabel('uso_terreno', d.b1_terreno))
      : chLabel('uso', d.b1_uso);
    const higTxt = chLabel('higienico', d.d3_higienico);
    const conTxt = chLabel('conexion', d.d4_conexion);
    const grisTxt = chLabel('aguas_grises', d.d6_aguas_grises);
    const lluviaTxt = chLabel('lluvia', d.e1_lluvia);

    // Texto indexado para búsqueda rápida
    const searchBlob = normTxt([
      r.id,
      ml !== '' ? `ml${ml} macrolote ${ml}` : '',
      d.a2_codigo,
      d.a4_calle,
      jefe,
      propietario,
      informante,
      d.g3_telefono,
      d.b4_contacto,
      medNum ? `medidor ${medNum} #${medNum} ${medNum}` : '',
      medDueno,
      catMatch ? catMatch.nombre : '',
      r.encuestador,
      d.observaciones,
      r.nota_revision,
      ...personasArr.map(p => p.p_nombre || ''),
    ].join(' '));

    return {
      ml,
      zona,
      res,
      resTxt,
      calle: d.a4_calle || '',
      codigo: d.a2_codigo || '',
      superficie: d.a5_superficie || '',
      tenLote,
      jefe,
      jefeDetalle,
      propietario,
      propietarioExtra,
      informante,
      informanteExtra,
      nPersonas,
      personasArr,
      aguaJunta,
      medTipo,
      medTipoTxt,
      medNum,
      medDueno,
      catMatch,
      usoTxt,
      higTxt,
      conTxt,
      grisTxt,
      lluviaTxt,
      inodoros: d.d7_inodoros,
      observaciones: d.observaciones || '',
      notaRevision: r.nota_revision || '',
      revisado: !!r.revisado_comuneros,
      estado: r.estado === 'finalizada' ? 'finalizada' : 'borrador',
      encuestador: r.encuestador || d.encuestador || '',
      coords: coordsDe(r),
      searchBlob,
    };
  }

  // ---------- Construcción de la Ficha Flotante al pasar el mouse (Tooltip) ----------
  function buildHoverCardHTML(r, info) {
    const kv = (label, valHtml) => `<div class="hc-kv"><span class="hc-k">${label}</span><span class="hc-v">${valHtml}</span></div>`;
    const na = '<span class="hc-na">—</span>';
    const resCol = RES_COLOR[info.res] || '#64748b';

    // Lista compacta de miembros del hogar
    let membersHtml = '';
    if (info.personasArr.length) {
      const items = info.personasArr.slice(0, 7).map((p, idx) => {
        const par = chLabel('parentesco', p.p_parentesco) || '';
        const ed = p.p_edad !== undefined && p.p_edad !== '' ? `${p.p_edad}a` : '';
        const sx = p.p_sexo === 'h' ? 'H' : p.p_sexo === 'm' ? 'M' : '';
        const con = p.p_conadis === 'si' ? ' · ♿ CONADIS' : '';
        const meta = [par, sx, ed].filter(Boolean).join(', ') + con;
        return `<div class="hc-mem-item"><span><b>${idx + 1}.</b> ${esc(p.p_nombre || 'Sin nombre')}</span><span style="color:#64748b;white-space:nowrap">${esc(meta)}</span></div>`;
      });
      if (info.personasArr.length > 7) {
        items.push(`<div class="hc-mem-item" style="color:#64748b;font-style:italic">+ ${info.personasArr.length - 7} persona(s) más…</div>`);
      }
      membersHtml = `<div class="hc-members">${items.join('')}</div>`;
    }

    // Resumen claro del medidor
    let medHtml = '';
    if (info.medNum || info.medTipo) {
      const pillCls = info.medTipo === 'no_tiene' ? 'hc-med-pill none' : 'hc-med-pill';
      const pillTxt = info.medNum ? `N° ${esc(info.medNum)}` : (info.medTipoTxt || 'Sin N°');
      medHtml = `<span class="${pillCls}">${pillTxt}</span>`;
      if (info.medTipo && info.medNum) medHtml += ` <span style="font-size:11.5px;color:#334155">(${esc(info.medTipoTxt)})</span>`;
    } else {
      medHtml = na;
    }

    let duenoMedHtml = info.medDueno ? esc(info.medDueno) : na;
    if (info.catMatch && normTxt(info.catMatch.nombre) !== normTxt(info.medDueno)) {
      duenoMedHtml += `<div style="font-size:11px;color:#0369a1">Catastro de usuarios: ${esc(info.catMatch.nombre)}</div>`;
    }

    const propStr = info.propietario
      ? `<b>${esc(info.propietario)}</b>${info.propietarioExtra ? ` <span style="color:#475569;font-weight:500">(${esc(info.propietarioExtra)})</span>` : ''}`
      : (info.propietarioExtra ? esc(info.propietarioExtra) : na);

    const jefeStr = info.jefe
      ? `<span class="hc-v strong">${esc(info.jefe)}</span>${info.jefeDetalle ? ` <span style="color:#64748b;font-size:11.5px">(${esc(info.jefeDetalle)})</span>` : ''}`
      : na;

    const infStr = info.informante
      ? `${esc(info.informante)}${info.informanteExtra ? ` <span style="color:#64748b;font-size:11.5px">(${esc(info.informanteExtra)})</span>` : ''}`
      : na;

    const pobStr = info.nPersonas !== ''
      ? `<b style="font-size:13.5px;color:#1d4ed8">${esc(info.nPersonas)} ${Number(info.nPersonas) === 1 ? 'persona' : 'personas'}</b>`
      : na;

    const sanParts = [
      info.higTxt ? `Baño: ${info.higTxt}` : '',
      info.grisTxt ? `Grises: ${info.grisTxt}` : '',
      info.lluviaTxt ? `Lluvia: ${info.lluviaTxt}` : '',
    ].filter(Boolean).join(' · ');

    const loteParts = [
      info.usoTxt || '',
      info.tenLote || '',
      info.superficie ? `${info.superficie} m²` : '',
    ].filter(Boolean).join(' · ');

    return `
      <div>
        <div class="hc-head">
          <div class="hc-head-left">
            ${info.ml !== '' ? `Macrolote ${esc(info.ml)}` : 'Sin macrolote'}${info.zona ? ` · Z${info.zona}` : ''}
          </div>
          <div class="hc-badges">
            ${info.revisado ? '<span class="hc-badge rev">✓ REVISADO</span>' : ''}
            <span class="hc-badge" style="background:${resCol}">${esc(info.resTxt)}</span>
            ${info.estado !== 'finalizada' ? '<span class="hc-badge" style="background:#f59e0b;color:#0f172a">Borrador</span>' : ''}
          </div>
        </div>
        <div class="hc-subbar">
          <span>📍 ${info.calle ? esc(info.calle) : 'Sin calle/referencia'}</span>
          <span style="font-family:monospace">ID ${esc(r.id.slice(0, 6))}</span>
        </div>

        <div class="hc-sec">
          ${kv('👤 Jefe/a hogar:', jefeStr)}
          ${kv('🏠 Propietario/a:', propStr)}
          ${kv('🗣️ Informó:', infStr)}
        </div>

        <div class="hc-sec">
          ${kv('👨‍👩‍👧‍👦 Personas hogar:', pobStr)}
          ${membersHtml}
        </div>

        <div class="hc-sec" style="background:#f8fafc">
          ${kv('💧 Medidor usa:', medHtml)}
          ${kv('📋 Dueño medidor:', duenoMedHtml)}
          ${info.aguaJunta ? kv('🚰 Agua potable:', esc(info.aguaJunta)) : ''}
        </div>

        <div class="hc-sec">
          ${loteParts ? kv('🏗️ Uso / Predio:', `<span style="font-weight:500">${esc(loteParts)}</span>`) : ''}
          ${sanParts ? kv('🚽 Saneamiento:', `<span style="font-weight:500;font-size:11.5px">${esc(sanParts)}</span>`) : ''}
          ${kv('📝 Encuestador/a:', `<span style="font-weight:500;color:#475569">${esc(info.encuestador || '—')}</span>`)}
        </div>

        ${(info.notaRevision || info.observaciones) ? `<div class="hc-obs">${info.notaRevision ? `<div><b>✓ Revisión:</b> ${esc(info.notaRevision)}</div>` : ''}${info.observaciones ? `<div><b>Obs:</b> ${esc(info.observaciones)}</div>` : ''}</div>` : ''}
        <div class="hc-foot">🖱️ Clic para modificar respuestas o mover este punto</div>
      </div>`;
  }

  // ---------- Inicialización del Mapa Principal ----------
  const areaBounds = L.latLngBounds(CAPAS.bounds);
  const padBounds = areaBounds.pad(0.12);
  const map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
    minZoom: 14,
    maxZoom: 22,
    preferCanvas: false,
  }).fitBounds(areaBounds);
  L.control.zoom({ position: 'bottomright' }).addTo(map);

  const baseLayers = {
    ortoOnly: L.tileLayer('tiles/{z}/{x}/{y}.webp', {
      minZoom: 14,
      maxNativeZoom: 20,
      maxZoom: 22,
      bounds: padBounds,
      errorTileUrl: 'img/vacio.png',
      attribution: 'Ortofoto del proyecto (Local)',
    }),
    sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 22,
      maxNativeZoom: 19,
      attribution: 'Esri Satellite',
    }),
    claro: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 22,
      maxNativeZoom: 19,
      attribution: '© OpenStreetMap',
    }),
  };

  function setBaseMap(mode) {
    Object.values(baseLayers).forEach(l => map.removeLayer(l));
    if (mode === 'orto') {
      baseLayers.ortoOnly.addTo(map);
    } else if (mode === 'hibrido') {
      baseLayers.sat.addTo(map);
      baseLayers.ortoOnly.addTo(map);
    } else if (mode === 'claro') {
      baseLayers.claro.addTo(map);
    }
    $$('#segBase button').forEach(b => b.classList.toggle('active', b.dataset.base === mode));
  }
  setBaseMap('orto');

  // Capas vectoriales de referencia: límite, macrolotes y red actual
  const layerLimite = L.geoJSON(CAPAS.limite, {
    style: { color: '#ffffff', weight: 1.6, dashArray: '6 6', fill: false, opacity: 0.85 },
    interactive: false,
  }).addTo(map);

  const layerMLHalo = L.geoJSON(CAPAS.macrolotes, {
    style: { color: '#0f172a', weight: 5, opacity: 0.45, fill: false },
    interactive: false,
  }).addTo(map);

  const layerML = L.geoJSON(CAPAS.macrolotes, {
    style: f => ({
      color: ZONA_COLOR[f.properties.zona] || '#fff',
      weight: 2.3,
      fillColor: ZONA_COLOR[f.properties.zona] || '#fff',
      fillOpacity: 0.05,
      opacity: 0.95,
    }),
    interactive: false,
    onEachFeature: (f, lyr) => {
      lyr.bindTooltip(`ML ${f.properties.n}`, { permanent: true, direction: 'center', className: 'ml-label' });
    },
  }).addTo(map);

  const layerRed = CAPAS.red
    ? L.geoJSON(CAPAS.red, { style: { color: '#fde047', weight: 1.6, opacity: 0.8 }, interactive: false }).addTo(map)
    : L.layerGroup().addTo(map);

  const pointsLayer = L.layerGroup().addTo(map);
  const selectionLayer = L.layerGroup().addTo(map);
  const moveLayer = L.layerGroup().addTo(map);
  const markerMap = new Map();

  function updateZoomVisibility() {
    const z = map.getZoom();
    const showML = z >= 16 && $('#chkCapaML').checked;
    layerML.eachLayer(l => {
      const t = l.getTooltip();
      if (t) t.setOpacity(showML ? 1 : 0);
    });
  }
  map.on('zoomend', updateZoomVisibility);

  $('#chkCapaML').onchange = e => {
    if (e.target.checked) {
      layerLimite.addTo(map);
      layerMLHalo.addTo(map);
      layerML.addTo(map);
    } else {
      map.removeLayer(layerLimite);
      map.removeLayer(layerMLHalo);
      map.removeLayer(layerML);
    }
    updateZoomVisibility();
  };
  $('#chkCapaRed').onchange = e => {
    if (e.target.checked) layerRed.addTo(map);
    else map.removeLayer(layerRed);
  };
  $$('#segBase button').forEach(b => {
    b.onclick = () => setBaseMap(b.dataset.base);
  });

  // ---------- Color y estilo de cada marcador ----------
  function colorDePunto(info) {
    if (filters.color === 'revision') {
      return info.revisado ? '#16a34a' : '#f97316';
    }
    if (filters.color === 'medidor') {
      return MED_COLOR[info.medTipo] || '#94a3b8';
    }
    if (filters.color === 'higienico') {
      const h = (info._rawData || {}).d3_higienico || '';
      return HIG_COLOR[h] || '#94a3b8';
    }
    return RES_COLOR[info.res] || '#94a3b8';
  }

  function renderLegend(listWithInfo) {
    const el = $('#mapLegend');
    let items = [];
    let title = '';
    if (filters.color === 'revision') {
      title = 'Avance de revisión';
      const rev = listWithInfo.filter(x => x.info.revisado).length;
      const pen = listWithInfo.length - rev;
      items = [
        ['#16a34a', `✓ Revisado (${rev})`],
        ['#f97316', `⏳ Pendiente (${pen})`],
      ];
    } else if (filters.color === 'medidor') {
      title = 'Medidor de agua';
      items = [
        ['#2563eb', 'Sí, medidor propio'],
        ['#f59e0b', 'Sí, compartido'],
        ['#dc2626', 'No tiene medidor'],
        ['#94a3b8', 'Sin dato / terreno'],
      ];
    } else if (filters.color === 'higienico') {
      title = 'Servicio higiénico';
      items = [
        ['#16a34a', 'Red alcantarillado'],
        ['#d97706', 'Pozo séptico / ciego'],
        ['#0d9488', 'Biodigestor'],
        ['#dc2626', 'Descarga a quebrada'],
        ['#9333ea', 'Letrina / Baño seco'],
        ['#94a3b8', 'Sin dato / terreno'],
      ];
    } else {
      title = 'Resultado de visita';
      items = [
        ['#16a34a', 'Completa'],
        ['#eab308', 'Incompleta'],
        ['#64748b', 'Vivienda desocupada'],
        ['#a16207', 'Terreno sin vivienda'],
        ['#7c3aed', 'Nadie en casa'],
        ['#dc2626', 'Rechazo'],
      ];
    }
    el.innerHTML = `<div class="leg-title">${esc(title)}</div>` +
      items.map(([c, t]) => `<div class="leg-row"><span class="leg-dot" style="background:${c}"></span><span>${esc(t)}</span></div>`).join('') +
      `<div style="margin-top:4px;padding-top:4px;border-top:1px solid #e2e8f0;font-size:10.5px;color:#475569">Borde verde doble = ✓ Revisado</div>`;
  }

  function refreshSelectionHalo() {
    selectionLayer.clearLayers();
    if (!selectedId) return;
    const r = encuestas.find(x => x.id === selectedId);
    if (!r) return;
    const c = coordsDe(r);
    if (!c) return;
    L.marker([c.lat, c.lon], {
      icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<div class="selected-halo"></div>' }),
      interactive: false,
      zIndexOffset: 700,
    }).addTo(selectionLayer);
  }

  function renderMapPoints() {
    pointsLayer.clearLayers();
    markerMap.clear();

    filtradas.forEach(({ r, info }) => {
      info._rawData = r.data;
      if (!info.coords) return;
      const fill = colorDePunto(info);
      const isBorrador = info.estado !== 'finalizada';
      const isRev = info.revisado;

      const mk = L.circleMarker([info.coords.lat, info.coords.lon], {
        radius: selectedId === r.id ? 10 : 8.5,
        weight: isRev ? 3.2 : (isBorrador ? 3 : 2.2),
        color: isRev ? '#15803d' : (isBorrador ? fill : '#ffffff'),
        fillColor: isBorrador ? '#ffffff' : fill,
        fillOpacity: 1,
      });

      mk.bindTooltip(() => buildHoverCardHTML(r, resumenPunto(r)), {
        direction: 'auto',
        sticky: false,
        offset: [0, -8],
        opacity: 1,
        className: 'hover-ficha',
      });

      mk.on('click', ev => {
        L.DomEvent.stopPropagation(ev);
        if (moveMode) {
          // Si estamos moviendo un punto, hacer clic sobre el mapa coloca allí el pin
          updateMoveTarget(ev.latlng.lat, ev.latlng.lng);
          return;
        }
        seleccionarPunto(r.id, { fly: false, openEditor: true });
      });

      mk.addTo(pointsLayer);
      markerMap.set(r.id, mk);
    });

    refreshSelectionHalo();
    renderLegend(filtradas);
  }

  // ---------- Filtrado, Ordenamiento y Lista ----------
  function populateMacroloteSelect() {
    const sel = $('#fMacrolote');
    const curVal = sel.value;
    const counts = {};
    const revCounts = {};
    encuestas.forEach(r => {
      const ml = r.data?.a1_macrolote;
      const k = ml !== undefined && ml !== null && ml !== '' ? String(ml) : '_sin';
      counts[k] = (counts[k] || 0) + 1;
      if (r.revisado_comuneros) revCounts[k] = (revCounts[k] || 0) + 1;
    });

    const mls = (CAPAS.macrolotes?.features || [])
      .map(f => f.properties)
      .sort((a, b) => a.n - b.n);

    let html = '<option value="">Todos los macrolotes</option>';
    mls.forEach(p => {
      const n = counts[String(p.n)] || 0;
      const rv = revCounts[String(p.n)] || 0;
      html += `<option value="${p.n}">ML ${p.n} · Z${p.zona} (${n} pts${rv ? `, ✓${rv}` : ''})</option>`;
    });
    if (counts['0']) {
      html += `<option value="0">0 · Fuera de macrolotes (${counts['0']} pts)</option>`;
    }
    sel.innerHTML = html;
    sel.value = curVal;
  }

  function applyFiltersAndRender(fitToFiltered = false) {
    const words = normTxt(filters.q).trim().split(/\s+/).filter(Boolean);
    const enriched = encuestas.map(r => ({ r, info: resumenPunto(r) }));

    filtradas = enriched.filter(({ r, info }) => {
      if (words.length && !words.every(w => info.searchBlob.includes(w))) return false;
      if (filters.zona !== '' && String(info.zona) !== filters.zona) return false;
      if (filters.ml !== '' && String(info.ml) !== filters.ml) return false;
      if (filters.res) {
        if (filters.res === '_efectivas') {
          if (info.res !== 'completa' && info.res !== 'incompleta') return false;
        } else if (filters.res === '_sin') {
          if (info.res) return false;
        } else if (info.res !== filters.res) {
          return false;
        }
      }
      if (filters.rev === 'pendiente' && info.revisado) return false;
      if (filters.rev === 'revisado' && !info.revisado) return false;
      if (filters.rev === 'borrador' && info.estado === 'finalizada') return false;
      if (filters.rev === 'sin_punto' && info.coords) return false;
      return true;
    });

    // Ordenar lista
    filtradas.sort((a, b) => {
      if (filters.orden === 'pendientes') {
        if (a.info.revisado !== b.info.revisado) return a.info.revisado ? 1 : -1;
      }
      if (filters.orden === 'recientes') {
        return (b.r.modificado || 0) - (a.r.modificado || 0);
      }
      if (filters.orden === 'jefe') {
        const na = a.info.jefe || a.info.propietario || a.info.informante || 'zzz';
        const nb = b.info.jefe || b.info.propietario || b.info.informante || 'zzz';
        return na.localeCompare(nb, 'es');
      }
      if (filters.orden === 'medidor') {
        const ma = Number(normNum(a.info.medNum)) || 999999;
        const mb = Number(normNum(b.info.medNum)) || 999999;
        return ma - mb;
      }
      // Por defecto: Macrolote (1->59) y luego nombre
      const mla = a.info.ml === '' ? 999 : Number(a.info.ml);
      const mlb = b.info.ml === '' ? 999 : Number(b.info.ml);
      if (mla !== mlb) return mla - mlb;
      return (a.info.jefe || a.info.propietario || '').localeCompare(b.info.jefe || b.info.propietario || '', 'es');
    });

    // Estadísticas de barra
    const totalRevGlobal = encuestas.filter(x => x.revisado_comuneros).length;
    const visRev = filtradas.filter(x => x.info.revisado).length;
    const visPer = filtradas.reduce((acc, x) => acc + (Number(x.info.nPersonas) || 0), 0);

    $('#statVisibles').textContent = `${filtradas.length} de ${encuestas.length} puntos`;
    $('#statRevisados').textContent = `✓ ${visRev} revisados (${totalRevGlobal} total)`;
    $('#statPersonas').textContent = `${visPer} personas`;
    $('#badgeLista').textContent = String(filtradas.length);

    const hayFiltro = Boolean(filters.q || filters.zona || filters.ml || filters.res || filters.rev);
    $('#btnLimpiarFiltros').hidden = !hayFiltro;

    renderList();
    renderMapPoints();
    updateStepperHeader();

    if (fitToFiltered) {
      const pts = filtradas.filter(x => x.info.coords).map(x => [x.info.coords.lat, x.info.coords.lon]);
      if (pts.length === 1) {
        map.setView(pts[0], 20);
      } else if (pts.length > 1) {
        map.fitBounds(pts, { padding: [45, 45], maxZoom: 20 });
      } else if (filters.ml && Number(filters.ml) > 0) {
        const c = Mapa.centroMacrolote(Number(filters.ml));
        if (c) map.setView(c, 18);
      }
    }
  }

  function renderList() {
    const box = $('#listaContenedor');
    if (!filtradas.length) {
      box.innerHTML = `<div class="empty-state"><div class="empty-ic">🔎</div><h3>Ningún punto coincide</h3><p>Pruebe quitando algún filtro de la barra superior.</p></div>`;
      return;
    }

    box.innerHTML = filtradas.map(({ r, info }) => {
      const col = RES_COLOR[info.res] || '#94a3b8';
      const selCls = r.id === selectedId ? ' is-selected' : '';
      const nombres = [];
      if (info.jefe) nombres.push(`<span>👤 <b>${esc(info.jefe)}</b></span>`);
      if (info.propietario && normTxt(info.propietario) !== normTxt(info.jefe)) {
        nombres.push(`<span>🏠 ${esc(info.propietario)}</span>`);
      }
      if (info.informante && normTxt(info.informante) !== normTxt(info.jefe) && normTxt(info.informante) !== normTxt(info.propietario)) {
        nombres.push(`<span>🗣️ ${esc(info.informante)}</span>`);
      }

      return `
        <div class="pt-row${selCls}" data-id="${esc(r.id)}">
          <span class="pt-dot" style="background:${col}"></span>
          <div class="pt-row-main">
            <div class="pt-row-top">
              <span class="pt-row-ml">${info.ml !== '' ? `ML ${esc(info.ml)}` : 'Sin ML'}</span>
              <span class="pt-chip">${esc(info.resTxt)}</span>
              ${info.revisado ? '<span class="pt-chip rev">✓ Revisado</span>' : ''}
              ${info.medNum ? `<span class="pt-chip med">💧 Med. #${esc(info.medNum)}</span>` : (info.medTipo === 'no_tiene' ? '<span class="pt-chip">Sin medidor</span>' : '')}
              ${!info.coords ? '<span class="pt-chip warn">⚠️ Sin pin</span>' : ''}
            </div>
            <div class="pt-row-names">
              ${nombres.length ? nombres.join(' · ') : `<span style="color:#64748b">${esc(info.usoTxt || info.calle || 'Sin nombres registrados')}</span>`}
            </div>
            <div class="pt-row-meta">
              ${info.nPersonas !== '' ? `👨‍👩‍👧‍👦 ${esc(info.nPersonas)} pers. · ` : ''}${info.calle ? `📍 ${esc(info.calle)} · ` : ''}Enc: ${esc(info.encuestador || '—')}
            </div>
          </div>
        </div>`;
    }).join('');

    box.querySelectorAll('.pt-row').forEach(row => {
      const id = row.dataset.id;
      row.addEventListener('mouseenter', () => {
        const mk = markerMap.get(id);
        if (mk) mk.openTooltip();
      });
      row.addEventListener('mouseleave', () => {
        const mk = markerMap.get(id);
        if (mk) mk.closeTooltip();
      });
      row.addEventListener('click', () => {
        seleccionarPunto(id, { fly: true, openEditor: true });
      });
    });
  }

  // ---------- Pestañas del Panel Derecho ----------
  function showSideTab(which) {
    const isList = which === 'lista';
    $('#tabBtnLista').classList.toggle('active', isList);
    $('#tabBtnEditor').classList.toggle('active', !isList);
    $('#vistaLista').hidden = !isList;
    $('#vistaEditor').hidden = isList;
  }
  $('#tabBtnLista').onclick = () => showSideTab('lista');
  $('#tabBtnEditor').onclick = () => showSideTab('editor');
  $('#btnVolverLista').onclick = () => showSideTab('lista');

  // ---------- Persistencia en Disco Local ----------
  async function persistirEncuesta(r, msgToast) {
    r.modificado = Date.now();
    r._v = (r._v || 1) + 1;
    setDiskIndicator('saving', 'Guardando en disco…');

    if (servidorLocalActivo) {
      try {
        const resp = await fetch('/api/guardar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ encuesta: r }),
        });
        const js = await resp.json();
        if (!js.ok) throw new Error(js.error || 'Error al guardar');
        dirty = false;
        updateDirtyBadge();
        const hora = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setDiskIndicator('ok', `Guardado en disco (${hora}) · ${js.total_encuestas} pts`);
        if (msgToast) toast(msgToast);
        return true;
      } catch (err) {
        setDiskIndicator('err', 'Error al escribir en disco');
        toast('⚠️ No se pudo guardar en servidor_local.py: ' + err.message, 4500);
        return false;
      }
    } else {
      // Respaldo en localStorage si se abrió sin servidor_local.py
      try {
        localStorage.setItem('co26_revision_fallback', JSON.stringify(encuestas));
        dirty = false;
        updateDirtyBadge();
        setDiskIndicator('saving', 'Guardado en navegador (use Iniciar_Revision_Local.bat)');
        if (msgToast) toast(msgToast);
      } catch (e) {
        toast('Error al guardar localmente: ' + e.message);
      }
      return true;
    }
  }

  function markDirty() {
    dirty = true;
    updateDirtyBadge();
  }

  function updateDirtyBadge() {
    const b = $('#edDirtyBadge');
    if (!b) return;
    if (dirty) {
      b.className = 'dirty-badge dirty';
      b.textContent = '● Cambios sin guardar';
    } else {
      b.className = 'dirty-badge clean';
      b.textContent = '✓ Guardado en disco';
    }
  }

  // ---------- Selección y Navegación Punto por Punto ----------
  async function seleccionarPunto(id, opts = { fly: true, openEditor: true }) {
    if (dirty && selectedId && selectedId !== id) {
      const prev = encuestas.find(x => x.id === selectedId);
      if (prev) await persistirEncuesta(prev);
    }
    if (moveMode) cancelMoveMode();

    selectedId = id;
    dirty = false;
    const r = encuestas.find(x => x.id === id);
    if (!r) return;

    $('#badgeEditor').hidden = false;
    if (opts.openEditor) showSideTab('editor');

    const c = coordsDe(r);
    if (opts.fly && c) {
      map.flyTo([c.lat, c.lon], Math.max(map.getZoom(), 20), { duration: 0.45 });
    }

    renderMapPoints();
    renderList();
    renderEditor(r);
  }

  function updateStepperHeader() {
    if (!selectedId) return;
    const idx = filtradas.findIndex(x => x.r.id === selectedId);
    const lbl = $('#lblStepPos');
    const bPrev = $('#btnPrevPt');
    const bNext = $('#btnNextPt');
    if (idx < 0) {
      lbl.textContent = `Fuera filtro`;
      bPrev.disabled = filtradas.length === 0;
      bNext.disabled = filtradas.length === 0;
    } else {
      lbl.textContent = `${idx + 1} / ${filtradas.length}`;
      bPrev.disabled = idx <= 0;
      bNext.disabled = idx >= filtradas.length - 1;
    }
  }

  $('#btnPrevPt').onclick = () => {
    const idx = filtradas.findIndex(x => x.r.id === selectedId);
    if (idx > 0) seleccionarPunto(filtradas[idx - 1].r.id, { fly: true, openEditor: true });
    else if (idx < 0 && filtradas.length) seleccionarPunto(filtradas[0].r.id, { fly: true, openEditor: true });
  };
  $('#btnNextPt').onclick = () => {
    const idx = filtradas.findIndex(x => x.r.id === selectedId);
    if (idx >= 0 && idx < filtradas.length - 1) seleccionarPunto(filtradas[idx + 1].r.id, { fly: true, openEditor: true });
    else if (idx < 0 && filtradas.length) seleccionarPunto(filtradas[0].r.id, { fly: true, openEditor: true });
  };
  $('#btnCentrarPt').onclick = () => {
    const r = encuestas.find(x => x.id === selectedId);
    if (!r) return;
    const c = coordsDe(r);
    if (!c) return toast('Este punto aún no tiene coordenadas. Pulse «📍 Mover punto en mapa» para ubicarlo.');
    map.flyTo([c.lat, c.lon], 20, { duration: 0.4 });
  };

  // ---------- MODO MOVER PUNTO Y CREAR NUEVO PUNTO EN EL MAPA ----------
  const yellowDragIcon = L.divIcon({
    className: 'drag-pin-svg',
    iconSize: [34, 46],
    iconAnchor: [17, 45],
    html: `<svg viewBox="0 0 30 42" width="34" height="46"><path d="M15 1C7.3 1 1 7.2 1 14.8 1 25.3 15 41 15 41s14-15.7 14-26.2C29 7.2 22.7 1 15 1z" fill="#facc15" stroke="#0f172a" stroke-width="2.6"/><circle cx="15" cy="15" r="5.5" fill="#0f172a"/></svg>`,
  });

  function startMovePoint(r) {
    if (moveMode) cancelMoveMode();
    const cur = coordsDe(r);
    const center = cur ? { lat: cur.lat, lon: cur.lon } : { lat: map.getCenter().lat, lon: map.getCenter().lng };

    moveMode = {
      type: 'move',
      id: r.id,
      origLat: cur ? cur.lat : null,
      origLon: cur ? cur.lon : null,
      lat: center.lat,
      lon: center.lon,
      marker: null,
      line: null,
    };

    $('#moveBanner').hidden = false;
    $('#btnIniciarMover').classList.add('active');
    $('#moveBannerTitle').textContent = `📍 MOVIENDO PUNTO · Macrolote ${r.data.a1_macrolote ?? '—'}`;
    drawMoveArtifacts();
    updateMoveBannerText();
    if (cur && map.getZoom() < 19) map.setView([cur.lat, cur.lon], 20);
  }

  function startNewPointMode() {
    if (moveMode) cancelMoveMode();
    const c = map.getCenter();
    moveMode = {
      type: 'new',
      id: null,
      origLat: null,
      origLon: null,
      lat: c.lat,
      lon: c.lng,
      marker: null,
      line: null,
    };
    $('#moveBanner').hidden = false;
    $('#moveBannerTitle').textContent = '＋ NUEVO PUNTO EN EL CENSO';
    drawMoveArtifacts();
    updateMoveBannerText();
  }

  function drawMoveArtifacts() {
    moveLayer.clearLayers();
    if (!moveMode) return;
    if (moveMode.origLat != null) {
      moveMode.line = L.polyline([[moveMode.origLat, moveMode.origLon], [moveMode.lat, moveMode.lon]], {
        color: '#facc15',
        weight: 2.5,
        dashArray: '5 5',
      }).addTo(moveLayer);
    }
    moveMode.marker = L.marker([moveMode.lat, moveMode.lon], {
      icon: yellowDragIcon,
      draggable: true,
      zIndexOffset: 1500,
    }).addTo(moveLayer);

    moveMode.marker.on('drag', e => {
      const p = e.target.getLatLng();
      moveMode.lat = p.lat;
      moveMode.lon = p.lng;
      if (moveMode.line) moveMode.line.setLatLngs([[moveMode.origLat, moveMode.origLon], [p.lat, p.lng]]);
      updateMoveBannerText();
    });
  }

  function updateMoveTarget(lat, lon) {
    if (!moveMode) return;
    moveMode.lat = lat;
    moveMode.lon = lon;
    if (moveMode.marker) moveMode.marker.setLatLng([lat, lon]);
    if (moveMode.line) moveMode.line.setLatLngs([[moveMode.origLat, moveMode.origLon], [lat, lon]]);
    updateMoveBannerText();
  }

  function updateMoveBannerText() {
    if (!moveMode) return;
    const det = Mapa.macroloteEn(moveMode.lat, moveMode.lon);
    const mlTxt = det ? `Macrolote ${det.n} (Zona ${det.zona})` : 'Fuera de los macrolotes (0)';
    let distTxt = '';
    if (moveMode.origLat != null) {
      const d = Mapa.distancia({ lat: moveMode.origLat, lon: moveMode.origLon }, { lat: moveMode.lat, lon: moveMode.lon });
      distTxt = ` · Desplazado ${d < 10 ? d.toFixed(1) : Math.round(d)} m`;
    }
    $('#moveBannerSub').textContent = `Arrastre el pin amarillo o haga clic en el techo exacto → Detectado: ${mlTxt}${distTxt} (${moveMode.lat.toFixed(6)}, ${moveMode.lon.toFixed(6)})`;
  }

  function cancelMoveMode() {
    moveLayer.clearLayers();
    moveMode = null;
    $('#moveBanner').hidden = true;
    const btn = $('#btnIniciarMover');
    if (btn) btn.classList.remove('active');
  }

  async function confirmMoveMode() {
    if (!moveMode) return;
    const lat = +moveMode.lat.toFixed(7);
    const lon = +moveMode.lon.toFixed(7);
    const det = Mapa.macroloteEn(lat, lon);
    const nuevoML = det ? det.n : 0;

    if (moveMode.type === 'new') {
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const isoHoy = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const nuevaEnc = {
        id: uuid(),
        _v: 1,
        estado: 'finalizada',
        creado: now.getTime(),
        modificado: now.getTime(),
        usuario: 'revision_local',
        encuestador: 'Revisión Comunitaria',
        zona_dia: det ? det.zona : null,
        revisado_comuneros: true,
        nota_revision: 'Agregado durante revisión con comuneros',
        data: {
          start: now.toISOString(),
          today: isoHoy,
          encuestador: 'Revisión Comunitaria',
          resultado_visita: 'completa',
          a3_hogar: { lat, lon, metodo: 'manual_revision', t: now.getTime() },
          _ml_auto: nuevoML,
          a1_macrolote: nuevoML,
          b1_uso: 'ocupada',
          c1_personas: 1,
          c3_personas: [{ p_nombre: '', p_parentesco: 'jefe', p_sexo: '', p_edad: '', p_conadis: 'no', p_conadis_tipo: '' }],
        },
      };
      cancelMoveMode();
      encuestas.unshift(nuevaEnc);
      populateMacroloteSelect();
      await persistirEncuesta(nuevaEnc, `✓ Nuevo punto creado en Macrolote ${nuevoML}`);
      applyFiltersAndRender(false);
      seleccionarPunto(nuevaEnc.id, { fly: true, openEditor: true });
      return;
    }

    const r = encuestas.find(x => x.id === moveMode.id);
    cancelMoveMode();
    if (!r) return;

    r.data.a3_hogar = { lat, lon, metodo: 'manual_revision', t: Date.now() };
    r.data._ml_auto = nuevoML;
    // Actualizar macrolote al nuevo polígono donde cayó el punto
    if (!r.data._ml_manual || confirm(`El punto ahora cae en el Macrolote ${nuevoML} (antes decía ${r.data.a1_macrolote}). ¿Actualizar también A1 al Macrolote ${nuevoML}?`)) {
      r.data.a1_macrolote = nuevoML;
      r.data._ml_manual = false;
    }

    populateMacroloteSelect();
    await persistirEncuesta(r, `✓ Punto movido a (${lat.toFixed(6)}, ${lon.toFixed(6)}) · ML ${r.data.a1_macrolote}`);
    applyFiltersAndRender(false);
    renderEditor(r);
  }

  map.on('click', e => {
    if (moveMode) {
      updateMoveTarget(e.latlng.lat, e.latlng.lng);
    }
  });
  $('#btnConfirmMove').onclick = confirmMoveMode;
  $('#btnCancelMove').onclick = cancelMoveMode;
  $('#btnNuevoPunto').onclick = startNewPointMode;

  // ---------- EVALUACIÓN DE EXPRESIONES XLSFORM PARA EL EDITOR ----------
  function evalExprForRecord(r, src, ctx, selfVal) {
    if (!src) return true;
    const d = r.data || {};
    const getter = name => {
      if (ctx && ctx.inst && Object.prototype.hasOwnProperty.call(ctx.inst, name)) return ctx.inst[name] ?? '';
      if (ctx && name === 'p_num') return ctx.index + 1;
      const v = d[name];
      if (v && typeof v === 'object' && !Array.isArray(v) && 'lat' in v) {
        return `${v.lat} ${v.lon} ${v.alt ?? 0} ${v.acc ?? 0}`;
      }
      return v ?? '';
    };
    try {
      return Expr.truthy(Expr.compile(src)(getter, selfVal ?? '', ctx ? ctx.index + 1 : 1));
    } catch (e) {
      return true;
    }
  }

  function isNodeRelevant(r, node, ctx) {
    return !node.relevant || evalExprForRecord(r, node.relevant, ctx);
  }

  // ---------- RENDERIZADO DEL EDITOR COMPLETO DEL PUNTO ----------
  const SEC_SHORT = {
    control: 'Control',
    aviso: 'Aviso',
    sec_a: 'A. Ubicación',
    sec_b: 'B. Predio',
    sec_c: 'C. Hogar/Personas',
    sec_d: 'D. Agua/Medidor',
    sec_e: 'E. Lluvias',
    sec_f: 'F. Basura',
    sec_g: 'G. Informante/Foto',
  };

  function renderEditor(r) {
    $('#editorVacio').hidden = true;
    $('#editorActivo').hidden = false;

    const info = resumenPunto(r);
    $('#edTitulo').textContent = `${info.ml !== '' ? `Macrolote ${info.ml}` : 'Hogar sin macrolote'}${info.zona ? ` · ${ZONA_NOMBRE[info.zona]}` : ''}`;
    $('#edSubtitulo').textContent = `${info.resTxt} · ${info.jefe || info.propietario || info.informante || 'Sin nombre'} · ID ${r.id.slice(0, 8)}`;
    updateDirtyBadge();
    updateStepperHeader();

    const btnRev = $('#btnToggleRevisado');
    btnRev.classList.toggle('is-rev', !!r.revisado_comuneros);
    btnRev.textContent = r.revisado_comuneros ? '✓ Revisado con comuneros' : 'Marcar como revisado';

    const inpNota = $('#inpNotaRevision');
    inpNota.value = r.nota_revision || '';
    inpNota.oninput = () => {
      r.nota_revision = inpNota.value;
      markDirty();
    };
    inpNota.onchange = () => persistirEncuesta(r);

    $('#btnIniciarMover').onclick = () => {
      if (moveMode && moveMode.id === r.id) cancelMoveMode();
      else startMovePoint(r);
    };

    btnRev.onclick = async () => {
      r.revisado_comuneros = !r.revisado_comuneros;
      await persistirEncuesta(r, r.revisado_comuneros ? '✓ Marcado como revisado con comuneros' : 'Marcado como pendiente de revisión');
      populateMacroloteSelect();
      applyFiltersAndRender(false);
      renderEditor(r);
    };

    $('#btnGuardarCambios').onclick = async () => {
      await persistirEncuesta(r, '✓ Cambios guardados en disco');
      populateMacroloteSelect();
      applyFiltersAndRender(false);
      renderEditor(r);
    };

    // Pestañas de secciones (excluyendo el mero aviso legal para ahorrar espacio)
    const visiblePages = PAGES.filter(p => p.name !== 'aviso' && isNodeRelevant(r, p, null));
    if (activeSecFilter !== 'todo' && !visiblePages.some(p => p.name === activeSecFilter)) {
      activeSecFilter = 'todo';
    }

    const pillsEl = $('#secPills');
    pillsEl.innerHTML = [
      `<button type="button" class="sec-pill${activeSecFilter === 'todo' ? ' active' : ''}" data-sec="todo">Todas</button>`,
      ...visiblePages.map(p => `<button type="button" class="sec-pill${activeSecFilter === p.name ? ' active' : ''}" data-sec="${esc(p.name)}">${esc(SEC_SHORT[p.name] || p.label)}</button>`),
    ].join('');

    pillsEl.querySelectorAll('.sec-pill').forEach(b => {
      b.onclick = () => {
        activeSecFilter = b.dataset.sec;
        renderFormSections(r, visiblePages);
        pillsEl.querySelectorAll('.sec-pill').forEach(x => x.classList.toggle('active', x.dataset.sec === activeSecFilter));
        $('#editorFormBody').scrollTop = 0;
      };
    });

    renderFormSections(r, visiblePages);
  }

  function renderFormSections(r, visiblePages) {
    const body = $('#editorFormBody');
    const prevScroll = body.scrollTop;
    const d = r.data || (r.data = {});

    const pagesToRender = activeSecFilter === 'todo'
      ? visiblePages
      : visiblePages.filter(p => p.name === activeSecFilter);

    let html = '';

    // Bloque rápido de Estado de la boleta (Finalizada / Borrador)
    if (activeSecFilter === 'todo' || activeSecFilter === 'control') {
      html += `
        <div class="ed-section">
          <div class="ed-sec-title">Estado de la boleta</div>
          <div class="fq">
            <label class="fq-label">Estado administrativo</label>
            <select id="selEstadoBoleta">
              <option value="finalizada"${r.estado === 'finalizada' ? ' selected' : ''}>Finalizada (lista para análisis)</option>
              <option value="borrador"${r.estado !== 'finalizada' ? ' selected' : ''}>Borrador / En curso</option>
            </select>
          </div>
        </div>`;
    }

    pagesToRender.forEach(page => {
      const childrenHtml = page.children
        .map(node => renderQuestionNode(r, node))
        .filter(Boolean)
        .join('');
      if (!childrenHtml) return;
      html += `
        <div class="ed-section" data-sec-box="${esc(page.name)}">
          <div class="ed-sec-title">${esc(page.label)}</div>
          ${childrenHtml}
        </div>`;
    });

    // Zona inferior para eliminar duplicados
    html += `
      <div class="ed-section" style="border-color:#fecaca;background:#fff5f5">
        <div class="ed-sec-title" style="color:#b91c1c;border-color:#fecaca">Zona de depuración</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div class="muted-xs" style="color:#7f1d1d">Si este punto está duplicado o fue una prueba, puede enviarlo a la papelera (podrá restaurarlo si lo necesita).</div>
          <button type="button" class="ed-btn-sm" id="btnEliminarPunto" style="border-color:#f87171;color:#b91c1c;white-space:nowrap">🗑️ Eliminar punto</button>
        </div>
      </div>`;

    body.innerHTML = html;
    body.scrollTop = prevScroll;

    bindEditorInputs(r, visiblePages);
  }

  function renderQuestionNode(r, node) {
    if (['note', 'calculate'].includes(node.type)) return '';
    if (!isNodeRelevant(r, node, null)) return '';

    const d = r.data;
    const v = d[node.name];
    const req = node.required === 'yes' || node.required === 'true()' || (node.required && node.required !== 'no' && evalExprForRecord(r, node.required, null));
    const labelHtml = `<label class="fq-label">${esc((node.label || node.name).replace(/\$\{[^}]+\}/g, ''))}${req ? '<span class="fq-req">*</span>' : ''}</label>`;
    const hintHtml = node.hint ? `<div class="fq-hint">${esc(node.hint)}</div>` : '';

    if (node.type === 'geopoint') {
      const c = coordsDe(r);
      const gps = d.a3_gps;
      const dist = (gps && d.a3_hogar) ? Math.round(Mapa.distancia(gps, d.a3_hogar)) : null;
      return `
        <div class="fq">
          ${labelHtml}
          <div style="padding:8px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px">
            ${c
              ? `<div><b style="color:#15803d">● Coordenadas actuales:</b> <span style="font-family:monospace">${c.lat.toFixed(7)}, ${c.lon.toFixed(7)}</span> (${esc(c.metodo)})</div>`
              : `<div style="color:#b91c1c;font-weight:700">⚠️ Sin coordenadas ubicadas en el mapa</div>`}
            ${gps ? `<div class="muted-xs" style="margin-top:2px">GPS encuestador: ±${Math.round(gps.acc || 0)} m${dist !== null ? ` · Distancia al pin: ${dist} m` : ''}</div>` : ''}
            <div style="margin-top:7px;display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="ed-btn-sm" data-trigger-move="1" style="background:#fef9c3;border-color:#eab308;color:#854d0e">📍 Mover pin sobre la ortofoto</button>
              ${c ? `<button type="button" class="ed-btn-sm" data-zoom-pt="1">🔍 Acercar mapa aquí</button>` : ''}
            </div>
          </div>
        </div>`;
    }

    if (node.type === 'macrolote') {
      const opts = [
        '<option value="">— Seleccione —</option>',
        `<option value="0"${v !== '' && v != null && Number(v) === 0 ? ' selected' : ''}>0 · Fuera de los macrolotes</option>`,
        ...(CAPAS.macrolotes?.features || [])
          .map(f => f.properties)
          .sort((a, b) => a.n - b.n)
          .map(p => `<option value="${p.n}"${Number(v) === p.n ? ' selected' : ''}>Macrolote ${p.n} · Zona ${p.zona}</option>`),
      ].join('');
      return `<div class="fq">${labelHtml}${hintHtml}<select data-field="a1_macrolote" data-int="1">${opts}</select></div>`;
    }

    if (node.type === 'repeat' && node.name === 'c3_personas') {
      return renderPersonasEditorTable(r, node);
    }

    if (node.type === 'select_one' || node.type === 'select_multiple') {
      const isMulti = node.type === 'select_multiple';
      const selectedArr = String(v ?? '').split(/\s+/).filter(Boolean);
      const list = F.choices[node.list] || [];
      // Si es select_one con más de 5 opciones y no es horizontal, usar <select> compacto o lista clara
      if (!isMulti && list.length > 6) {
        const opts = `<option value="">— Seleccione —</option>` +
          list.map(c => `<option value="${esc(c.name)}"${String(v) === c.name ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
        return `<div class="fq">${labelHtml}${hintHtml}<select data-field="${esc(node.name)}" data-rerender="1">${opts}</select></div>`;
      }
      const horiz = (node.appearance || '').includes('horizontal') ? ' horizontal' : '';
      const optsHtml = list.map(c => {
        const checked = isMulti ? selectedArr.includes(c.name) : String(v) === c.name;
        return `<label class="fq-opt${checked ? ' on' : ''}">
          <input type="${isMulti ? 'checkbox' : 'radio'}" name="f_${esc(node.name)}" data-field="${esc(node.name)}" data-multi="${isMulti ? '1' : ''}" data-list="${esc(node.list)}" value="${esc(c.name)}"${checked ? ' checked' : ''}>
          <span>${esc(c.label)}</span>
        </label>`;
      }).join('');
      return `<div class="fq">${labelHtml}${hintHtml}<div class="fq-opts${horiz}">${optsHtml}</div></div>`;
    }

    if (node.type === 'integer') {
      const needsRerender = node.name === 'c1_personas' ? ' data-rerender="1"' : '';
      return `<div class="fq">${labelHtml}${hintHtml}<input type="number" data-field="${esc(node.name)}" data-int="1"${needsRerender} value="${esc(v ?? '')}"></div>`;
    }

    if (node.type === 'image') {
      return renderPhotoField(r, node, labelHtml);
    }

    // Texto normal o multilínea + asistente especial en d2_dueno / d2_n_medidor
    const isMultiLine = (node.appearance || '').includes('multiline');
    let extraHtml = '';
    if (node.name === 'd2_dueno') {
      extraHtml = renderJuntaInlineHelper(r);
    }
    return `
      <div class="fq">
        ${labelHtml}${hintHtml}
        ${isMultiLine
          ? `<textarea data-field="${esc(node.name)}">${esc(v ?? '')}</textarea>`
          : `<input type="text" data-field="${esc(node.name)}" value="${esc(v ?? '')}">`}
        ${extraHtml}
      </div>`;
  }

  function renderPersonasEditorTable(r, node) {
    const d = r.data;
    let arr = Array.isArray(d.c3_personas) ? d.c3_personas : (d.c3_personas = []);
    const targetN = Number(d.c1_personas) || 0;
    // Asegurar al menos targetN filas sin borrar datos existentes si baja accidentalmente antes de confirmar
    while (arr.length < targetN) {
      arr.push({ p_nombre: '', p_parentesco: arr.length === 0 ? 'jefe' : '', p_sexo: '', p_edad: '', p_conadis: 'no', p_conadis_tipo: '' });
    }

    const parChoices = F.choices.parentesco || [];
    const rowsHtml = arr.map((p, i) => `
      <tr>
        <td style="text-align:center;font-weight:700;color:#64748b">${i + 1}</td>
        <td><input type="text" data-p-idx="${i}" data-p-col="p_nombre" value="${esc(p.p_nombre || '')}" placeholder="Nombres y apellidos"></td>
        <td>
          <select data-p-idx="${i}" data-p-col="p_parentesco">
            <option value="">—</option>
            ${parChoices.map(c => `<option value="${esc(c.name)}"${p.p_parentesco === c.name ? ' selected' : ''}>${esc(c.label.replace(/^\d+\.\s*/, ''))}</option>`).join('')}
          </select>
        </td>
        <td>
          <select data-p-idx="${i}" data-p-col="p_sexo">
            <option value="">—</option>
            <option value="h"${p.p_sexo === 'h' ? ' selected' : ''}>Hombre</option>
            <option value="m"${p.p_sexo === 'm' ? ' selected' : ''}>Mujer</option>
          </select>
        </td>
        <td style="width:68px"><input type="number" data-p-idx="${i}" data-p-col="p_edad" data-int="1" value="${esc(p.p_edad ?? '')}" min="0" max="115"></td>
        <td>
          <select data-p-idx="${i}" data-p-col="p_conadis" data-p-rerender="1">
            <option value="">—</option>
            <option value="no"${p.p_conadis === 'no' ? ' selected' : ''}>No</option>
            <option value="si"${p.p_conadis === 'si' ? ' selected' : ''}>Sí</option>
          </select>
        </td>
        <td>
          ${p.p_conadis === 'si'
            ? `<input type="text" data-p-idx="${i}" data-p-col="p_conadis_tipo" value="${esc(p.p_conadis_tipo || '')}" placeholder="Tipo discapacidad">`
            : '<span style="color:#94a3b8;padding-left:8px">—</span>'}
        </td>
        <td style="text-align:center">
          <button type="button" class="btn-del-row" data-del-person="${i}" title="Quitar esta fila y ajustar C1">✕</button>
        </td>
      </tr>`).join('');

    return `
      <div class="fq">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <label class="fq-label" style="margin:0">${esc(node.label)} (${arr.length})</label>
          <button type="button" class="ed-btn-sm" id="btnAddPersonRow" style="background:#eff6ff;border-color:#93c5fd;color:#1d4ed8">＋ Agregar integrante</button>
        </div>
        <div class="per-table-wrap">
          <table class="per-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Nombres y apellidos</th>
                <th>Parentesco</th>
                <th>Sexo</th>
                <th>Edad</th>
                <th>CONADIS</th>
                <th>Discapacidad</th>
                <th></th>
              </tr>
            </thead>
            <tbody>${rowsHtml || '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:10px">Sin integrantes aún.</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderJuntaInlineHelper(r) {
    const num = normNum(r.data.d2_n_medidor);
    const match = num ? catastroByNum.get(num) : null;
    return `
      <div class="junta-helper">
        <div id="juntaMatchBox">
          ${num
            ? (match
              ? `<div class="junta-match">
                  <div><b>Catastro de usuarios N° ${esc(match.num)}:</b> ${esc(match.nombre)} <span style="color:#64748b">(${match.macrolote !== '' ? 'ML ' + esc(match.macrolote) + ' · ' : ''}${esc(match.ref)})</span></div>
                  <button type="button" class="ed-btn-sm" data-set-dueno="${esc(match.nombre)}" style="white-space:nowrap">Usar nombre</button>
                 </div>`
              : `<div style="color:#64748b">El medidor N° <b>${esc(num)}</b> no figura entre los 255 registros del Catastro de usuarios.</div>`)
            : `<div style="color:#64748b">Escriba arriba el N° de medidor o busque por apellido abajo en el Catastro de usuarios:</div>`}
        </div>
        <div class="junta-search-inline">
          <input type="search" id="inpJuntaInline" placeholder="🔎 Buscar medidor en Catastro de usuarios por apellido, nombre o N°…" style="font-size:12.5px;padding:5px 8px">
          <div id="juntaInlineResults" class="junta-results-mini" hidden></div>
        </div>
      </div>`;
  }

  function renderPhotoField(r, node, labelHtml) {
    const v = String(r.data[node.name] || '');
    const mDrive = v.match(/\/d\/([a-zA-Z0-9_-]+)/) || v.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    const driveId = mDrive ? mDrive[1] : '';
    const localPhotoUrl = `/fotos_locales/${r.id.slice(0, 6)}.jpg`;

    let previewHtml = '';
    if (v.startsWith('data:image')) {
      previewHtml = `<img src="${v}" alt="Fachada">`;
    } else if (v.startsWith('http')) {
      const thumbUrl = driveId ? `https://drive.google.com/thumbnail?id=${esc(driveId)}&sz=w600` : v;
      previewHtml = `
        <img src="${localPhotoUrl}" onerror="if(this.src!=='${thumbUrl}'){this.src='${thumbUrl}';}else{this.style.display='none';}" alt="Fachada">
        <div style="margin-bottom:6px"><a href="${esc(v)}" target="_blank" rel="noopener" style="color:#1d4ed8;font-weight:700;font-size:12.5px">🔗 Abrir fotografía original en Google Drive ↗</a></div>`;
    } else {
      previewHtml = `<div class="muted-xs" style="margin-bottom:6px">Sin fotografía registrada.</div>`;
    }

    return `
      <div class="fq">
        ${labelHtml}
        <div class="foto-box">
          ${previewHtml}
          <div style="display:flex;gap:6px">
            <label class="ed-btn-sm" style="cursor:pointer">📷 Cargar / cambiar foto local<input type="file" accept="image/*" id="inpFotoLocal" hidden></label>
          </div>
        </div>
      </div>`;
  }

  function resizeImageToDataUrl(file, maxPx = 1024) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, maxPx / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * s);
        canvas.height = Math.round(img.height * s);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  function bindEditorInputs(r, visiblePages) {
    const body = $('#editorFormBody');
    const d = r.data;

    const selEst = body.querySelector('#selEstadoBoleta');
    if (selEst) {
      selEst.onchange = () => {
        r.estado = selEst.value;
        markDirty();
        persistirEncuesta(r);
        applyFiltersAndRender(false);
      };
    }

    body.querySelectorAll('[data-trigger-move]').forEach(b => {
      b.onclick = () => startMovePoint(r);
    });
    body.querySelectorAll('[data-zoom-pt]').forEach(b => {
      b.onclick = () => {
        const c = coordsDe(r);
        if (c) map.flyTo([c.lat, c.lon], 20, { duration: 0.4 });
      };
    });

    // Campos generales
    body.querySelectorAll('[data-field]').forEach(el => {
      const fname = el.dataset.field;
      if (el.type === 'radio' || el.type === 'checkbox') {
        el.onchange = () => {
          if (el.dataset.multi) {
            const listOrder = (F.choices[el.dataset.list] || []).map(c => c.name);
            const checked = Array.from(body.querySelectorAll(`[data-field="${fname}"]:checked`)).map(x => x.value);
            d[fname] = listOrder.filter(o => checked.includes(o)).join(' ');
          } else {
            d[fname] = el.value;
          }
          markDirty();
          renderEditor(r);
          renderMapPoints();
          renderList();
        };
        return;
      }

      const saveField = shouldRerender => {
        let val = el.value;
        if (el.dataset.int) {
          val = val.trim() === '' ? '' : (/^-?\d+$/.test(val.trim()) ? Number(val.trim()) : val.trim());
        }
        d[fname] = val;
        if (fname === 'a1_macrolote') {
          d._ml_manual = val !== '' && Number(val) !== Number(d._ml_auto);
        }
        if (fname === 'c1_personas' && typeof val === 'number' && val >= 0 && val <= 30) {
          if (!Array.isArray(d.c3_personas)) d.c3_personas = [];
          if (val < d.c3_personas.length) {
            // Recortar solo filas vacías al final automáticamente; si tienen nombres pedir confirmación
            const sobran = d.c3_personas.slice(val);
            const tienenNombre = sobran.some(p => p.p_nombre && p.p_nombre.trim());
            if (!tienenNombre || confirm(`C1 cambió a ${val}. ¿Quitar las últimas ${sobran.length} fila(s) de la tabla de personas?`)) {
              d.c3_personas.length = val;
            } else {
              d.c1_personas = d.c3_personas.length;
              el.value = d.c1_personas;
            }
          }
        }
        markDirty();
        if (fname === 'd2_n_medidor' || shouldRerender || el.dataset.rerender) {
          renderEditor(r);
        }
        renderMapPoints();
        renderList();
      };

      el.oninput = () => {
        let val = el.value;
        if (el.dataset.int && /^-?\d+$/.test(val.trim())) val = Number(val.trim());
        d[fname] = val;
        markDirty();
        if (fname === 'd2_n_medidor') {
          const mb = body.querySelector('#juntaMatchBox');
          if (mb) {
            const tmp = document.createElement('div');
            tmp.innerHTML = renderJuntaInlineHelper(r);
            mb.innerHTML = tmp.querySelector('#juntaMatchBox').innerHTML;
            bindSetDuenoButtons(body, r);
          }
        }
      };
      el.onchange = () => {
        saveField(el.tagName === 'SELECT');
        persistirEncuesta(r);
      };
    });

    // Tabla de personas (C3)
    body.querySelectorAll('[data-p-idx]').forEach(inp => {
      const idx = Number(inp.dataset.pIdx);
      const col = inp.dataset.pCol;
      const updateCell = rerender => {
        if (!Array.isArray(d.c3_personas) || !d.c3_personas[idx]) return;
        let val = inp.value;
        if (inp.dataset.int) val = val.trim() === '' ? '' : Number(val);
        d.c3_personas[idx][col] = val;
        markDirty();
        if (rerender) renderEditor(r);
        renderMapPoints();
        renderList();
      };
      inp.oninput = () => updateCell(false);
      inp.onchange = () => {
        updateCell(Boolean(inp.dataset.pRerender));
        persistirEncuesta(r);
      };
    });

    const btnAddP = body.querySelector('#btnAddPersonRow');
    if (btnAddP) {
      btnAddP.onclick = () => {
        if (!Array.isArray(d.c3_personas)) d.c3_personas = [];
        d.c3_personas.push({ p_nombre: '', p_parentesco: d.c3_personas.length === 0 ? 'jefe' : 'hijo', p_sexo: '', p_edad: '', p_conadis: 'no', p_conadis_tipo: '' });
        d.c1_personas = d.c3_personas.length;
        markDirty();
        persistirEncuesta(r);
        renderEditor(r);
        applyFiltersAndRender(false);
      };
    }

    body.querySelectorAll('[data-del-person]').forEach(b => {
      b.onclick = () => {
        const idx = Number(b.dataset.delPerson);
        const p = (d.c3_personas || [])[idx];
        if (p && p.p_nombre && !confirm(`¿Quitar a «${p.p_nombre}» de la lista del hogar?`)) return;
        d.c3_personas.splice(idx, 1);
        d.c1_personas = d.c3_personas.length;
        markDirty();
        persistirEncuesta(r);
        renderEditor(r);
        applyFiltersAndRender(false);
      };
    });

    // Botones del asistente junta de agua en D2
    bindSetDuenoButtons(body, r);
    const inpJunta = body.querySelector('#inpJuntaInline');
    if (inpJunta) {
      inpJunta.oninput = () => {
        const q = normTxt(inpJunta.value).trim();
        const resBox = body.querySelector('#juntaInlineResults');
        if (!q) {
          resBox.hidden = true;
          return;
        }
        const words = q.split(/\s+/);
        const matches = catastroRaw.filter(item => {
          const txt = normTxt(`${item[0]} ${item[1]} ml${item[2]} ${item[3]}`);
          return words.every(w => txt.includes(w));
        }).slice(0, 20);
        resBox.hidden = false;
        resBox.innerHTML = matches.length
          ? matches.map(m => `
              <div class="junta-item-mini">
                <div><b>N° ${esc(m[0])}</b> · ${esc(m[1])} <span style="color:#64748b">(${m[2] !== '' ? 'ML ' + esc(m[2]) + ', ' : ''}${esc(m[3])})</span></div>
                <button type="button" class="ed-btn-sm" data-pick-junta-num="${esc(m[0])}" data-pick-junta-nom="${esc(m[1])}">Elegir</button>
              </div>`).join('')
          : '<div class="junta-item-mini" style="color:#64748b">Sin coincidencias en Catastro de usuarios.</div>';

        resBox.querySelectorAll('[data-pick-junta-num]').forEach(btn => {
          btn.onclick = () => {
            d.d2_n_medidor = btn.dataset.pickJuntaNum;
            d.d2_dueno = btn.dataset.pickJuntaNom;
            if (!d.d2_medidor || d.d2_medidor === 'no_tiene') d.d2_medidor = 'propio';
            markDirty();
            persistirEncuesta(r, `✓ Asignado medidor N° ${d.d2_n_medidor} (${d.d2_dueno})`);
            renderEditor(r);
            applyFiltersAndRender(false);
          };
        });
      };
    }

    // Foto local
    const inpFoto = body.querySelector('#inpFotoLocal');
    if (inpFoto) {
      inpFoto.onchange = async () => {
        const file = inpFoto.files[0];
        if (!file) return;
        toast('Procesando fotografía…');
        d.g6_foto_fachada = await resizeImageToDataUrl(file, 1024);
        markDirty();
        await persistirEncuesta(r, '✓ Fotografía guardada en la encuesta');
        renderEditor(r);
      };
    }

    // Eliminar punto
    const btnDel = body.querySelector('#btnEliminarPunto');
    if (btnDel) {
      btnDel.onclick = async () => {
        const inf = resumenPunto(r);
        if (!confirm(`¿Enviar a la papelera el punto de Macrolote ${inf.ml || '—'} (${inf.jefe || inf.propietario || inf.resTxt})?\n\nPodrá restaurarlo desde el botón Papelera si lo desea.`)) return;
        if (servidorLocalActivo) {
          await fetch('/api/eliminar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ id: r.id }),
          });
        }
        encuestas = encuestas.filter(x => x.id !== r.id);
        eliminadas.push(r);
        selectedId = null;
        dirty = false;
        $('#editorActivo').hidden = true;
        $('#editorVacio').hidden = false;
        $('#badgeEditor').hidden = true;
        updatePapeleraButton();
        populateMacroloteSelect();
        applyFiltersAndRender(false);
        showSideTab('lista');
        toast('Punto movido a la papelera.');
      };
    }
  }

  function bindSetDuenoButtons(root, r) {
    root.querySelectorAll('[data-set-dueno]').forEach(btn => {
      btn.onclick = () => {
        r.data.d2_dueno = btn.dataset.setDueno;
        markDirty();
        persistirEncuesta(r, '✓ Nombre del dueño del medidor actualizado');
        renderEditor(r);
        applyFiltersAndRender(false);
      };
    });
  }

  // ---------- MODAL CATASTRO junta de agua Y CRUCE CON EL CENSO ----------
  function renderCatastroModal() {
    const q = normTxt($('#inpBuscarCatastro').value).trim();
    const words = q ? q.split(/\s+/) : [];

    // Cruzar quién usa cada número de medidor en las encuestas actuales
    const usoPorMedidor = new Map();
    encuestas.forEach(r => {
      const m = normNum(r.data?.d2_n_medidor);
      if (!m) return;
      if (!usoPorMedidor.has(m)) usoPorMedidor.set(m, []);
      usoPorMedidor.get(m).push(r);
    });

    const rows = catastroRaw.filter(item => {
      if (!words.length) return true;
      const blob = normTxt(`${item[0]} ${item[1]} ml${item[2]} ${item[3]}`);
      return words.every(w => blob.includes(w));
    });

    const html = `
      <table class="cat-table">
        <thead>
          <tr>
            <th>N° Medidor</th>
            <th>Usuario según Catastro de usuarios</th>
            <th>ML Ref.</th>
            <th>Calle / Pasaje</th>
            <th>Registrado en Censo</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(item => {
            const numKey = normNum(item[0]);
            const usados = usoPorMedidor.get(numKey) || [];
            const censoHtml = usados.length
              ? usados.map(u => {
                  const inf = resumenPunto(u);
                  return `<button type="button" class="ed-btn-sm" data-goto-enc="${esc(u.id)}" style="margin:1px;background:#dcfce7;border-color:#86efac;color:#14532d">ML ${esc(inf.ml)} · ${esc((inf.jefe || inf.propietario || inf.informante || 'Ver').slice(0, 20))}</button>`;
                }).join(' ')
              : '<span style="color:#94a3b8">No reportado aún</span>';
            return `
              <tr>
                <td><b>#${esc(item[0])}</b></td>
                <td><b>${esc(item[1])}</b></td>
                <td>${item[2] !== '' ? `ML ${esc(item[2])}` : '—'}</td>
                <td>${esc(item[3])}</td>
                <td>${censoHtml}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>`;

    const box = $('#tablaCatastroBody');
    box.innerHTML = html;
    box.querySelectorAll('[data-goto-enc]').forEach(b => {
      b.onclick = () => {
        $('#modalCatastro').hidden = true;
        seleccionarPunto(b.dataset.gotoEnc, { fly: true, openEditor: true });
      };
    });
  }

  $('#btnCatastroModal').onclick = () => {
    $('#modalCatastro').hidden = false;
    renderCatastroModal();
    $('#inpBuscarCatastro').focus();
  };
  $('#btnCerrarCatastro').onclick = () => { $('#modalCatastro').hidden = true; };
  $('#inpBuscarCatastro').oninput = renderCatastroModal;

  // ---------- MODAL PAPELERA ----------
  function updatePapeleraButton() {
    const btn = $('#btnPapelera');
    $('#cntPapelera').textContent = String(eliminadas.length);
    btn.hidden = eliminadas.length === 0;
  }

  function renderPapeleraModal() {
    const box = $('#papeleraBody');
    if (!eliminadas.length) {
      box.innerHTML = '<div style="padding:24px;text-align:center;color:#64748b">No hay puntos eliminados.</div>';
      return;
    }
    box.innerHTML = `<table class="cat-table">
      <thead><tr><th>Macrolote</th><th>Resultado / Nombres</th><th>Encuestador</th><th>Acción</th></tr></thead>
      <tbody>
        ${eliminadas.map(r => {
          const inf = resumenPunto(r);
          return `<tr>
            <td><b>ML ${esc(inf.ml !== '' ? inf.ml : '—')}</b></td>
            <td>${esc(inf.resTxt)} · ${esc(inf.jefe || inf.propietario || inf.informante || 'Sin nombre')}</td>
            <td>${esc(inf.encuestador)}</td>
            <td><button type="button" class="ed-btn-sm" data-restaurar="${esc(r.id)}" style="background:#dcfce7;border-color:#86efac;color:#14532d">↩ Restaurar</button></td>
          </tr>`;
        }).join('')}
      </tbody></table>`;

    box.querySelectorAll('[data-restaurar]').forEach(b => {
      b.onclick = async () => {
        const id = b.dataset.restaurar;
        if (servidorLocalActivo) {
          await fetch('/api/restaurar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ id }),
          });
        }
        const idx = eliminadas.findIndex(x => x.id === id);
        if (idx >= 0) {
          const rec = eliminadas.splice(idx, 1)[0];
          encuestas.push(rec);
          updatePapeleraButton();
          populateMacroloteSelect();
          applyFiltersAndRender(false);
          renderPapeleraModal();
          toast('✓ Punto restaurado al mapa.');
        }
      };
    });
  }
  $('#btnPapelera').onclick = () => {
    $('#modalPapelera').hidden = false;
    renderPapeleraModal();
  };
  $('#btnCerrarPapelera').onclick = () => { $('#modalPapelera').hidden = true; };

  // ---------- EXPORTACIONES Y RESPALDOS ----------
  $('#btnExportarDisco').onclick = async () => {
    if (dirty && selectedId) {
      const cur = encuestas.find(x => x.id === selectedId);
      if (cur) await persistirEncuesta(cur);
    }
    if (!servidorLocalActivo) {
      return $('#btnExportarZip').click();
    }
    toast('Generando Excel, CSV, GeoJSON y JSON en exportaciones_revisadas…');
    try {
      const resp = await fetch('/api/exportar_disco', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const js = await resp.json();
      if (!js.ok) throw new Error(js.error);
      alert(`¡Exportación completada en su computadora!\n\nCarpeta:\n${js.carpeta}\n\nArchivos creados:\n- ${js.archivos.join('\n- ')}`);
    } catch (e) {
      toast('Error al exportar: ' + e.message, 4500);
    }
  };

  $('#btnExportarZip').onclick = async () => {
    if (!encuestas.length) return toast('No hay encuestas cargadas.');
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    // Exportar asegurando que las fotos remotas URL no rompan b64ToBytes en Exportar.zip
    const safeRecs = encuestas.map(r => {
      const copy = JSON.parse(JSON.stringify(r));
      if (copy.data && copy.data.g6_foto_fachada && !String(copy.data.g6_foto_fachada).startsWith('data:')) {
        copy.data._url_foto_drive = copy.data.g6_foto_fachada;
        delete copy.data.g6_foto_fachada;
      }
      return copy;
    });
    const size = await Exportar.zip(safeRecs, `censo_comunitario_revisado_${stamp}.zip`);
    toast(`✓ Descargado ZIP (${(size / 1048576).toFixed(2)} MB) con ${encuestas.length} encuestas.`);
  };

  $('#inpImportarJson').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const js = JSON.parse(await file.text());
      const lista = js.encuestas || (Array.isArray(js) ? js : []);
      if (!lista.length) throw new Error('No contiene encuestas');
      if (!confirm(`¿Importar y fusionar ${lista.length} encuestas desde «${file.name}»?`)) return;
      const byId = new Map(encuestas.map(x => [x.id, x]));
      lista.forEach(item => {
        if (item && item.id && item.data) byId.set(item.id, item);
      });
      encuestas = Array.from(byId.values());
      if (servidorLocalActivo) {
        await fetch('/api/guardar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ encuestas }),
        });
      }
      populateMacroloteSelect();
      applyFiltersAndRender(true);
      toast(`✓ Importadas ${lista.length} encuestas y guardadas en disco.`);
    } catch (err) {
      toast('Archivo inválido: ' + err.message, 4000);
    }
  };

  // ---------- EVENTOS DE BARRA DE FILTROS Y ATAJOS ----------
  $('#fBuscar').oninput = e => { filters.q = e.target.value; applyFiltersAndRender(false); };
  $('#fZona').onchange = e => { filters.zona = e.target.value; applyFiltersAndRender(true); };
  $('#fMacrolote').onchange = e => { filters.ml = e.target.value; applyFiltersAndRender(true); };
  $('#fResultado').onchange = e => { filters.res = e.target.value; applyFiltersAndRender(false); };
  $('#fRevision').onchange = e => { filters.rev = e.target.value; applyFiltersAndRender(false); };
  $('#fColorModo').onchange = e => { filters.color = e.target.value; renderMapPoints(); };
  $('#selOrden').onchange = e => { filters.orden = e.target.value; applyFiltersAndRender(false); };

  $('#btnLimpiarFiltros').onclick = () => {
    filters.q = filters.zona = filters.ml = filters.res = filters.rev = '';
    $('#fBuscar').value = '';
    $('#fZona').value = '';
    $('#fMacrolote').value = '';
    $('#fResultado').value = '';
    $('#fRevision').value = '';
    applyFiltersAndRender(true);
  };

  $('#btnVerTodo').onclick = () => {
    const pts = filtradas.filter(x => x.info.coords).map(x => [x.info.coords.lat, x.info.coords.lon]);
    if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 19 });
    else map.fitBounds(areaBounds);
  };

  $('#btnTogglePanel').onclick = () => {
    $('#workspace').classList.toggle('wide-panel');
    setTimeout(() => map.invalidateSize(), 220);
  };

  // Atajos de teclado útiles durante la reunión con comuneros
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (selectedId) {
        const r = encuestas.find(x => x.id === selectedId);
        if (r) persistirEncuesta(r, '✓ Guardado en disco (Ctrl+S)');
      }
      return;
    }
    if (e.key === 'Escape') {
      if (moveMode) cancelMoveMode();
      $('#modalCatastro').hidden = true;
      $('#modalPapelera').hidden = true;
      return;
    }
    if (e.key === 'Enter' && moveMode) {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        confirmMoveMode();
      }
      return;
    }
    // Tecla 'M' activa Mover punto si no se está escribiendo en una casilla
    if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && selectedId) {
        const r = encuestas.find(x => x.id === selectedId);
        if (r) startMovePoint(r);
      }
    }
  });

  // ---------- CARGA INICIAL ----------
  async function init() {
    try {
      const resp = await fetch('/api/datos');
      if (resp.ok) {
        const js = await resp.json();
        if (js.ok) {
          servidorLocalActivo = true;
          encuestas = js.encuestas || [];
          eliminadas = js.eliminadas || [];
          if (Array.isArray(js.catastro) && js.catastro.length) {
            catastroRaw = js.catastro;
            rebuildCatastroIndex();
          }
          setDiskIndicator('ok', `Disco local conectado · ${encuestas.length} encuestas`);
        }
      }
    } catch {}

    // Respaldo si se abrió con un servidor estático simple (sin /api/datos)
    if (!servidorLocalActivo) {
      try {
        const r2 = await fetch('datos_locales/censo_local.json');
        if (r2.ok) {
          const js2 = await r2.json();
          encuestas = js2.encuestas || [];
          eliminadas = js2.eliminadas || [];
          setDiskIndicator('saving', `Modo lectura local (${encuestas.length} pts) · Abra con Iniciar_Revision_Local.bat`);
        }
      } catch (err) {
        setDiskIndicator('err', 'No se pudo cargar datos_locales/censo_local.json');
      }
    }

    updatePapeleraButton();
    populateMacroloteSelect();
    applyFiltersAndRender(true);
    updateZoomVisibility();
  }

  init();
})();
