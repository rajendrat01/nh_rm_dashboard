/* =====================================================================
   Network map: MapLibre base map (offline India map with official
   state/district boundaries, or online tiles) + deck.gl data layers
   ===================================================================== */
// Zoom limits measured over India (Nov 2026): Esri imagery has pictures to zoom 18, Esri street map to 17,
// OpenStreetMap to 19. CARTO tiles now need an API key, so they are no longer used.
const TILES = {
  streets: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'], attr: 'Esri, HERE, Garmin, © OpenStreetMap contributors', maxzoom: 17 },
  sat: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attr: 'Imagery © Esri, Maxar, Earthstar Geographics', maxzoom: 18 },
  osm: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attr: '© OpenStreetMap contributors', maxzoom: 19 },
};
const BASE_MAXZ = { india: 18, streets: 17, sat: 18, osm: 18 };   // the map stops here, so the base map never goes blank
const BASE_NOTES = {
  india: 'Built into the file: works offline. India, state and district boundaries as per LGD.',
  streets: 'Online road map with place names (zooms to street level). India boundaries drawn on top.',
  sat: 'Online satellite imagery. Zooms as far as pictures exist, close enough to see the carriageway.',
  osm: 'Online OpenStreetMap. India boundaries drawn on top.',
};
// major cities: name, lon, lat, rank (1 = shown at country zoom)
const CITIES = [
  ['New Delhi', 77.209, 28.614, 1], ['Mumbai', 72.878, 19.076, 1], ['Kolkata', 88.364, 22.573, 1], ['Chennai', 80.271, 13.083, 1], ['Bengaluru', 77.595, 12.972, 1],
  ['Hyderabad', 78.487, 17.385, 1], ['Ahmedabad', 72.571, 23.023, 1], ['Pune', 73.857, 18.520, 2], ['Jaipur', 75.787, 26.912, 1], ['Lucknow', 80.946, 26.847, 1],
  ['Patna', 85.138, 25.594, 1], ['Bhopal', 77.413, 23.260, 1], ['Bhubaneswar', 85.825, 20.296, 1], ['Raipur', 81.630, 21.251, 2], ['Ranchi', 85.310, 23.344, 2],
  ['Guwahati', 91.736, 26.145, 1], ['Thiruvananthapuram', 76.937, 8.524, 2], ['Chandigarh', 76.779, 30.733, 1], ['Shimla', 77.173, 31.105, 2], ['Dehradun', 78.032, 30.317, 2],
  ['Srinagar', 74.797, 34.084, 1], ['Jammu', 74.857, 32.727, 2], ['Leh', 77.578, 34.153, 2], ['Gandhinagar', 72.637, 23.216, 2], ['Panaji', 73.828, 15.491, 2],
  ['Vijayawada', 80.648, 16.506, 2], ['Visakhapatnam', 83.218, 17.687, 2], ['Madurai', 78.120, 9.925, 2], ['Coimbatore', 76.956, 11.017, 2], ['Kochi', 76.267, 9.931, 2],
  ['Mangaluru', 74.856, 12.914, 2], ['Nagpur', 79.088, 21.146, 1], ['Indore', 75.857, 22.720, 2], ['Jabalpur', 79.987, 23.181, 2], ['Varanasi', 82.974, 25.318, 2],
  ['Kanpur', 80.332, 26.449, 2], ['Agra', 78.008, 27.177, 2], ['Prayagraj', 81.846, 25.435, 2], ['Gorakhpur', 83.373, 26.760, 2], ['Jodhpur', 73.024, 26.238, 2],
  ['Udaipur', 73.712, 24.585, 2], ['Bikaner', 73.312, 28.022, 2], ['Surat', 72.831, 21.170, 2], ['Rajkot', 70.802, 22.303, 2], ['Nashik', 73.790, 19.998, 2],
  ['Aurangabad', 75.343, 19.876, 2], ['Solapur', 75.906, 17.659, 2], ['Hubballi', 75.124, 15.365, 2], ['Siliguri', 88.395, 26.727, 2], ['Shillong', 91.893, 25.578, 2],
  ['Imphal', 93.938, 24.817, 2], ['Agartala', 91.287, 23.831, 2], ['Itanagar', 93.616, 27.084, 2], ['Kohima', 94.108, 25.674, 2], ['Aizawl', 92.718, 23.727, 2],
  ['Gangtok', 88.612, 27.339, 2], ['Port Blair', 92.727, 11.623, 2], ['Puducherry', 79.808, 11.914, 2], ['Amritsar', 74.872, 31.634, 2], ['Ludhiana', 75.857, 30.901, 2],
  ['Gwalior', 78.182, 26.218, 2], ['Jhansi', 78.569, 25.448, 2], ['Sambalpur', 83.970, 21.466, 2], ['Dhanbad', 86.430, 23.795, 2], ['Gaya', 85.000, 24.796, 2],
  ['Kota', 75.864, 25.214, 2], ['Ajmer', 74.639, 26.450, 2], ['Bareilly', 79.432, 28.367, 2], ['Meerut', 77.706, 28.984, 2], ['Kurnool', 78.037, 15.828, 2],
  ['Tirupati', 79.419, 13.629, 2], ['Salem', 78.146, 11.664, 2], ['Tiruchirappalli', 78.705, 10.790, 2], ['Belagavi', 74.498, 15.850, 2], ['Kalaburagi', 76.832, 17.329, 2],
];
const LAYERS = { over: true, open: true, closed: false, crit: false, al_om: true, al_oth: false, al_ns: true };
const SET = { size: 1, op: .85, bounds: true, dist: true, labels: true, dlabels: true };
let MAP = null, OVL = null, BASE = 'india', MODE = 'pts', PTS = null, PATHS = null, CHORO = 'none', CMET = 'open', CVAL = null, HOVREG = -1, FOUND = null, ZOOM = 4.1;
const hex2rgb = h => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] };
const isDark = () => document.documentElement.dataset.theme !== 'light';

