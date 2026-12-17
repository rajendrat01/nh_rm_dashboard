'use strict';
/* =====================================================================
   Highway Pulse – core: decoding, state, filters, aggregations, UI utils
   ===================================================================== */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let LOC = 'en-IN';
const fmt = n => (n == null || Number.isNaN(n)) ? '–' : Number(n).toLocaleString(LOC);
const pc = (x, d) => (x == null || !isFinite(x)) ? '–' : (x * 100).toFixed(d != null ? d : (x > 0 && x < 0.1 ? 1 : 0)) + '%';
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NULLDAY = 65535, EPOCH = Date.UTC(2020, 0, 1), DAYMS = 86400000;
const dayDate = d => d === NULLDAY || d == null || d < 0 ? null : new Date(EPOCH + d * DAYMS);
const dstr = d => { const x = dayDate(d); return x ? x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '' };
const diso = d => { const x = dayDate(d); return x ? x.toISOString().slice(0, 10) : '' };
const dayOf = date => Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - EPOCH) / DAYMS);
const MOD = new Int16Array(NULLDAY + 1).fill(-1);
for (let d = 0; d < 9000; d++) { const x = new Date(EPOCH + d * DAYMS); MOD[d] = (x.getUTCFullYear() - 2020) * 12 + x.getUTCMonth() }
const monIx = d => (d == null || d < 0) ? -1 : MOD[d];
const monStart = m => dayOf(new Date(Date.UTC(2020 + Math.floor(m / 12), m % 12, 1)));
const monLabel = (m, long) => new Date(Date.UTC(2020 + Math.floor(m / 12), m % 12, 1)).toLocaleString('en', { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit', timeZone: 'UTC' });
const monShort = m => new Date(Date.UTC(2020 + Math.floor(m / 12), m % 12, 1)).toLocaleString('en', { month: 'short', timeZone: 'UTC' });

/* ------------------------- decoding ------------------------- */
// Data lives in separate files next to the page (or on the data server), never inside index.html.
//  - over http(s): fetch  <dataUrl><name>.bin   (gzip-compressed binary)
//  - opened as a local file (file://), where browsers block fetch: load <dataUrl><name>.js instead
const HP_CFG = Object.assign({ dataUrl: 'data/' }, window.HP_CONFIG || {});
const gunzipBuf = async u8 => (u8[0] === 0x1f && u8[1] === 0x8b) ? await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : u8.buffer;
async function loadBlob(name, optional) {
  const base = HP_CFG.dataUrl, ver = HP_CFG.version ? '?v=' + encodeURIComponent(HP_CFG.version) : '';
  if (location.protocol !== 'file:') {
    try { const r = await fetch(base + name + '.bin' + ver, { cache: 'default' }); if (r.ok) return await gunzipBuf(new Uint8Array(await r.arrayBuffer())); if (r.status === 404 && optional) return null } catch (e) { }
  }
  await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = base + name + '.js' + ver; sc.onload = res; sc.onerror = () => optional ? res() : rej(new Error('data file “' + name + '” not found in ' + base)); document.head.appendChild(sc) });
  const b64 = (window.HP_DATA || {})[name]; if (!b64) { if (optional) return null; throw new Error('data file “' + name + '” is empty') }
  delete window.HP_DATA[name];
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return await gunzipBuf(u);
}
const gunzipText = id => loadBlob({ 'd-meta': 'meta', 'd-def': 'defects', 'd-img': 'images', 'd-aln': 'align', 'd-geo': 'geo', 'd-reg': 'reg' }[id], id !== 'd-meta' && id !== 'd-def');
function columns(buf, meta) {
  const out = {}, TA = { u1: Uint8Array, u2: Uint16Array, u4: Uint32Array, i4: Int32Array, f4: Float32Array };
  const td = new TextDecoder();
  for (const k in meta) {
    const m = meta[k];
    out[k] = m.t === 'str' ? td.decode(new Uint8Array(buf, m.o, m.l)).split('\n') : new TA[m.t](buf, m.o, m.n);
  }
  return out;
}
function loadMsg(t, p) { $('#lmsg').textContent = t; if (p != null) $('#lbar').style.width = p + '%' }

