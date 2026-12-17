/* =====================================================================
   Guide — "▶ Guide me": an animated walk-through of an AI answer.
   Shows only what really happened and only real numbers:
     1. what the Ask program did (replayed from its reply: names matched, query, safety check, result)
     2. the dashboard moves step by step: filters drop in one at a time, the page opens
     3. the finale: the map flies to the place and the real defects pulse, with facts from the data
   Skip (Esc / click outside) jumps straight to the end state. Respects "reduce motion".
   ===================================================================== */
const GUIDE = { tok: 0, pins: [], voice: false };
// the guide: a small inspection drone (original drawing): rotors spin, the status light blinks, the camera can scan
const GDRONE = `<svg class="g-drone" viewBox="0 0 64 48" width="64" height="48" aria-hidden="true">
  <defs><linearGradient id="gdBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5f8fc"/><stop offset="1" stop-color="#b7c3d3"/></linearGradient>
    <linearGradient id="gdBeam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb4ff" stop-opacity=".75"/><stop offset="1" stop-color="#7fb4ff" stop-opacity="0"/></linearGradient></defs>
  <g class="g-beam"><path d="M29.5 32 L14 92 L50 92 L34.5 32Z" fill="url(#gdBeam)"/><path class="g-scanline" d="M16 60 H48" stroke="#bcd8ff" stroke-width="1.2" opacity=".9"/></g>
  <path d="M8 14 L25 21 M56 14 L39 21" stroke="#4b5768" stroke-width="2.6" stroke-linecap="round"/>
  <g class="g-rot"><ellipse cx="8" cy="12.5" rx="8.8" ry="2.1" fill="rgba(62,80,108,.42)" stroke="rgba(62,80,108,.7)" stroke-width=".6"/></g>
  <g class="g-rot r2"><ellipse cx="56" cy="12.5" rx="8.8" ry="2.1" fill="rgba(62,80,108,.42)" stroke="rgba(62,80,108,.7)" stroke-width=".6"/></g>
  <circle cx="8" cy="13.6" r="1.9" fill="#323c4a"/><circle cx="56" cy="13.6" r="1.9" fill="#323c4a"/>
  <rect x="21" y="17" width="22" height="12" rx="6" fill="url(#gdBody)" stroke="#4b5768" stroke-width="1.2"/>
  <rect x="25.5" y="20.6" width="13" height="3.2" rx="1.6" fill="#2a6fd6"/>
  <circle class="g-led" cx="40.2" cy="19.8" r="1.25" fill="#38e27a"/>
  <path d="M24 28.5 l-2.5 4.2 h7 M40 28.5 l2.5 4.2 h-7" stroke="#4b5768" stroke-width="1.4" fill="none" stroke-linecap="round"/>
  <circle cx="32" cy="31" r="3.4" fill="#29323f"/><circle class="g-lens" cx="32" cy="31" r="1.5" fill="#86baff"/>
</svg>`;
// the drone's look: 'scan' points its camera beam down; moving tilts it towards where it is going
function gDrone(state) { const o = $('#guide .g-orb'); if (o) o.classList.toggle('scan', state === 'scan') }
function gDroneAt(x, y) {   // hover the drone with its camera over a point on the screen
  const o = gEl().querySelector('.g-orb'); GUIDE.droneFixed = true; gTilt(o, x - 32);
  o.style.transform = `translate(${Math.round(x - 32)}px,${Math.round(y - 84)}px)`;   // camera above the point, beam reaching it
}
function gTilt(o, nx) {
  const px = GUIDE.droneX == null ? nx : GUIDE.droneX; GUIDE.droneX = nx;
  const t = Math.max(-14, Math.min(14, (nx - px) / 30)); o.style.setProperty('--tilt', t + 'deg');
  clearTimeout(GUIDE.tiltT); GUIDE.tiltT = setTimeout(() => o.style.setProperty('--tilt', '0deg'), 650);
}
try { GUIDE.voice = localStorage.getItem('hp.guideVoice') === '1' } catch (e) { }
const gReduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
class GuideStop extends Error { }