/* ------------------------- base map style ------------------------- */
function styleFor(k) {
  const dark = isDark(), raster = k !== 'india';
  const onImg = k === 'sat';
  const T = dark
    ? { sea: '#0a0f16', land: '#151d29', land2: '#18212e', st: 'rgba(175,195,225,.34)', di: 'rgba(175,195,225,.10)', ol: 'rgba(150,185,240,.7)' }
    : { sea: '#d9e3ec', land: '#fbfaf7', land2: '#f4f2ec', st: 'rgba(40,52,72,.34)', di: 'rgba(40,52,72,.10)', ol: 'rgba(30,58,110,.65)' };
  if (onImg) Object.assign(T, { st: 'rgba(255,255,255,.55)', di: 'rgba(255,255,255,.18)', ol: 'rgba(255,255,255,.85)' });
  const sources = {}, layers = [{ id: 'bg', type: 'background', paint: { 'background-color': T.sea } }];
  if (raster) {
    const t = TILES[k];
    sources.base = { type: 'raster', tiles: t.tiles, tileSize: 256, attribution: t.attr, maxzoom: t.maxzoom || 19 };
    layers.push({ id: 'base', type: 'raster', source: 'base' });
  }
  if (GEO) {
    sources.states = { type: 'geojson', data: GEO.states, attribution: 'Boundaries: LGD / Survey of India based' };
    sources.districts = { type: 'geojson', data: GEO.districts };
    sources.outline = { type: 'geojson', data: GEO.outline };
    if (!raster) {
      layers.push({ id: 'land', type: 'fill', source: 'states', paint: { 'fill-color': T.land } });
      layers.push({ id: 'land-shade', type: 'fill', source: 'states', filter: ['==', ['%', ['get', 'i'], 2], 1], paint: { 'fill-color': T.land2 } });
    }
    layers.push({ id: 'dist-line', type: 'line', source: 'districts', minzoom: 5.2, layout: { visibility: SET.dist ? 'visible' : 'none' }, paint: { 'line-color': T.di, 'line-width': ['interpolate', ['linear'], ['zoom'], 5.2, .4, 9, 1.2] } });
    layers.push({ id: 'state-line', type: 'line', source: 'states', layout: { visibility: SET.bounds ? 'visible' : 'none', 'line-join': 'round' }, paint: { 'line-color': T.st, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, .5, 8, 1.6] } });
    layers.push({ id: 'outline', type: 'line', source: 'outline', layout: { visibility: SET.bounds ? 'visible' : 'none', 'line-join': 'round' }, paint: { 'line-color': T.ol, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, .9, 8, 2.4] } });
  }
  return { version: 8, sources, layers };
}

