/* =====================================================================
   Pulse (overview) page
   ===================================================================== */
const HATCH = `repeating-linear-gradient(45deg, transparent 0 4px, color-mix(in srgb,var(--page) 72%,transparent) 4px 6px)`;
function scopeWord() { return F.scope === 'om' ? 'O&amp;M' : F.scope === 'oth' ? 'other maintenance' : '' }

const ICONS = {
  layers: '<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/><path d="m3 17.5 9 4.5 9-4.5" opacity=".55"/>',
  road: '<path d="M8 3 4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/>',
  clip: '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5V3h6v1.5"/><path d="M9 10h6M9 14h6M9 18h3"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z"/><path d="M12 8.5v4.5"/><circle cx="12" cy="15.8" r=".6" fill="currentColor"/>',
};
const svgI = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
// smooth path through points (Catmull-Rom → Bézier)
function smoothPath(P) {
  if (P.length < 2) return '';
  let d = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)], t = .18;
    d += ` C${(p1[0] + (p2[0] - p0[0]) * t).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) * t).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) * t).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) * t).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
let WID = 0;
function wave(v, col) {
  const W = 200, H = 46, n = v.length; if (!n) return '';
  let lo = Math.min(...v), hi = Math.max(...v); if (hi === lo) { hi = lo + 1 }
  const P = [...v].map((x, i) => [i / (n - 1) * W, 8 + (H - 12) * (1 - (x - lo) / (hi - lo))]);
  const id = 'wg' + (WID++), d = smoothPath(P);
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(${col})" stop-opacity=".75"/><stop offset="1" stop-color="var(${col})" stop-opacity="0"/></linearGradient></defs><path d="${d} L${W},${H} L0,${H} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="var(${col})" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}
function laneOrnament(col) { return `<svg viewBox="0 0 200 46" preserveAspectRatio="none"><defs><linearGradient id="lo1" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(${col})" stop-opacity="0"/><stop offset="1" stop-color="var(${col})" stop-opacity=".9"/></linearGradient></defs><path d="M0 46 C70 40 130 26 200 8 L200 46Z" fill="url(#lo1)" opacity=".7"/><path d="M20 44 C90 36 140 24 196 12" stroke="#fff" stroke-width="1.6" stroke-dasharray="7 7" fill="none" opacity=".9"/></svg>` }
// 12-month series for the KPI cards
function pulseSeries() {
  const m1 = monIx(TODAY), m0 = m1 - 11, raised = new Float64Array(12), crit = new Float64Array(12), ps = Array.from({ length: 12 }, () => new Set());
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue; const m = monIx(DF.rd[i]) - m0; if (m < 0 || m > 11) continue;
    raised[m]++; if (DF.cr[i]) crit[m]++; const p = DF.p[i]; if (p !== 65535) ps[m].add(PROJ.u[p]);
  }
  computeMonthly(); const D = MONDATA, last = (arr) => Array.from({ length: 12 }, (_, k) => { const j = D.n - 12 + k; return j >= 0 ? arr[j] : 0 });
  return { m0, raised, crit, proj: ps.map(s => s.size), open: last(D.open), over: last(D.over) };
}