function gEl() {
  let g = $('#guide'); if (g) return g;
  g = document.createElement('div'); g.id = 'guide'; g.hidden = true;
  g.innerHTML = `<div class="g-catch" title="Click to skip the guide"></div><div class="g-spot"></div>
    <div class="g-orb"><div class="g-dr">${GDRONE}</div></div>
    <div class="g-cur"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5 19.5 13l-7 1.4 3.9 7.3-2.6 1.4-3.9-7.4L4.6 20z" fill="#fff" stroke="#10151d" stroke-width="1.4" stroke-linejoin="round"/></svg><i></i></div>
    <div class="g-bub" role="status" aria-live="polite"><div class="g-head"><span class="g-who"><i></i>Highway Pulse guide</span>
      <button class="g-voice" title="Read aloud"></button><button class="g-skip" title="Skip (Esc)">Skip ✕</button></div>
      <div class="g-txt"></div><div class="g-act"></div></div>`;
  document.body.appendChild(g);
  g.querySelector('.g-catch').onclick = () => guideSkip();
  g.querySelector('.g-skip').onclick = () => guideSkip();
  const vb = g.querySelector('.g-voice'), sync = () => { vb.textContent = GUIDE.voice ? '🔊' : '🔈'; vb.classList.toggle('on', GUIDE.voice) };
  vb.onclick = () => { GUIDE.voice = !GUIDE.voice; try { localStorage.setItem('hp.guideVoice', GUIDE.voice ? '1' : '0') } catch (e) { } if (!GUIDE.voice && window.speechSynthesis) speechSynthesis.cancel(); else gSay(g.querySelector('.g-txt').innerText); sync() };
  sync(); vb.title = gVoiceNote();
  addEventListener('keydown', e => { if (e.key === 'Escape' && !g.hidden) guideSkip() });
  addEventListener('resize', () => { if (!g.hidden && GUIDE.at) gPlace(GUIDE.at, GUIDE.atPad) });
  return g;
}

/* ---------- pacing and cancelling ---------- */
function gCheck(tok) { if (tok !== GUIDE.tok) throw new GuideStop() }
async function gWait(tok, ms) { await new Promise(r => setTimeout(r, gReduce() ? Math.min(ms, 120) : ms)); gCheck(tok); if (ms >= 500) await gWaitSpeech(tok) }
// the voice: Microsoft's natural voices (Edge has Indian-English ones, e.g. Neerja / Prabhat) sound like a person;
// otherwise the best English voice the browser has
function gVoicePick() {
  const vs = window.speechSynthesis ? speechSynthesis.getVoices() : [], en = vs.filter(v => /^en/i.test(v.lang)), nat = v => /natural|neural|online/i.test(v.name), inn = v => /en[-_]IN/i.test(v.lang);
  return en.find(v => inn(v) && nat(v)) || en.find(nat) || en.find(inn) || en.find(v => /google/i.test(v.name)) || en[0] || null;
}
function gVoiceNote() {
  const v = gVoicePick(); if (!v) return 'No voice is available in this browser';
  return 'Voice: ' + v.name + (/natural|neural|online/i.test(v.name) ? '' : ' — for a natural Indian-English voice, open the dashboard in Microsoft Edge');
}
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { const b = $('#guide .g-voice'); if (b) b.title = gVoiceNote() };
function gSay(text) {
  if (!GUIDE.voice || !window.speechSynthesis || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[→✓·]/g, ' ').replace(/\bRO\b/g, 'R O').replace(/\bPIU\b/g, 'P I U').replace(/\bNH (\d+)/g, 'N H $1').replace(/\bATR\b/g, 'A T R'));
  const v = gVoicePick(); if (v) { u.voice = v; u.lang = v.lang } u.rate = 1.02;
  speechSynthesis.speak(u);
}
// with the voice on, the guide waits for a sentence to finish before moving on (at most 8 s)
async function gWaitSpeech(tok) {
  if (!GUIDE.voice || !window.speechSynthesis) return;
  for (let k = 0; k < 80 && (speechSynthesis.speaking || speechSynthesis.pending); k++) await new Promise(r => setTimeout(r, 100));
  gCheck(tok);
}