/* ------------------------- data prep ------------------------- */
function buildPointData() {
  const cls = { over: [], open: [], closed: [] };
  for (let i = 0; i < N; i++) {
    if (!DM[i] || isNaN(DF.lat[i])) continue;
    if (DF.st[i] === 1) cls.closed.push(i); else if (DF.od[i]) cls.over.push(i); else cls.open.push(i);
  }
  const mk = arr => { const pos = new Float32Array(arr.length * 2); for (let k = 0; k < arr.length; k++) { pos[2 * k] = DF.lon[arr[k]]; pos[2 * k + 1] = DF.lat[arr[k]] } return { idx: Int32Array.from(arr), pos } };
  PTS = { over: mk(cls.over), open: mk(cls.open), closed: mk(cls.closed) };
  const crit = []; for (const i of cls.over.concat(cls.open)) if (DF.cr[i]) crit.push(i); PTS.crit = mk(crit);
  $('#lc-over').textContent = fmt(cls.over.length); $('#lc-open').textContent = fmt(cls.open.length); $('#lc-closed').textContent = fmt(cls.closed.length);
}
function buildPathData() {
  PATHS = { om: [], oth: [], ns: [] };
  if (!ALN) return;
  const scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC, xy = ALN.xy, off = ALN.off;
  const cnt = { om: new Set(), oth: new Set(), ns: new Set() };
  for (let k = 0; k + 1 < off.length; k++) {
    const p = ALN.own[k]; if (!PM[p]) continue;
    const u = PROJ.u[p];
    const cat = scopeArr[p] ? (BASE_UPC_DEF[u] ? 'om' : 'ns') : (A.upcDef[u] ? 'oth' : null);
    if (!cat) continue;
    PATHS[cat].push({ p, path: xy.subarray(2 * off[k], 2 * off[k + 1]) }); cnt[cat].add(u);
  }
  $('#lc-alom').textContent = fmt(cnt.om.size); $('#lc-aloth').textContent = fmt(cnt.oth.size); $('#lc-alns').textContent = fmt(cnt.ns.size);
}
// region aggregates for the choropleth
function buildRegionData() {
  CVAL = null; if (!GEO || !REG || CHORO === 'none') return;
  const isS = CHORO === 'state', key = isS ? REG.s : REG.d, NUL = isS ? 255 : 65535, n = (isS ? GEO.states : GEO.districts).features.length;
  const t = new Float64Array(n), o = new Float64Array(n), x = new Float64Array(n), c = new Float64Array(n);
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue; const r = key[i]; if (r === NUL) continue;
    t[r]++; if (DF.st[i] === 0) { o[r]++; if (DF.od[i]) x[r]++; if (DF.cr[i]) c[r]++ }
  }
  const v = new Float64Array(n);
  for (let r = 0; r < n; r++) v[r] = CMET === 'open' ? o[r] : CMET === 'over' ? x[r] : CMET === 'crit' ? c[r] : CMET === 'total' ? t[r] : (o[r] >= 20 ? x[r] / o[r] : NaN);
  const nz = [...v].filter(z => z > 0 && !isNaN(z)).sort((a, b) => a - b);
  const q = f => nz.length ? nz[Math.min(nz.length - 1, Math.floor(f * nz.length))] : 0;
  const br = CMET === 'share' ? [.5, .7, .85, .95] : [q(.2), q(.4), q(.6), q(.8)];
  CVAL = { isS, n, t, o, x, c, v, br };
}
const RAMP_N = () => ['--age1', '--age2', '--age3', '--age4', '--age5'].map(k => hex2rgb(css(k)));
const RAMP_S = () => ['--ji1', '--ji2', '--ji3', '--ji4', '--ji5'].map(k => hex2rgb(css(k)));
function regionColor(r) {
  const v = CVAL.v[r]; if (!(v > 0)) return [0, 0, 0, 0];
  const ramp = CMET === 'share' ? RAMP_S() : RAMP_N(); let k = 0; while (k < 4 && v > CVAL.br[k]) k++;
  return [...ramp[k], 200];
}