function renderPulse() {
  const a = A;
  const head = $('#ov-head'), lede = $('#ov-lede');
  if (!a.total) { head.innerHTML = 'No defects match the current filters.'; lede.innerHTML = ''; }
  else if (a.open) {
    head.innerHTML = `<em class="num">${fmt(a.over)}</em> defects are past their due date.`;
    lede.innerHTML = `That is <b>${pc(a.over / a.open)}</b> of the <b>${fmt(a.open)}</b> open defects across <b>${fmt(a.nWithDef)}</b> ${scopeWord()} projects. Half of all closed defects took more than <b>${a.medClose ?? '–'} days</b> to close.`;
  } else { head.innerHTML = `All <em class="num" style="color:var(--good)">${fmt(a.total)}</em> defects in this selection are closed.`; lede.innerHTML = `Half of them took more than <b>${a.medClose ?? '–'} days</b> to close.` }
  $('#ov-eyebrow').textContent = F.scope === 'om' ? 'O&M network status right now' : F.scope === 'oth' ? 'Other maintenance works · status right now' : 'All projects · status right now';
  const S = pulseSeries(), ml = k => monLabel(S.m0 + k);
  const projSub = F.scope === 'oth' ? 'projects with defects' : `${fmt(a.nWithDef)} reporting · ${fmt(a.nNotStarted)} not started`;
  const tiles = [
    { l: F.scope === 'oth' ? 'Projects' : 'Projects in view', v: fmt(a.nProj), s: projSub, ic: 'layers', c: 'blue', w: S.proj, wl: 'Projects with a defect raised', go: () => showPage('projects') },
    { l: 'Length under O&amp;M', v: a.lenKm ? fmt(Math.round(a.lenKm)) + ' km' : '–', s: 'Total O&amp;M contract length', ic: 'road', c: 'green', orn: true },
    { l: 'Defects raised', v: fmt(a.total), s: `${fmt(a.closed)} closed · ${pc(a.closed / a.total)}`, ic: 'clip', c: 'blue', w: S.raised, wl: 'Defects raised', go: () => { F.status = null; refresh(); showPage('defects') } },
    { l: 'Open', v: fmt(a.open), s: 'Not yet closed', ic: 'folder', c: 'amber', w: S.open, wl: 'Open at month end', go: () => { F.status = 'open'; refresh() } },
    { l: 'Open &amp; past due', v: fmt(a.over), s: pc(a.over / a.open) + ' of open', ic: 'alert', c: 'red', w: S.over, wl: 'Past due at month end', go: () => { F.status = 'over'; refresh() } },
    { l: 'Critical &amp; open', v: fmt(a.critOpen), s: 'Flagged critical at capture', ic: 'shield', c: 'violet', w: S.crit, wl: 'Critical defects raised', go: () => { F.crit = true; F.status = 'open'; refresh() } },
  ];
  const icCol = { blue: '#2b6fd6', green: '#1f9d55', amber: '#d98a06', red: '#d7262e', violet: '#7a55d6' };
  // month-on-month change: stocks compare today with last month end; flows compare the last two full months
  const delta = t => {
    if (!t.w) return null; const stock = t.kind === 'stock', a1 = stock ? t.w[11] : t.w[10], a0 = stock ? t.w[10] : t.w[9];
    if (!a0) return null; const d = (a1 - a0) / a0, up = d > 0.0005, dn = d < -0.0005;
    const cls = !up && !dn ? 'flat' : t.good === 'down' ? (up ? 'bad' : 'good') : 'neu';
    return `<span class="dchip ${cls}">${up ? '▲' : dn ? '▼' : '■'} ${Math.abs(d * 100).toFixed(Math.abs(d) < .1 ? 1 : 0)}%</span><span class="dlab">${stock ? 'vs ' + monLabel(S.m0 + 10) + ' end' : monLabel(S.m0 + 10) + ' vs ' + monLabel(S.m0 + 9)}</span>`;
  };
  tiles.forEach(t => { t.kind = ['Open', 'Open &amp; past due'].includes(t.l) ? 'stock' : 'flow'; t.good = t.ic === 'layers' ? 'neutral' : 'down' });
  const spark = (v, col) => { const W = 120, H = 36, n = v.length; let lo = Math.min(...v), hi = Math.max(...v); if (hi === lo) hi = lo + 1;
    const P = [...v].map((x, i) => [2 + i / (n - 1) * (W - 6), 4 + (H - 8) * (1 - (x - lo) / (hi - lo))]), d = smoothPath(P), id = 'sp' + (WID++), e = P[n - 1];
    return `<svg viewBox="0 0 ${W} ${H}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${e[0]},${H} L2,${H} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/><circle cx="${e[0]}" cy="${e[1]}" r="3" fill="${col}" stroke="var(--surface)" stroke-width="1.5"/></svg>` };
  $('#ov-tiles').innerHTML = tiles.map((t, i) => `<div class="tile kt ${t.go ? 'click' : ''}" data-i="${i}" style="--kc:${icCol[t.c]}">
      <div class="kt-top"><div class="l">${t.l}</div><div class="ic" style="background:var(--i-${t.c});color:${icCol[t.c]}">${svgI(t.ic)}</div></div>
      <div class="v num">${t.v}</div><div class="s">${t.s}</div>
      <div class="kt-foot"><div class="kt-d">${t.orn ? `<span class="dlab">${a.nProj ? '≈ ' + fmt(Math.round(a.lenKm / Math.max(1, a.nProj))) + ' km per project' : ''}</span>` : (delta(t) || '<span class="dlab">12-month trend</span>')}</div><div class="wave sm" data-i="${i}">${t.orn ? '<svg viewBox="0 0 120 36"><path d="M4 32 C40 30 80 18 116 6" stroke="' + icCol[t.c] + '" stroke-width="1.8" fill="none" stroke-dasharray="6 5" stroke-linecap="round" opacity=".7"/></svg>' : spark(t.w, icCol[t.c])}</div></div></div>`).join('');
  $$('#ov-tiles .tile.click').forEach(el => el.onclick = () => tiles[+el.dataset.i].go());
  $$('#ov-tiles .wave').forEach(el => { const t = tiles[+el.dataset.i]; if (!t.w) return; hoverable(el, e => {
    const r = el.getBoundingClientRect(), k = Math.max(0, Math.min(11, Math.round((e.clientX - r.left) / r.width * 11)));
    return `<div class="tt">${t.wl} · ${monLabel(S.m0 + k, 1)}</div>${row('Value', fmt(t.w[k]))}<div style="color:var(--muted);margin-top:4px">Last 12 months${k === 11 ? ' · this month so far' : ''}</div>` }) });
  updateBell(); initSlides(); drawBand(); drawGlance(S); drawGlow(); drawFlow(); drawROPulse(); drawTrend(); drawBars();
}

