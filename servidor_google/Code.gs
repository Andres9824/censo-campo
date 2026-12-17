/**
 * Censo comunitario · servidor en Google Sheets (Apps Script)
 *
 * - Administrador: único usuario con PIN. Ve el panel en vivo con todas las encuestas.
 * - Encuestadores: ingresan con su NOMBRE y APELLIDO (sin PIN) y envían sus encuestas.
 * - Consulta: usuario de solo lectura (con PIN) que ve el dashboard del avance, sin datos personales.
 * Todas las llamadas son POST con JSON: { accion, rol, usuario, pin, nombre, ... }.
 */

// Único administrador. Este archivo vive solo en su Google; el PIN no se publica en la app.
const ADMIN_USUARIO = 'admin';
const ADMIN_PIN = 'CAMBIA_ESTE_PIN';
// Usuario de consulta (solo ve el dashboard del avance; no puede crear ni editar encuestas).
const CONSULTA_USUARIO = 'consulta';
const CONSULTA_PIN = 'CAMBIA_ESTE_PIN';

const HOJA_ENC = 'encuestas';
const HOJA_PER = 'personas';
const CAMPOS_FOTO = ['g6_foto_fachada'];
// puntos definidos en la revisión con la Junta que falta censar: cualquier encuestador puede tomarlos
const USUARIO_PENDIENTE = 'pendiente_censo';
const CARPETA_FOTOS = 'Censo comunitario - fotos';
const ZONA_HORARIA = 'America/Guayaquil';
const COLS_PER = ['instanceID', 'a1_macrolote', 'a2_codigo', 'p_num', 'p_nombre', 'p_parentesco', 'p_sexo', 'p_edad', 'p_conadis', 'p_conadis_tipo', 'encuestador', 'recibido'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  let tieneLock = false;
  try {
    const b = JSON.parse(e.postData.contents);
    // Monitor público (sin usuario ni clave): solo resultados y puntos, sin datos personales de los hogares
    if (b.accion === 'monitor') return salida(Object.assign({ ok: true }, monitor()));
    const yo = autenticar(b);
    if (!yo) return salida({ ok: false, error: b.rol === 'admin' || b.rol === 'consulta' ? 'Usuario o PIN incorrecto' : 'Escriba su nombre y apellido', auth: false });
    if ((b.accion === 'guardar' || b.accion === 'eliminar') && yo.rol === 'consulta') throw new Error('El usuario de consulta no puede modificar encuestas');
    switch (b.accion) {
      case 'login':
        return salida({ ok: true, usuario: yo.usuario, nombre: yo.nombre, rol: yo.rol });
      case 'guardar':
        lock.waitLock(25000); tieneLock = true;
        return salida(Object.assign({ ok: true }, guardar(b, yo)));
      case 'eliminar':
        lock.waitLock(25000); tieneLock = true;
        return salida(Object.assign({ ok: true }, eliminar(b.id, yo)));
      case 'catastro':
        if (yo.rol === 'consulta') throw new Error('No disponible para consulta');
        return salida({ ok: true, version: CATASTRO_USUARIOS.length, registros: CATASTRO_USUARIOS });
      case 'avance':
        return salida(Object.assign({ ok: true }, avance(yo)));
      case 'panel':
        soloAdmin(yo); return salida(Object.assign({ ok: true }, panel()));
      case 'obtener':
        return salida(Object.assign({ ok: true }, obtener(b.id, yo)));
      case 'respaldar':
        soloAdmin(yo); return salida(Object.assign({ ok: true }, respaldar(b.motivo)));
      case 'tabla':
        soloAdmin(yo); return salida(Object.assign({ ok: true }, tabla(b.resultado, b.estado)));
      case 'reiniciar':
        soloAdmin(yo);
        if (b.confirmar !== 'REINICIAR') throw new Error('Falta la confirmación');
        lock.waitLock(25000); tieneLock = true;
        return salida(Object.assign({ ok: true }, reiniciar()));
      default:
        return salida({ ok: false, error: 'Acción no válida' });
    }
  } catch (err) {
    return salida({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (tieneLock) try { lock.releaseLock(); } catch (x) {}
  }
}

function doGet() {
  return salida({ ok: true, servicio: 'Censo comunitario', hora: new Date().toISOString() });
}

// ---------- usuarios
function autenticar(b) {
  if (b.rol === 'admin') {
    const u = String(b.usuario || '').trim().toLowerCase(), pin = String(b.pin || '').trim();
    return u === ADMIN_USUARIO && pin === ADMIN_PIN ? { usuario: ADMIN_USUARIO, nombre: 'Administrador (' + ADMIN_USUARIO + ')', rol: 'admin' } : null;
  }
  if (b.rol === 'consulta') {
    const u = String(b.usuario || '').trim().toLowerCase(), pin = String(b.pin || '').trim();
    return u === CONSULTA_USUARIO && pin === CONSULTA_PIN ? { usuario: CONSULTA_USUARIO, nombre: 'Consulta del avance', rol: 'consulta' } : null;
  }
  const nombre = String(b.nombre || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!/^[A-ZÁÉÍÓÚÜÑ]+( [A-ZÁÉÍÓÚÜÑ]+)+$/.test(nombre)) return null;
  const usuario = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ /g, '.');
  if (usuario === ADMIN_USUARIO || usuario === CONSULTA_USUARIO) return null;
  return { usuario: usuario, nombre: nombre, rol: 'encuestador' };
}
function soloAdmin(yo) { if (yo.rol !== 'admin') throw new Error('Solo el administrador puede ver esto'); }

// ---------- encuestas
function guardar(b, yo) {
  const sh = hoja(HOJA_ENC);
  const urls = {};
  if (b.fotos) {
    const dir = carpeta();
    Object.keys(b.fotos).forEach(campo => {
      const f = b.fotos[campo];
      const blob = Utilities.newBlob(Utilities.base64Decode(f.data.split(',')[1]), 'image/jpeg', f.nombre);
      urls[campo] = dir.createFile(blob).getUrl();
    });
  }
  const fila = b.fila.map(p => [p[0], urls[p[0]] || p[1]]);
  // la foto que ya estaba en Drive no se pierde si esta versión llega sin ella
  const rPrev = buscarFila(sh, b.id);
  if (rPrev) {
    const hPrev = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    const vPrev = sh.getRange(rPrev, 1, 1, hPrev.length).getValues()[0];
    CAMPOS_FOTO.forEach(c => {
      let ant = hPrev.indexOf(c) < 0 ? '' : String(vPrev[hPrev.indexOf(c)] || '');
      const p = fila.find(x => x[0] === c);
      if (p && !p[1] && /^https?:/.test(ant)) { p[1] = ant; if (!urls[c]) urls[c] = ant; }
    });
  }
  // la copia completa (datos_json) lleva también el enlace de la foto, para reabrirla sin pedir foto otra vez
  const pj = fila.find(x => x[0] === 'datos_json');
  if (pj && Object.keys(urls).length) {
    try { const d = JSON.parse(pj[1]); Object.keys(urls).forEach(c => { if (!d[c] || !/^https?:/.test(String(d[c]))) d[c] = urls[c]; }); pj[1] = JSON.stringify(d); } catch (e) {}
  }
  fila.push(['usuario_app', yo.usuario]);
  if (yo.rol === 'admin') fila.push(['editado_admin', ahora()]);
  fila.push(['recibido_servidor', ahora()]);
  let head = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  const nuevas = fila.map(p => p[0]).filter(k => head.indexOf(k) < 0);
  if (nuevas.length) { sh.getRange(1, head.length + 1, 1, nuevas.length).setValues([nuevas]); head = head.concat(nuevas); sh.setFrozenRows(1); }
  const mapa = {}; fila.forEach(p => mapa[p[0]] = p[1]);
  const valores = head.map(k => (mapa[k] === undefined ? '' : mapa[k]));
  const r = buscarFila(sh, b.id);
  if (r) {
    const prev = sh.getRange(r, 1, 1, head.length).getValues()[0];
    const iu = head.indexOf('usuario_app');
    if (yo.rol !== 'admin' && iu >= 0 && prev[iu] && prev[iu] !== yo.usuario && prev[iu] !== USUARIO_PENDIENTE) throw new Error('Esta encuesta es de otro encuestador');
    // si el administrador corrige una encuesta, sigue siendo del encuestador que la levantó
    if (yo.rol === 'admin' && iu >= 0 && prev[iu]) valores[iu] = prev[iu];
    if (yo.rol === 'admin' && iu >= 0 && b.asignar_usuario) valores[iu] = b.asignar_usuario;
    if (yo.rol === 'admin' && iu >= 0 && prev[iu] === USUARIO_PENDIENTE && mapa.estado === 'finalizada') valores[iu] = yo.usuario;
    const ie = head.indexOf('editado_admin');
    if (yo.rol !== 'admin' && ie >= 0) valores[ie] = prev[ie];
    sh.getRange(r, 1, 1, head.length).setValues([valores]);
  } else {
    if (yo.rol === 'admin' && b.asignar_usuario && head.indexOf('usuario_app') >= 0) valores[head.indexOf('usuario_app')] = b.asignar_usuario;
    sh.getRange(sh.getLastRow() + 1, 1, 1, head.length).setValues([valores]);
  }
  const sp = hoja(HOJA_PER, COLS_PER);
  const cab = sp.getRange(1, 1, 1, COLS_PER.length).getValues()[0].map(String);
  if (cab.join('|') !== COLS_PER.join('|')) sp.getRange(1, 1, 1, COLS_PER.length).setValues([COLS_PER]);
  const n = sp.getLastRow();
  if (n >= 2) {
    const v = sp.getRange(2, 1, n - 1, COLS_PER.length).getValues();
    const quedan = v.filter(x => String(x[0]) !== b.id);
    if (quedan.length !== v.length) {
      sp.getRange(2, 1, n - 1, COLS_PER.length).clearContent();
      if (quedan.length) sp.getRange(2, 1, quedan.length, COLS_PER.length).setValues(quedan);
    }
  }
  const per = (b.personas || []).map(p => [b.id, p.a1_macrolote, p.a2_codigo, p.p_num, p.p_nombre, p.p_parentesco, p.p_sexo, p.p_edad, p.p_conadis, p.p_conadis_tipo, yo.nombre, ahora()]);
  if (per.length) sp.getRange(sp.getLastRow() + 1, 1, per.length, COLS_PER.length).setValues(per);
  return { urls: urls };
}
function eliminar(id, yo) {
  const sh = hoja(HOJA_ENC); const r = buscarFila(sh, id);
  if (r) {
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const iu = head.indexOf('usuario_app');
    if (yo.rol !== 'admin' && iu >= 0 && sh.getRange(r, iu + 1).getValue() !== yo.usuario) throw new Error('Esta encuesta es de otro encuestador');
    const c = head.indexOf('estado'); if (c >= 0) sh.getRange(r, c + 1).setValue('eliminada');
  }
  return {};
}
function panel() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(); const sh = hoja(HOJA_ENC); const n = sh.getLastRow();
  const out = [];
  if (n >= 2) {
    const vals = sh.getRange(1, 1, n, sh.getLastColumn()).getDisplayValues();
    const ix = {}; vals[0].forEach((k, i) => ix[k] = i);
    const g = (r, k) => (ix[k] === undefined ? '' : r[ix[k]]);
    for (let i = 1; i < vals.length; i++) {
      const r = vals[i]; if (g(r, 'estado') === 'eliminada') continue;
      let jefe = '';
      try { const d = JSON.parse(g(r, 'datos_json') || '{}'); const j = (d.c3_personas || []).find(p => p.p_parentesco === 'jefe'); jefe = j ? (j.p_nombre || '') : ''; } catch (e) {}
      out.push({ jefe: jefe, propietario: g(r, 'c5_propietario'), dueno_medidor: g(r, 'd2_dueno'), fuente: g(r, 'fuente_nombre'), id: g(r, 'instanceID'), estado: g(r, 'estado'), encuestador: g(r, 'encuestador'), usuario: g(r, 'usuario_app'),
        zona: g(r, 'zona_macrolote'), macrolote: g(r, 'a1_macrolote'), codigo: g(r, 'a2_codigo'), resultado: g(r, 'resultado_visita'),
        uso: g(r, 'b1_uso'), personas: g(r, 'c1_personas'), informante: g(r, 'g1_nombre'), lat: g(r, 'hogar_latitud') || g(r, 'a3_gps_latitud'), lon: g(r, 'hogar_longitud') || g(r, 'a3_gps_longitud'),
        precision: g(r, 'a3_gps_precision_m'), higienico: g(r, 'd3_higienico'), foto: g(r, 'g6_foto_fachada'),
        modificado: g(r, 'ultima_modificacion'), recibido: g(r, 'recibido_servidor') });
    }
  }
  return { ahora: new Date().toISOString(), hoja: ss.getUrl(), encuestas: out };
}