/* ------------------------- deck layers ------------------------- */
function deckLayers() {
  const D = window.deck, L = [], c = k => hex2rgb(css(k)), op = SET.op, sz = SET.size;
  const a = x => Math.round(x * op);
  // choropleth
  if (CVAL) {
    const fc = CVAL.isS ? GEO.states : GEO.districts, rampKey = CMET + CHORO + CVAL.br.join() + document.documentElement.dataset.theme;
    const RN = RAMP_N(), RS = RAMP_S();
    L.push(new D.GeoJsonLayer({ id: 'choro', data: fc, pickable: true, stroked: true, filled: true,
      getFillColor: f => { const v = CVAL.v[f.properties.i]; if (!(v > 0)) return [0, 0, 0, 0]; const R = CMET === 'share' ? RS : RN; let k = 0; while (k < 4 && v > CVAL.br[k]) k++; return [...R[k], a(215)] },
      getLineColor: f => f.properties.i === HOVREG ? [255, 255, 255, 255] : [0, 0, 0, 0], getLineWidth: f => f.properties.i === HOVREG ? 2 : 0, lineWidthUnits: 'pixels',
      updateTriggers: { getFillColor: [rampKey, op], getLineColor: HOVREG, getLineWidth: HOVREG } }));
  }
  const lw = w => ({ widthUnits: 'pixels', widthMinPixels: w, capRounded: true, jointRounded: true, positionFormat: 'XY', pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 140] });
  if (LAYERS.al_oth) L.push(new D.PathLayer({ id: 'al-oth', data: PATHS.oth, getPath: d => d.path, getColor: [...c('--s7'), a(170)], getWidth: 2, ...lw(1.5) }));
  if (LAYERS.al_om) L.push(new D.PathLayer({ id: 'al-om', data: PATHS.om, getPath: d => d.path, getColor: [...c('--s1'), a(150)], getWidth: 2.5, ...lw(1.5) }));
  if (LAYERS.al_ns) {
    L.push(new D.PathLayer({ id: 'al-ns-glow', data: PATHS.ns, getPath: d => d.path, getColor: [...c('--s3'), a(70)], getWidth: 10, ...lw(6), pickable: false }));
    L.push(new D.PathLayer({ id: 'al-ns', data: PATHS.ns, getPath: d => d.path, getColor: [...c('--s3'), a(255)], getWidth: 3.5, ...lw(2.5) }));
  }
  if (FOUND && FOUND.paths && FOUND.paths.length) {
    L.push(new D.PathLayer({ id: 'found-glow', data: FOUND.paths, getPath: d => d, getColor: [255, 255, 255, 90], getWidth: 14, widthUnits: 'pixels', capRounded: true, jointRounded: true, positionFormat: 'XY' }));
    L.push(new D.PathLayer({ id: 'found', data: FOUND.paths, getPath: d => d, getColor: [255, 255, 255, 255], getWidth: 3, widthUnits: 'pixels', capRounded: true, jointRounded: true, positionFormat: 'XY' }));
  }
  const sel = () => { const idx = []; if (LAYERS.over) idx.push(...PTS.over.idx); if (LAYERS.open) idx.push(...PTS.open.idx); if (LAYERS.closed) idx.push(...PTS.closed.idx); return idx };
  if (MODE === 'hex') {
    const ramp = ['--ji1', '--ji2', '--ji3', '--ji4', '--ji5'].map(c).concat([hex2rgb('#fde6d6')]);
    L.push(new D.HexagonLayer({ id: 'hex', data: sel(), getPosition: i => [DF.lon[i], DF.lat[i]], radius: Math.round(4000 * sz), coverage: .88, extruded: true, elevationScale: 60, opacity: op,
      colorRange: ramp, elevationRange: [0, 3000], pickable: true, upperPercentile: 99, material: { ambient: .64, diffuse: .6, shininess: 32 } }));
  } else if (MODE === 'heat') {
    const ramp = isDark() ? [[24, 79, 149], [57, 135, 229], [250, 178, 25], [238, 138, 92], [229, 72, 64], [255, 236, 210]] : [[134, 182, 239], [42, 120, 214], [237, 161, 0], [235, 104, 52], [208, 59, 59], [116, 46, 16]];
    L.push(new D.HeatmapLayer({ id: 'heat', data: sel(), getPosition: i => [DF.lon[i], DF.lat[i]], radiusPixels: Math.round(26 * sz), intensity: 1.4, threshold: .04, colorRange: ramp, opacity: op, aggregation: 'SUM' }));
  } else {
    const pl = (id, d, col, r, extra = {}) => new D.ScatterplotLayer({ id, data: { length: d.idx.length, attributes: { getPosition: { value: d.pos, size: 2 } } },
      getFillColor: col, radiusUnits: 'meters', getRadius: r * sz, radiusMinPixels: 1.4 * sz, radiusMaxPixels: 7 * sz, pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 220], stroked: false, ...extra });
    if (LAYERS.closed) L.push(pl('closed', PTS.closed, [...c('--good'), a(140)], 120));
    if (LAYERS.open) L.push(pl('open', PTS.open, [...c('--warn'), a(235)], 150));
    if (LAYERS.over) L.push(pl('over', PTS.over, [...c('--crit'), a(235)], 150));
    if (LAYERS.crit) L.push(pl('crit', PTS.crit, [0, 0, 0, 0], 300, { stroked: true, filled: false, getLineColor: isDark() ? [255, 255, 255, 230] : [20, 24, 30, 230], lineWidthMinPixels: 1.5, radiusMinPixels: 4 * sz, pickable: false }));
  }
  if (FOUND && FOUND.geom) L.push(new D.GeoJsonLayer({ id: 'found-reg', data: FOUND.geom, filled: false, stroked: true, getLineColor: isDark() ? [255, 255, 255, 230] : [20, 24, 30, 230], getLineWidth: 2.5, lineWidthUnits: 'pixels' }));
  if (FOUND && FOUND.pt) L.push(new D.ScatterplotLayer({ id: 'found-pt', data: [FOUND.pt], getPosition: d => d, getRadius: 14, radiusUnits: 'pixels', stroked: true, filled: false, getLineColor: [255, 255, 255, 255], lineWidthMinPixels: 2.5 }));
  // labels
  if (GEO && SET.labels) {
    const dark = isDark() && BASE !== 'sat' || BASE === 'sat';
    const ink = dark ? [235, 240, 248, 235] : [28, 34, 44, 235], halo = dark ? [8, 12, 18, 220] : [251, 250, 247, 230];
    const txt = { fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', fontSettings: { sdf: true, fontSize: 64, buffer: 8, radius: 16 }, outlineWidth: 4, outlineColor: halo, characterSet: 'auto', billboard: true, getTextAnchor: 'middle', getAlignmentBaseline: 'center' };
    if (BASE === 'india' || BASE === 'sat') {
      if (ZOOM < 7.2) L.push(new D.TextLayer({ id: 'lab-st', data: GEO.states.features.map((f, k) => ({ t: f.properties.n.toUpperCase(), p: GEO.slab[k] })), getText: d => d.t, getPosition: d => d.p, getSize: ZOOM < 4.6 ? 9 : 11, getColor: [...ink.slice(0, 3), 150], fontWeight: 600, ...txt }));
      const cs = CITIES.filter(x => x[3] === 1 || ZOOM >= 5.3);
      L.push(new D.ScatterplotLayer({ id: 'city-dot', data: cs, getPosition: d => [d[1], d[2]], getRadius: 2.6, radiusUnits: 'pixels', getFillColor: ink, stroked: true, getLineColor: halo, lineWidthMinPixels: 1.2 }));
      L.push(new D.TextLayer({ id: 'lab-city', data: cs, getText: d => d[0], getPosition: d => [d[1], d[2]], getSize: 12, getColor: ink, fontWeight: 600, ...txt, getTextAnchor: 'start', getPixelOffset: [6, 0] }));
    }
    if (SET.dlabels && (ZOOM >= 6.3 || CHORO === 'district' && ZOOM >= 5.6)) L.push(new D.TextLayer({ id: 'lab-di', data: GEO.districts.features.map((f, k) => ({ t: f.properties.n, p: GEO.dlab[k] })), getText: d => d.t, getPosition: d => d.p, getSize: 11, getColor: [...ink.slice(0, 3), 215], fontWeight: 600, ...txt }));
  }
  return L;
}
function redraw() { if (OVL) OVL.setProps({ layers: deckLayers() }) }

