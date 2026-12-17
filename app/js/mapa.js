// Mapas: ortofoto local en teselas + macrolotes + referencias.
(function () {
  const ZC = { 1: '#ff6f61', 2: '#35d07f', 3: '#4da6ff' };   // contornos de zona: color vivo sobre un halo oscuro
  const ZONA_TXT = (window.CONFIG && CONFIG.zonas) || {};

  function inRing(x, y, ring) {
    let ins = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  }
  function inPoly(x, y, rings) {
    if (!inRing(x, y, rings[0])) return false;
    for (let k = 1; k < rings.length; k++) if (inRing(x, y, rings[k])) return false;
    return true;
  }
  function macroloteEn(lat, lon) {
    for (const f of CAPAS.macrolotes.features) {
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      if (polys.some(p => inPoly(lon, lat, p))) return { n: f.properties.n, zona: f.properties.zona };
    }
    return null;
  }
  function centroMacrolote(n) {
    const f = CAPAS.macrolotes.features.find(f => f.properties.n === n);
    return f ? L.geoJSON(f).getBounds().getCenter() : null;
  }
  function distancia(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dlat = (b.lat - a.lat) * r, dlon = (b.lon - a.lon) * r;
    const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dlon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const pinIcon = color => L.divIcon({
    className: '', iconSize: [30, 42], iconAnchor: [15, 41],
    html: `<svg class="pin-hogar" viewBox="0 0 30 42" style="margin:0"><path d="M15 1C7.3 1 1 7.2 1 14.8 1 25.3 15 41 15 41s14-15.7 14-26.2C29 7.2 22.7 1 15 1z" fill="${color}" stroke="#fff" stroke-width="2.2"/><circle cx="15" cy="15" r="5.2" fill="#fff"/></svg>`
  });
  const gpsIcon = L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="gps-dot"></div>' });

  function base(el, opts = {}) {
    // Solo el mapa de la zona: ortofoto del proyecto, encuadrada en la zona de estudio (funciona sin señal)
    // El mapa nunca sale del área: no se puede alejar más allá de ver todos los macrolotes ni arrastrar fuera.
    const area = L.latLngBounds(CAPAS.bounds);
    const b = area.pad(0.08);
    const map = L.map(el, { zoomControl: true, attributionControl: false, maxZoom: 22, minZoom: 14, zoomSnap: 1, tap: true, maxBounds: b, maxBoundsViscosity: 1.0, bounceAtZoomLimits: false });
    // Con ortofoto propia (carpeta tiles/ + data/teselas.js) se usa esa; si no, OpenStreetMap.
    if ((window.TESELAS || []).length) L.tileLayer('tiles/{z}/{x}/{y}.webp', { minZoom: 14, maxNativeZoom: 20, maxZoom: 22, bounds: b, errorTileUrl: 'img/vacio.png' }).addTo(map);
    else L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 22, attribution: '© OpenStreetMap' }).addTo(map);
    const fijarMin = () => {
      const s = map.getSize(); if (!s.x || !s.y) return;
      const z = Math.max(14, map.getBoundsZoom(area, false));
      map.setMinZoom(z);
      if (map.getZoom() < z) map.fitBounds(area);
    };
    map.on('resize', fijarMin);
    L.geoJSON(CAPAS.limite, { style: { color: '#ffffff', weight: 1.5, dashArray: '6 6', fill: false, opacity: .8 }, interactive: false }).addTo(map);
    // halo oscuro debajo del contorno para que la zona resalte sobre cualquier parte de la ortofoto
    L.geoJSON(CAPAS.macrolotes, { style: { color: '#111', weight: 5.5, opacity: 0.45, fill: false }, interactive: false }).addTo(map);
    const ml = L.geoJSON(CAPAS.macrolotes, {
      style: f => ({ color: ZC[f.properties.zona], weight: 2.6, fillColor: ZC[f.properties.zona], fillOpacity: opts.zonaFill ?? 0.08, opacity: 1 }),
      interactive: false,
      onEachFeature: (f, lyr) => lyr.bindTooltip(String(f.properties.n), { permanent: true, direction: 'center', className: 'ml-label' }),
    }).addTo(map);
    if (opts.red !== false) L.geoJSON(CAPAS.red, { style: { color: '#f2e2a9', weight: 1.3, opacity: .75 }, interactive: false }).addTo(map);
    // etiquetas de macrolote solo con zoom suficiente
    const upd = () => { const show = map.getZoom() >= 17; ml.eachLayer(l => { const t = l.getTooltip(); if (t) t.setOpacity(show ? 1 : 0); }); };
    map.on('zoomend', upd);
    map.fitBounds(area); fijarMin(); upd();
    return map;
  }
  // ¿El punto está en la zona del censo (área de la ortofoto)?
  const enZona = (lat, lon) => L.latLngBounds(CAPAS.bounds).pad(0.08).contains([lat, lon]);

  window.Mapa = { base, macroloteEn, centroMacrolote, distancia, pinIcon, gpsIcon, ZONA_TXT, ZC, enZona };
})();