// El administrador abre una encuesta del servidor para corregirla o completarla
function obtener(id, yo) {
  const sh = hoja(HOJA_ENC); const r = buscarFila(sh, id);
  if (!r) throw new Error('No se encontró la encuesta');
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const v = sh.getRange(r, 1, 1, head.length).getValues()[0];
  const g = k => (head.indexOf(k) < 0 ? '' : v[head.indexOf(k)]);
  if (yo && yo.rol !== 'admin' && g('usuario_app') !== USUARIO_PENDIENTE && g('usuario_app') !== yo.usuario) throw new Error('Solo el administrador puede abrir esta encuesta');
  if (!g('datos_json')) throw new Error('Esta encuesta llegó con una versión anterior de la app y no se puede abrir para editar');
  const datos = JSON.parse(g('datos_json'));
  // encuestas guardadas antes de la corrección: la foto está en su columna pero no en datos_json
  CAMPOS_FOTO.forEach(c => {
    if (/^https?:/.test(String(datos[c] || ''))) return;
    let u = String(g(c) || ''); if (!/^https?:/.test(u) && g('usuario_app') !== USUARIO_PENDIENTE) u = fotoEnDrive(id, c);
    if (u) datos[c] = u;
  });
  return { id: id, datos: datos, estado: g('estado'), encuestador: g('encuestador'), usuario: g('usuario_app'), zona_dia: g('zona_del_dia') };
}
// Tabla completa (encuestas + personas), opcionalmente solo de un resultado de visita
function tabla(resultado, estado) {
  const sh = hoja(HOJA_ENC); const n = sh.getLastRow(), c = sh.getLastColumn();
  if (n < 1 || c < 1) return { encuestas: [[]], personas: [COLS_PER] };
  const vals = sh.getRange(1, 1, n, c).getDisplayValues();
  const head = vals[0]; const iR = head.indexOf('resultado_visita'), iE = head.indexOf('estado'), iJ = head.indexOf('datos_json');
  const quitar = i => i !== iJ;
  const filas = vals.slice(1).filter(r => (iE < 0 || r[iE] !== 'eliminada') && (!resultado || (resultado === '_sin' ? !r[iR] : r[iR] === resultado))
    && (!estado || (estado === 'finalizada' ? r[iE] === 'finalizada' : r[iE] !== 'finalizada')));
  const ids = {}; filas.forEach(r => ids[r[0]] = 1);
  const sp = hoja(HOJA_PER, COLS_PER); const np = sp.getLastRow();
  const per = np >= 2 ? sp.getRange(2, 1, np - 1, COLS_PER.length).getDisplayValues().filter(r => ids[r[0]]) : [];
  return { encuestas: [head.filter((h, i) => quitar(i))].concat(filas.map(r => r.filter((x, i) => quitar(i)))), personas: [COLS_PER].concat(per) };
}
// Respaldo completo de la hoja en Drive y luego se vacían encuestas y personas (las fotos se conservan)
function reiniciar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const nombre = 'Respaldo ' + ss.getName() + ' - ' + Utilities.formatDate(new Date(), ZONA_HORARIA, 'yyyy-MM-dd HH.mm');
  const copia = DriveApp.getFileById(ss.getId()).makeCopy(nombre);
  const sh = hoja(HOJA_ENC), sp = hoja(HOJA_PER, COLS_PER);
  const nEnc = Math.max(0, sh.getLastRow() - 1), nPer = Math.max(0, sp.getLastRow() - 1);
  // (una hoja con fila congelada no permite borrar todas las filas: se vacía la 2 y se borran las demás)
  [[sh, nEnc], [sp, nPer]].forEach(([h, k]) => {
    if (!k) return;
    h.getRange(2, 1, k, h.getLastColumn()).clearContent();
    if (k > 1) h.deleteRows(3, k - 1);
  });
  return { respaldo: copia.getUrl(), respaldo_nombre: nombre, encuestas: nEnc, personas: nPer };
}