/* ------------------------- picking / tooltips ------------------------- */
function pickInfo(info) {
  if (!info || !info.layer) return null;
  const id = info.layer.id;
  if (id === 'hex' && info.object) return { html: `<div class="tt">${fmt(info.object.points.length)} defects in this hexagon</div><div style="color:var(--muted)">~${Math.round(4 * SET.size)} km radius · zoom in for points</div>` };
  if (id.startsWith('al-') && info.object) { const p = info.object.p; return { proj: p, html: projTip(p) } }
  if (['closed', 'open', 'over'].includes(id) && info.index >= 0) { const i = PTS[id].idx[info.index]; return { def: i, html: defTip(i) } }
  if (id === 'choro' && info.object) { const r = info.object.properties.i; return { reg: r, html: regTip(info.object.properties) } }
  return null;
}
function regTip(pr) {
  const r = pr.i, C = CVAL;
  return `<div class="tt">${esc(pr.n)}${pr.s ? `<span style="color:var(--muted);font-weight:400"> · ${esc(pr.s)}</span>` : ''}</div>${row('Open defects', fmt(C.o[r]))}${row('Open &amp; past due', fmt(C.x[r]) + (C.o[r] ? ' · ' + pc(C.x[r] / C.o[r]) : ''))}${row('Critical open', fmt(C.c[r]))}${row('All defects raised', fmt(C.t[r]))}<div style="color:var(--muted);margin-top:4px">Click to zoom in</div>`;
}
function projTip(p) {
  const u = PROJ.u[p], ucc = A.ucc;
  const scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC;
  const tag = scopeArr[p] ? (BASE_UPC_DEF[u] ? '<span class="badge om">O&amp;M</span>' : '<span class="badge ns">Defects not started</span>') : '<span class="badge oth">Other maintenance</span>';
  return `<div class="tt">${esc(PROJ.upc[p])} ${tag}</div><div style="margin-bottom:4px;color:var(--ink-2)">${esc(PROJ.name[p])}</div>${row('UCC', esc(PROJ.ucc[p]))}${row('RO · PIU', esc(PROJ.roName(p).replace('RO-', '')) + ' · ' + esc(PROJ.piuName(p)))}${row('Defects (this contract)', fmt(ucc.t[p]))}${row('Open · past due', fmt(ucc.o[p]) + ' · ' + fmt(ucc.od[p]))}`;
}
function defTip(i) {
  const p = DF.p[i], u = defImg(i);
  return `${u ? `<img src="${esc(u)}" loading="lazy" onerror="this.remove()">` : ''}<div class="tt">${esc(DF.code[i])}</div>${row('Type', esc(M.dicts.t1[DF.t1[i]] || '–'))}${row('Status', DF.st[i] ? 'Closed' : DF.od[i] ? 'Open · past due' : 'Open')}${row('Raised', dstr(DF.rd[i]))}${row(DF.st[i] ? 'Closed' : 'Due', DF.st[i] ? dstr(DF.cd[i]) : dstr(DF.dd[i]) + ' · ' + dueText(i))}${row('Source', esc(M.dicts.so[DF.so[i]] || '–'))}${p !== 65535 ? row('Project', esc(PROJ.upc[p])) : ''}${REG && REG.d[i] !== 65535 ? row('District', esc(GEO.districts.features[REG.d[i]].properties.n)) : ''}<div style="color:var(--muted);margin-top:4px">Click for full record</div>`;
}
function showProjCard(p) {
  const u = PROJ.u[p], el = $('#mcard');
  el.innerHTML = `<button class="x" aria-label="Close">×</button>${projTip(p).replace('class="tt"', 'class="tt" style="font-weight:700;font-size:14px;padding-right:24px"')}
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn pri" id="mcFilter">Filter to this project</button><button class="btn" id="mcList">List its defects</button><button class="btn" id="mcZoom">Zoom to it</button></div>`;
  el.classList.add('on');
  el.querySelector('.x').onclick = () => el.classList.remove('on');
  el.querySelector('#mcFilter').onclick = () => { F.upc.clear(); F.upc.add(u); refresh(); el.classList.remove('on') };
  el.querySelector('#mcList').onclick = () => { F.upc.clear(); F.upc.add(u); refresh(); showPage('defects') };
  el.querySelector('#mcZoom').onclick = () => goProjects(new Set([u]), PROJ.upc[p]);
}