/* ------------------------- calendar photographs ------------------------- */
let PHOTOS = null, SLIDE = 0, SLIDE_T = 0, SLIDE_PLAY = true;
function initSlides() {
  if (PHOTOS) return;
  try { PHOTOS = JSON.parse($('#d-photos').textContent) } catch (e) { PHOTOS = [] }
  if (!Array.isArray(PHOTOS) || !PHOTOS.length) { PHOTOS = []; return }
  const box = $('#slides'); box.innerHTML = PHOTOS.map((u, i) => `<div class="sl" data-i="${i}"></div>`).join('');
  const load = i => { const el = box.children[i]; if (el && !el.style.backgroundImage) el.style.backgroundImage = `url("${PHOTOS[i]}")` };
  $('#slideDots').innerHTML = PHOTOS.map((_, i) => `<i data-i="${i}" title="Photograph ${i + 1}"></i>`).join('');
  const show = i => {
    SLIDE = (i + PHOTOS.length) % PHOTOS.length; load(SLIDE); load((SLIDE + 1) % PHOTOS.length);
    [...box.children].forEach((el, k) => { if (k === SLIDE) { el.classList.remove('on'); void el.offsetWidth; el.classList.add('on') } else el.classList.remove('on') });
    $$('#slideDots i').forEach((d, k) => d.classList.toggle('on', k === SLIDE));
  };
  const tick = () => { clearTimeout(SLIDE_T); if (SLIDE_PLAY) SLIDE_T = setTimeout(() => { if (CUR === 'overview' && !document.hidden) show(SLIDE + 1); tick() }, 8000) };
  $$('#slideDots i').forEach(d => d.onclick = () => { show(+d.dataset.i); tick() });
  const pb = $('#slidePlay'), icons = { pause: pb.innerHTML, play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>' };
  pb.onclick = () => { SLIDE_PLAY = !SLIDE_PLAY; pb.innerHTML = SLIDE_PLAY ? icons.pause : icons.play; pb.title = SLIDE_PLAY ? 'Pause the photo slideshow' : 'Play the photo slideshow'; tick() };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { SLIDE_PLAY = false; pb.innerHTML = icons.play }
  show(0); tick();
  // band uses another calendar photograph
  const bi = Math.min(PHOTOS.length - 1, 1); $('#band').style.backgroundImage = `url("${PHOTOS[bi]}")`;
}
function drawBand() {
  const nRO = A.ro.filter(r => r.proj > 0).length, nPIU = new Set(); for (let i = 0; i < PROJ.n; i++) if (PM[i]) nPIU.add(PROJ.piu_name.c[i]);
  $('#bandStats').innerHTML = [[A.lenKm ? fmt(Math.round(A.lenKm)) + ' km' : '–', 'under O&amp;M'], [fmt(A.nProj), 'projects'], [fmt(nRO), 'regional offices'], [fmt(nPIU.size), 'PIUs'], [pc(A.closed / Math.max(1, A.total)), 'of defects closed']].map(x => `<div><b class="num">${x[0]}</b><span>${x[1]}</span></div>`).join('');
}

/* ------------------------- at-a-glance row ------------------------- */
function donutSVG(slices, center, sub, inside) {
  const R = 78, r = 50, cx = 85, cy = 85, tot = slices.reduce((s, x) => s + x.v, 0) || 1;
  let a0 = -Math.PI / 2, s = `<svg viewBox="0 0 170 170">`;
  slices.forEach((x, k) => {
    const a1 = a0 + x.v / tot * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0, gap = slices.length > 1 ? .012 : 0;
    const b0 = a0 + gap, b1 = Math.max(b0, a1 - gap);
    const p = (ang, rad) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
    const [x0, y0] = p(b0, R), [x1, y1] = p(b1, R), [x2, y2] = p(b1, r), [x3, y3] = p(b0, r);
    if (x.v > 0) s += x.v >= tot ? `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="var(${x.c})" stroke-width="${R - r}" data-k="${k}"/>` : `<path data-k="${k}" d="M${x0},${y0} A${R},${R} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${large} 0 ${x3},${y3} Z" fill="var(${x.c})" style="cursor:pointer"/>`;
    if (inside && x.v / tot >= .06) { const [lx, ly] = p((a0 + a1) / 2, (R + r) / 2); s += `<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11.5" font-weight="600" fill="${x.ink || '#fff'}" pointer-events="none">${Math.round(x.v / tot * 100)}%</text>` }
    a0 = a1;
  });
  return s + `<text x="${cx}" y="${cy + 2}" text-anchor="middle" style="font-family:var(--serif)" font-size="21" font-weight="700" fill="var(--navy)">${center}</text><text x="${cx}" y="${cy + 20}" text-anchor="middle" font-size="11" fill="var(--ink-2)">${sub}</text></svg>`;
}
function donutCard(el, title, subt, slices, center, csub, inside) {
  const tot = slices.reduce((s, x) => s + x.v, 0);
  el.innerHTML = `<div class="ct">${title}</div><div class="cs">${subt}</div><div class="donut">${donutSVG(slices, center, csub, inside)}<div class="dleg">${slices.map((x, k) => `<div data-k="${k}"><span class="dot" style="background:var(${x.c})"></span><div><b>${x.label}</b><span>${fmt(x.v)} (${tot ? Math.round(x.v / tot * 100) : 0}%)</span></div></div>`).join('')}</div></div>`;
  el.querySelectorAll('[data-k]').forEach(n => { const x = slices[+n.dataset.k]; hoverable(n, () => `<div class="tt">${x.label}</div>${row('Defects', fmt(x.v))}${row('Share', pc(x.v / (tot || 1)))}${x.go ? '<div style="color:var(--muted);margin-top:4px">Click to filter</div>' : ''}`); if (x.go) { n.style.cursor = 'pointer'; n.addEventListener('click', () => { hideTip(); x.go() }) } });
}
function drawGlance(S) {
  const a = A;
  donutCard($('#gl-split'), 'Defect status split', 'Every defect in the current selection', [
    { label: 'Closed', v: a.closed, c: '--good', go: () => { F.status = F.status === 'closed' ? null : 'closed'; refresh() } },
    { label: 'Open', v: a.open, c: '--crit', go: () => { F.status = F.status === 'open' ? null : 'open'; refresh() } }], fmt(a.total), 'Total defects', true);
  donutCard($('#gl-wait'), 'Where open defects wait', 'ATR stage of every open defect', [
    { label: 'ATR not submitted', v: a.bk[1], c: '--plum1', go: () => toggleIn(F.bk, 1) },
    { label: 'Pending AE/IE verification', v: a.bk[2], c: '--plum2', go: () => toggleIn(F.bk, 2) },
    { label: 'ATR rejected', v: a.bk[3], c: '--plum3', ink: 'var(--plum1)', go: () => toggleIn(F.bk, 3) }], fmt(a.open), 'Open defects', true);
  // backlog curve
  const el = $('#gl-backlog'), v = S.open, n = v.length, W = 560, H = 190, l = 46, r = 14, t = 14, b = 26;
  const hi = Math.max(1, ...v) * 1.1, X = i => l + i * (W - l - r) / (n - 1), Y = x => t + (H - t - b) * (1 - x / hi);
  const P = [...v].map((x, i) => [X(i), Y(x)]), d = smoothPath(P), kf = x => x >= 1e5 ? (x / 1e5).toFixed(1) + 'L' : x >= 1000 ? Math.round(x / 1000) + 'k' : Math.round(x);
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block"><defs><linearGradient id="blg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--plum2)" stop-opacity=".55"/><stop offset="1" stop-color="var(--plum2)" stop-opacity="0"/></linearGradient></defs>`;
  for (let k = 0; k <= 3; k++) { const y = Y(hi * k / 3); s += `<line x1="${l}" x2="${W - r}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${l - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${kf(hi * k / 3)}</text>` }
  s += `<path d="${d} L${X(n - 1)},${Y(0)} L${X(0)},${Y(0)} Z" fill="url(#blg)"/><path d="${d}" fill="none" stroke="var(--plum1)" stroke-width="2.4"/>`;
  P.forEach((p, i) => { if (i % 3 === 2 || i === n - 1) s += `<circle cx="${p[0]}" cy="${p[1]}" r="4.2" fill="var(--plum2)" stroke="var(--plum1)" stroke-width="1.6"/>` });
  [...v].forEach((_, i) => { if (i % 2 === 0) s += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${monLabel(S.m0 + i)}</text>` });
  s += `<line class="xh" y1="${t}" y2="${H - b}" stroke="var(--axis)" opacity="0"/><circle class="hd" r="5" fill="var(--plum1)" stroke="var(--surface)" stroke-width="2" opacity="0"/><rect class="hit" x="${l}" y="${t}" width="${W - l - r}" height="${H - t - b}" fill="transparent"/></svg>`;
  const ch = v[n - 1] - v[0];
  el.innerHTML = `<div class="ct">Open backlog at month end</div><div class="cs">Last 12 months · this month shows today's count · ${ch >= 0 ? 'up' : 'down'} <b style="color:${ch > 0 ? 'var(--crit)' : 'var(--good)'}">${fmt(Math.abs(ch))}</b> since ${monLabel(S.m0, 1)}</div>` + s;
  const svg = el.querySelector('svg'), hit = el.querySelector('.hit');
  hit.addEventListener('mousemove', e => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse()); const i = Math.max(0, Math.min(n - 1, Math.round((q.x - l) / ((W - l - r) / (n - 1)))));
    const xh = el.querySelector('.xh'), hd = el.querySelector('.hd'); xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.setAttribute('opacity', 1); hd.setAttribute('cx', X(i)); hd.setAttribute('cy', Y(v[i])); hd.setAttribute('opacity', 1);
    showTip(e, `<div class="tt">${monLabel(S.m0 + i, 1)}${i === n - 1 ? ' · today' : ''}</div>${row('Open at month end', fmt(v[i]))}${row('of which past due', fmt(S.over[i]) + ' · ' + pc(S.over[i] / Math.max(1, v[i])))}`) });
  hit.addEventListener('mouseleave', () => { hideTip(); el.querySelector('.xh').setAttribute('opacity', 0); el.querySelector('.hd').setAttribute('opacity', 0) });
}