/* ---------- spotlight, orb, bubble ---------- */
function gPlace(el, pad = 8) {
  const g = gEl(), spot = g.querySelector('.g-spot'), orb = g.querySelector('.g-orb'), bub = g.querySelector('.g-bub');
  GUIDE.at = el; GUIDE.atPad = pad;
  const W = innerWidth, H = innerHeight;
  let r = el ? el.getBoundingClientRect() : { left: W / 2 - 1, top: H / 2 - 1, width: 2, height: 2 };
  const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad), w = Math.min(W - 8, r.width + 2 * pad), h = Math.min(H - 8, r.height + 2 * pad);
  Object.assign(spot.style, { transform: `translate(${x}px,${y}px)`, width: w + 'px', height: h + 'px', opacity: el ? 1 : 0, borderRadius: el && el.round ? '50%' : '' });
  // the drone hovers over a point it is showing (a defect), else at the spotlight's top-right corner;
  // the bubble goes below it, or above when there is no room
  const ox = Math.min(W - 70, x + w - 34), oy = Math.max(4, y - 34);
  GUIDE.droneFixed = false;
  if (el && el.round) gDroneAt(x + w / 2, y + h / 2);
  else { gTilt(orb, ox); orb.style.transform = `translate(${ox}px,${oy}px)` }
  const bw = Math.min(bub.querySelector('.g-photos') ? 430 : 360, W - 24), bh = bub.offsetHeight || 150;
  // when the drone hovers over a point, its space above the point is kept clear of the bubble too
  const ky = el && el.round ? y - 96 : y, kh = el && el.round ? h + 96 : h;
  let bx = Math.min(W - bw - 12, Math.max(12, ox - bw + 40)), by = ky + kh + 14;
  if (by + bh > H - 12) by = Math.max(12, ky - bh - 14);
  if (by + bh > H - 12 || (by < ky + kh && by + bh > ky)) { by = Math.max(12, Math.min(H - bh - 12, ky + kh / 2 - bh / 2)); bx = x + w + 30 + bw < W ? x + w + 30 : Math.max(12, x - bw - 30) }
  Object.assign(bub.style, { width: bw + 'px', transform: `translate(${bx}px,${by}px)` });
}
// say: what the voice reads — leave out to read the bubble, false for nothing, or a short line of its own
function gTell(html, acts, say) {
  const g = gEl(), t = g.querySelector('.g-txt'), a = g.querySelector('.g-act');
  const same = t.dataset.k && t.dataset.k === String(html).slice(0, 40); t.dataset.k = String(html).slice(0, 40);
  t.innerHTML = html; if (!same) { t.classList.remove('g-in'); void t.offsetWidth; t.classList.add('g-in') }
  a.innerHTML = ''; (acts || []).forEach(([label, fn, pri]) => { const b = document.createElement('button'); b.className = 'btn' + (pri ? ' pri' : ''); b.textContent = label; b.onclick = fn; a.appendChild(b) });
  if (say !== false) gSay(typeof say === 'string' ? say : t.innerText);
  if (GUIDE.at !== undefined) gPlace(GUIDE.at, GUIDE.atPad);
}
async function gGo(tok, el, html, ms, pad, say) {
  if (el && el.scrollIntoView) el.scrollIntoView({ block: el.getBoundingClientRect().height < innerHeight * .6 ? 'center' : 'nearest' });
  gPlace(el, pad); if (html != null) gTell(html, null, say);
  await gWait(tok, ms);
}
function gClick(el) { const o = gEl().querySelector('.g-orb'); o.classList.remove('tap'); void o.offsetWidth; o.classList.add('tap'); if (el) { el.classList.remove('g-glow'); void el.offsetWidth; el.classList.add('g-glow') } }