/* ------------------------- data model ------------------------- */
const M = {};          // meta (projects, inspections, dicts)
const DF = {};         // defect columns
let N = 0, TODAY = 0, ASOF = null, IMG = null, ALN = null, GEO = null, REG = null;
let PROJ = null;
// closed defects with no closed date: use last-updated date as the closing proxy
const closeDay = i => DF.st[i] !== 1 ? NULLDAY : (DF.cd[i] !== NULLDAY ? DF.cd[i] : (DF.ud ? DF.ud[i] : NULLDAY));       // project (UCC) table, decoded
const BK = ['Closed', 'ATR not submitted by contractor', 'ATR pending verification by AE/IE', 'ATR rejected by AE/IE'];
const BKV = ['--good', '--serious', '--warn', '--crit'];

async function loadAll() {
  loadMsg('Loading project and inspection data…', 8);
  const meta = JSON.parse(new TextDecoder().decode(await gunzipText('d-meta')));
  Object.assign(M, meta);
  loadMsg('Loading 8 lakh+ defect records…', 25);
  const dbuf = await gunzipText('d-def');
  Object.assign(DF, columns(dbuf, meta.defects));
  N = DF.st.length;
  // ids: delta decode
  const id = new Int32Array(N); let acc = 0; for (let i = 0; i < N; i++) { acc += DF.id[i]; id[i] = acc } DF.id = id;
  // coordinates: dequantise
  const la = new Float32Array(N), lo = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = DF.la[i], b = DF.lo[i];
    la[i] = a ? 6 + (a - 1) / 65534 * 31.6 : NaN; lo[i] = b ? 68 + (b - 1) / 65534 * 29.6 : NaN;
  }
  DF.lat = la; DF.lon = lo;
  loadMsg('Preparing projects…', 55);
  buildProjects();
  // asof is an IST wall-clock timestamp from Redshift
  ASOF = new Date(meta.asof.replace(' ', 'T').slice(0, 19) + '+05:30');
  TODAY = dayOf(new Date(meta.asof.slice(0, 10) + 'T00:00:00Z'));
  // derived: bucket + overdue
  const cs = M.dicts.cs, ae = M.dicts.ae;
  const csSub = cs.map(v => v === 'Defect Submitted' || v === 'EOT Submitted' || v === '');
  const csAtr = cs.map(v => v === 'ATR Submitted');
  const aePend = ae.map(v => v === 'Pending Approval');
  DF.bk = new Uint8Array(N); DF.od = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (DF.st[i] === 1) { DF.bk[i] = 0; continue }
    const c = DF.cs[i];
    DF.bk[i] = csSub[c] ? 1 : csAtr[c] ? (aePend[DF.ae[i]] ? 2 : 3) : 1;
    if (DF.dd[i] !== NULLDAY && DF.dd[i] < TODAY) DF.od[i] = 1;
  }
  loadMsg('Preparing map and photos…', 75);
  const ab = await gunzipText('d-aln'); if (ab && M.align) ALN = columns(ab, M.align);
  const gb = await gunzipText('d-geo'); if (gb) { GEO = JSON.parse(new TextDecoder().decode(gb)); const rb = await gunzipText('d-reg'); if (rb) REG = columns(rb, GEO.reg) }
  loadMsg('Ready', 100);
}
// photo links are large and only needed for detail views: load them after the dashboard is up
async function loadImagesLater() {
  try { const ib = await gunzipText('d-img'); if (ib && M.images) { IMG = columns(ib, M.images); if (typeof CUR !== 'undefined' && CUR === 'defects' && PAGES.defects) PAGES.defects() } } catch (e) { console.warn('photo links not loaded', e) }
}