/* ------------------------- stats panel ------------------------- */
function mapStats() {
  let vis = '';
  if (MAP && PTS) {
    const b = MAP.getBounds(), w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth();
    const cnt = d => { let k = 0; const P = d.pos; for (let j = 0; j < P.length; j += 2) { const x = P[j], y = P[j + 1]; if (x >= w && x <= e && y >= s && y <= n) k++ } return k };
    const o = cnt(PTS.over), wi = cnt(PTS.open), whole = w <= 68.5 && e >= 97 && s <= 7 && n >= 36.5;
    vis = `<h5 style="margin-top:12px">${whole ? 'On screen: all of India' : 'On screen now'}</h5>${row('Open · past due', fmt(o))}${row('Open · within time', fmt(wi))}${LAYERS.closed ? row('Closed', fmt(cnt(PTS.closed))) : ''}`;
  }
  let leg = '';
  if (CVAL) {
    const R = (CMET === 'share' ? RAMP_S() : RAMP_N()).map(c => `rgb(${c.join(',')})`), lab = $('#choroMetric').selectedOptions[0].textContent;
    const f = v => CMET === 'share' ? Math.round(v * 100) + '%' : fmt(Math.round(v));
    leg = `<div class="mleg2"><div style="font-size:12px;font-weight:600">${esc(lab)} · by ${CHORO}</div><div class="bar">${R.map(c => `<i style="background:${c}"></i>`).join('')}</div><div class="ticks"><span>low</span>${CVAL.br.map(b => `<span>${f(b)}</span>`).join('')}<span>high</span></div>${CMET === 'share' ? '<div class="mnote">Regions with fewer than 20 open defects are left blank.</div>' : '<div class="mnote">Each colour step holds about a fifth of the regions.</div>'}</div>`;
  }
  $('#mstats').innerHTML = `<h5>In the current selection</h5><div class="big num">${fmt(A.total)}</div><div style="color:var(--ink-2);font-size:12px;margin-bottom:8px">defects · ${fmt(A.nProj)} projects</div>
    ${row('Open', fmt(A.open))}${row('Past due', fmt(A.over))}${row('Defects not started', fmt(A.nNotStarted) + ' projects')}${vis}${leg}
    <div style="color:var(--muted);font-size:11px;margin-top:8px">Hover a point, road or region · click to open.</div>`;
}

