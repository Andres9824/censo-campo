// Censo comunitario · app de campo
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('#view');
  const LS = {
    get: (k, d = '') => { try { return localStorage.getItem('co26_' + k) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem('co26_' + k, v); } catch {} },
  };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  if (!LS.get('deviceid')) LS.set('deviceid', 'censo:' + uuid());
  const FECHAS = (window.CONFIG && CONFIG.fechas) || {};
  const isoLocal = (d = new Date()) => { const o = -d.getTimezoneOffset(), p = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${o >= 0 ? '+' : '-'}${p(o / 60)}:${p(o % 60)}`; };
  const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const zonaDelDia = () => Number(LS.get('zona_' + hoyISO(), '')) || FECHAS[hoyISO()] || null;
  const RES = Object.fromEntries((FORM.choices.resultado || []).map(c => [c.name, c.label.replace(/^\d+\.\s*/, '')]));
  const RES_COLOR = { completa: '#2e9d62', incompleta: '#e0a21b', rechazo: '#d62839', nadie: '#7b61c9', desocupada: '#6b7280', terreno: '#a16207' };

  let toastT;
  function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
  function chrome({ title, sub = '', back = false, menu = false, pager = false, progress = null }) {
    $('#topTitle').textContent = title; $('#topSub').textContent = sub;
    $('#btnBack').hidden = !back; $('#btnMenu').hidden = !menu; $('#pager').hidden = !pager;
    $('#progress').hidden = progress === null; if (progress !== null) $('#progressBar').style.width = progress + '%';
  }

  // ---------------- SESIÓN
  const ses = () => Sync.sesion();
  // la mesa de revisión local solo existe cuando la app corre en la PC (servidor_local.py)
  const ES_LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  const PENDIENTE = 'pendiente_censo';
  const esAdmin = () => ses()?.rol === 'admin';
  const esConsulta = () => ses()?.rol === 'consulta';
  const misRegistros = async () => { const s = ses(); return (await DB.all()).filter(r => !r.usuario || r.usuario === s.usuario).sort((a, b) => (b.modificado || 0) - (a.modificado || 0)); };

  function login() {
    Form.teardown(); cur = null;
    chrome({ title: 'Censo comunitario', sub: 'Ingreso' });
    if (LS.get('rol_ingreso') === 'consulta') LS.set('rol_ingreso', 'encuestador');   // la consulta ahora es el monitor público
    const rol = LS.get('rol_ingreso', 'encuestador');
    view.innerHTML = `
      <div class="card" style="margin-top:8px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px"><img src="img/icon-192.png" alt="" style="width:52px;height:52px;border-radius:12px">
          <div><div class="kick" style="margin:0">Mi organización</div><div style="font-weight:800;font-size:20px">Censo comunitario</div></div></div>
        ${ES_LOCAL ? `<a class="btn primary big full" href="revision.html" style="display:flex;align-items:center;justify-content:center;text-decoration:none;margin-bottom:14px;background:#15803d">🗺️ Mesa de Revisión Local con Comuneros</a>` : ''}
        <label style="font-weight:650;display:block;margin-bottom:6px">${ES_LOCAL ? 'O ingresar a la app clásica de campo como' : 'Ingresar como'}</label>
        <div class="zone-pick" style="margin-bottom:16px">
          <button class="rol${rol === 'encuestador' ? ' on' : ''}" data-rol="encuestador">Encuestador/a<small>Levantar encuestas</small></button>
          <button class="rol${rol === 'admin' ? ' on' : ''}" data-rol="admin">Administrador<small>Panel en vivo</small></button>
          <a class="rol" href="monitor.html" style="text-decoration:none">Monitor<small>En vivo, sin clave</small></a>
        </div>
        <div id="lgEnc" ${rol === 'encuestador' ? '' : 'hidden'}>
          <div class="field"><label for="lgN">Nombre y apellido</label>
            <input id="lgN" autocapitalize="characters" autocomplete="name" spellcheck="false" placeholder="EJ. ANA TORRES" style="text-transform:uppercase;font-weight:650;letter-spacing:.02em" value="${esc(LS.get('ultimo_nombre'))}"></div>
          <div class="small muted" style="margin:-4px 0 12px">Un nombre y un apellido, en mayúsculas. Así aparecerán sus encuestas.</div>
        </div>
        <div id="lgAdm" ${rol === 'admin' || rol === 'consulta' ? '' : 'hidden'}>
          <div class="field"><label for="lgU">Usuario</label><input id="lgU" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="username"></div>
          <div class="field"><label for="lgP">PIN</label><input id="lgP" type="password" inputmode="numeric" autocomplete="current-password"></div>
        </div>
        <div class="field" id="lgSrvBox" ${Sync.servidor() ? 'hidden' : ''}><label for="lgS">Servidor</label><input id="lgS" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(Sync.servidor())}"></div>
        <button class="btn primary big full" id="lgBtn">Ingresar</button>
        <div id="lgMsg" class="small" style="margin-top:12px;color:var(--red);font-weight:600"></div>
      </div>`;
    view.querySelectorAll('[data-rol]').forEach(b => b.onclick = () => { LS.set('rol_ingreso', b.dataset.rol); login(); });
    const n = $('#lgN'); if (n) n.oninput = () => { const p = n.selectionStart; n.value = n.value.toUpperCase().replace(/[^A-ZÁÉÍÓÚÜÑ ]/g, '').replace(/\s{2,}/g, ' '); try { n.setSelectionRange(p, p); } catch {} };
    const ir = async () => {
      if (!$('#lgSrvBox').hidden) Sync.setServidor($('#lgS').value);
      $('#lgMsg').textContent = '';
      if (LS.get('rol_ingreso', 'encuestador') === 'encuestador') {
        try { const s = Sync.loginEncuestador($('#lgN').value); LS.set('ultimo_nombre', s.nombre); toast(`Bienvenido/a, ${s.nombre}`); go('#/'); }
        catch (e) { $('#lgMsg').textContent = e.message; }
        return;
      }
      const u = $('#lgU').value.trim(), p = $('#lgP').value.trim();
      if (!u || !p) { $('#lgMsg').textContent = 'Escriba usuario y PIN.'; return; }
      $('#lgBtn').disabled = true;
      const rolIn = LS.get('rol_ingreso', 'encuestador');
      try { await Sync.loginAdmin(u, p, rolIn); toast(rolIn === 'admin' ? 'Ingreso de administrador' : 'Ingreso de consulta'); go('#/'); }
      catch (e) { $('#lgMsg').textContent = /fetch|network|Failed/i.test(e.message) ? 'Sin conexión con el servidor. El ingreso de administrador necesita señal.' : e.message; }
      finally { $('#lgBtn').disabled = false; }
    };
    $('#lgBtn').onclick = ir;
    view.querySelectorAll('#lgN,#lgP').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') ir(); });
  }
  // Limpia el teléfono (p. ej., después de las pruebas). No toca la hoja del servidor.
  async function borrarLocales() {
    const recs = await misRegistros();
    if (!recs.length) return toast('No hay encuestas guardadas en este teléfono.');
    const pend = await Sync.pendientes();
    const aviso = `Se borrarán ${recs.length} encuesta(s) de este teléfono. No se borra nada de la hoja del servidor.` +
      (pend ? `\n\nATENCIÓN: ${pend} todavía no llegan al servidor y se perderán.` : '') +
      '\n\nPara confirmar, escriba BORRAR:';
    const r = prompt(aviso, '');
    if (r == null) return;
    if (r.trim().toUpperCase() !== 'BORRAR') return toast('No se borró nada: debe escribir BORRAR.');
    for (const x of recs) await DB.del(x.id);
    Sync.olvidar(recs.map(x => x.id));
    toast(`Listo: se borraron ${recs.length} encuesta(s) de este teléfono.`, 3500);
    home();
  }
  async function salir() {
    const n = await Sync.pendientes();
    if (n && !confirm(`Hay ${n} encuesta(s) que aún no llegan al servidor. Si sale, se enviarán cuando vuelva a ingresar con el mismo usuario. ¿Salir?`)) return;
    await Sync.salir(); go('#/login');
  }

  // ---------------- INICIO (encuestador)
  async function home() {
    Form.teardown(); cur = null;
    const s = ses();
    if (esConsulta()) return dashboard();
    chrome({ title: 'Censo comunitario', sub: `${s.nombre} · ${esAdmin() ? 'Administrador' : 'Encuestador/a'}` });
    if (esAdmin()) return homeAdmin();
    const recs = await misRegistros();
    const z = zonaDelDia(), hoy = hoyISO();
    const fin = recs.filter(r => r.estado === 'finalizada').length, bor = recs.length - fin, deHoy = recs.filter(r => (r.data.today || '') === hoy).length;
    const filtro = LS.get('filtro', 'todas');
    const lista = recs.filter(r => filtro === 'todas' || (filtro === 'borradores' ? r.estado !== 'finalizada' : r.estado === 'finalizada'));
    view.innerHTML = `
      <div class="card">
        <div class="kick">Hola, ${esc(s.nombre)}</div>
        <div class="small muted" style="margin:2px 0 14px">${z ? esc(Mapa.ZONA_TXT[z]) : 'Las zonas se distinguen por color en el mapa.'}</div>
        <button class="btn primary big full" id="btnNueva">+ Nueva encuesta</button>
        <div style="height:10px"></div>
        <button class="btn blue full" id="btnMapa">Mapa en vivo del avance</button>
      </div>
      <div class="stats" style="margin-bottom:14px">
        <div class="stat"><b>${deHoy}</b><span>hoy</span></div>
        <div class="stat"><b>${fin}</b><span>finalizadas</span></div>
        <div class="stat"><b>${bor}</b><span>borradores</span></div>
      </div>
      ${listaHTML(lista, 'Mis encuestas')}
      <div class="card">
        <h3>Herramientas</h3>
        <button class="btn ghost full" id="btnOff">Guardar ortofoto sin conexión</button>
        <div id="offState" class="small muted" style="margin-top:10px"></div>
        <div class="bar" id="offBar" hidden style="margin-top:6px"><div></div></div>
        <div style="height:10px"></div>
        <div class="row"><button class="btn ghost" id="btnExport">Respaldo (ZIP)</button><button class="btn ghost" id="btnSalir">Cerrar sesión</button></div>
        <div style="height:10px"></div>
        <button class="btn danger full" id="btnLimpiar">Borrar las encuestas de este teléfono</button>
      </div>
      <p class="small muted" style="text-align:center">Cada cambio se guarda en el teléfono y llega al administrador en segundos. Sin señal, queda en cola y sale solo cuando vuelve la cobertura.</p>`;
    bindLista();
    $('#btnNueva').onclick = nueva;
    $('#btnMapa').onclick = () => go('#/mapa');
    $('#btnExport').onclick = () => exportar(recs);
    $('#btnOff').onclick = descargarOrto;
    $('#btnSalir').onclick = salir;
    $('#btnLimpiar').onclick = borrarLocales;
    estadoOffline();
  }
  function listaHTML(lista, titulo) {
    return `<div class="card">
        <div class="row" style="margin-bottom:6px;align-items:center"><h3 style="flex:1;margin:0">${esc(titulo)}</h3>
          <select id="filtro" style="border:1.5px solid var(--line);border-radius:10px;padding:8px"><option value="todas">Todas</option><option value="borradores">Borradores</option><option value="finalizadas">Finalizadas</option></select></div>
        ${lista.length ? '<input id="buscar" class="buscar" type="search" placeholder="Buscar por nombre, macrolote o instanceID" autocomplete="off">' : ''}
        ${lista.length ? lista.map(r => {
          const d = r.data; const z2 = Exportar.zonaDe(d.a1_macrolote);
          const quien = d.g1_nombre || d.fuente_nombre || '';
          const clave = normTxt([r.id, quien, d.a1_macrolote ?? '', ...(d.c3_personas || []).map(x => x.p_nombre || '')].join(' '));
          return `<div class="enc" data-id="${r.id}" data-q="${esc(clave)}"><span class="dot" style="background:${RES_COLOR[d.resultado_visita] || '#bbb'}"></span>
            <div class="main"><div class="t">${d.a1_macrolote ? `Macrolote ${esc(d.a1_macrolote)}` : (d.a1_macrolote === 0 ? 'Fuera de los macrolotes' : 'Hogar sin ubicar')}${z2 ? ` · Zona ${z2}` : ''}</div>
            ${quien ? `<div class="s"><b>${esc(quien)}</b></div>` : ''}
            <div class="s">${esc(RES[d.resultado_visita] || 'Resultado pendiente')}${d.c1_personas ? ` · ${esc(d.c1_personas)} personas` : ''} · ${new Date(r.modificado).toLocaleString('es-EC', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
            <span class="badge ${r.estado === 'finalizada' ? 'final' : 'borrador'}">${r.estado === 'finalizada' ? 'Finalizada' : 'Borrador'}</span></div>
            <div class="enc-b"><button class="btn ghost" data-abrir="${r.id}">Editar</button><button class="btn danger" data-quitar="${r.id}">Borrar</button></div></div>`;
        }).join('') + '<div class="muted small" id="sinRes" hidden>Ninguna encuesta coincide con la búsqueda.</div>' : '<div class="muted">Todavía no hay encuestas.</div>'}
      </div>`;
  }
  const normTxt = t => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let ultimaBusqueda = '';
  function bindLista() {
    const f = $('#filtro'); if (f) { f.value = LS.get('filtro', 'todas'); f.onchange = e => { LS.set('filtro', e.target.value); home(); }; }
    view.querySelectorAll('.enc[data-id]').forEach(el => el.onclick = e => {
      const q = e.target.closest('[data-quitar]'); if (q) { e.stopPropagation(); return borrarMia(q.dataset.quitar); }
      go('#/e/' + el.dataset.id);
    });
    const b = $('#buscar');
    if (b) {
      const filtrar = () => {
        ultimaBusqueda = b.value; const t = normTxt(b.value).trim(); let n = 0;
        view.querySelectorAll('.enc[data-q]').forEach(el => { const ok = !t || t.split(/\s+/).every(w => el.dataset.q.includes(w)); el.hidden = !ok; if (ok) n++; });
        $('#sinRes').hidden = n > 0;
      };
      b.value = ultimaBusqueda; b.oninput = filtrar; if (ultimaBusqueda) filtrar();
    }
  }
  // el encuestador borra una de sus encuestas (también sale del servidor si ya se había enviado)
  async function borrarMia(id) {
    const r = await DB.get(id); if (!r) return;
    const quien = r.data.g1_nombre ? ` de ${r.data.g1_nombre}` : '';
    if (!confirm(`¿Borrar la encuesta${quien} (macrolote ${r.data.a1_macrolote ?? '—'})?