function buildProjects() {
  const P = M.projects, n = P.ucc_id.length;
  const dec = k => { const c = P[k].c, v = P[k].v; return { c: Uint16Array.from(c), v } };
  PROJ = { n, ucc: P.ucc, upc: P.upc, name: P.name, ct: P.ct, len: P.len, launch: P.launch, ex: P.ex, ruleIn: P.rule_in,
    scopeCC: Uint8Array.from(P.scope), scopePCC: Uint8Array.from(P.scope_pcc) };
  for (const k of ['tenant_name', 'ro_name', 'piu_name', 'state_name', 'corridor_name', 'nh_number', 'agency_name', 'implementation_mode', 'project_status', 'work_type', 'eligibility_reason'])
    PROJ[k] = dec(k);
  // UPC index
  const upcIx = new Map(); PROJ.u = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = P.upc[i] || ('#' + i); if (!upcIx.has(k)) upcIx.set(k, upcIx.size); PROJ.u[i] = upcIx.get(k) }
  PROJ.nU = upcIx.size; PROJ.upcList = [...upcIx.keys()];
  // NH tokens
  const nhv = PROJ.nh_number.v; PROJ.nhTok = nhv.map(s => s ? s.split(',').map(x => x.trim()).filter(Boolean) : []);
  const tokSet = new Set(); PROJ.nhTok.forEach(a => a.forEach(t => tokSet.add(t)));
  PROJ.nhAll = [...tokSet].sort((a, b) => (parseFloat(a) || 1e9) - (parseFloat(b) || 1e9) || a.localeCompare(b));
  // RO list (by name)
  PROJ.roName = i => PROJ.ro_name.v[PROJ.ro_name.c[i]] || '(RO not set)';
  PROJ.piuName = i => PROJ.piu_name.v[PROJ.piu_name.c[i]] || '(PIU not set)';
  // UPC display name: prefer an O&M contract's project name
  PROJ.upcName = new Array(PROJ.nU).fill('');
  for (let i = 0; i < n; i++) { const u = PROJ.u[i]; if (!PROJ.upcName[u] || PROJ.ct[i] === 3) PROJ.upcName[u] = P.name[i] || PROJ.upcName[u] }
}

/* ------------------------- filters ------------------------- */
const DIMS = [   // project-level dimensions
  { k: 'tenant', label: 'Tenant', col: 'tenant_name' },
  { k: 'ro', label: 'Regional Office', col: 'ro_name' },
  { k: 'piu', label: 'PIU', col: 'piu_name' },
  { k: 'state', label: 'State', col: 'state_name' },
  { k: 'corridor', label: 'Corridor', col: 'corridor_name' },
  { k: 'nh', label: 'National Highway', col: null },
  { k: 'agency', label: 'Agency / Concessionaire', col: 'agency_name' },
  { k: 'mode', label: 'Implementation mode', col: 'implementation_mode' },
  { k: 'upc', label: 'Project (UPC)', col: null },
];
const DDIMS = [  // defect-level dimensions
  { k: 'src', label: 'Source', dict: 'so' },
  { k: 'type', label: 'Defect type', dict: 't1' },
  { k: 'asset', label: 'Asset', dict: 'as' },
];
const F = { scope: 'om', rule: 'cc', status: null, bk: new Set(), crit: false, d0: null, d1: null, validSrc: true, mon: new Set() };   // v5: mon = chosen months (month index), any combination
for (const d of DIMS) F[d.k] = new Set();
for (const d of DDIMS) F[d.k] = new Set();

let PM = null, DM = null, IM = null, NDM = 0;   // masks
let A = null;                                    // aggregates of current selection
const listeners = [];
function onChange(fn) { listeners.push(fn) }