/* ---------- the agent's cursor: it uses the real controls ---------- */
function gCursorTo(el) {
  const c = gEl().querySelector('.g-cur'); if (!el) return;
  const r = el.getBoundingClientRect(); c.classList.add('on');
  c.style.transform = `translate(${Math.round(r.left + Math.min(r.width * .5, 60))}px,${Math.round(r.top + r.height * .55)}px)`;
}
async function gPress(tok, el) {   // a visible click on a real control
  const c = gEl().querySelector('.g-cur'); c.classList.remove('press'); void c.offsetWidth; c.classList.add('press');
  await gWait(tok, 110); el.click(); await gWait(tok, 150);
}
async function gType(tok, inp, text) {  // types into a real input, letter by letter, as a person would
  inp.focus(); inp.value = '';
  if (gReduce()) { inp.value = text; inp.dispatchEvent(new Event('input')); return }
  for (const ch of text) { inp.value += ch; inp.dispatchEvent(new Event('input')); await gWait(tok, 42) }
}
// point the cursor and spotlight at a control (scrolled into view first), with a line in the bubble
async function gPoint(tok, el, html, ms = 700, pad = 5) {
  if (!el) return;
  el.scrollIntoView({ block: 'center', inline: 'nearest' }); await gWait(tok, 120);
  gPlace(el, pad); gCursorTo(el); if (html != null) gTell(html);
  await gWait(tok, ms);
}
function gIsDefault() {
  const nhai = PROJ.tenant_name.v.indexOf('NHAI');
  return DIMS.every(d => d.k === 'tenant' ? (F.tenant.size === 1 && F.tenant.has(nhai)) : !F[d.k].size) && DDIMS.every(d => !F[d.k].size)
    && !F.status && !F.bk.size && !F.crit && F.d0 == null && F.d1 == null && !F.mon.size && F.validSrc && F.rule === 'cc' && F.scope === 'om';
}
const gFind = (arr, s) => { let i = arr.indexOf(s); if (i < 0) { const t = String(s).trim(); i = arr.findIndex(x => String(x == null ? '' : x).trim() === t) } return i };
const GPCOL = { tenant: 'tenant_name', ro: 'ro_name', piu: 'piu_name', state: 'state_name', corridor: 'corridor_name', agency: 'agency_name' };
const GDCOL = { type: 't1', src: 'so', asset: 'as' };
function gOptionValue(k, s) {   // the value the filter panel's checkbox carries for a stored name
  if (GPCOL[k]) return gFind(PROJ[GPCOL[k]].v, s);
  if (GDCOL[k]) return gFind(M.dicts[GDCOL[k]], s);
  if (k === 'nh') return PROJ.nhAll.includes(s) ? s : -1;
  if (k === 'upc') return PROJ.upcList.indexOf(s);
  return -1;
}
// v5: set the view through the real filter boxes at the top (the Power BI slicers): open a box, type in its search,
// tick the option, close it — the user sees exactly where to click. The bubble keeps a short running checklist.
async function gOperate(tok, v) {
  const f = v.filters || {}, nm = s => String(s).trim().replace(/^RO-/, 'RO ');
  const done = [], missed = [];
  const list = cur => gTell(`<div class="g-title">Setting the filters</div><ul class="g-flt">${done.map(d => `<li class="on">${d}</li>`).join('')}${cur ? `<li class="run">${cur}</li>` : ''}</ul>
    <div class="g-note">You can set these yourself any time with the filter boxes at the top — or press <b>Skip</b>.</div>`, null, false);
  const step = async (label, fn) => { list(label); await fn(); done.push(label); list(null) };
  const box = k => $(`#pbSlicers .pbdd[data-k="${k}"]`);
  const opt = val => $(`#pbDrop .pbopts input[data-v="${CSS.escape(String(val))}"]`);
  // open one filter box, do the ticking, close it again
  const slicer = async (k, fn) => {
    const b = box(k); if (!b) return false;
    await gPoint(tok, b, null, 320); if (PB.drop !== k) await gPress(tok, b); await gWait(tok, 260);
    const ok = await fn();
    await gWait(tok, 250); if (PB.drop) { const b2 = box(k); if (b2) { gCursorTo(b2); await gPress(tok, b2) } else pbClose() }
    await gWait(tok, 150); return ok;
  };
  const tick = async (val, query, want = true) => {
    const q = $('#pbDrop input.q');
    if (q && query) { await gPoint(tok, q, null, 160); await gType(tok, q, query); await gWait(tok, 200) }
    const inp = opt(val); if (!inp) return false;
    if (inp.checked !== want) { await gPoint(tok, inp.closest('label'), null, 300); await gPress(tok, inp); await gWait(tok, 300) }
    return true;
  };
  list(null); gSay('I will set the filters for you.');
  if (!gIsDefault()) await step('Clear All — back to the standard view', async () => { const c = $('#pbClear'); await gPoint(tok, c, null, 350); await gPress(tok, c); await gWait(tok, 350) });
  const scope = v.scope || 'om';
  if (F.scope !== scope) await step(`<span class="g-k">Project Stage</span> → <b>${esc((PB_STAGE.find(x => x[0] === scope) || [, scope])[1])}</b>`, () => slicer('scope', () => tick(scope)));
  if (v.all_tenants || (f.tenant && f.tenant.length)) {
    const nhai = PROJ.tenant_name.v.indexOf('NHAI'), want = (f.tenant || []).map(s => gOptionValue('tenant', s)).filter(x => x >= 0);
    await step(`<span class="g-k">Tenant Name</span> → <b>${want.length ? esc(want.map(x => PROJ.tenant_name.v[x]).join(', ')) : 'All'}</b>`, () => slicer('tenant', async () => {
      if (!want.includes(nhai) && F.tenant.has(nhai)) await tick(nhai, null, false);
      for (const x of want) await tick(x);
      return true;
    }));
  }
  const SL = { ro: 'RO', piu: 'PIU', state: 'State', corridor: 'Corridor Name', agency: 'Agency Name', upc: 'Search By UCC - Project Name', nh: 'NH', type: 'Defect Type', src: 'Source' };
  for (const k of ['ro', 'piu', 'state', 'corridor', 'agency', 'upc', 'nh', 'type', 'src', 'asset']) for (const s2 of (f[k] || [])) {
    const val = gOptionValue(k, s2);
    if (val === -1 || val == null || !SL[k]) { missed.push(nm(s2)); continue }     // asset has no filter box: set directly afterwards
    await step(`<span class="g-k">${esc(SL[k])}</span> → <b>${esc(nm(s2))}</b>`, async () => {
      const query = k === 'upc' ? PROJ.upcList[val] : nm(s2).replace(/^RO /, '').slice(0, 18);
      const ok = await slicer(k, () => tick(val, query)); if (!ok) missed.push(nm(s2));
    });
  }
  if (v.status) await step(`<span class="g-k">Defect Status</span> → <b>${esc((PB_STATUS.find(x => x[0] === v.status) || [, STATUS_LBL[v.status]])[1])}</b>`, () => slicer('status', () => tick(v.status)));
  if (v.atr) await step(`<span class="g-k">ATR Status</span> → <b>${esc(PB_ATR[v.atr])}</b>`, () => slicer('bk', () => tick(+v.atr)));
  if (v.critical) missed.push('critical');   // no filter box for it: set directly afterwards (shows as a chip)
  for (const [id, val, lab] of [['#pbD0', v.from, 'from'], ['#pbD1', v.to, 'to']]) if (val) {
    await step(`<span class="g-k">${v.page === 'inspections' ? 'Inspected' : 'Defects Created Date'} ${lab}</span> <b>${esc(val)}</b>`, async () => { const inp = $(id); if (!inp) return; await gPoint(tok, inp, null, 300); inp.value = val; inp.dispatchEvent(new Event('change')); await gWait(tok, 300) });
  }
  gEl().querySelector('.g-cur').classList.remove('on');
  return missed;
}