/* ------------------------- navigation ------------------------- */
function fitTo(bb, maxZoom = 13) { if (!MAP || !bb || !isFinite(bb[0])) return; const pad = innerWidth < 820 ? 30 : { top: 70, bottom: 40, left: 310, right: 290 }; MAP.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: pad, maxZoom, duration: 1100 }) }
const bbAdd = (bb, x, y) => { if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y };
function bbGeom(g) { const bb = [180, 90, -180, -90]; const walk = a => typeof a[0] === 'number' ? bbAdd(bb, a[0], a[1]) : a.forEach(walk); walk(g.coordinates); return bb }
function fitSelection() {
  const bb = [180, 90, -180, -90]; let k = 0;
  for (const key of ['over', 'open', 'closed']) { if (!LAYERS[key] && key === 'closed') continue; const P = PTS[key].pos; for (let j = 0; j < P.length; j += 2) { bbAdd(bb, P[j], P[j + 1]); k++ } }
  for (const key of ['om', 'ns', 'oth']) for (const d of PATHS[key]) for (let j = 0; j < d.path.length; j += 2) { bbAdd(bb, d.path[j], d.path[j + 1]); k++ }
  if (k) fitTo(bb, 12); else toast('Nothing to zoom to in the current selection');
}
function goProjects(U, label) {
  const paths = [], bb = [180, 90, -180, -90];
  if (ALN) for (let k = 0; k + 1 < ALN.off.length; k++) { const p = ALN.own[k]; if (!U.has(PROJ.u[p])) continue; const path = ALN.xy.subarray(2 * ALN.off[k], 2 * ALN.off[k + 1]); paths.push(path); for (let j = 0; j < path.length; j += 2) bbAdd(bb, path[j], path[j + 1]) }
  if (!paths.length) for (let i = 0; i < N; i++) { const p = DF.p[i]; if (p !== 65535 && U.has(PROJ.u[p]) && !isNaN(DF.lat[i])) bbAdd(bb, DF.lon[i], DF.lat[i]) }
  if (bb[0] > bb[2]) { toast(`${label}: no location data`); return }
  FOUND = { paths }; redraw(); fitTo(bb, 12); toast(`Showing ${label}`);
}
function mapSearch(q) {
  q = q.trim(); if (!q) { FOUND = null; redraw(); return }
  const Q = q.toUpperCase();
  for (let i = 0; i < N; i++) if (DF.code[i].toUpperCase() === Q) {
    if (isNaN(DF.lat[i])) { openDefect(i); toast('This defect has no coordinates'); return }
    FOUND = { pt: [DF.lon[i], DF.lat[i]] }; redraw(); MAP.flyTo({ center: FOUND.pt, zoom: 14, duration: 1400 }); openDefect(i); return;
  }
  const U = new Set(); let lab = q;
  for (let p = 0; p < PROJ.n; p++) { const a = PROJ.upc[p].toUpperCase(), b = PROJ.ucc[p].toUpperCase(); if (a === Q || b === Q) { U.add(PROJ.u[p]); lab = PROJ.upc[p] } }
  if (!U.size && Q.length >= 4) for (let p = 0; p < PROJ.n; p++) if (PROJ.upc[p].toUpperCase().includes(Q) || PROJ.ucc[p].toUpperCase().includes(Q)) U.add(PROJ.u[p]);
  if (U.size) { goProjects(U, U.size === 1 ? lab : `${U.size} matching projects`); return }
  if (GEO) for (const [fc, kind] of [[GEO.districts, 'district'], [GEO.states, 'state']]) {
    const f = fc.features.find(f => f.properties.n.toUpperCase() === Q) || fc.features.find(f => f.properties.n.toUpperCase().startsWith(Q));
    if (f) { FOUND = { geom: f }; redraw(); fitTo(bbGeom(f.geometry), 10); toast(`${f.properties.n}${f.properties.s ? ', ' + f.properties.s : ''} (${kind})`); return }
  }
  toast('No defect, project, district or state matches “' + q + '”');
}