// Avance en vivo para todos los roles: puntos y resultado de cada visita, sin nombres ni teléfonos de los hogares.
// Encuestador: solo los puntos (para el mapa de campo). Consulta y administrador: además, indicadores agregados.
function avance(yo) {
  const sh = hoja(HOJA_ENC); const n = sh.getLastRow(); const pts = [];
  const ind = { visitas: 0, finalizadas: 0, resultado: {}, zona: {}, macrolotes: {}, dia: {}, encuestador: {}, higienico: {}, lluvia_red: 0, con_lluvia: 0, agua_junta: 0, con_agua: 0 };
  const ids = {};
  if (n >= 2) {
    const vals = sh.getRange(1, 1, n, sh.getLastColumn()).getDisplayValues();
    const ix = {}; vals[0].forEach((k, i) => ix[k] = i);
    const g = (r, k) => (ix[k] === undefined ? '' : r[ix[k]]);
    const suma = (o, k) => { o[k] = (o[k] || 0) + 1; };
    for (let i = 1; i < vals.length; i++) {
      const r = vals[i]; const est = g(r, 'estado'); if (!g(r, 'instanceID') || est === 'eliminada') continue;
      const res = g(r, 'resultado_visita'), fin = est === 'finalizada';
      pts.push({ id: g(r, 'instanceID'), usuario: g(r, 'usuario_app'), lat: g(r, 'hogar_latitud') || g(r, 'a3_gps_latitud'), lon: g(r, 'hogar_longitud') || g(r, 'a3_gps_longitud'), resultado: res, estado: est,
        macrolote: g(r, 'a1_macrolote'), zona: g(r, 'zona_macrolote'), encuestador: g(r, 'encuestador'), modificado: g(r, 'ultima_modificacion'),
        nota: g(r, 'usuario_app') === USUARIO_PENDIENTE ? String(g(r, 'observaciones') || '').slice(0, 160) : '' });
      ind.visitas++; if (fin) ind.finalizadas++;
      suma(ind.resultado, res || '_sin'); suma(ind.encuestador, g(r, 'encuestador') || '—');
      if (g(r, 'zona_macrolote')) suma(ind.zona, g(r, 'zona_macrolote'));
      if (g(r, 'a1_macrolote') && g(r, 'a1_macrolote') !== '0') ind.macrolotes[g(r, 'a1_macrolote')] = 1;
      suma(ind.dia, (g(r, 'today') || g(r, 'ultima_modificacion')).slice(0, 10));
      if (fin && (res === 'completa' || res === 'incompleta')) {
        ids[g(r, 'instanceID')] = 1;
        if (g(r, 'd3_higienico')) suma(ind.higienico, g(r, 'd3_higienico'));
        const ll = g(r, 'e1_lluvia'); if (ll) { ind.con_lluvia++; if (String(ll).split(' ').indexOf('alcantarillado') >= 0 || String(ll).split(' ').indexOf('inodoro') >= 0) ind.lluvia_red++; }
        const aj = g(r, 'd1_junta'); if (aj) { ind.con_agua++; if (aj === 'si') ind.agua_junta++; }
      }
    }
  }
  if (yo.rol === 'encuestador') return { ahora: new Date().toISOString(), puntos: pts };
  const per = { total: 0, h: 0, m: 0, conadis: 0, menores: 0, mayores: 0 };
  const sp = hoja(HOJA_PER, COLS_PER); const np = sp.getLastRow();
  if (np >= 2) sp.getRange(2, 1, np - 1, COLS_PER.length).getDisplayValues().forEach(p => {
    if (!ids[p[0]]) return; per.total++;
    const sx = p[COLS_PER.indexOf('p_sexo')], ed = Number(String(p[COLS_PER.indexOf('p_edad')]).replace(',', '.')), cn = p[COLS_PER.indexOf('p_conadis')];
    if (sx === 'h') per.h++; if (sx === 'm') per.m++; if (cn === 'si') per.conadis++;
    if (!isNaN(ed) && String(p[COLS_PER.indexOf('p_edad')]) !== '') { if (ed < 18) per.menores++; if (ed >= 65) per.mayores++; }
  });
  ind.macrolotes = Object.keys(ind.macrolotes).length;
  return { ahora: new Date().toISOString(), puntos: pts, indicadores: ind, personas: per };
}