/* ---------- the camera follows the real road to the defect ---------- */
const gKm = (a, b) => { const R = 6371, la = (a[1] + b[1]) / 2 * Math.PI / 180, dx = (b[0] - a[0]) * Math.cos(la), dy = b[1] - a[1]; return Math.sqrt(dx * dx + dy * dy) * Math.PI / 180 * R };
const gBearing = (a, b) => { const la = (a[1] + b[1]) / 2 * Math.PI / 180; return Math.atan2((b[0] - a[0]) * Math.cos(la), b[1] - a[1]) * 180 / Math.PI };
function gMove(tok, opts) {   // one camera move; resolves when it ends. If the browser is not drawing (background tab,
  // busy PC) the move cannot animate: after its time the camera jumps to where it should be, so the walk always ends right
  // stop any move still running first: stopping it fires 'moveend', which must not be taken as the end of this one
  MAP.stop();
  return new Promise(res => {
    let t; const done = late => { clearTimeout(t); MAP.off('moveend', ok); if (late) { MAP.stop(); const j = {}; for (const k of ['center', 'zoom', 'pitch', 'bearing']) if (opts[k] != null) j[k] = opts[k]; MAP.jumpTo(j) } res() };
    const ok = () => done(false); MAP.on('moveend', ok); t = setTimeout(() => done(true), (opts.duration || 0) + 450); MAP.easeTo(opts);
  }).then(() => gCheck(tok));
}
async function gRoad(tok, i) {
  if (typeof MAP === 'undefined' || !MAP || !ALN || isNaN(DF.lat[i]) || DF.p[i] === 65535) return false;
  const u = PROJ.u[DF.p[i]], X = DF.lon[i], Y = DF.lat[i]; let best = null;
  for (let k = 0; k + 1 < ALN.off.length; k++) {
    if (PROJ.u[ALN.own[k]] !== u) continue;
    const P = ALN.xy.subarray(2 * ALN.off[k], 2 * ALN.off[k + 1]);
    for (let j = 0; j < P.length; j += 2) { const d = (P[j] - X) ** 2 + (P[j + 1] - Y) ** 2; if (!best || d < best.d) best = { d, P, j: j / 2 } }
  }
  if (!best || best.d > 0.0004) return false;            // no alignment within ~2 km: no road to follow
  // walk back about 15 km along the road, on the side with more road
  const P = best.P, n = P.length / 2, dir = best.j > n / 2 ? -1 : 1, pts = [[P[2 * best.j], P[2 * best.j + 1]]];
  let j = best.j, km = 0;
  while (km < 15 && j + dir >= 0 && j + dir < n) { const a = [P[2 * j], P[2 * j + 1]]; j += dir; const b = [P[2 * j], P[2 * j + 1]]; km += gKm(a, b); pts.push(b) }
  if (km < 2) return false;
  pts.reverse(); pts.push([X, Y]);
  // about 7 waypoints along it
  const way = [], step = Math.max(1, Math.floor((pts.length - 1) / 7)); for (let k = 0; k < pts.length - 1; k += step) way.push(pts[k]); way.push([X, Y]);
  gTell(`Flying <b>along the road</b> — ${Math.round(km)} km to the defect…`, null, 'Flying along the road to the defect.');
  gPlace($('#mapwrap'), -2);
  // the drone hovers over the middle of the map, camera down, while the road passes underneath
  const mb = $('#mapgl').getBoundingClientRect(); gDroneAt(mb.left + mb.width / 2, mb.top + mb.height / 2); gDrone('scan');
  await gMove(tok, { center: way[0], zoom: 12, pitch: 58, bearing: gBearing(way[0], way[1]), duration: 1500 });
  let br = gBearing(way[0], way[1]);
  for (let k = 1; k < way.length; k++) {
    const nb = gBearing(way[k - 1], way[k]); br += ((nb - br + 540) % 360) - 180;     // turn the short way round
    await gMove(tok, { center: way[k], bearing: br, pitch: 60, zoom: 12 + 2.2 * k / way.length, duration: 520, easing: t => t });
  }
  await gMove(tok, { center: [X, Y], zoom: 15.6, pitch: 48, duration: 900 });
  return true;
}
function gPhotos(i) {   // the real photos from the DataLake, if there are any
  const a = defImg(i), b = atrImg(i); if (!a && !b) return '';
  const box = (u, cap) => u ? `<figure><img src="${esc(u)}" alt="${cap}" loading="lazy" onerror="this.closest('figure').classList.add('na')"><figcaption>${cap}</figcaption></figure>` : '';
  return `<div class="g-photos">${box(a, 'Defect photo')}${box(b, 'Repair photo (ATR)')}</div>`;
}