function setDefaultFilters() {
  for (const d of DIMS) F[d.k].clear(); for (const d of DDIMS) F[d.k].clear();
  F.status = null; F.bk.clear(); F.crit = false; F.d0 = F.d1 = null; F.mon.clear(); F.validSrc = true; F.rule = 'cc';
  const nhai = PROJ.tenant_name.v.indexOf('NHAI'); if (nhai > 0) F.tenant.add(nhai);
}

function computeMasks() {
  const n = PROJ.n, scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC;
  PM = new Uint8Array(n);
  const sets = DIMS.filter(d => d.col && F[d.k].size).map(d => [PROJ[d.col].c, F[d.k]]);
  const nhSel = F.nh.size ? F.nh : null, upcSel = F.upc.size ? F.upc : null;
  for (let i = 0; i < n; i++) {
    const s = scopeArr[i];
    if (F.scope === 'om' && !s) continue;
    if (F.scope === 'oth' && s) continue;
    let ok = true;
    for (const [c, set] of sets) if (!set.has(c[i])) { ok = false; break }
    if (!ok) continue;
    if (nhSel && !PROJ.nhTok[PROJ.nh_number.c[i]].some(t => nhSel.has(t))) continue;
    if (upcSel && !upcSel.has(PROJ.u[i])) continue;
    PM[i] = 1;
  }
  DM = new Uint8Array(N); NDM = 0;
  const src = F.src.size ? F.src : null, ty = F.type.size ? F.type : null, as = F.asset.size ? F.asset : null, bk = F.bk.size ? F.bk : null;
  const d0 = F.d0 == null ? -1 : F.d0, d1 = F.d1 == null ? 1e9 : F.d1, st = F.status, mon = F.mon.size ? F.mon : null;
  for (let i = 0; i < N; i++) {
    const p = DF.p[i]; if (p === 65535 || !PM[p]) continue;
    if (F.validSrc && !DF.sf[i]) continue;
    if (src && !src.has(DF.so[i])) continue;
    if (ty && !ty.has(DF.t1[i])) continue;
    if (as && !as.has(DF.as[i])) continue;
    if (bk && !bk.has(DF.bk[i])) continue;
    if (F.crit && !DF.cr[i]) continue;
    const r = DF.rd[i]; if (r < d0 || r > d1) continue;
    if (mon && !mon.has(MOD[r])) continue;
    if (st) {
      const open = DF.st[i] === 0;
      if (st === 'open' && !open) continue;
      if (st === 'closed' && open) continue;
      if (st === 'over' && !(open && DF.od[i])) continue;
      if (st === 'intime' && !(open && !DF.od[i])) continue;
    }
    DM[i] = 1; NDM++;
  }
  // inspections
  const I = M.inspections, ni = I.id.length; IM = new Uint8Array(ni);
  for (let j = 0; j < ni; j++) {
    const p = I.p[j]; if (p < 0 || !PM[p]) continue;
    const c = I.cd[j];
    if ((F.d0 != null || F.d1 != null) && (c === NULLDAY || c < d0 || c > d1)) continue;
    if (mon && (c === NULLDAY || !mon.has(MOD[c]))) continue;
    IM[j] = 1;
  }
}

/* ------------------------- aggregations ------------------------- */
function hist() { return new Uint32Array(2001) }
function hmed(h) { let t = 0; for (const v of h) t += v; if (!t) return null; let c = 0; for (let i = 0; i < h.length; i++) { c += h[i]; if (c >= t / 2) return i } return null }