Se quita de este teléfono y del levantamiento. No se puede recuperar.`)) return;
    await DB.del(id); Sync.marcarBorrado(id);
    toast('Encuesta borrada.'); home();
  }

  // ---------------- INICIO (administrador)
  async function homeAdmin() {
    const recs = await misRegistros();
    view.innerHTML = `
      <div class="card">
        <div class="kick">Administración</div>
        ${ES_LOCAL ? `<a class="btn primary big full" href="revision.html" style="display:flex;align-items:center;justify-content:center;text-decoration:none;margin-bottom:10px;background:#15803d">🗺️ Mesa de Revisión Local con Comuneros</a>` : ''}
        <button class="btn primary big full" id="btnPanel">Panel en vivo (Google Sheets)</button>
        <div style="height:10px"></div>
        <div class="row"><a class="btn blue" href="monitor.html" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center">Monitor en vivo</a><button class="btn blue" id="btnMapaV">Mapa en vivo con GPS</button></div>
        <div style="height:10px"></div>
        <button class="btn ghost full" id="btnDash">Dashboard del avance</button>
        <div style="height:10px"></div>
        <div class="row"><button class="btn blue" id="btnCompartir">Enviar la app a encuestadores</button><a class="btn ghost" id="btnHoja" style="text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center" ${LS.get('hoja') ? `href="${esc(LS.get('hoja'))}" target="_blank" rel="noopener"` : 'href="#/panel"'}>Hoja de cálculo</a></div>
      </div>
      <div class="card">
        <h3>Levantar desde este teléfono</h3>
        <div class="small muted" style="margin-bottom:10px">El administrador también puede llenar encuestas; quedan a su nombre.</div>
        <button class="btn ghost full" id="btnNueva">+ Nueva encuesta</button>
      </div>
      ${listaHTML(recs, 'Mis encuestas en este teléfono')}
      <div class="card">
        <h3>Herramientas</h3>
        <div class="row"><button class="btn ghost" id="btnAjustes">Servidor</button><button class="btn ghost" id="btnOff">Guardar ortofoto sin conexión</button></div>
        <div id="offState" class="small muted" style="margin-top:10px"></div>
        <div class="bar" id="offBar" hidden style="margin-top:6px"><div></div></div>
        <div style="height:10px"></div>
        <div class="row"><label class="btn ghost" style="text-align:center">Importar respaldo<input type="file" id="impFile" accept=".json,application/json" hidden></label><button class="btn ghost" id="btnSalir">Cerrar sesión</button></div>
        <div style="height:10px"></div>
        <button class="btn danger full" id="btnLimpiar">Borrar las encuestas de este teléfono</button>
      </div>
      <div class="card">
        <h3>Reiniciar el levantamiento</h3>
        <div class="small muted" style="margin-bottom:10px">Guarda una copia completa de la hoja en su Google Drive y deja vacías las pestañas de encuestas y personas. Las fotos se conservan en Drive.</div>
        <button class="btn danger full" id="btnReiniciar">Respaldar y reiniciar todo</button>
        <div id="reiniRes" class="small" style="margin-top:10px"></div>
      </div>`;
    bindLista();
    $('#btnReiniciar').onclick = reiniciarTodo;
    $('#btnPanel').onclick = () => go('#/panel');
    $('#btnDash').onclick = () => go('#/dash');
    $('#btnMapaV').onclick = () => go('#/mapa');
    $('#btnCompartir').onclick = compartirApp;
    $('#btnNueva').onclick = nueva;
    $('#btnAjustes').onclick = () => go('#/ajustes');
    $('#btnOff').onclick = descargarOrto;
    $('#impFile').onchange = importar;
    $('#btnSalir').onclick = salir;
    $('#btnLimpiar').onclick = borrarLocales;
    estadoOffline();
  }

  async function nueva() {
    const s = ses();
    const now = new Date();
    const r = { id: uuid(), _v: 1, estado: 'borrador', creado: now.getTime(), modificado: now.getTime(), usuario: s.usuario, encuestador: s.nombre, zona_dia: zonaDelDia(),
      data: { start: isoLocal(now), today: hoyISO(), deviceid: LS.get('deviceid'), username: s.usuario, encuestador: s.nombre } };
    await DB.put(r); Sync.pronto();
    go('#/e/' + r.id);
  }

  // ---------------- COMPARTIR LA APP (administrador)
  async function compartirApp() {
    const url = location.origin + location.pathname.replace(/index\.html$/, '');
    const txt = `Censo comunitario · app de campo