/* ---------- map pins on the real defects ---------- */
function gClearPins() { GUIDE.pins.forEach(m => m.remove()); GUIDE.pins = [] }
function gPins(list) {
  gClearPins(); if (typeof MAP === 'undefined' || !MAP || !window.maplibregl) return;
  list.slice(0, 25).forEach((i, k) => {
    if (isNaN(DF.lat[i])) return;
    // the map moves the outer element with CSS transform, so the drop animation lives on the inner one
    const el = document.createElement('div'); el.className = 'g-pinwrap'; el.title = DF.code[i];
    el.innerHTML = `<span class="g-pin${DF.od[i] ? ' late' : ''}" style="animation-delay:${k * 90}ms"><i></i><i></i><b></b></span>`;
    el.onclick = e => { e.stopPropagation(); openDefect(i) };
    GUIDE.pins.push(new maplibregl.Marker({ element: el }).setLngLat([DF.lon[i], DF.lat[i]]).addTo(MAP));
  });
}
// pins belong to the guide's selection: any later filter change removes them
{ const _refresh = refresh; refresh = function () { gClearPins(); return _refresh.apply(this, arguments) } }

/* ---------- facts from the data (never from the AI) ---------- */
function gDefectsInView() { const out = []; for (let i = 0; i < N; i++) if (DM[i]) out.push(i); return out }
function gFacts(list) {
  const open = list.filter(i => DF.st[i] === 0), late = open.filter(i => DF.od[i]);
  const worst = (late.length ? late : open.length ? open : list).slice().sort((a, b) => (DF.dd[a] - DF.dd[b]) || (DF.rd[a] - DF.rd[b]))[0];
  return { n: list.length, open: open.length, late: late.length, worst };
}
// the short version for the end of the walk: what it is and how late — the code and project are one click away
function gDefectBrief(i) {
  const p = DF.p[i], ty = (M.dicts.t1[DF.t1[i]] || 'Defect').trim(), nh = p !== 65535 ? PROJ.nh_number.v[PROJ.nh_number.c[p]] : '';
  return `<b>${esc(ty)}</b> · <b class="${DF.od[i] ? 'g-late' : 'g-ok'}">${esc(dueText(i) || (DF.st[i] ? 'closed' : 'open'))}</b>${nh ? ' · NH ' + esc(nh) : ''}<span class="g-dim"> · raised ${esc(dstr(DF.rd[i]))}</span>`;
}
// one short spoken line for the end (no codes or project names read out)
function gSayEnd(F2, i) {
  const ty = (M.dicts.t1[DF.t1[i]] || 'defect').trim().toLowerCase(), due = dueText(i) || (DF.st[i] ? 'closed' : 'open');
  return F2.n === 1 ? `Here it is: one ${DF.st[i] ? '' : 'open '}${ty}, ${due}.` : `Here they are: ${fmt(F2.n)} defects${F2.late ? ', ' + fmt(F2.late) + ' past due' : ''}. This one is the ${F2.late ? 'most overdue' : 'oldest open'}.`;
}
// a spot on the map (a defect) as something the spotlight can point at
function gMapPoint(i) {
  if (typeof MAP === 'undefined' || !MAP || isNaN(DF.lat[i])) return null;
  const box = $('#mapgl').getBoundingClientRect(), p = MAP.project([DF.lon[i], DF.lat[i]]), x = box.left + p.x, y = box.top + p.y;
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  return { round: true, getBoundingClientRect: () => ({ left: x - 26, top: y - 26, width: 52, height: 52 }) };
}

/* ---------- the walk ---------- */
const GPAGE = { dash: 'Dashboard', defects: 'Defect details', map: 'Network map', regional: 'Regional tables', monthly: 'Month-wise', inspections: 'Joint inspections', projects: 'Projects', overview: 'Pulse' };
const GFLT = { tenant: 'Tenant', ro: 'Regional Office', piu: 'PIU', state: 'State', corridor: 'Corridor', agency: 'Contractor', upc: 'Project', type: 'Defect type', src: 'Source', asset: 'Asset', nh: 'National Highway' };
// the label each filter has in the filter bar (from DIMS / DDIMS and renderFbar), to find its chip
const GCHIP = Object.assign({}, ...DIMS.map(d => ({ [d.k]: d.label })), ...DDIMS.map(d => ({ [d.k]: d.label })), { status: 'Status', atr: 'ATR stage', critical: 'Critical', date: 'Raised' });
// the view as small steps: each sets one filter (the same filters askGoView sets, in a readable order)
function gSteps(v) {
  const f = v.filters || {}, steps = [];
  for (const k of ['tenant', 'ro', 'piu', 'state', 'corridor', 'agency', 'upc', 'nh', 'type', 'src', 'asset']) if (f[k] && f[k].length)
    steps.push({ label: GFLT[k], chip: GCHIP[k], value: f[k].map(s => String(s).trim().replace(/^RO-/, 'RO ')).join(', '), set: o => { o.filters[k] = f[k] } });
  if (v.status) steps.push({ label: 'Status', chip: GCHIP.status, value: STATUS_LBL[v.status], set: o => { o.status = v.status } });
  if (v.atr) steps.push({ label: 'ATR stage', chip: GCHIP.atr, value: BK[v.atr], set: o => { o.atr = v.atr } });
  if (v.critical) steps.push({ label: 'Critical', chip: GCHIP.critical, value: 'only critical', set: o => { o.critical = true } });
  if (v.from || v.to) steps.push({ label: v.page === 'inspections' ? 'Inspected' : 'Raised', chip: GCHIP.date, value: (v.from || 'start') + ' → ' + (v.to || 'today'), set: o => { o.from = v.from; o.to = v.to } });
  return steps;
}
// apply part of the view without changing page (askGoView with the page held)
function gApply(part) {
  const keep = CUR, sp = showPage; showPage = () => { };
  const fit = window.MAPAPI && MAPAPI.fit; if (fit) MAPAPI.fit = () => { };
  const t = toast; toast = () => { };
  try { askGoView(Object.assign({ page: keep }, part)) } finally { showPage = sp; if (fit) MAPAPI.fit = fit; toast = t }
}
function gChip(label) { return [...$$('#fbar .fchip')].find(c => c.textContent.trim().startsWith(label)) }