function aggregate() {
  const nRO = PROJ.ro_name.v.length;
  const a = { total: 0, open: 0, closed: 0, over: 0, critOpen: 0, bk: [0, 0, 0, 0], bkOver: [0, 0, 0, 0], closeH: hist(),
    ro: [], src: new Map(), type: new Map(), upcDef: new Uint32Array(PROJ.nU), ucc: null };
  for (let r = 0; r < nRO; r++) a.ro.push({ r, open: 0, over: 0, total: 0, age: [0, 0, 0, 0, 0], h: hist(), crit: 0 });
  const U = PROJ.n, ucc = { t: new Uint32Array(U), o: new Uint32Array(U), od: new Uint32Array(U), b1: new Uint32Array(U), b2: new Uint32Array(U), b3: new Uint32Array(U), cl: new Uint32Array(U), last: new Uint16Array(U) };
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue;
    const p = DF.p[i], r = PROJ.ro_name.c[p], R = a.ro[r];
    a.total++; R.total++; ucc.t[p]++; a.upcDef[PROJ.u[p]]++;
    if (DF.rd[i] !== NULLDAY && DF.rd[i] > ucc.last[p]) ucc.last[p] = DF.rd[i];
    const b = DF.bk[i];
    if (b === 0) {
      a.closed++; ucc.cl[p]++;
      if (DF.cd[i] !== NULLDAY && DF.rd[i] !== NULLDAY) { const dd = Math.min(2000, Math.max(0, DF.cd[i] - DF.rd[i])); a.closeH[dd]++; R.h[dd]++ }
    } else {
      a.open++; R.open++; ucc.o[p]++; a.bk[b]++;
      if (b === 1) ucc.b1[p]++; else if (b === 2) ucc.b2[p]++; else ucc.b3[p]++;
      const age = TODAY - DF.rd[i];
      R.age[age <= 7 ? 0 : age <= 30 ? 1 : age <= 90 ? 2 : age <= 180 ? 3 : 4]++;
      if (DF.od[i]) { a.over++; R.over++; a.bkOver[b]++; ucc.od[p]++ }
      if (DF.cr[i]) { a.critOpen++; R.crit++ }
      const s = DF.so[i]; a.src.set(s, (a.src.get(s) || 0) + 1);
      const t = DF.t1[i]; a.type.set(t, (a.type.get(t) || 0) + 1);
    }
  }
  a.bk[0] = a.closed;
  a.medClose = hmed(a.closeH);
  a.ro.forEach(R => R.med = hmed(R.h));
  a.ucc = ucc;
  // project universe
  const scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC;
  const bench = new Uint8Array(PROJ.nU), sel = new Uint8Array(PROJ.nU);
  for (let i = 0; i < PROJ.n; i++) if (PM[i]) { sel[PROJ.u[i]] = 1; if (scopeArr[i]) bench[PROJ.u[i]] = 1 }
  let nb = 0, nwd = 0, nns = 0, nproj = 0;
  for (let u = 0; u < PROJ.nU; u++) {
    const hasD = a.upcDef[u] > 0;
    if (bench[u]) { nb++; if (!BASE_UPC_DEF[u]) nns++ }
    if (hasD) nwd++;
    if (bench[u] || hasD) nproj++;
  }
  a.bench = bench; a.selU = sel; a.nBench = nb; a.nWithDef = nwd; a.nNotStarted = nns; a.nProj = nproj;
  // length under O&M: qualifying contracts in selection
  let L = 0; for (let i = 0; i < PROJ.n; i++) if (PM[i] && PROJ.ruleIn[i] && PROJ.len[i] > 0 && scopeArr[i]) L += PROJ.len[i];
  a.lenKm = L;
  // monthly trend (raised / closed) for last 24 months
  const m1 = monIx(TODAY), m0 = m1 - 23; a.trend = { m0, raised: new Uint32Array(24), closed: new Uint32Array(24) };
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue;
    const mr = monIx(DF.rd[i]) - m0; if (mr >= 0 && mr < 24) a.trend.raised[mr]++;
    const cdx = closeDay(i); if (cdx !== NULLDAY) { const mc = monIx(cdx) - m0; if (mc >= 0 && mc < 24) a.trend.closed[mc]++ }
  }
  // joint inspections: distinct UPC per RO per month (last 12 months), counted from launch date
  const I = M.inspections, mm0 = m1 - 11;
  a.jiMon = mm0;
  const roU = Array.from({ length: nRO }, () => Array.from({ length: 12 }, () => new Set()));
  for (let j = 0; j < I.id.length; j++) {
    if (!IM[j] || I.cd[j] === NULLDAY) continue;
    const p = I.p[j], L0 = PROJ.launch[p]; if (L0 >= 0 && I.cd[j] < L0) continue;
    const m = monIx(I.cd[j]) - mm0; if (m < 0 || m > 11) continue;
    roU[PROJ.ro_name.c[p]][m].add(PROJ.u[p]);
  }
  const roProj = Array.from({ length: nRO }, () => new Set());
  for (let i = 0; i < PROJ.n; i++) if (PM[i] && (bench[PROJ.u[i]] || a.upcDef[PROJ.u[i]])) roProj[PROJ.ro_name.c[i]].add(PROJ.u[i]);
  a.ro.forEach(R => { R.proj = roProj[R.r].size; R.ji = roU[R.r].map(s => R.proj ? s.size / R.proj : 0); R.jiN = roU[R.r].map(s => s.size) });
  A = a;
}
let BASE_UPC_DEF = null;   // defects per UPC with valid source, no other filters (for "not started")
function baseCounts() {
  BASE_UPC_DEF = new Uint32Array(PROJ.nU);
  for (let i = 0; i < N; i++) { const p = DF.p[i]; if (p !== 65535 && DF.sf[i]) BASE_UPC_DEF[PROJ.u[p]]++ }
}

