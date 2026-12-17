// Sesión y envío en vivo al servidor central (Google Sheets).
// Cada cambio se guarda primero en el teléfono y se envía en segundos; sin señal, queda en cola.
(function () {
  const K = k => 'co26_' + k;
  const get = (k, d = '') => { try { return localStorage.getItem(K(k)) ?? d; } catch { return d; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(K(k)) : localStorage.setItem(K(k), v); } catch {} };
  const servidor = () => (get('servidor') || CONFIG.servidor || '').trim();
  const sesion = () => { try { return JSON.parse(get('sesion') || 'null'); } catch { return null; } };
  const meta = () => { try { return JSON.parse(get('sync') || '{}'); } catch { return {}; } };
  const setMeta = m => set('sync', JSON.stringify(m));
  const firma = s => s ? s.length + ':' + s.slice(-40) : '';

  let estado = { texto: 'Sin servidor configurado', tipo: 'off', pendientes: 0 };
  const oyentes = [];
  const avisar = () => oyentes.forEach(f => { try { f(estado); } catch {} });
  let corriendo = false, timer = null;

  async function api(accion, extra = {}, cred) {
    const url = servidor(); if (!url) throw new Error('La app no tiene servidor configurado.');
    const s = cred || sesion(); if (!s) throw new Error('Inicie sesión.');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ accion, rol: s.rol, usuario: s.usuario, pin: s.pin || '', nombre: s.nombre }, extra)), redirect: 'follow' });
    let js; try { js = await r.json(); } catch { throw new Error('Respuesta no válida del servidor'); }
    if (!js.ok) { const e = new Error(js.error || 'Error del servidor'); e.auth = js.auth === false; throw e; }
    return js;
  }

  async function enviarUno(r) {
    const mm = meta()[r.id] || { sv: 0, fotos: {} };
    const urls = {}, fotos = {};
    for (const c of ['g6_foto_fachada']) {
      const v = r.data[c]; if (!v) continue;
      if (String(v).startsWith('http')) { urls[c] = v; continue; }   // foto ya subida (encuesta abierta desde el servidor)
      const f = mm.fotos && mm.fotos[c];
      if (f && f.firma === firma(v)) urls[c] = f.url;
      else fotos[c] = { data: v, nombre: Exportar.fotoNombre(r, c).replace('fotos/', '') };
    }
    const personas = (r.data.c3_personas || []).map((p, i) => ({ a1_macrolote: r.data.a1_macrolote ?? '', a2_codigo: r.data.a2_codigo ?? '', p_num: i + 1, p_nombre: p.p_nombre ?? '', p_parentesco: p.p_parentesco ?? '', p_sexo: p.p_sexo ?? '', p_edad: p.p_edad ?? '', p_conadis: p.p_conadis ?? '', p_conadis_tipo: p.p_conadis_tipo ?? '' }));
    const v = r._v || 1;
    const res = await api('guardar', { id: r.id, fila: Exportar.fila(r, urls), personas, fotos: Object.keys(fotos).length ? fotos : undefined });
    const m2 = meta(); const cur = m2[r.id] || { sv: 0, fotos: {} }; cur.fotos = cur.fotos || {};
    for (const c of Object.keys(fotos)) if (res.urls && res.urls[c]) cur.fotos[c] = { firma: firma(r.data[c]), url: res.urls[c] };
    cur.sv = Math.max(cur.sv || 0, v); m2[r.id] = cur; setMeta(m2);
  }

  const pendientesDe = (recs, m) => recs.filter(r => (r._v || 1) > (m[r.id]?.sv || 0));
  async function ciclo() {
    if (corriendo) return; corriendo = true;
    try {
      const s = sesion();
      const recs = s ? (await DB.all()).filter(r => !r.usuario || r.usuario === s.usuario) : [];
      const m = meta(); const pend = pendientesDe(recs, m); const borr = Object.keys(m).filter(id => m[id].borrar);
      estado.pendientes = pend.length + borr.length;
      if (!servidor()) { estado.tipo = 'off'; estado.texto = 'Sin servidor configurado'; return avisar(); }
      if (!s) { estado.tipo = 'off'; estado.texto = 'Sin sesión'; return avisar(); }
      if (!navigator.onLine) { estado.tipo = 'cola'; estado.texto = estado.pendientes ? `Sin señal · ${estado.pendientes} en cola` : 'Sin señal · todo enviado'; return avisar(); }
      if (!estado.pendientes) { estado.tipo = 'ok'; estado.texto = 'En vivo · todo enviado'; return avisar(); }
      estado.tipo = 'enviando'; estado.texto = `Enviando ${estado.pendientes}…`; avisar();
      for (const id of borr) { await api('eliminar', { id }); const m2 = meta(); delete m2[id]; setMeta(m2); estado.pendientes--; }
      for (const r of pend.sort((a, b) => a.modificado - b.modificado)) { await enviarUno(r); estado.pendientes--; }
      estado.tipo = 'ok'; estado.texto = 'En vivo · todo enviado'; avisar();
    } catch (e) {
      estado.tipo = 'error';
      estado.texto = e.auth ? 'Su usuario o PIN ya no es válido: vuelva a iniciar sesión' : `Sin conexión con el servidor · ${estado.pendientes} en cola`;
      avisar();
    } finally { corriendo = false; }
  }
  function pronto() { clearTimeout(timer); timer = setTimeout(ciclo, 2500); }
  setInterval(ciclo, (CONFIG.intervaloEnvioSeg || 8) * 1000);
  window.addEventListener('online', pronto);
  window.addEventListener('offline', ciclo);

  // Catastro de usuarios: se descarga del servidor (encuestador y administrador) y queda en el teléfono para usarlo sin señal
  let catMapa = null;
  async function cargarCatastro(forzar) {
    const s = sesion(); if (!s || s.rol === 'consulta' || !servidor()) return;
    const t = Number(get('catastro_t') || 0);
    if (!forzar && get('catastro') && Date.now() - t < 6 * 3600e3) return;
    try { const js = await api('catastro'); set('catastro', JSON.stringify(js.registros || [])); set('catastro_t', String(Date.now())); catMapa = null; } catch {}
  }
  const normNum = v => String(v ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  function catastro() {
    if (!catMapa) {
      catMapa = new Map();
      try {
        const raw = JSON.parse(get('catastro') || 'null') || window.CATASTRO_USUARIOS_LOCAL || [];
        raw.forEach(r => catMapa.set(normNum(r[0]), { num: r[0], nombre: r[1], macrolote: r[2], ref: r[3] }));
      } catch {}
    }
    return catMapa;
  }

  window.Sync = {
    cargarCatastro, normNum,
    buscarCatastro: num => catastro().get(normNum(num)) || null,
    catastroListo: () => catastro().size > 0,
    api, ciclo, pronto, sesion, servidor, estado: () => estado,
    escuchar: f => { oyentes.push(f); f(estado); },
    // administrador: lo valida el servidor (necesita señal)
    // administrador o consulta: con usuario y PIN, lo valida el servidor
    async loginAdmin(usuario, pin, rol = 'admin') {
      const cred = { rol, usuario: String(usuario).trim().toLowerCase(), pin: String(pin).trim() };
      const js = await api('login', {}, cred);
      if (js.rol !== rol) throw new Error('Usuario no válido para este ingreso');
      const s = { rol, usuario: js.usuario, pin: cred.pin, nombre: js.nombre, desde: Date.now() };
      set('sesion', JSON.stringify(s)); pronto(); cargarCatastro(true); return s;
    },
    // encuestador: nombre y apellido en mayúsculas, sin PIN (funciona sin señal)
    loginEncuestador(nombre) {
      nombre = String(nombre || '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (!/^[A-ZÁÉÍÓÚÜÑ]+( [A-ZÁÉÍÓÚÜÑ]+)+$/.test(nombre)) throw new Error('Escriba su nombre y su apellido, solo letras.');
      const usuario = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ /g, '.');
      const s = { rol: 'encuestador', usuario, nombre, desde: Date.now() };
      set('sesion', JSON.stringify(s)); pronto(); cargarCatastro(true); return s;
    },
    async salir() { set('sesion', null); ciclo(); },
    async pendientes() { const s = sesion(); if (!s) return 0; return pendientesDe((await DB.all()).filter(r => r.usuario === s.usuario), meta()).length; },
    setServidor(url) { set('servidor', (url || '').trim()); pronto(); },
    marcarBorrado(id) { const m = meta(); if (m[id]) { m[id].borrar = true; setMeta(m); pronto(); } },
    // borra encuestas solo del teléfono: no se envían ni se borran en el servidor
    // la copia local ya es igual a la del servidor (no hace falta reenviarla)
    sinEnviar(r) { return (r._v || 1) > (meta()[r.id]?.sv || 0); },
    marcarEnviado(id, v) { const m = meta(); m[id] = Object.assign(m[id] || { fotos: {} }, { sv: v }); setMeta(m); },
    olvidar(ids) { const m = meta(); ids.forEach(id => delete m[id]); setMeta(m); ciclo(); },
  };
  setTimeout(ciclo, 1500);
  setTimeout(() => cargarCatastro(false), 2500);
  window.addEventListener('online', () => cargarCatastro(false));
})();