async function guideRun(v, r, card) {
  const tok = ++GUIDE.tok, g = gEl();
  GUIDE.view = v; GUIDE.done = false; gClearPins();
  g.hidden = false; requestAnimationFrame(() => g.classList.add('on'));
  try {
    // 1. what the Ask program did — a replay of its reply, nothing invented
    const did = [`Read your question`];
    const f = v.filters || {};
    for (const k in GFLT) if (f[k] && f[k].length) did.push(`Matched “${esc(f[k].map(s => String(s).trim().replace(/^RO-/, 'RO ')).join(', '))}” as ${GFLT[k] === 'PIU' ? 'a PIU' : GFLT[k].toLowerCase()} in the data`);
    if (r.builtin) {   // v5: answers from the built-in reader (AI busy or off) can be guided too
      did.push('Understood it with the built-in reader — no AI needed');
      did.push(`Counted it on the dashboard data of ${esc(r.as_of)}: <b>${esc(r.head || '')}</b>`);
    } else {
    did.push(r.saved ? 'Reused a saved query (already checked)' : `Gemini wrote one query <span class="g-dim">(${esc(String(r.model || '').replace(/^gemini · /, ''))})</span>`);
    did.push('Safety check passed: one read-only SELECT');
    }
    const one = !r.builtin && r.rows && r.rows.length === 1 && r.columns.length === 1 && typeof r.rows[0][0] === 'number';
    if (!r.builtin) did.push(one ? `Ran it on the data of ${esc(r.as_of)}: <b class="g-count" data-n="${r.rows[0][0]}">0</b>` : `Ran it on the data of ${esc(r.as_of)}: ${fmt((r.rows || []).length)} row${(r.rows || []).length === 1 ? '' : 's'}`);
    const head = card.querySelector('.ask-head') || card;
    await gGo(tok, head, `<div class="g-title">What I did</div><ol class="g-did">${did.map(d => `<li>${d}</li>`).join('')}</ol>`, 150, 12, "Here's how I found it.");
    const lis = g.querySelectorAll('.g-did li');
    gDrone('scan');
    for (const li of lis) { li.classList.add('on'); await gWait(tok, 230) }
    const cnt = g.querySelector('.g-count');
    // count-up on a timer (not animation frames), so it always finishes, even in a background tab
    if (cnt) { const n = +cnt.dataset.n, t0 = Date.now(), D = gReduce() ? 1 : 600; await new Promise(res => { const iv = setInterval(() => { const k = Math.min(1, (Date.now() - t0) / D); cnt.textContent = fmt(Math.round(n * (1 - Math.pow(1 - k, 3)))); if (k >= 1) { clearInterval(iv); res() } }, 30) }); gCheck(tok) }
    await gWait(tok, 650); gDrone('');

    // 2. the agent sets the same question on the dashboard through the real Filters panel
    const steps = gSteps(v);
    if (steps.length || (v.scope && v.scope !== 'om')) {
      gPlace($('#pbSlicers'), 6);
      let missed = [];
      try { missed = await gOperate(tok, v) }
      catch (e) { if (e instanceof GuideStop) throw e; console.warn('guide: filter box step failed', e); missed = ['(slicer)']; pbClose() }
      // check the result against the checked view; if the panel could not set something, set it directly
      const want = { filters: {} }; steps.forEach(s => s.set(want));
      const before = JSON.stringify([...F.piu, ...F.ro, ...F.type, F.status, [...F.bk], F.crit, F.d0, F.d1]);
      gApply(Object.assign({ scope: v.scope, all_tenants: v.all_tenants }, want));
      const after = JSON.stringify([...F.piu, ...F.ro, ...F.type, F.status, [...F.bk], F.crit, F.d0, F.d1]);
      if (missed.length || before !== after) console.info('guide: completed the filters directly', missed);
      // the filter bar now shows what was applied: point at it, with the list and the count
      $$('#fbar .fchip').forEach((c, k) => { c.style.animationDelay = (k * 70) + 'ms'; c.classList.add('g-pop') });
      const n = A.total;
      await gGo(tok, $('#fbar'), `<div class="g-title">Filters applied</div><div class="g-applied">${steps.map(s => `<span><em>${esc(s.label)}</em>${esc(s.value)}</span>`).join('')}</div>
        <b>${fmt(n)}</b> defect${n === 1 ? '' : 's'} in view. <span class="g-dim">They stay in the filter bar above — remove any with ×.</span>`, 1300, 6,
        `Filters applied. ${fmt(n)} defect${n === 1 ? '' : 's'} in view.`);
    }

    // 3. open the page
    const tab = $(`#tabs button[data-p="${v.page}"]`);
    if (tab && CUR !== v.page) { await gPoint(tok, tab, `Opening <b>${esc(GPAGE[v.page])}</b>…`, 450, 4); await gPress(tok, tab); gEl().querySelector('.g-cur').classList.remove('on'); await gWait(tok, 300) }

    // 4. finale
    const list = gDefectsInView(), F2 = gFacts(list);
    if (v.page === 'map' && typeof MAP !== 'undefined' && MAP) {
      const target = F2.n === 1 ? list[0] : F2.worst;
      await gGo(tok, $('#mapwrap'), `The whole selection first…`, 150, -2, false);
      MAPAPI.fit(); await gWait(tok, 1100);
      gPins(F2.late.length ? list.filter(i => DF.od[i]) : list.filter(i => DF.st[i] === 0).concat(list.filter(i => DF.st[i] !== 0)));
      await gWait(tok, 450);
      // then the camera travels along the project's real road to the defect (when its alignment is on file)
      await gRoad(tok, target);
      // and the spotlight closes in on the defect itself
      const focus = gMapPoint(target);
      if (focus) { await gWait(tok, 200); gPlace(focus, 0); setTimeout(() => { if (GUIDE.at === focus) gPlace(focus, 0) }, 900) }   // re-aim once the map has settled
      GUIDE.done = true;
      const sat = BASE !== 'sat' ? [['Satellite view', () => { setBase('sat'); toast('Satellite imagery needs internet; switch back to “India” to work offline') }]] : [];
      // just show it: a short line, the photo, and one spoken sentence — details are one click away
      gTell((F2.n === 1 ? `Here it is.` : `<b>${fmt(F2.n)}</b> defects${F2.late ? `, <b class="g-late">${fmt(F2.late)}</b> past due` : ''} — here's the ${F2.late ? 'most overdue' : 'oldest open'}.`)
        + `<div class="g-fact">${gDefectBrief(target)}</div>${gPhotos(target)}`,
        [['Open details', () => { guideEnd(); openDefect(target) }, true], ...sat, ['Done', () => guideEnd()]], gSayEnd(F2, target));
    } else {
      const target = $(`#p-${v.page} .card`) || $(`#p-${v.page}`);
      GUIDE.done = true;
      await gGo(tok, target, null, 0, 6);
      gTell(F2.n ? `<b>${fmt(F2.n)}</b> defect${F2.n === 1 ? '' : 's'} in view${F2.late ? `, <b class="g-late">${fmt(F2.late)}</b> past due` : ''}.${F2.worst != null ? ` The ${F2.late ? 'most overdue' : 'oldest open'}:<div class="g-fact">${gDefectBrief(F2.worst)}</div>` : ''}` : `This page now shows the same selection.`,
        [F2.worst != null ? ['Open details', () => { const i = F2.worst; guideEnd(); openDefect(i) }, true] : null, ['Done', () => guideEnd(), F2.worst == null]].filter(Boolean),
        F2.n && F2.worst != null ? gSayEnd(F2, F2.worst) : 'Here it is.');
    }
  } catch (e) { if (!(e instanceof GuideStop)) { console.error(e); guideEnd(); askGoView(v) } }
}
function guideSkip() {
  const v = GUIDE.view, done = GUIDE.done; guideEnd();
  if (v && !done) askGoView(v);          // skipping jumps to where the walk would have ended
}
function guideEnd() {
  GUIDE.tok++; const g = $('#guide'); if (!g) return;
  if (window.speechSynthesis) speechSynthesis.cancel();
  if ($('#fpanel').classList.contains('open')) closeSheet();      // stopped while the agent had the Filters panel open
  if (typeof pbClose === 'function' && PB.drop) pbClose();         // v5: or a filter box
  g.querySelector('.g-cur').classList.remove('on');
  g.classList.remove('on'); setTimeout(() => { if (!g.classList.contains('on')) g.hidden = true }, 260);
  $$('.g-pop,.g-glow').forEach(e => e.classList.remove('g-pop', 'g-glow'));
}