${url}

1. Ábrela en Chrome y elige "Agregar a la pantalla principal".
2. Ingresa como Encuestador/a con tu NOMBRE y APELLIDO en mayúsculas.
3. Con señal, pulsa "Guardar ortofoto sin conexión".`;
    try { if (navigator.share) { await navigator.share({ title: 'Censo comunitario', text: txt }); return; } } catch {}
    try { await navigator.clipboard.writeText(txt); toast('Mensaje copiado. Péguelo en WhatsApp.'); } catch { prompt('Copie este texto:', txt); }
  }

  // ---------------- AJUSTES DEL SERVIDOR (administrador)
  function ajustes() {
    Form.teardown();
    chrome({ title: 'Servidor', sub: 'Conexión con Google Sheets', back: true });
    view.innerHTML = `<div class="card">
      <div class="field"><label for="srv">URL del servidor (termina en /exec)</label><input id="srv" value="${esc(Sync.servidor())}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <button class="btn primary" id="btnProbar">Guardar y probar</button>
      <div id="cxRes" class="small" style="margin-top:12px"></div></div>
      <div class="card small muted">La app publicada ya trae la dirección del servidor. Solo cámbiela si vuelve a implementar el script con otra URL.</div>`;
    $('#btnProbar').onclick = async () => {
      Sync.setServidor($('#srv').value); $('#cxRes').textContent = 'Probando…';
      try { const t0 = Date.now(); const js = await Sync.api('panel'); if (js.hoja) LS.set('hoja', js.hoja); $('#cxRes').innerHTML = `<b style="color:var(--green)">Conectado</b> · ${js.encuestas.length} encuestas · ${Date.now() - t0} ms`; }
      catch (e) { $('#cxRes').innerHTML = `<b style="color:var(--red)">No se pudo conectar:</b> ${esc(e.message)}`; }
    };
  }

  // ---------------- ENCUESTA
  let cur = null, pageIx = 0, saveT = null, showErr = false;
  const REVIEW = () => Form.PAGES.length;
  async function abrir(id, ix) {
    const r = await DB.get(id); if (!r || (r.usuario && r.usuario !== ses().usuario)) return go('#/');
    const otros = (await DB.all()).filter(o => o.id !== id).map(o => ({ ml: o.data.a1_macrolote }));
    cur = r; pageIx = ix ?? (cur.ultimaPagina || 0); showErr = false;
    Form.open(cur, otros, rerender => {
      cur.modificado = Date.now(); cur._v = (cur._v || 1) + 1;
      if (cur.estado === 'finalizada') cur.estado = 'borrador';
      clearTimeout(saveT); saveT = setTimeout(() => { DB.put(cur); Sync.pronto(); }, 500);
      if (rerender) pintar(true);
    });
    pintar();
  }
  function relevantes() { return Form.PAGES.map((p, i) => i).filter(i => Form.pageRelevant(Form.PAGES[i])); }
  function pintar(keepScroll) {
    const y = window.scrollY;
    const pages = relevantes();
    if (pageIx !== REVIEW() && !pages.includes(pageIx)) pageIx = pages.find(i => i > pageIx) ?? REVIEW();
    const pos = pageIx === REVIEW() ? pages.length : pages.indexOf(pageIx);
    const titulo = cur.data.a1_macrolote ? `Hogar · Macrolote ${cur.data.a1_macrolote}` : 'Nueva encuesta';
    if (pageIx === REVIEW()) {
      chrome({ title: titulo, sub: 'Revisión y cierre', back: true, menu: true, pager: true, progress: 100 });
      revision();
    } else {
      const p = Form.PAGES[pageIx];
      chrome({ title: titulo, sub: `${pos + 1} de ${pages.length + 1} · ${p.label}`, back: true, menu: true, pager: true, progress: Math.round(100 * pos / (pages.length)) });
      Form.render(view, p, showErr ? Form.validatePage(p) : []);
    }
    $('#btnPrev').disabled = pos === 0;
    $('#btnNext').textContent = pageIx === REVIEW() ? 'Finalizar' : 'Siguiente';
    cur.ultimaPagina = pageIx;
    if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
  }
  function mover(dir) {
    const pages = relevantes();
    if (dir > 0) {
      if (pageIx === REVIEW()) return finalizar();
      const errs = Form.validatePage(Form.PAGES[pageIx]);
      if (errs.length) { showErr = true; pintar(true); toast(`Revise ${errs.length === 1 ? '1 pregunta' : errs.length + ' preguntas'} marcadas en rojo.`); const el = view.querySelector('.q.err'); if (el) el.scrollIntoView({ block: 'center' }); return; }
      showErr = false;
      pageIx = pages.find(i => i > pageIx) ?? REVIEW();
    } else {
      showErr = false;
      if (pageIx === REVIEW()) pageIx = pages[pages.length - 1]; else pageIx = [...pages].reverse().find(i => i < pageIx) ?? pageIx;
    }
    DB.put(cur); pintar();
  }
  function revision() {
    Form.teardown();
    const errs = Form.allErrors(); const d = cur.data;
    const g = d.a3_gps, h = d.a3_hogar;
    const avisos = [];
    if (g && h && Mapa.distancia(g, h) > 60) avisos.push(`El pin del hogar está a ${Math.round(Mapa.distancia(g, h))} m de donde estaba el encuestador al marcarlo.`);
    if (d.c1_personas && (d.c3_personas || []).length !== Number(d.c1_personas)) avisos.push('El número de personas en C3 no coincide con C1.');
    view.innerHTML = `
      <div class="card">
        <div class="kick">Resumen</div>
        <div><b>Macrolote ${esc(d.a1_macrolote ?? '—')}</b> · ${esc(Mapa.ZONA_TXT[Exportar.zonaDe(d.a1_macrolote)] || 'zona sin definir')}</div>
        <div class="small muted" style="margin-top:4px">Resultado: ${esc(RES[d.resultado_visita] || '—')} · Personas: ${esc(d.c1_personas ?? '—')}</div>
        <div class="small muted">Hogar: ${h ? (h.metodo === 'gps' ? 'pin en la ubicación del GPS' : 'ubicado a mano en el mapa') : 'sin ubicar'} · GPS de referencia: ${g ? `± ${Math.round(g.acc)} m` : 'sin señal'}</div>
      </div>
      ${errs.length ? `<div class="card"><h3 style="color:var(--red)">Falta completar (${errs.length})</h3><ul class="review">${errs.map(e => `<li><a href="#" data-goto="${Form.PAGES.indexOf(e.page)}">${esc(e.page.label.replace(/^SECCIÓN\s+/i, ''))}</a>: ${esc((e.node.label || e.node.name).replace(/\$\{[^}]+\}/g, ''))}${e.ctx ? ` (persona ${e.ctx.index + 1})` : ''} — ${esc(e.msg)}</li>`).join('')}</ul></div>`
        : '<div class="card"><h3 style="color:var(--green)">Todo listo para finalizar</h3><div class="small muted">Al finalizar se borran las respuestas de preguntas que quedaron fuera por los saltos.</div></div>'}
      ${avisos.length ? `<div class="card"><h3 style="color:var(--amber)">Para revisar</h3><ul class="review">${avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
      ${cur.estado !== 'finalizada' ? '' : '<div class="note">Esta encuesta ya está finalizada. Si cambia algo, vuelva a finalizarla.</div>'}
      <button class="btn danger full" id="btnBorrar">Eliminar esta encuesta</button>`;
    view.querySelectorAll('[data-goto]').forEach(a => a.onclick = e => { e.preventDefault(); pageIx = Number(a.dataset.goto); showErr = true; pintar(); });
    $('#btnNext').disabled = errs.length > 0;
    $('#btnBorrar').onclick = async () => {
      if (!confirm('¿Eliminar esta encuesta del teléfono? No se puede recuperar.')) return;
      await DB.del(cur.id); Sync.marcarBorrado(cur.id); cur = null; toast('Encuesta eliminada.'); go('#/');
    };
  }
  async function finalizar() {
    const errs = Form.allErrors(); if (errs.length) return toast('Complete lo que falta antes de finalizar.');
    Form.limpiar();
    cur.data.end = isoLocal();
    cur.estado = 'finalizada'; cur.modificado = Date.now(); cur.ultimaPagina = 0; cur._v = (cur._v || 1) + 1;
    await DB.put(cur); Sync.ciclo(); toast('Encuesta finalizada. Se envía al servidor.'); go('#/');
  }

  // ---------------- MAPA EN VIVO DEL AVANCE (todos los roles): equipo + mi GPS, sin abrir una encuesta
  let mapaAv = null, mvT = null, mvWatch = null, mvGps = null, mvCapa = null, mvMk = null, mvAcc = null, mvCentrado = false;
  function pararMapaVivo() { clearInterval(mvT); mvT = null; if (mvWatch !== null) { navigator.geolocation.clearWatch(mvWatch); mvWatch = null; } }
  function leyendaRes(m) {
    const lg = L.control({ position: 'bottomleft' });
    lg.onAdd = () => { const d = L.DomUtil.create('div', 'legend'); d.innerHTML = Object.entries(RES_COLOR).map(([k, c]) => `<div><i style="background:${c}"></i>${esc(RES[k] || k)}</div>`).join('') + '<div><i style="background:#fff;box-shadow:0 0 0 2px #888"></i>En curso</div>'; return d; };
    lg.addTo(m);
  }
  const puntoRes = (lat, lon, res, fin) => { const col = RES_COLOR[res] || '#9a9aa0';
    return L.circleMarker([lat, lon], { radius: 8, weight: fin ? 2.5 : 3, color: fin ? '#fff' : col, fillColor: fin ? col : '#fff', fillOpacity: 1 }); };
  async function mapa() {
    Form.teardown(); pararMapaVivo();
    chrome({ title: 'Mapa en vivo', sub: 'Avance del equipo y su ubicación', back: true });
    view.innerHTML = `
      <div class="card" style="padding:12px 14px"><div id="mvGps" class="small"><span class="muted">Buscando su ubicación…</span></div><div id="mvEstado" class="small muted" style="margin-top:4px">Cargando el avance…</div></div>
      <div class="map tall" id="mAv" style="height:64vh"></div>
      <div class="row" style="margin-top:10px"><button class="btn ghost" id="mvMi">Centrar en mí</button><button class="btn ghost" id="mvTodo">Ver toda la zona</button></div>
      <p class="small muted">Se actualiza solo cada ${CONFIG.intervaloPanelSeg || 15} s. Punto lleno: finalizada; con borde: en curso. ${esConsulta() ? '' : 'Sus encuestas se abren tocando el punto.'}</p>`;
    if (mapaAv) { mapaAv.remove(); mapaAv = null; }
    const m = mapaAv = Mapa.base($('#mAv'), { zonaFill: 0.04 });
    mvCapa = L.layerGroup().addTo(m); mvMk = mvAcc = null; mvCentrado = false; mvGps = null;
    leyendaRes(m);
    setTimeout(() => m.invalidateSize(), 60);
    $('#mvTodo').onclick = () => m.fitBounds(L.latLngBounds(CAPAS.bounds));
    $('#mvMi').onclick = () => {
      if (!mvGps) return toast('Todavía no llega la señal GPS.');
      if (!Mapa.enZona(mvGps.lat, mvGps.lon)) return toast('Usted está fuera de la zona del censo.');
      m.setView([mvGps.lat, mvGps.lon], 19);
    };
    if ('geolocation' in navigator) {
      mvWatch = navigator.geolocation.watchPosition(pos => {
        const el = $('#mvGps'); if (!el || !mapaAv) return pararMapaVivo();
        const c = pos.coords; mvGps = { lat: c.latitude, lon: c.longitude, acc: c.accuracy };
        if (!Mapa.enZona(mvGps.lat, mvGps.lon)) {
          if (mvMk) { mvMk.remove(); mvAcc.remove(); mvMk = mvAcc = null; }
          el.innerHTML = '<span class="muted">GPS activo, pero usted está fuera de la zona del censo. El punto azul aparece al entrar a la zona.</span>'; return;
        }
        const ll = [mvGps.lat, mvGps.lon];
        if (!mvMk) { mvAcc = L.circle(ll, { radius: mvGps.acc, color: '#1a73e8', weight: 1, fillOpacity: .12, interactive: false }).addTo(m); mvMk = L.marker(ll, { icon: Mapa.gpsIcon, interactive: false, zIndexOffset: 800 }).addTo(m); }
        else { mvMk.setLatLng(ll); mvAcc.setLatLng(ll).setRadius(mvGps.acc); }
        const a = Math.round(mvGps.acc);
        el.innerHTML = `<span class="gps-dot" style="display:inline-block;width:12px;height:12px;vertical-align:-1px;margin-right:6px"></span>Su ubicación en vivo <span class="acc ${a <= 5 ? 'good' : a <= 15 ? 'mid' : 'bad'}">± ${a} m</span>`;
        if (!mvCentrado) { m.setView(ll, 18); mvCentrado = true; }
      }, err => { const el = $('#mvGps'); if (el) el.innerHTML = `<span style="color:var(--red)">Sin GPS (${esc(err.message)}).</span> <span class="muted">Active la ubicación y dé permiso a la app.</span>`; },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
    } else $('#mvGps').innerHTML = '<span class="muted">Este teléfono no permite usar el GPS en el navegador.</span>';
    await pintarAvance();
    mvT = setInterval(() => { if (location.hash === '#/mapa') pintarAvance(); else pararMapaVivo(); }, (CONFIG.intervaloPanelSeg || 15) * 1000);
  }
  async function pintarAvance() {
    if (!mapaAv || !mvCapa) return;
    const mios = esConsulta() ? [] : await misRegistros();
    let srv = null; try { srv = (await Sync.api('avance')).puntos; } catch (e) {}
    if (!mapaAv) return;
    mvCapa.clearLayers();
    const vistos = new Set(); let n = 0, fin = 0;
    // mis encuestas: la copia del teléfono es la más reciente y se puede abrir
    mios.forEach(r => { const p = r.data.a3_hogar; if (!p) return; vistos.add(r.id); n++; if (r.estado === 'finalizada') fin++;
      puntoRes(p.lat, p.lon, r.data.resultado_visita, r.estado === 'finalizada').addTo(mvCapa)
        .bindPopup(`<b>Macrolote ${esc(r.data.a1_macrolote ?? '—')}</b> · suya<br>${esc(RES[r.data.resultado_visita] || 'Sin resultado')} · ${r.estado === 'finalizada' ? 'finalizada' : 'en curso'}<br><a href="#/e/${r.id}" class="pop-btn">Abrir encuesta</a>`)
        .bindTooltip(tipNombres({ macrolote: r.data.a1_macrolote, propietario: r.data.c5_propietario, jefe: jefeDe(r.data), informante: r.data.g1_nombre || r.data.fuente_nombre }), TIP); });
    (srv || []).forEach(r => { if (vistos.has(r.id)) return; const lat = num(r.lat), lon = num(r.lon); if (!lat || !lon) return; n++; if (r.estado === 'finalizada') fin++;
      if (r.usuario === PENDIENTE && r.estado !== 'finalizada') {
        L.circleMarker([lat, lon], { radius: 10, weight: 3, color: '#e8833a', dashArray: '4 3', fillColor: '#fff', fillOpacity: 1 }).addTo(mvCapa)
          .bindPopup(`<b>Por censar · Macrolote ${esc(r.macrolote || '—')}</b><br><span style="color:#777">Definido en la revisión con la Junta</span>${r.nota ? `<br>${esc(r.nota)}` : ''}<br><a href="#" class="pop-btn" data-editar="${esc(r.id)}">Levantar este punto</a>`);
        return;
      }
      puntoRes(lat, lon, r.resultado, r.estado === 'finalizada').addTo(mvCapa)
        .bindPopup(`<b>Macrolote ${esc(r.macrolote || '—')}</b><br>${esc(RES[r.resultado] || 'Sin resultado')} · ${r.estado === 'finalizada' ? 'finalizada' : 'en curso'}<br>${esc(r.encuestador || '')}<br><span style="color:#777">${esc((r.modificado || '').slice(11, 16))}</span>`); });
    const el = $('#mvEstado'); if (!el) return;
    const hora = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
    el.innerHTML = srv ? `<b style="color:var(--green)">● En vivo</b> · ${n} visitas del equipo · ${fin} finalizadas · ${hora}` : `<b style="color:var(--amber)">Sin conexión con el servidor:</b> solo se ven sus encuestas de este teléfono.`;
  }

  // ---------------- DASHBOARD DEL LEVANTAMIENTO (consulta y administrador): solo datos agregados
  let dashT = null, dashMap = null, dashCapa = null;
  const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
  // barras horizontales: etiqueta, barra y valor (la identidad nunca va solo por color)
  function barras(items, total) {
    const max = Math.max(1, ...items.map(i => i.n));
    return items.length ? items.map(i => `<div class="hb" title="${esc(i.label)}: ${i.n}${total ? ` (${pct(i.n, total)} %)` : ''}">
      <div class="hb-l">${i.color ? `<i style="background:${i.color}"></i>` : ''}${esc(i.label)}</div>
      <div class="hb-t"><div style="width:${100 * i.n / max}%"></div></div>
      <div class="hb-v">${i.n}${total ? `<span> ${pct(i.n, total)} %</span>` : ''}</div></div>`).join('') : '<span class="muted small">Todavía no hay datos.</span>';
  }
  async function dashboard() {
    Form.teardown(); clearInterval(dashT); pararMapaVivo();
    chrome({ title: 'Avance del censo', sub: 'Dashboard del levantamiento · en vivo', back: !esConsulta() });
    view.innerHTML = `
      <div class="card" id="dbEstado"><span class="muted">Conectando con el servidor…</span></div>
      <div class="stats kpi4" id="dbKpi"></div>
      <div class="card"><h3>Avance en el mapa</h3><div class="map" id="dbMapa" style="height:50vh"></div>
        <div class="small muted" style="margin-top:6px">Cada punto es un predio visitado, con el color del resultado. No se muestran nombres ni datos personales.</div></div>
      <div class="card"><h3>Resultado de las visitas</h3><div id="dbRes"></div></div>
      <div class="card"><h3>Avance por zona</h3><div class="small muted" style="margin-bottom:8px">Macrolotes con al menos una visita, de los que tiene cada zona.</div><div id="dbZona"></div></div>
      <div class="card"><h3>Visitas por día</h3><div id="dbDia"></div></div>
      <div class="card"><h3>Población censada</h3><div id="dbPob"></div></div>
      <div class="card"><h3>Saneamiento</h3><div class="small muted" style="margin-bottom:8px">Hogares entrevistados (completas e incompletas finalizadas).</div><div id="dbSan"></div></div>
      <div class="card"><h3>Visitas por encuestador</h3><div id="dbEnc"></div></div>
      <div class="row">${esConsulta() ? '<button class="btn ghost" id="dbMapaV">Mapa en vivo con GPS</button><button class="btn ghost" id="btnSalir">Cerrar sesión</button>' : ''}</div>`;
    if (dashMap) { dashMap.remove(); dashMap = null; }
    dashMap = Mapa.base($('#dbMapa'), { zonaFill: 0.04 }); dashCapa = L.layerGroup().addTo(dashMap); leyendaRes(dashMap);
    setTimeout(() => dashMap && dashMap.invalidateSize(), 60);
    if ($('#btnSalir')) $('#btnSalir').onclick = salir;
    if ($('#dbMapaV')) $('#dbMapaV').onclick = () => go('#/mapa');
    await refrescarDash();
    dashT = setInterval(() => { if (location.hash === '#/dash' || (esConsulta() && (location.hash || '#/') === '#/')) refrescarDash(); else clearInterval(dashT); }, 30000);
  }
  async function refrescarDash() {
    const est = $('#dbEstado'); if (!est) return;
    let js;
    try { js = await Sync.api('avance'); }
    catch (e) { est.innerHTML = `<b style="color:var(--red)">Sin conexión con el servidor.</b> <span class="small muted">${esc(e.message)}</span>`; return; }
    const I = js.indicadores, P = js.personas, pts = js.puntos;
    const hora = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
    est.innerHTML = `<b style="color:var(--green)">● En vivo</b> <span class="small muted">· actualizado ${hora} · se refresca cada 30 s</span>`;
    const totML = CAPAS.macrolotes.features.length;
    $('#dbKpi').innerHTML = `<div class="stat"><b>${I.visitas}</b><span>visitas</span></div><div class="stat"><b>${I.finalizadas}</b><span>finalizadas</span></div>
      <div class="stat"><b>${P.total}</b><span>personas censadas</span></div><div class="stat"><b>${I.macrolotes}<small>/${totML}</small></b><span>macrolotes visitados</span></div>`;
    // mapa
    dashCapa.clearLayers();
    pts.forEach(r => { const lat = num(r.lat), lon = num(r.lon); if (!lat || !lon) return;
      puntoRes(lat, lon, r.resultado, r.estado === 'finalizada').addTo(dashCapa).bindPopup(`<b>Macrolote ${esc(r.macrolote || '—')}</b><br>${esc(RES[r.resultado] || 'Sin resultado')} · ${r.estado === 'finalizada' ? 'finalizada' : 'en curso'}`); });
    // resultado
    $('#dbRes').innerHTML = barras([...Object.keys(RES_COLOR), '_sin'].filter(k => I.resultado[k]).map(k => ({ label: k === '_sin' ? 'Sin resultado (en curso)' : RES[k], n: I.resultado[k], color: RES_COLOR[k] || '#9a9aa0' })), I.visitas);
    // zona: macrolotes cubiertos por zona
    const cub = { 1: new Set(), 2: new Set(), 3: new Set() };
    pts.forEach(r => { const z = num(r.zona); if (cub[z] && r.macrolote && r.macrolote !== '0') cub[z].add(r.macrolote); });
    $('#dbZona').innerHTML = [1, 2, 3].map(z => { const tot = CAPAS.macrolotes.features.filter(f => f.properties.zona === z).length, c = cub[z].size;
      return `<div class="hb" title="Zona ${z}: ${c} de ${tot} macrolotes"><div class="hb-l"><span class="zdot z${z}"></span>${esc(Mapa.ZONA_TXT[z].split(' · ').slice(0, 2).join(' · '))}</div><div class="hb-t"><div style="width:${pct(c, tot)}%"></div></div><div class="hb-v">${c}/${tot}<span> · ${I.zona[z] || 0} visitas</span></div></div>`; }).join('');
    // días
    const dias = Object.keys(I.dia).filter(Boolean).sort();
    $('#dbDia').innerHTML = barras(dias.map(d => ({ label: new Date(d + 'T12:00:00').toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short' }), n: I.dia[d] })));
    // población
    $('#dbPob').innerHTML = `<div class="stats kpi3">
      <div class="stat"><b>${P.h}</b><span>hombres</span></div><div class="stat"><b>${P.m}</b><span>mujeres</span></div><div class="stat"><b>${P.conadis}</b><span>con carnet CONADIS</span></div>
      <div class="stat"><b>${P.menores}</b><span>menores de 18</span></div><div class="stat"><b>${P.mayores}</b><span>de 65 años o más</span></div><div class="stat"><b>${P.total}</b><span>en total</span></div></div>`;
    // saneamiento
    const hig = FORM.choices.higienico || [], totH = Object.values(I.higienico).reduce((a, b) => a + b, 0);
    $('#dbSan').innerHTML = `<div class="small" style="font-weight:650;margin-bottom:6px">Servicio higiénico</div>` +
      barras(hig.filter(c => I.higienico[c.name]).map(c => ({ label: c.label.replace(/^\d+\.\s*/, ''), n: I.higienico[c.name] })), totH) +
      `<div class="san-l"><span>Lluvia del techo al alcantarillado</span><b>${I.lluvia_red} de ${I.con_lluvia} · ${pct(I.lluvia_red, I.con_lluvia)} %</b></div>
       <div class="san-l"><span>Reciben agua de la junta de agua</span><b>${I.agua_junta} de ${I.con_agua} · ${pct(I.agua_junta, I.con_agua)} %</b></div>`;
    // encuestadores
    $('#dbEnc').innerHTML = barras(Object.entries(I.encuestador).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, n })));
  }

  // ---------------- EXPORTAR / IMPORTAR
  async function exportar(recs) {
    if (!recs.length) return toast('No hay encuestas para exportar.');
    const yo = (ses()?.usuario || 'encuestador').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '_');
    const d = new Date(); const stamp = `${hoyISO()}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    const size = await Exportar.zip(recs, `censo_comunitario_${yo}_${stamp}.zip`);
    toast(`ZIP listo: ${recs.length} encuestas (${(size / 1048576).toFixed(1)} MB).`, 3500);
  }
  async function importar(e) {
    const f = e.target.files[0]; if (!f) return;
    try {
      const js = JSON.parse(await f.text());
      const lista = js.encuestas || [];
      let n = 0;
      for (const r of lista) {
        if (!r.id || !r.data) continue;
        const ya = await DB.get(r.id);
        if (!ya || (r.modificado || 0) > (ya.modificado || 0)) { await DB.put(Object.assign(r, { _v: (r._v || 1) + 1 })); n++; }
      }
      toast(`Importadas ${n} encuestas de ${lista.length}.`); home();
    } catch (err) { toast('El archivo no es un respaldo válido.'); }
  }

  // ---------------- ORTOFOTO SIN CONEXIÓN
  const CACHE_ORTO = 'co26-orto-v1';
  async function estadoOffline() {
    const el = $('#offState'); if (!el) return;
    if (!('caches' in window)) { el.textContent = 'Este navegador no permite guardar el mapa sin conexión.'; return; }
    const c = await caches.open(CACHE_ORTO); const n = (await c.keys()).length;
    const tot = (window.TESELAS || []).length;
    el.textContent = n >= tot ? `Ortofoto guardada en el teléfono (${tot} teselas). Funciona sin señal.` : `Ortofoto sin conexión: ${n} de ${tot} teselas guardadas.`;
  }
  async function descargarOrto() {
    if (!('caches' in window)) return toast('Este navegador no permite guardar el mapa sin conexión.');
    const tot = TESELAS.length, c = await caches.open(CACHE_ORTO);
    const ya = new Set((await c.keys()).map(r => new URL(r.url).pathname.split('/tiles/')[1]));
    const fal = TESELAS.filter(t => !ya.has(t + '.webp'));
    const bar = $('#offBar'); bar.hidden = false; let done = tot - fal.length, fails = 0;
    const tick = () => { bar.firstElementChild.style.width = (100 * done / tot) + '%'; $('#offState').textContent = `Guardando ortofoto: ${done} de ${tot}…`; };
    tick();
    const q = fal.slice();
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (q.length) {
        const t = q.shift();
        try { const r = await fetch(`tiles/${t}.webp`); if (r.ok) await c.put(`tiles/${t}.webp`, r); else fails++; } catch { fails++; }
        done++; if (done % 10 === 0) tick();
      }
    }));
    tick(); bar.hidden = true;
    toast(fails ? `Faltaron ${fails} teselas; vuelva a intentarlo con señal.` : 'Ortofoto guardada. Ya puede trabajar sin señal.', 3500);
    estadoOffline();
  }

  // ---------------- REINICIAR (administrador): respaldo de la hoja + vaciar
  async function reiniciarTodo() {
    const r = prompt('Se hará una copia completa de la hoja en su Google Drive y luego se borrarán TODAS las encuestas y personas del servidor.\n\nLas encuestas que sigan guardadas en los teléfonos no se borran: si un encuestador las vuelve a editar, se volverán a enviar.\n\nPara confirmar, escriba REINICIAR:', '');
    if (r == null) return;
    if (r.trim().toUpperCase() !== 'REINICIAR') return toast('No se hizo nada: debe escribir REINICIAR.');
    const out = $('#reiniRes'); out.textContent = 'Haciendo el respaldo y reiniciando…'; $('#btnReiniciar').disabled = true;
    try {
      const js = await Sync.api('reiniciar', { confirmar: 'REINICIAR' });
      out.innerHTML = `<b style="color:var(--green)">Listo.</b> Se respaldaron ${js.encuestas} encuestas y ${js.personas} personas y la hoja quedó vacía.<br>Respaldo: <a href="${esc(js.respaldo)}" target="_blank" rel="noopener">${esc(js.respaldo_nombre)}</a>`;
      toast('Levantamiento reiniciado. El respaldo quedó en su Drive.', 4000);
    } catch (e) { out.innerHTML = `<b style="color:var(--red)">No se pudo reiniciar:</b> ${esc(e.message)}`; }
    finally { $('#btnReiniciar').disabled = false; }
  }

  // ---------------- ABRIR UNA ENCUESTA DEL SERVIDOR PARA CORREGIRLA (administrador)
  async function editarDesdeServidor(id) {
    const local = await DB.get(id);
    // si en este teléfono hay cambios suyos aún sin enviar, se abre esa copia para no perderlos
    if (local && local.usuario === ses().usuario && Sync.sinEnviar(local)) return go('#/e/' + id);
    toast('Abriendo la encuesta…');
    try {
      const js = await Sync.api('obtener', { id });
      const tomar = js.usuario === PENDIENTE && !esAdmin();
      if (tomar) { js.datos.encuestador = ses().nombre; js.estado = 'borrador'; }
      const r = { id, _v: 1, estado: js.estado === 'finalizada' ? 'finalizada' : 'borrador', creado: Date.now(), modificado: Date.now(),
        usuario: ses().usuario, encuestador: tomar ? ses().nombre : (js.encuestador || js.datos.encuestador || ''), zona_dia: Number(js.zona_dia) || null,
        data: js.datos, revisada_admin: esAdmin(), ultimaPagina: 0 };
      await DB.put(r); Sync.marcarEnviado(id, 1);
      go('#/e/' + id);
    } catch (e) { toast('No se pudo abrir: ' + e.message, 4000); }
  }

  // ---------------- DESCARGAR LA TABLA (todas o por resultado)
  async function descargarTabla(resultado, estado = 'todas') {
    toast('Preparando la tabla…');
    try {
      const js = await Sync.api('tabla', { resultado: resultado === 'todas' ? '' : resultado, estado: estado === 'todas' ? '' : estado });
      const csvCell = v => { const x = String(v ?? ''); return /[",\n\r;]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
      const csv = rows => '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
      const nom = (resultado === 'todas' ? 'todas' : resultado === '_sin' ? 'sin_resultado' : resultado) + (estado === 'todas' ? '' : '_' + estado);
      const blob = Zip.make([{ name: `encuestas_${nom}.csv`, data: csv(js.encuestas) }, { name: `personas_${nom}.csv`, data: csv(js.personas) }]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `censo_comunitario_${nom}_${hoyISO()}.zip`;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      toast(`Tabla descargada: ${js.encuestas.length - 1} encuestas.`, 3000);
    } catch (e) { toast('No se pudo descargar: ' + e.message, 4000); }
  }

  // ---------------- PANEL EN VIVO (administrador): mapa por resultado de visita
  let panelMap = null, panelT = null, panelCapa = null, panelPrimera = true, panelDatos = [], panelFiltro = 'todas', panelEstado = 'todas', panelBusca = '';
  const SIN = '_sin';
  const resDe = r => r.resultado || SIN;
  async function panelVivo() {
    Form.teardown(); clearInterval(panelT);
    chrome({ title: 'Panel en vivo', sub: 'Mapa por resultado de la visita', back: true });
    view.innerHTML = `
      <div class="card" id="pvEstado"><span class="muted">Conectando con el servidor…</span></div>
      <div class="stats" id="pvStats" style="margin-bottom:12px"></div>
      <div class="card" style="padding-bottom:10px"><div class="kick" style="margin-bottom:8px">Estado</div><div class="chips" id="pvEstados" style="margin-bottom:12px"></div>
        <div class="kick" style="margin-bottom:8px">Resultado de la visita</div><div class="chips" id="pvChips"></div></div>
      <div class="map tall" id="pvMapa" style="height:60vh"></div>
      <div class="card" style="margin-top:14px">
        <div class="row" style="align-items:center;margin-bottom:6px"><h3 style="flex:1;margin:0" id="pvListaT">Hogares</h3><button class="btn ghost" id="pvDesc" style="min-height:40px;padding:8px 12px">Descargar tabla</button></div>
        <div class="small muted" style="margin-bottom:8px">«Abrir» para corregir o completar la encuesta (queda a nombre del encuestador que la levantó). «Borrar» la quita del levantamiento.</div>
        <input id="pvBuscar" class="buscar" type="search" placeholder="Buscar por nombre, encuestador, macrolote o instanceID" autocomplete="off">
        <div id="pvLista"></div></div>
      <div class="card"><h3>Por zona</h3><div id="pvZonas"></div></div>
      <div class="card"><h3>Por encuestador</h3><div id="pvEnc"></div></div>`;
    if (panelMap) { panelMap.remove(); panelMap = null; }
    panelMap = Mapa.base($('#pvMapa'), { zonaFill: 0.04 });
    panelCapa = L.layerGroup().addTo(panelMap); panelPrimera = true;
    $('#pvDesc').onclick = () => descargarTabla(panelFiltro, panelEstado);
    $('#pvBuscar').value = panelBusca; $('#pvBuscar').oninput = e => { panelBusca = e.target.value; pintarPanel(); };
    setTimeout(() => panelMap.invalidateSize(), 60);
    await refrescarPanel();
    panelT = setInterval(() => { if (location.hash === '#/panel') refrescarPanel(); else clearInterval(panelT); }, (CONFIG.intervaloPanelSeg || 15) * 1000);
  }
  // la hoja en español devuelve números con coma decimal (-0,2018)
  const num = v => { const n = Number(String(v ?? '').trim().replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; };
  async function refrescarPanel() {
    const est = $('#pvEstado'); if (!est) return;
    let js;
    try { js = await Sync.api('panel'); if (js.hoja) LS.set('hoja', js.hoja); }
    catch (e) { est.innerHTML = `<b style="color:var(--red)">Sin conexión con el servidor.</b> <span class="small muted">${esc(e.message)}</span> <a href="#/ajustes">Revisar servidor</a>`; return; }
    panelDatos = js.encuestas;
    const hora = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    est.innerHTML = `<div class="row" style="align-items:center"><div style="flex:1"><b style="color:var(--green)">● En vivo</b> <span class="small muted">· actualizado ${hora} · cada ${CONFIG.intervaloPanelSeg || 15} s</span></div>${js.hoja ? `<a class="btn ghost" style="min-height:40px;padding:8px 12px" href="${esc(js.hoja)}" target="_blank" rel="noopener">Abrir hoja</a>` : ''}</div>`;
    const L2 = panelDatos, fin = L2.filter(r => r.estado === 'finalizada'), per = fin.reduce((a, r) => a + (num(r.personas) || 0), 0);
    $('#pvStats').innerHTML = `<div class="stat"><b>${L2.length}</b><span>visitas</span></div><div class="stat"><b>${fin.length}</b><span>finalizadas</span></div><div class="stat"><b>${per}</b><span>personas</span></div>`;
    pintarPanel();
    const zon = [1, 2, 3].map(z => { const a = L2.filter(r => num(r.zona) === z); const f = a.filter(r => r.estado === 'finalizada');
      const mls = new Set(a.map(r => r.macrolote)).size, tot = CAPAS.macrolotes.features.filter(f => f.properties.zona === z).length;
      return `<div style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><b><span class="zdot z${z}"></span>${esc(Mapa.ZONA_TXT[z])}</b><span class="small">${f.length} finalizadas · ${mls}/${tot} macrolotes</span></div><div class="bar"><div style="width:${100 * mls / tot}%"></div></div></div>`; }).join('');
    $('#pvZonas').innerHTML = zon;
    const porEnc = {}; L2.forEach(r => { const k = r.encuestador || '—'; (porEnc[k] = porEnc[k] || { n: 0, f: 0, ult: '' }); porEnc[k].n++; if (r.estado === 'finalizada') porEnc[k].f++; if ((r.modificado || '') > porEnc[k].ult) porEnc[k].ult = r.modificado || ''; });
    $('#pvEnc').innerHTML = Object.entries(porEnc).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<div class="enc" style="cursor:default"><div class="main"><div class="t">${esc(k)}</div><div class="s">${v.f} finalizadas de ${v.n} · último cambio ${esc((v.ult || '').slice(11, 16))}</div></div></div>`).join('') || '<span class="muted">Aún no llegan encuestas.</span>';
  }
  // filtro por resultado: chips con conteo, puntos en el mapa y lista de hogares
  const estDe = r => r.estado === 'finalizada' ? 'finalizada' : 'borrador';
  // globo al pasar el cursor: propietario, jefe de hogar e informante
  function tipNombres(o) {
    const f = (t, v) => `<div><span class="tip-k">${t}</span> ${v ? esc(v) : '<span class="tip-na">—</span>'}</div>`;
    return `<div class="tip-n"><b>Macrolote ${esc(o.macrolote || '—')}</b>${f('Propietario:', o.propietario)}${f('Jefe de hogar:', o.jefe)}${f('Informó:', o.informante)}</div>`;
  }
  const jefeDe = d => ((d.c3_personas || []).find(p => p.p_parentesco === 'jefe') || {}).p_nombre || '';
  const TIP = { direction: 'top', offset: [0, -8], className: 'tip-nombres', sticky: false };
  function pintarPanel() {
    const L0 = panelDatos;
    const ce = k => L0.filter(r => k === 'todas' || estDe(r) === k).length;
    $('#pvEstados').innerHTML = [['todas', 'Todas'], ['finalizada', 'Finalizadas'], ['borrador', 'Borradores (en curso)']].map(([k, t]) =>
      `<button class="chip${panelEstado === k ? ' on' : ''}" data-e="${k}">${esc(t)} <b>${ce(k)}</b></button>`).join('');
    $('#pvEstados').querySelectorAll('[data-e]').forEach(b => b.onclick = () => { panelEstado = b.dataset.e; panelPrimera = true; pintarPanel(); });
    const L2 = L0.filter(r => panelEstado === 'todas' || estDe(r) === panelEstado);
    const cuenta = k => L2.filter(r => resDe(r) === k).length;
    const opciones = [['todas', 'Todas', '#26262a', L2.length], ...Object.keys(RES_COLOR).map(k => [k, RES[k] || k, RES_COLOR[k], cuenta(k)]), [SIN, 'Sin resultado', '#9a9aa0', cuenta(SIN)]];
    $('#pvChips').innerHTML = opciones.filter(o => o[0] === 'todas' || o[3] || o[0] === panelFiltro).map(([k, t, c, n]) =>
      `<button class="chip${panelFiltro === k ? ' on' : ''}" data-f="${k}"><i style="background:${c}"></i>${esc(t)} <b>${n}</b></button>`).join('') +
      (L2.length ? '' : '<span class="small muted">Aún no llegan encuestas.</span>');
    $('#pvChips').querySelectorAll('[data-f]').forEach(b => b.onclick = () => { panelFiltro = b.dataset.f; panelPrimera = true; pintarPanel(); });
    const palabras = normTxt(panelBusca).trim().split(/\s+/).filter(Boolean);
    const sel = L2.filter(r => (panelFiltro === 'todas' || resDe(r) === panelFiltro) &&
      (!palabras.length || palabras.every(w => normTxt([r.id, r.informante, r.fuente, r.jefe, r.propietario, r.encuestador, r.macrolote].join(' ')).includes(w))));
    panelCapa.clearLayers(); const pts = [];
    sel.forEach(r => {
      const lat = num(r.lat), lon = num(r.lon); if (!lat || !lon) return; pts.push([lat, lon]);
      const borr = r.estado !== 'finalizada', col = RES_COLOR[r.resultado] || '#9a9aa0';
      L.circleMarker([lat, lon], { radius: 9, weight: borr ? 3 : 2.5, color: borr ? col : '#fff', fillColor: borr ? '#fff' : col, fillOpacity: 1 })
        .bindPopup(`<b>Macrolote ${esc(r.macrolote || '—')}</b> · ${esc(RES[r.resultado] || 'Sin resultado')}<br>${r.informante ? esc(r.informante) + '<br>' : ''}${borr ? 'En curso' : 'Finalizada'}${r.personas ? ' · ' + esc(r.personas) + ' personas' : ''}<br>${esc(r.encuestador)}<br><span style="color:#777">${esc((r.modificado || '').replace('T', ' '))}</span><br><a href="#" class="pop-btn" data-editar="${esc(r.id)}">Abrir y editar</a> <a href="#" class="pop-btn pop-del" data-borrar="${esc(r.id)}">Borrar</a>`)
        .bindTooltip(tipNombres({ macrolote: r.macrolote, propietario: r.propietario, jefe: r.jefe, informante: r.informante || r.fuente }), TIP)
        .addTo(panelCapa);
    });
    if (palabras.length && sel.length === 1 && pts.length === 1) panelMap.setView(pts[0], 19);
    else if (panelPrimera) { if (pts.length) panelMap.fitBounds(pts, { padding: [40, 40], maxZoom: 18 }); else panelMap.fitBounds(L.latLngBounds(CAPAS.bounds)); panelPrimera = false; }
    const titulo = (panelFiltro === 'todas' ? 'Todos los hogares' : (panelFiltro === SIN ? 'Sin resultado' : RES[panelFiltro])) + (panelEstado === 'todas' ? '' : panelEstado === 'borrador' ? ' · borradores' : ' · finalizadas');
    $('#pvListaT').textContent = `${titulo} (${sel.length})`;
    $('#pvLista').innerHTML = sel.length ? [...sel].sort((a, b) => (b.modificado || '').localeCompare(a.modificado || '')).map(r =>
      `<div class="enc" style="cursor:default"><span class="dot" style="background:${RES_COLOR[r.resultado] || '#bbb'}"></span><div class="main"><div class="t">Macrolote ${esc(r.macrolote || '—')} · ${esc(RES[r.resultado] || 'Sin resultado')}</div>${r.informante ? `<div class="s"><b>${esc(r.informante)}</b></div>` : ''}<div class="s">${esc(r.encuestador)} · ${r.estado === 'finalizada' ? 'finalizada' : 'en curso'} · ${esc((r.modificado || '').slice(5, 16).replace('T', ' '))}</div><div class="s idc" title="${esc(r.id)}">ID ${esc(String(r.id || '').slice(0, 8))}</div></div><div class="enc-b"><button class="btn ghost" data-editar="${esc(r.id)}">Abrir</button><button class="btn danger" data-borrar="${esc(r.id)}">Borrar</button></div></div>`).join('')
      : '<span class="muted">No hay hogares con este filtro.</span>';
  }

  // Borrar una encuesta desde el panel (administrador): queda marcada como eliminada en la hoja y sale del levantamiento
  async function borrarDesdePanel(id) {
    const r = panelDatos.find(x => x.id === id);
    const desc = r ? `Macrolote ${r.macrolote || '—'} · ${RES[r.resultado] || 'Sin resultado'} · ${r.encuestador || ''}` : 'esta encuesta';
    if (!confirm(`¿Borrar ${desc}?

Sale del panel, del dashboard y de las tablas (en la hoja queda marcada como «eliminada»).
Si el encuestador la vuelve a modificar en su teléfono, volverá a aparecer.`)) return;
    try {
      await Sync.api('eliminar', { id });
      const loc = await DB.get(id); if (loc) { await DB.del(id); Sync.olvidar([id]); }
      panelDatos = panelDatos.filter(x => x.id !== id); panelMap && panelMap.closePopup(); pintarPanel();
      toast('Encuesta borrada.');
    } catch (e) { toast('No se pudo borrar: ' + e.message, 4000); }
  }
  // botones «Abrir» y «Borrar» del panel y de los globos del mapa
  view.addEventListener('click', e => {
    // «Levantar este punto» (puntos por censar) también lo usa el encuestador; el servidor decide si puede abrirla
    const b = e.target.closest('[data-editar]'); if (b) { e.preventDefault(); return editarDesdeServidor(b.dataset.editar); }
    if (!esAdmin()) return;
    const d = e.target.closest('[data-borrar]'); if (d) { e.preventDefault(); return borrarDesdePanel(d.dataset.borrar); }
  });

  // indicador en vivo en la barra superior
  Sync.escuchar(e => {
    const el = $('#liveDot'); if (!el) return;
    const col = { ok: '#4ade80', enviando: '#facc15', cola: '#fb923c', error: '#f87171', off: '#9ca3af' }[e.tipo] || '#9ca3af';
    el.innerHTML = `<i style="background:${col}"></i>${esc(e.tipo === 'ok' ? 'En vivo' : e.tipo === 'enviando' ? 'Enviando' : e.tipo === 'off' ? 'Local' : e.pendientes + ' en cola')}`;
    el.title = e.texto;
  });

  // ---------------- RUTAS
  function go(h) { if (location.hash === h) route(); else location.hash = h; }
  async function route() {
    if (cur) { clearTimeout(saveT); await DB.put(cur); }
    pararMapaVivo(); clearInterval(dashT);
    const h = location.hash || '#/';
    if (!ses()) return login();
    if (h === '#/login') return go('#/');
    let m;
    if ((m = h.match(/^#\/e\/([\w-]+)/)) && !esConsulta()) return abrir(m[1]);
    if (h === '#/mapa') return mapa();
    if (esConsulta()) return dashboard();
    if (esAdmin()) {
      if (h === '#/dash') return dashboard();
      if (h === '#/panel') return panelVivo();
      if (h === '#/ajustes') return ajustes();
    }
    return home();
  }
  $('#btnBack').onclick = () => { Form.stopWatch(); clearInterval(panelT); pararMapaVivo(); clearInterval(dashT); go('#/'); };
  $('#btnPrev').onclick = () => mover(-1);
  $('#btnNext').onclick = () => mover(1);
  $('#btnSave').onclick = async () => { await DB.put(cur); toast('Guardado en el teléfono.'); };
  $('#btnMenu').onclick = () => {
    const pages = relevantes();
    $('#drawerList').innerHTML = Form.PAGES.map((p, i) => `<li data-i="${i}" class="${i === pageIx ? 'cur' : ''} ${pages.includes(i) ? '' : 'off'}">${esc(p.label)}</li>`).join('') + `<li data-i="${REVIEW()}" class="${pageIx === REVIEW() ? 'cur' : ''}">Revisión y cierre</li>`;
    $('#drawer').hidden = false;
    $('#drawerList').querySelectorAll('li').forEach(li => li.onclick = () => {
      const i = Number(li.dataset.i); if (i !== REVIEW() && !pages.includes(i)) return toast('Esta sección no aplica por las respuestas anteriores.');
      $('#drawer').hidden = true; showErr = false; pageIx = i; DB.put(cur); pintar();
    });
  };
  $('#drawerClose').onclick = () => { $('#drawer').hidden = true; };
  $('#drawer').onclick = e => { if (e.target.id === 'drawer') $('#drawer').hidden = true; };
  $('#liveDot').onclick = () => { const e = Sync.estado(); toast(e.texto + (e.tipo === 'error' ? '' : '')); if (e.tipo !== 'off') Sync.ciclo(); };
  window.addEventListener('hashchange', route);
  window.addEventListener('pagehide', () => { if (cur) DB.put(cur); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && cur) DB.put(cur); });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.App = { toast };
  route();
})();