// Monitor en vivo público: una fila por visita con lo mínimo para el mapa y la calidad de ubicación.
// No incluye nombres, teléfonos, medidores ni respuestas de los hogares; el id es un código corto opaco.
function monitor() {
  const sh = hoja(HOJA_ENC); const n = sh.getLastRow(); const out = []; const ids = {};
  if (n >= 2) {
    const vals = sh.getRange(1, 1, n, sh.getLastColumn()).getDisplayValues();
    const ix = {}; vals[0].forEach((k, i) => ix[k] = i);
    const g = (r, k) => (ix[k] === undefined ? '' : r[ix[k]]);
    for (let i = 1; i < vals.length; i++) {
      const r = vals[i]; const est = g(r, 'estado'); const id = g(r, 'instanceID');
      if (!id || est === 'eliminada') continue;
      const res = g(r, 'resultado_visita');
      if (est === 'finalizada' && (res === 'completa' || res === 'incompleta')) ids[id] = 1;
      out.push({ k: id.slice(0, 8), estado: est, resultado: res, macrolote: g(r, 'a1_macrolote'), zona: g(r, 'zona_macrolote'),
        encuestador: g(r, 'encuestador'), lat: g(r, 'hogar_latitud'), lon: g(r, 'hogar_longitud'), metodo: g(r, 'hogar_metodo'),
        precision: g(r, 'a3_gps_precision_m'), distancia: g(r, 'distancia_gps_hogar_m'), personas: g(r, 'c1_personas'),
        dia: g(r, 'today'), inicio: g(r, 'start'), modificado: g(r, 'ultima_modificacion'), recibido: g(r, 'recibido_servidor') });
    }
  }
  const per = { total: 0, h: 0, m: 0, conadis: 0 };
  const sp = hoja(HOJA_PER, COLS_PER); const np = sp.getLastRow();
  if (np >= 2) sp.getRange(2, 1, np - 1, COLS_PER.length).getDisplayValues().forEach(p => {
    if (!ids[p[0]]) return; per.total++;
    const sx = p[COLS_PER.indexOf('p_sexo')]; if (sx === 'h') per.h++; if (sx === 'm') per.m++;
    if (p[COLS_PER.indexOf('p_conadis')] === 'si') per.conadis++;
  });
  return { ahora: Utilities.formatDate(new Date(), ZONA_HORARIA, "yyyy-MM-dd'T'HH:mm:ss"), encuestas: out, personas: per };
}