/* ------------------------- network map card: satellite + defects ------------------------- */
const SAT = { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attr: 'Imagery © Esri, Maxar, Earthstar Geographics', maxzoom: 18 };
const INDIA_BB = [[68.1, 6.7], [97.4, 37.1]];
let FMAP = null, FOVL = null, FPTS = null;
function frontStyle() {
  const s = { version: 8, sources: { sat: { type: 'raster', tiles: SAT.tiles, tileSize: 256, maxzoom: SAT.maxzoom, attribution: SAT.attr } },
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0d1621' } }] };
  if (GEO) { s.sources.states = { type: 'geojson', data: GEO.states }; s.sources.outline = { type: 'geojson', data: GEO.outline };
    s.layers.push({ id: 'land', type: 'fill', source: 'states', paint: { 'fill-color': '#1b2735' } }) }
  s.layers.push({ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.12, 'raster-contrast': 0.05, 'raster-brightness-max': 0.92 } });
  if (GEO) s.layers.push({ id: 'outline', type: 'line', source: 'outline', paint: { 'line-color': 'rgba(255,255,255,.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, .8, 8, 1.6] } });
  return s;
}
function frontPoints() {
  const cl = [], op = [], ov = [], step = Math.max(1, Math.round(A.closed / 60000)); let k = 0;
  for (let i = 0; i < N; i++) {
    if (!DM[i] || isNaN(DF.lat[i])) continue;
    if (DF.st[i] === 1) { if ((k++ % step) === 0) cl.push(i); continue }
    (DF.od[i] ? ov : op).push(i);
  }
  const mk = arr => { const pos = new Float32Array(arr.length * 2); arr.forEach((i, j) => { pos[2 * j] = DF.lon[i]; pos[2 * j + 1] = DF.lat[i] }); return { idx: arr, pos } };
  FPTS = { cl: mk(cl), op: mk(op), ov: mk(ov) };
}
function frontLayers() {
  const D = window.deck, L = [];
  const pl = (id, d, col, line) => new D.ScatterplotLayer({ id, data: { length: d.idx.length, attributes: { getPosition: { value: d.pos, size: 2 } } },
    getFillColor: col, radiusUnits: 'meters', getRadius: 120, radiusMinPixels: 1.15, radiusMaxPixels: 8, stroked: false,
    pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 230] });
  L.push(pl('f-cl', FPTS.cl, [96, 170, 255, 120], [0, 0, 0, 0]));
  L.push(pl('f-op', FPTS.op, [255, 196, 40, 235], [60, 40, 0, 120]));
  L.push(pl('f-ov', FPTS.ov, [255, 64, 64, 240], [70, 0, 0, 120]));
  return L;
}
function drawGlow() {
  frontPoints();
  if (!window.maplibregl || !window.deck) return;
  if (FMAP) { FOVL.setProps({ layers: frontLayers() }); return }
  try {
    FMAP = new maplibregl.Map({ container: 'frontmap', style: frontStyle(), bounds: INDIA_BB, fitBoundsOptions: { padding: { top: 70, bottom: 20, left: 20, right: 20 } },
      minZoom: 3.2, maxZoom: 18, maxBounds: [[55, -2], [110, 42]], attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, cooperativeGestures: false });
  } catch (e) { $('#frontmap').innerHTML = '<div class="empty">This browser could not start the map.</div>'; return }
  FMAP.touchZoomRotate.disableRotation();
  FOVL = new deck.MapboxOverlay({ interleaved: false, layers: frontLayers(),
    onHover: info => {
      const id = info.layer && info.layer.id, d = id && FPTS[id.slice(2)];
      if (d && info.index >= 0) { const box = $('#frontmap').getBoundingClientRect(); showTip({ clientX: info.x + box.left, clientY: info.y + box.top }, defTip(d.idx[info.index])); FMAP.getCanvas().style.cursor = 'pointer' }
      else { hideTip(); FMAP.getCanvas().style.cursor = '' }
    },
    onClick: info => { const id = info.layer && info.layer.id, d = id && FPTS[id.slice(2)]; if (d && info.index >= 0) { hideTip(); openDefect(d.idx[info.index]) } } });
  FMAP.addControl(FOVL);
  const home = (dur = 900) => FMAP.fitBounds(INDIA_BB, { padding: { top: 70, bottom: 20, left: 20, right: 20 }, duration: dur });
  $('#gzIn').onclick = () => FMAP.zoomIn(); $('#gzOut').onclick = () => FMAP.zoomOut(); $('#gzHome').onclick = () => home();
  $('#toMap').onclick = () => showPage('map');
  $('#glowFull').onclick = () => { const c = $('.glowcard'); if (document.fullscreenElement) document.exitFullscreen(); else if (c.requestFullscreen) c.requestFullscreen() };
  document.addEventListener('fullscreenchange', () => setTimeout(() => FMAP && FMAP.resize(), 80));
}

/* ------------------------- header: downloads + alerts ------------------------- */
(function wireHeader() {
  const dl = $('#dlMenu'), bell = $('#bellMenu');
  const close = () => { dl.classList.remove('on'); bell.classList.remove('on') };
  const DLS = [
    ['Defect details', 'Every defect in the current selection, with photo links', () => { ddRows(); EXPORTS.defects() }],
    ['Month-wise summary', 'Raised, closed and backlog for every month', () => { renderMonthly(); EXPORTS.monthly() }],
    ['Regional summary', 'RO → PIU → project defect counts', () => { regRender(); EXPORTS.regional() }],
    ['Joint inspections register', 'Every inspection in the selection', () => { PAGES.inspections(); EXPORTS.inspections() }],
    ['Project list', 'Every contract and why it is in or out', () => { PAGES.projects(); EXPORTS.projects() }],
  ];
  $('#btnDl').onclick = e => { e.stopPropagation(); bell.classList.remove('on'); dl.innerHTML = '<h6>Download current selection (CSV)</h6>' + DLS.map((d, i) => `<button data-i="${i}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" style="margin-top:2px;flex:none"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4 19h16"/></svg><div>${d[0]}<small>${d[1]}</small></div></button>`).join(''); dl.classList.toggle('on'); dl.querySelectorAll('button').forEach(b => b.onclick = () => { close(); toast('Preparing ' + DLS[+b.dataset.i][0].toLowerCase() + '…'); setTimeout(DLS[+b.dataset.i][2], 30) }) };
  $('#btnBell').onclick = e => { e.stopPropagation(); dl.classList.remove('on'); const L = alerts(); bell.innerHTML = '<h6>Needs attention · current selection</h6>' + L.map((x, i) => `<button data-i="${i}"><span class="al" style="background:var(${x.c})"></span><div><b>${fmt(x.n)}</b> ${x.t}<small>${x.s}</small></div></button>`).join(''); bell.classList.toggle('on'); bell.querySelectorAll('button').forEach(b => b.onclick = () => { close(); L[+b.dataset.i].go() }) };
  document.addEventListener('click', e => { if (!e.target.closest('.pop')) close() });
})();
function alerts() {
  let critOver = 0, old = 0, soon = 0;
  for (let i = 0; i < N; i++) { if (!DM[i] || DF.st[i]) continue; if (DF.cr[i] && DF.od[i]) critOver++; if (DF.rd[i] !== NULLDAY && TODAY - DF.rd[i] > 180) old++; if (!DF.od[i] && DF.dd[i] !== NULLDAY && DF.dd[i] - TODAY <= 7) soon++ }
  return [
    { n: critOver, t: 'critical defects are past due', s: 'Open, flagged critical at capture, due date passed', c: '--crit', go: () => { F.crit = true; F.status = 'over'; refresh(); showPage('defects') } },
    { n: soon, t: 'open defects fall due in the next 7 days', s: 'Still within time today', c: '--warn', go: () => { F.status = 'intime'; DD.sort = { k: 'due', d: 1 }; refresh(); showPage('defects') } },
    { n: old, t: 'defects have been open for more than 180 days', s: 'Oldest backlog in the selection', c: '--plum2', go: () => { F.status = 'open'; F.d1 = TODAY - 181; refresh(); showPage('defects') } },
    { n: A.nNotStarted, t: 'O&M projects have not started reporting defects', s: 'In the benchmark but no defect raised yet', c: '--s1', go: () => showPage('projects') },
  ].filter(x => x.n > 0);
}
function updateBell() { const n = alerts().length, b = $('#bellN'); b.textContent = n; b.classList.toggle('on', n > 0) }

/* ------------------------- lifecycle flow ------------------------- */
function drawFlow() {
  const a = A, el = $('#ov-flow'), tot = a.total, open = a.open;
  if (!tot) { el.innerHTML = '<div class="empty">No defects in the current selection.</div>'; return }
  let h = `<div class="ct">1 · Of every defect raised</div><div class="cs">${fmt(tot)} defects in the selection</div>
   <div class="bar" style="height:30px;margin:6px 0 4px">
     <i data-b="0" style="flex:${a.closed};background:var(--good)"></i>
     ${open ? `<i data-b="o" style="flex:${open - a.over};background:var(--warn)"></i><i data-b="x" style="flex:${a.over};background:var(--warn);background-image:${HATCH}"></i>` : ''}</div>
   <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-2);gap:10px;flex-wrap:wrap"><span><b style="color:var(--ink)">${pc(a.closed / tot)}</b> closed · ATR verified (${fmt(a.closed)})</span><span><b style="color:var(--ink)">${pc(open / tot)}</b> still open (${fmt(open)}) · ${fmt(a.over)} past due</span></div>`;
  if (open) {
    const W = 1200, Hh = 290, x1 = 170, x2 = 760, bw = 16, gap = 26, sc = (Hh - 40 - gap * 2) / open;
    const st = [[1, '--serious', 'Waiting on the contractor'], [2, '--warn', 'Waiting on the AE/IE'], [3, '--crit', 'Sent back to the contractor']];
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Open defects by ATR stage" style="width:100%;height:auto;display:block"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${css('--page')}" stroke-width="2.2" opacity=".7"/></pattern></defs>`;
    const y0 = 20, hO = open * sc;
    s += `<rect x="${x1 - bw}" y="${y0 + gap}" width="${bw}" height="${hO}" rx="4" fill="${css('--warn')}"/>`;
    s += `<text x="${x1 - bw - 14}" y="${y0 + hO / 2 + gap - 4}" text-anchor="end" fill="${css('--ink')}" font-size="20" font-weight="700">${fmt(open)}</text><text x="${x1 - bw - 14}" y="${y0 + hO / 2 + gap + 14}" text-anchor="end" fill="${css('--muted')}" font-size="12">open defects</text>`;
    let ys = y0, yl = y0 + gap;
    st.forEach(([b, c, sub]) => {
      const v = a.bk[b], hh = Math.max(v * sc, 4), od = a.bkOver[b], m = (x1 + x2) / 2;
      const hl = v * sc; s += `<g data-b="${b}" style="cursor:pointer"><path d="M${x1},${yl} C${m},${yl} ${m},${ys} ${x2},${ys} L${x2},${ys + hh} C${m},${ys + hh} ${m},${yl + hl} ${x1},${yl + hl} Z" fill="${css(c)}" opacity="${F.bk.size && !F.bk.has(b) ? .12 : .32}"/>`;
      s += `<rect x="${x2}" y="${ys}" width="${bw}" height="${hh}" rx="3" fill="${css(c)}"/><rect x="${x2}" y="${ys}" width="${bw}" height="${Math.max(od * sc, v ? 3 : 0)}" fill="url(#hatch)"/>`;
      const ty = ys + Math.min(hh / 2, 30);
      s += `<text x="${x2 + bw + 14}" y="${ty - 2}" fill="${css('--ink')}" font-size="14" font-weight="600">${BK[b]}</text><text x="${x2 + bw + 14}" y="${ty + 17}" fill="${css('--ink-2')}" font-size="12">${fmt(v)} · ${pc(v / open)} of open · ${fmt(od)} past due · ${sub}</text></g>`;
      ys += hh + gap; yl += hl;
    });
    s += '</svg>';
    h += `<div style="height:20px"></div><div class="ct">2 · Where the ${fmt(open)} open defects are waiting</div><div class="cs">Band height = number of defects · hatched part = past due date</div>` + s;
  }
  h += `<div class="legend"><span><i class="sw" style="background:var(--good)"></i>Closed</span><span><i class="sw" style="background:var(--serious)"></i>ATR not submitted</span><span><i class="sw" style="background:var(--warn)"></i>Pending AE/IE verification</span><span><i class="sw" style="background:var(--crit)"></i>Rejected</span><span><i class="sw" style="background:var(--muted);background-image:${HATCH}"></i>Past due date</span></div>`;
  el.innerHTML = h;
  el.querySelectorAll('[data-b]').forEach(n => {
    const b = n.dataset.b;
    hoverable(n, () => {
      if (b === 'o' || b === 'x') return `<div class="tt">${b === 'x' ? 'Open · past due' : 'Open · within time'}</div>${row('Defects', fmt(b === 'x' ? a.over : open - a.over))}${row('Share of all raised', pc((b === 'x' ? a.over : open - a.over) / tot))}`;
      const k = +b, v = a.bk[k];
      return `<div class="tt">${BK[k]}</div>${row('Defects', fmt(v))}${row(k ? 'Share of open' : 'Share of all raised', pc(v / (k ? open : tot)))}${k ? row('Past due date', fmt(a.bkOver[k]) + ' · ' + pc(a.bkOver[k] / v)) : ''}`;
    });
    n.addEventListener('click', () => { hideTip(); if (b === 'o') { F.status = 'intime'; refresh() } else if (b === 'x') { F.status = 'over'; refresh() } else toggleIn(F.bk, +b) });
  });
}

/* ------------------------- RO pulse ------------------------- */
let roSort = 'open', roDir = -1;
function drawROPulse() {
  const R = A.ro.filter(r => r.total > 0 || r.proj > 0).map(r => ({ ...r, name: PROJ.ro_name.v[r.r] || '(RO not set)', overpct: r.open ? r.over / r.open : 0 }));
  R.sort((a, b) => roSort === 'ro' ? roDir * -1 * a.name.localeCompare(b.name) : roDir * ((a[roSort] ?? -1) - (b[roSort] ?? -1)));
  const max = Math.max(1, ...R.map(r => r.open)), ages = ['0–7 days', '8–30 days', '31–90 days', '91–180 days', '180+ days'];
  const jiC = v => v <= 0 ? '--ji0' : v < .2 ? '--ji1' : v < .4 ? '--ji2' : v < .6 ? '--ji3' : v < .8 ? '--ji4' : '--ji5';
  const selRO = F.ro.size === 1 ? [...F.ro][0] : -1;
  $('#ov-ro').innerHTML = R.length ? R.map((r, ri) => `<div class="rorow ${r.r === selRO ? 'sel' : ''}" data-r="${r.r}"><div class="roname"><b>${esc(r.name.replace('RO-', ''))}</b><small>${fmt(r.proj)} projects</small></div>
     <div><div class="bar" style="width:${(r.open / max * 100).toFixed(2)}%">${r.age.map((v, i) => v ? `<i data-ri="${ri}" data-a="${i}" style="flex:${v};background:var(--age${i + 1})"></i>` : '').join('')}</div><div class="barlab num">${fmt(r.open)} open</div></div>
     <div class="pct num" style="color:${r.overpct > .85 ? 'var(--crit)' : 'var(--ink)'}">${r.open ? pc(r.overpct) : '–'}</div>
     <div class="pct num">${r.med ?? '–'}</div>
     <div><div class="ji">${r.ji.map((v, i) => `<i data-ri="${ri}" data-m="${i}" style="background:var(${jiC(v)})"></i>`).join('')}</div></div></div>`).join('') +
    `<div class="rorow" style="border:none;cursor:default"><div></div><div></div><div></div><div></div><div class="jiax">${Array.from({ length: 12 }, (_, i) => `<span>${i % 2 ? '' : monShort(A.jiMon + i)}</span>`).join('')}</div></div>` : '<div class="empty">No Regional Office in the selection.</div>';
  $$('#ov-ro [data-a]').forEach(n => hoverable(n, () => { const r = R[+n.dataset.ri], i = +n.dataset.a; return `<div class="tt">${esc(r.name)} · ${ages[i]}</div>${row('Open defects', fmt(r.age[i]))}${row('Share of RO open', pc(r.age[i] / r.open))}` }));
  $$('#ov-ro [data-m]').forEach(n => hoverable(n, () => { const r = R[+n.dataset.ri], i = +n.dataset.m; return `<div class="tt">${esc(r.name)} · ${monLabel(A.jiMon + i, 1)}</div>${row('Projects inspected', fmt(r.jiN[i]) + ' of ' + fmt(r.proj))}${row('Coverage', pc(r.ji[i]))}` }));
  $$('#ov-ro .rorow[data-r]').forEach(n => n.onclick = () => toggleIn(F.ro, +n.dataset.r));
  $$('.rohead button').forEach(b => { b.classList.toggle('on', b.dataset.k === roSort); b.onclick = () => { const k = b.dataset.k; if (roSort === k) roDir *= -1; else { roSort = k; roDir = k === 'ro' ? 1 : -1 } drawROPulse() } });
}

/* ------------------------- trend + bars ------------------------- */
function lineChart(el, title, sub, months, series, opts = {}) {
  const W = 640, Hh = opts.h || 250, l = 52, r = 16, t = 14, b = 30, n = months.length;
  const max = Math.max(1, ...series.flatMap(s => [...s.v])) * 1.08;
  const X = i => l + i * (W - l - r) / Math.max(1, n - 1), Y = v => t + (Hh - t - b) * (1 - v / max);
  const kf = v => v >= 1e5 ? (v / 1e5).toFixed(v >= 1e6 ? 0 : 1) + 'L' : v >= 1000 ? Math.round(v / 1000) + 'k' : Math.round(v);
  let s = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto;display:block">`;
  for (let k = 0; k <= 4; k++) { const v = max * k / 4, y = Y(v); s += `<line x1="${l}" x2="${W - r}" y1="${y}" y2="${y}" stroke="${css(k ? '--grid' : '--axis')}"/><text x="${l - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="${css('--muted')}">${LOC === 'en-IN' ? kf(v) : (v >= 1000 ? Math.round(v / 1000) + 'k' : Math.round(v))}</text>` }
  const every = Math.ceil(n / 8);
  months.forEach((m, i) => { if (i % every === 0) s += `<text x="${X(i)}" y="${Hh - 10}" text-anchor="middle" font-size="11" fill="${css('--muted')}">${monLabel(m)}</text>` });
  series.forEach(se => {
    if (se.area) s += `<path d="M${X(0)},${Y(0)} ${[...se.v].map((v, i) => 'L' + X(i) + ',' + Y(v)).join(' ')} L${X(n - 1)},${Y(0)} Z" fill="${css(se.c)}" opacity=".14"/>`;
    s += `<path d="${[...se.v].map((v, i) => (i ? 'L' : 'M') + X(i) + ',' + Y(v)).join('')}" fill="none" stroke="${css(se.c)}" stroke-width="2" stroke-linejoin="round"/>`;
  });
  s += `<line class="xh" y1="${t}" y2="${Hh - b}" stroke="${css('--axis')}" opacity="0"/>${series.map((se, k) => `<circle class="d${k}" r="4" fill="${css(se.c)}" stroke="${css('--surface')}" stroke-width="2" opacity="0"/>`).join('')}<rect class="hit" x="${l}" y="${t}" width="${W - l - r}" height="${Hh - t - b}" fill="transparent"/></svg>`;
  el.innerHTML = `<div class="ct">${title}</div><div class="cs">${sub}</div>` + s + (series.length > 1 ? `<div class="legend">${series.map(se => `<span><i class="sw" style="background:var(${se.c})"></i>${se.name}</span>`).join('')}</div>` : '');
  const svg = el.querySelector('svg'), hit = el.querySelector('.hit');
  hit.addEventListener('mousemove', e => {
    const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(0, Math.min(n - 1, Math.round((q.x - l) / ((W - l - r) / Math.max(1, n - 1)))));
    const xh = el.querySelector('.xh'); xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.setAttribute('opacity', 1);
    series.forEach((se, k) => { const c = el.querySelector('.d' + k); c.setAttribute('cx', X(i)); c.setAttribute('cy', Y(se.v[i])); c.setAttribute('opacity', 1) });
    showTip(e, `<div class="tt">${monLabel(months[i], 1)}</div>${series.map(se => row(se.name, fmt(se.v[i]))).join('')}${opts.extra ? opts.extra(i) : ''}`);
  });
  hit.addEventListener('mouseleave', () => { hideTip(); el.querySelector('.xh').setAttribute('opacity', 0); series.forEach((_, k) => el.querySelector('.d' + k).setAttribute('opacity', 0)) });
}
function drawTrend() {
  const T = A.trend, months = Array.from({ length: 24 }, (_, i) => T.m0 + i);
  lineChart($('#ov-trend'), 'Raised vs closed per month', 'Last 24 months · current month is partial', months,
    [{ name: 'Raised', v: T.raised, c: '--s2' }, { name: 'Closed', v: T.closed, c: '--s1' }],
    { extra: i => { const d = T.raised[i] - T.closed[i]; return row('Net change in backlog', (d > 0 ? '+' : '') + fmt(d)) } });
}
function hbars(el, pairs, onClick, selSet, valueLabel = 'Open defects') {
  if (!pairs.length) { el.innerHTML = '<div class="empty">Nothing open in the selection.</div>'; return }
  const max = Math.max(...pairs.map(p => p[1])), tot = pairs.reduce((s, p) => s + p[1], 0);
  el.innerHTML = pairs.map(([k, v, lab]) => `<div class="hb ${selSet && selSet.has(k) ? 'sel' : ''}" data-k="${k}" data-v="${v}" data-l="${esc(lab)}"><div class="t" title="${esc(lab)}">${esc(lab)}</div><div><div class="b" style="width:${(v / max * 100).toFixed(1)}%"></div></div><div class="n num">${fmt(v)}</div></div>`).join('');
  el.querySelectorAll('.hb').forEach(n => { hoverable(n, () => `<div class="tt">${esc(n.dataset.l)}</div>${row(valueLabel, fmt(+n.dataset.v))}${row('Share', pc(n.dataset.v / tot))}<div style="color:var(--muted);margin-top:4px">Click to filter</div>`); if (onClick) n.onclick = () => { hideTip(); onClick(+n.dataset.k) } });
}
function drawBars() {
  hbars($('#ov-types'), [...A.type.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [k, v, M.dicts.t1[k] || '(not set)']), k => toggleIn(F.type, k), F.type);
}
registerPage('overview', renderPulse);
$('#tabs').addEventListener('click', () => setTimeout(() => { if (FMAP && CUR === 'overview') FMAP.resize() }, 60));
let _rz; addEventListener('resize', () => { clearTimeout(_rz); _rz = setTimeout(() => { if (FMAP) FMAP.resize() }, 160) });