/* ------------------------- UI utils ------------------------- */
const tip = () => $('#tip');
function showTip(e, html) { const t = tip(); t.innerHTML = html; t.style.opacity = 1; const w = t.offsetWidth, h = t.offsetHeight; let x = e.clientX + 14, y = e.clientY + 14; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y + h > innerHeight - 8) y = e.clientY - h - 14; t.style.left = x + 'px'; t.style.top = y + 'px' }
function hideTip() { tip().style.opacity = 0 }
const row = (a, b) => `<div class="r"><span>${a}</span><span class="num">${b}</span></div>`;
function hoverable(el, fn) { el.addEventListener('mousemove', e => { const h = fn(e); if (h) showTip(e, h); else hideTip() }); el.addEventListener('mouseleave', hideTip) }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 2600) }
function imgUrl(k) { if (!k) return null; return k[0] === '@' ? k.slice(1) : M.img_prefix + k }
function defImg(i) { return IMG ? imgUrl(IMG.d[i]) : null }
function atrImg(i) { return IMG ? imgUrl(IMG.a[i]) : null }
function chain(m) { if (m < 0) return ''; const k = Math.floor(m / 1000), r = m % 1000; return k + '+' + String(r).padStart(3, '0') }
function statusHtml(i) {
  if (DF.st[i] === 1) return `<span class="status"><i class="dot" style="background:var(--good)"></i>Closed</span>`;
  return DF.od[i] ? `<span class="status"><i class="dot" style="background:var(--crit)"></i>Open · past due</span>` : `<span class="status"><i class="dot" style="background:var(--warn)"></i>Open</span>`;
}
function dueText(i) {
  if (DF.st[i] === 1) { const d = DF.cd[i] !== NULLDAY && DF.rd[i] !== NULLDAY ? DF.cd[i] - DF.rd[i] : null; return d == null ? '' : `closed in ${d} d` }
  if (DF.dd[i] === NULLDAY) return '';
  const d = DF.dd[i] - TODAY; return d < 0 ? `${-d} d past due` : d === 0 ? 'due today' : `${d} d left`;
}
function csvDownload(name, header, rows) {
  const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v };
  const parts = [header.map(q).join(',') + '\n'];
  for (let i = 0; i < rows.length; i += 5000) parts.push(rows.slice(i, i + 5000).map(r => r.map(q).join(',')).join('\n') + '\n');
  const blob = new Blob(['﻿', ...parts], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500);
  toast(`Exported ${fmt(rows.length)} rows → ${name}`);
}
const stamp = () => ASOF.toISOString().slice(0, 10);