// ---------- utilidades
function buscarFila(sh, id) {
  if (sh.getLastRow() < 2) return 0;
  const f = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}
function hoja(nombre, cols) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nombre);
  if (!sh) { sh = ss.insertSheet(nombre); if (cols) { sh.getRange(1, 1, 1, cols.length).setValues([cols]); sh.setFrozenRows(1); } }
  return sh;
}
function carpeta() {
  const props = PropertiesService.getScriptProperties(); const id = props.getProperty('carpetaFotos');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const dir = DriveApp.createFolder(CARPETA_FOTOS); props.setProperty('carpetaFotos', dir.getId()); return dir;
}
// copia completa de la hoja en Drive, sin borrar nada
function respaldar(motivo) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const nombre = ss.getName() + ' – respaldo ' + (motivo ? motivo + ' ' : '') + ahora().replace('T', ' ');
  const copia = DriveApp.getFileById(ss.getId()).makeCopy(nombre);
  return { respaldo: copia.getUrl(), respaldo_nombre: nombre };
}
// busca en la carpeta de fotos la foto de una encuesta por su nombre (…_campo_<6 primeros del ID>.jpg)
function fotoEnDrive(id, campo) {
  try {
    const clave = '_' + campo + '_' + String(id).slice(0, 6) + '.jpg';
    const it = carpeta().getFiles();
    let mejor = null; while (it.hasNext()) { const f = it.next(); if (f.getName().slice(-clave.length) === clave && (!mejor || f.getDateCreated() > mejor.getDateCreated())) mejor = f; }
    return mejor ? mejor.getUrl() : '';
  } catch (e) { return ''; }
}
function ahora() { return Utilities.formatDate(new Date(), ZONA_HORARIA, "yyyy-MM-dd'T'HH:mm:ss"); }
function salida(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

/** Ejecútelo una vez desde el editor: crea las pestañas y la carpeta de fotos y pide los permisos. */
function autorizar() { hoja(HOJA_ENC); hoja(HOJA_PER, COLS_PER); carpeta(); }