/* ------------------------- lifecycle ------------------------- */
function renderMap() {
  buildPointData(); buildPathData(); buildRegionData();
  if (!window.maplibregl || !window.deck) { $('#mapfb').textContent = 'Map libraries could not load.'; mapStats(); return }
  if (!MAP) initMap(); else redraw();
  mapStats();
}
function setBase(k) {
  BASE = k; $$('#baseSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === k)); $('#baseNote').textContent = BASE_NOTES[k];
  $('#mapfb').textContent = ''; if (MAP) { MAP.setMaxZoom(BASE_MAXZ[k] || 18); MAP.setStyle(styleFor(k)); redraw() }
}
function initMap() {
  $('#baseNote').textContent = BASE_NOTES[BASE];
  try {
    MAP = new maplibregl.Map({ container: 'mapgl', style: styleFor(BASE), center: [82.8, 22.6], zoom: 4.1, minZoom: 3, maxZoom: BASE_MAXZ[BASE] || 18, attributionControl: { compact: true }, dragRotate: true, maxBounds: [[50, -5], [115, 45]] });
  } catch (e) { $('#mapfb').textContent = 'This browser could not start the map (WebGL unavailable).'; return }
  MAP.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  MAP.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  OVL = new deck.MapboxOverlay({ interleaved: false, layers: deckLayers(),
    onHover: info => {
      const r = pickInfo(info), rg = r && r.reg != null ? r.reg : -1;
      if (rg !== HOVREG) { HOVREG = rg; redraw() }
      if (r) { const box = $('#mapgl').getBoundingClientRect(); showTip({ clientX: info.x + box.left, clientY: info.y + box.top }, r.html) } else hideTip();
      MAP.getCanvas().style.cursor = r ? 'pointer' : '';
    },
    onClick: info => { const r = pickInfo(info); hideTip(); if (!r) return; if (r.def != null) openDefect(r.def); else if (r.proj != null) showProjCard(r.proj); else if (r.reg != null) fitTo(bbGeom(info.object.geometry), 10) } });
  MAP.addControl(OVL);
  MAP.on('error', e => { if (BASE !== 'india') $('#mapfb').textContent = 'Some online map tiles could not load. Switch to “India” to work offline; data layers still work.' });
  let zt; MAP.on('zoom', () => { const z = MAP.getZoom(), band = q => q < 4.6 ? 0 : q < 5.3 ? 1 : q < 5.6 ? 2 : q < 6.3 ? 3 : q < 7.2 ? 4 : 5; if (band(z) !== band(ZOOM)) { ZOOM = z; redraw() } else ZOOM = z });
  MAP.on('moveend', () => { clearTimeout(zt); zt = setTimeout(mapStats, 60) });
  $$('#baseSeg button').forEach(b => b.onclick = () => setBase(b.dataset.v));
  $$('#choroSeg button').forEach(b => b.onclick = () => { CHORO = b.dataset.v; $$('#choroSeg button').forEach(x => x.classList.toggle('on', x === b)); buildRegionData(); redraw(); mapStats() });
  $('#choroMetric').onchange = e => { CMET = e.target.value; if (CHORO === 'none') { CHORO = 'state'; $$('#choroSeg button').forEach(x => x.classList.toggle('on', x.dataset.v === 'state')) } buildRegionData(); redraw(); mapStats() };
  $$('.mlayers input[data-l]').forEach(inp => { inp.checked = LAYERS[inp.dataset.l]; inp.onchange = () => { LAYERS[inp.dataset.l] = inp.checked; redraw(); mapStats() } });
  $$('.mlayers input[data-s]').forEach(inp => { inp.checked = SET[inp.dataset.s]; inp.onchange = () => {
    SET[inp.dataset.s] = inp.checked;
    if (inp.dataset.s === 'bounds') ['state-line', 'outline'].forEach(id => MAP.getLayer(id) && MAP.setLayoutProperty(id, 'visibility', inp.checked ? 'visible' : 'none'));
    if (inp.dataset.s === 'dist' && MAP.getLayer('dist-line')) MAP.setLayoutProperty('dist-line', 'visibility', inp.checked ? 'visible' : 'none');
    redraw() } });
  $('#setSize').oninput = e => { SET.size = +e.target.value; redraw() };
  $('#setOp').oninput = e => { SET.op = +e.target.value; redraw() };
  $$('#modeSeg button').forEach(b => b.onclick = () => { MODE = b.dataset.v; $$('#modeSeg button').forEach(x => x.classList.toggle('on', x === b)); redraw(); MAP.easeTo({ pitch: MODE === 'hex' ? 50 : 0, bearing: MODE === 'hex' ? -12 : 0, duration: 900 }) });
  $('#msearch').onkeydown = e => { if (e.key === 'Enter') mapSearch(e.target.value); if (e.key === 'Escape') { e.target.value = ''; mapSearch('') } };
  $('#mFit').onclick = fitSelection;
  $('#mHome').onclick = () => { FOUND = null; redraw(); MAP.easeTo({ pitch: MODE === 'hex' ? 50 : 0, bearing: 0, duration: 300 }); MAP.fitBounds([[68.1, 6.7], [97.4, 37.1]], { padding: innerWidth < 820 ? 20 : { top: 60, bottom: 20, left: 300, right: 270 }, duration: 1100 }) };
  $('#mFull').onclick = () => { const w = $('#mapwrap'); if (document.fullscreenElement) document.exitFullscreen(); else if (w.requestFullscreen) w.requestFullscreen() };
  document.addEventListener('fullscreenchange', () => setTimeout(() => MAP.resize(), 60));
  MAP.once('load', () => { MAP.fitBounds([[68.1, 6.7], [97.4, 37.1]], { padding: innerWidth < 820 ? 20 : { top: 60, bottom: 20, left: 300, right: 270 }, duration: 0 }); ZOOM = MAP.getZoom(); redraw(); mapStats() });
}
window.MAPAPI = {
  resize() { if (MAP) setTimeout(() => { MAP.resize(); mapStats() }, 30) },
  theme() { if (!MAP) return; MAP.setStyle(styleFor(BASE)); redraw(); mapStats() },
  // zoom to what the current filters select (used by "Show me" from the Ask page): now, and again after the
  // first load, which otherwise resets the view to India; map tiles need not finish loading
  fit() { if (!MAP) return; setTimeout(fitSelection, 60); if (!MAP.loaded()) MAP.once('load', () => setTimeout(fitSelection, 60)) },
};
registerPage('map', renderMap);
