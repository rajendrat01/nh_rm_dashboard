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

/* =====================================================================
   Shell: navigation, filter bar + sheet, refresh cycle, defect drawer
   ===================================================================== */
const PAGES = {}; let CUR = 'dash'; const DIRTY = new Set();
function registerPage(k, render) { PAGES[k] = render }
function showPage(k) {
  document.body.classList.toggle('pbmode', k === 'dash' || k === 'defects' || k === 'inspections');   // v5: Power BI look on these pages only
  CUR = k; $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.p === k));
  $$('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + k));
  if (DIRTY.has(k) || !PAGES[k]._done) { PAGES[k](); PAGES[k]._done = true; DIRTY.delete(k) }
  if (k === 'map' && window.MAPAPI) MAPAPI.resize();
  try { localStorage.setItem('hp.page', k) } catch (e) { }
}
function refresh() {
  computeMasks(); aggregate(); renderFbar();
  Object.keys(PAGES).forEach(k => DIRTY.add(k));
  DIRTY.delete(CUR); PAGES[CUR](); PAGES[CUR]._done = true;
}

/* ------------------------- filter bar ------------------------- */
const STATUS_LBL = { open: 'Open', over: 'Open · past due', intime: 'Open · within time', closed: 'Closed' };
function dimName(d, code) { return d.k === 'nh' ? 'NH ' + code : d.k === 'upc' ? PROJ.upcList[code] : PROJ[d.col].v[code] }
function renderChips() {
  const fb = $('#fbar'); const chips = [];
  for (const d of DIMS) if (F[d.k].size) {
    const names = [...F[d.k]].map(c => dimName(d, c));
    chips.push([d.label, names.length > 2 ? names.slice(0, 2).join(', ') + ` +${names.length - 2}` : names.join(', '), () => F[d.k].clear()]);
  }
  for (const d of DDIMS) if (F[d.k].size) {
    const names = [...F[d.k]].map(c => M.dicts[d.dict][c]);
    chips.push([d.label, names.length > 2 ? names.slice(0, 2).join(', ') + ` +${names.length - 2}` : names.join(', '), () => F[d.k].clear()]);
  }
  if (F.status) chips.push(['Status', STATUS_LBL[F.status], () => F.status = null]);
  if (F.bk.size) chips.push(['ATR stage', [...F.bk].map(b => BK[b]).join(', '), () => F.bk.clear()]);
  if (F.crit) chips.push(['Critical', 'only critical', () => F.crit = false]);
  if (F.d0 != null || F.d1 != null) chips.push(['Raised', `${F.d0 != null ? dstr(F.d0) : 'start'} → ${F.d1 != null ? dstr(F.d1) : 'today'}`, () => { F.d0 = F.d1 = null }]);
  if (F.mon.size) { const ms = [...F.mon].sort((a, b) => b - a).map(m => monLabel(m)); chips.push(['Month', ms.length > 3 ? ms.slice(0, 3).join(', ') + ` +${ms.length - 3}` : ms.join(', '), () => F.mon.clear()]) }
  if (!F.validSrc) chips.push(['Source rule', 'all defects (incl. invalid source)', () => F.validSrc = true]);
  if (F.rule === 'pcc') chips.push(['O&M rule', "incl. 'PCC Issued, CC Pending'", () => F.rule = 'cc']);
  fb.innerHTML = `<button class="fbtn" id="fOpen"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>More filters</button>` +
    chips.map((c, i) => `<span class="fchip">${esc(c[0])}: <b title="${esc(c[1])}">${esc(c[1])}</b><button data-i="${i}" aria-label="Remove">×</button></span>`).join('') +
    (chips.length ? `<button class="fclear" id="fClear">Clear all</button>` : '') +
    `<span class="fmeta"><b class="num">${fmt(A.total)}</b> defects · <b class="num">${fmt(A.nProj)}</b> projects in view</span>`;
  $('#fOpen').onclick = openSheet;
  fb.querySelectorAll('.fchip button').forEach(b => b.onclick = () => { chips[+b.dataset.i][2](); refresh() });
  const fc = $('#fClear'); if (fc) fc.onclick = () => { setDefaultFilters(); F.tenant.clear(); refresh() };
}

/* ------------------------- filter sheet ------------------------- */
let DRAFT = null;
function cloneF() { const o = {}; for (const k in F) o[k] = F[k] instanceof Set ? new Set(F[k]) : F[k]; return o }
function openSheet() { DRAFT = cloneF(); renderSheet(); $('#fpanel').classList.add('open') }
function closeSheet() { $('#fpanel').classList.remove('open') }
// cascading filters: a project counts for an option only if it passes the scope and every OTHER selected project filter
function projPass(i, D, skip) {
  const scopeArr = D.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC;
  if (D.scope === 'om' && !scopeArr[i]) return false;
  if (D.scope === 'oth' && scopeArr[i]) return false;
  for (const d of DIMS) {
    if (d.k === skip || !D[d.k].size) continue;
    if (d.col) { if (!D[d.k].has(PROJ[d.col].c[i])) return false }
    else if (d.k === 'nh') { if (!PROJ.nhTok[PROJ.nh_number.c[i]].some(t => D.nh.has(t))) return false }
    else if (d.k === 'upc') { if (!D.upc.has(PROJ.u[i])) return false }
  }
  return true;
}
function optionCounts(d, D) {
  const cnt = new Map(), c = d.col ? PROJ[d.col].c : null;
  for (let i = 0; i < PROJ.n; i++) {
    if (!projPass(i, D, d.k)) continue;
    if (c) cnt.set(c[i], (cnt.get(c[i]) || 0) + 1);
    else if (d.k === 'nh') PROJ.nhTok[PROJ.nh_number.c[i]].forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1));
    else if (d.k === 'upc') cnt.set(PROJ.u[i], (cnt.get(PROJ.u[i]) || 0) + 1);
  }
  return cnt;
}
function renderSheet() {
  const D = DRAFT; let h = '';
  h += `<div class="fgrp"><h4>Defect status</h4><div class="pills" data-g="status">${[['', 'Any'], ['open', 'Open'], ['over', 'Open · past due'], ['intime', 'Open · within time'], ['closed', 'Closed']].map(([v, l]) => `<button data-v="${v}" class="${(D.status || '') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
  h += `<div class="fgrp"><h4>ATR stage</h4><div class="pills" data-g="bk">${BK.map((l, i) => `<button data-v="${i}" class="${D.bk.has(i) ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="pills" style="margin-top:8px"><button data-g="crit" class="${D.crit ? 'on' : ''}">Only critical defects</button></div></div>`;
  h += `<div class="fgrp"><h4>Defect raised between</h4><div class="drow"><input type="date" id="fd0" value="${D.d0 != null ? diso(D.d0) : ''}"><span>→</span><input type="date" id="fd1" value="${D.d1 != null ? diso(D.d1) : ''}"></div>
        <div class="pills" style="margin-top:8px">${[['m', 'This month'], ['l', 'Last month'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['y', 'This year'], ['', 'All time']].map(([v, l]) => `<button data-q="${v}">${l}</button>`).join('')}</div></div>`;
  const listGrp = (d, opts, sel) => `<div class="fgrp"><h4>${d.label}<button data-clr="${d.k}">${sel.size ? 'Clear (' + sel.size + ')' : ''}</button></h4>
      ${opts.length > 8 ? `<input class="fsearch" data-s="${d.k}" placeholder="Search ${d.label.toLowerCase()}…">` : ''}
      <div class="flist" data-l="${d.k}">${opts.map(([v, l, c]) => `<label data-t="${esc(String(l).toLowerCase())}"><input type="checkbox" data-k="${d.k}" value="${v}" ${sel.has(v) ? 'checked' : ''}> ${esc(l)}${c != null ? `<span class="c">${fmt(c)}</span>` : ''}</label>`).join('')}</div></div>`;
  for (const d of DIMS) {
    let opts;
    const cnt = optionCounts(d, D);
    if (d.k === 'nh') opts = PROJ.nhAll.filter(t => cnt.has(t) || D.nh.has(t)).map(t => [t, 'NH ' + t, cnt.get(t) || 0]);
    else if (d.k === 'upc') {
      const seen = new Map(); for (const u of new Set([...cnt.keys(), ...D.upc])) seen.set(u, PROJ.upcList[u] + ' – ' + PROJ.upcName[u]);
      opts = [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1])).slice(0, 4000).map(([v, l]) => [v, l, null]);
    } else opts = PROJ[d.col].v.map((l, i) => [i, l || '(not set)', cnt.get(i) || 0]).filter(o => o[2] > 0 || D[d.k].has(o[0])).sort((a, b) => String(a[1]).localeCompare(b[1]));
    h += listGrp(d, opts, D[d.k]);
  }
  for (const d of DDIMS) {
    const cnt = new Map(); const col = DF[d.dict]; for (let i = 0; i < N; i++) if (DM[i]) cnt.set(col[i], (cnt.get(col[i]) || 0) + 1);
    const opts = M.dicts[d.dict].map((l, i) => [i, l || '(not set)', cnt.get(i) || 0]).filter(o => o[2] > 0 || D[d.k].has(o[0])).sort((a, b) => b[2] - a[2]);
    h += listGrp(d, opts, D[d.k]);
  }
  h += `<div class="fgrp"><h4>Report rules</h4>
     <div class="pills"><button data-g="validSrc" class="${D.validSrc ? 'on' : ''}">Apply source rule (as current report)</button></div>
     <div style="color:var(--muted);font-size:12px;margin:6px 0 10px">NHAI/NHIDCL defects need a source; MoRTH DAMS defects are excluded.</div>
     <div class="pills" data-g="rule"><button data-v="cc" class="${D.rule === 'cc' ? 'on' : ''}">O&amp;M rule: 'CC Issued' (current)</button><button data-v="pcc" class="${D.rule === 'pcc' ? 'on' : ''}">+ 'PCC Issued, CC Pending' (older rule)</button></div></div>`;
  const body = $('#fpBody'); body.innerHTML = h;
  body.querySelectorAll('[data-g="status"] button').forEach(b => b.onclick = () => { D.status = b.dataset.v || null; renderSheet() });
  body.querySelectorAll('[data-g="bk"] button').forEach(b => b.onclick = () => { const v = +b.dataset.v; D.bk.has(v) ? D.bk.delete(v) : D.bk.add(v); renderSheet() });
  body.querySelector('[data-g="crit"]').onclick = () => { D.crit = !D.crit; renderSheet() };
  body.querySelector('[data-g="validSrc"]').onclick = () => { D.validSrc = !D.validSrc; renderSheet() };
  body.querySelectorAll('[data-g="rule"] button').forEach(b => b.onclick = () => { D.rule = b.dataset.v; renderSheet() });
  body.querySelectorAll('input[type=checkbox][data-k]').forEach(c => c.onchange = () => {
    const k = c.dataset.k; const v = k === 'nh' ? c.value : +c.value; c.checked ? D[k].add(v) : D[k].delete(v);
    if (DIMS.some(d => d.k === k)) { const st = body.scrollTop, q = [...body.querySelectorAll('.fsearch')].map(i => [i.dataset.s, i.value]); renderSheet(); body.scrollTop = st; q.forEach(([k2, v2]) => { const i = body.querySelector(`.fsearch[data-s="${k2}"]`); if (i && v2) { i.value = v2; i.oninput() } }) }
  });
  body.querySelectorAll('[data-clr]').forEach(b => b.onclick = () => { D[b.dataset.clr].clear(); renderSheet() });
  body.querySelectorAll('.fsearch').forEach(inp => inp.oninput = () => { const q = inp.value.toLowerCase(); body.querySelectorAll(`[data-l="${inp.dataset.s}"] label`).forEach(l => l.style.display = l.dataset.t.includes(q) ? '' : 'none') });
  $('#fd0').onchange = e => D.d0 = e.target.value ? dayOf(new Date(e.target.value + 'T00:00:00Z')) : null;
  $('#fd1').onchange = e => D.d1 = e.target.value ? dayOf(new Date(e.target.value + 'T00:00:00Z')) : null;
  body.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    const q = b.dataset.q, m = monIx(TODAY);
    if (q === 'm') { D.d0 = monStart(m); D.d1 = TODAY } else if (q === 'l') { D.d0 = monStart(m - 1); D.d1 = monStart(m) - 1 }
    else if (q === '30' || q === '90') { D.d0 = TODAY - +q; D.d1 = TODAY } else if (q === 'y') { D.d0 = monStart(m - (m % 12)); D.d1 = TODAY } else { D.d0 = D.d1 = null }
    renderSheet();
  });
}
function applySheet() { for (const k in DRAFT) F[k] = DRAFT[k]; closeSheet(); refresh() }

/* ------------------------- cross-filter helpers ------------------------- */
function toggleIn(set, v) { if (set.size === 1 && set.has(v)) set.clear(); else { set.clear(); set.add(v) } refresh() }

/* ------------------------- defect drawer ------------------------- */
function openDefect(i) {
  const p = DF.p[i], pj = p !== 65535;
  const im1 = defImg(i), im2 = atrImg(i);
  const dict = (k) => M.dicts[k][DF[k][i]] || '–';
  $('#dwTitle').innerHTML = `<div style="font-size:12px;color:var(--muted)">Defect ${fmt(DF.id[i])}</div><div style="font-size:18px;font-weight:700">${esc(DF.code[i])}</div>`;
  const imgBox = (u, cap) => `<div class="dimg"><span class="cap">${cap}</span>${u ? `<img src="${esc(u)}" alt="${cap}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'na',textContent:'Photo could not be loaded'}))"><a class="open" href="${esc(u)}" target="_blank" rel="noopener">Open original ↗</a>` : `<div class="na">No photo on record</div>`}</div>`;
  const b = DF.bk[i], open = DF.st[i] === 0;
  const steps = [
    ['Raised', dstr(DF.rd[i]), 'done'],
    ['ATR submitted', DF.ats[i] !== NULLDAY ? dstr(DF.ats[i]) + (DF.dd[i] !== NULLDAY && DF.ats[i] <= DF.dd[i] ? ' · on time' : '') : (b === 1 ? 'pending' : ''), DF.ats[i] !== NULLDAY || b > 1 || !open ? 'done' : 'now'],
    ['AE/IE review', DF.atv[i] !== NULLDAY ? dstr(DF.atv[i]) + (b === 3 ? ' · rejected' : '') : (b === 2 ? 'pending' : ''), b === 3 ? 'bad' : (!open ? 'done' : b === 2 ? 'now' : '')],
    open ? ['Not closed yet', DF.dd[i] !== NULLDAY ? 'due ' + dstr(DF.dd[i]) + (DF.od[i] ? ' · <span style="color:var(--crit)">' + dueText(i) + '</span>' : '') : 'no due date', DF.od[i] ? 'late' : '']
         : ['Closed', DF.cd[i] !== NULLDAY ? dstr(DF.cd[i]) : '', 'done'],
  ];
  const kv = [
    ['Status', statusHtml(i)], ['ATR stage', BK[b]], ['Due', dstr(DF.dd[i]) + (dueText(i) ? ` · ${dueText(i)}` : '')],
    ['Defect type', esc(dict('ty'))], ['Reported as', esc(dict('t1'))], ['Asset', esc(dict('as'))],
    ['Source', esc(dict('so'))], ['Critical', DF.cr[i] ? '<span class="badge crit">Critical</span>' : 'No'], ['Side', esc(dict('sd'))],
    ['Contractor stage', esc(dict('cs'))], ['AE/IE stage', esc(dict('ae'))], ['ATR status', esc(dict('ast'))],
    ['Regional Office', pj ? esc(PROJ.roName(p)) : '–'], ['PIU', pj ? esc(PROJ.piuName(p)) : '–'], ['State', pj ? esc(PROJ.state_name.v[PROJ.state_name.c[p]] || '–') : '–'],
    ['UCC', pj ? esc(PROJ.ucc[p]) : '–'], ['UPC', pj ? esc(PROJ.upc[p]) : '–'], ['Tenant', pj ? esc(PROJ.tenant_name.v[PROJ.tenant_name.c[p]] || 'NHAI') : '–'],
    ['Project', pj ? esc(PROJ.name[p]) : '–'], ['Corridor', pj ? esc(PROJ.corridor_name.v[PROJ.corridor_name.c[p]] || '–') : '–'], ['NH', pj ? esc(PROJ.nh_number.v[PROJ.nh_number.c[p]] || '–') : '–'],
    ['Chainage', `${chain(DF.sc[i])}${DF.ec[i] >= 0 ? ' → ' + chain(DF.ec[i]) : ''}`], ['Location', isNaN(DF.lat[i]) ? '–' : `<a href="https://www.google.com/maps?q=${DF.lat[i].toFixed(5)},${DF.lon[i].toFixed(5)}" target="_blank" rel="noopener">${DF.lat[i].toFixed(4)}, ${DF.lon[i].toFixed(4)} ↗</a>`], ['Last updated', dstr(DF.ud[i])],
    ['Inspection', DF.ins[i] >= 0 ? esc(inspCode(DF.ins[i])) : '–'], ['Project scope', pj ? ((F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC)[p] ? '<span class="badge om">O&amp;M</span>' : '<span class="badge oth">Other maintenance</span>') : '–'], ['Mode', pj ? esc(PROJ.implementation_mode.v[PROJ.implementation_mode.c[p]] || '–') : '–'],
  ];
  $('#dwBody').innerHTML = `<div class="dimgs">${imgBox(im1, 'Defect photo')}${imgBox(im2, 'Repair photo (ATR)' + (open ? (b === 2 ? ' · awaiting AE/IE check' : b === 3 ? ' · rejected' : '') : ' · verified'))}</div>
    <div class="timeline">${steps.map(s => `<div class="st ${s[2]}"><i></i><b>${s[0]}</b>${s[1] || '&nbsp;'}</div>`).join('')}</div>
    <div class="kv" style="margin-top:14px">${kv.map(k => `<div><small>${k[0]}</small><b>${k[1] || '–'}</b></div>`).join('')}</div>`;
  $('#drawer').classList.add('open');
}
let INSP_CODE = null;
function inspCode(id) { if (!INSP_CODE) { INSP_CODE = new Map(); M.inspections.id.forEach((x, j) => INSP_CODE.set(x, M.inspections.code[j])) } return INSP_CODE.get(id) || ('#' + id) }

/* ------------------------- wiring ------------------------- */
function wireShell() {
  $$('#tabs button').forEach(b => b.onclick = () => showPage(b.dataset.p));
  $$('#scopeSeg button').forEach(b => b.onclick = () => { F.scope = b.dataset.v; $$('#scopeSeg button').forEach(x => x.classList.toggle('on', x === b)); refresh() });
  $('#btnTheme').onclick = () => { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'light' ? 'dark' : 'light'; try { localStorage.setItem('hp.theme', r.dataset.theme) } catch (e) { } Object.keys(PAGES).forEach(k => DIRTY.add(k)); DIRTY.delete(CUR); PAGES[CUR](); if (window.MAPAPI) MAPAPI.theme() };
  $('#btnFmt').onclick = () => { LOC = LOC === 'en-IN' ? 'en-US' : 'en-IN'; $('#btnFmt').textContent = LOC === 'en-IN' ? '1,23,456' : '123,456'; refresh() };
  $('#fpClose').onclick = closeSheet; $('#fpanel .scrim').onclick = closeSheet; $('#fpApply').onclick = applySheet;
  $('#fpReset').onclick = () => { setDefaultFilters(); closeSheet(); refresh() };
  $('#dwClose').onclick = () => $('#drawer').classList.remove('open'); $('#drawer .scrim').onclick = () => $('#drawer').classList.remove('open');
  addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); $('#drawer').classList.remove('open') } });
  document.addEventListener('click', e => { const b = e.target.closest('[data-export]'); if (b) EXPORTS[b.dataset.export]() });
  { const p = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }).formatToParts(ASOF); $('#calD').textContent = p.find(x => x.type === 'day').value; $('#calM').textContent = p.find(x => x.type === 'month').value.toUpperCase() }
  $('#asof').textContent = ASOF.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST';
  $('#foot').innerHTML = `Snapshot of the NHAI DataLake taken ${esc($('#asof').textContent)}. O&amp;M scope = projects (UPC) with at least one O&amp;M contract (contract_type 3) passing the benchmark rule${M.exclusion_applied ? ', minus the approved exclusion list' : ' (exclusion list not applied)'}; contracts of the same UPC (incl. the main contract) carry their defects into the report, as in the current Power BI report. "Past due" = open and due date before the snapshot date. Photos load from the NHAI DataLake.`;
}
const EXPORTS = {};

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
    { label: 'Open', v: a.open, c: '--warn', go: () => { F.status = F.status === 'open' ? null : 'open'; refresh() } }], fmt(a.total), 'Total defects', true);
  donutCard($('#gl-wait'), 'Where open defects wait', 'ATR stage of every open defect', [
    { label: 'ATR not submitted', v: a.bk[1], c: '--serious', go: () => toggleIn(F.bk, 1) },
    { label: 'Pending AE/IE verification', v: a.bk[2], c: '--warn', go: () => toggleIn(F.bk, 2) },
    { label: 'ATR rejected', v: a.bk[3], c: '--crit', ink: '#fff', go: () => toggleIn(F.bk, 3) }], fmt(a.open), 'Open defects', true);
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

/* =====================================================================
   Month-wise analysis
   ===================================================================== */
let MON_SPAN = 24, MON_HEAT = 'open', MONDATA = null;
function computeMonthly() {
  const mEnd = monIx(TODAY);
  let mFirst = mEnd; for (let i = 0; i < N; i++) if (DM[i]) { const m = monIx(DF.rd[i]); if (m >= 0 && m < mFirst) mFirst = m }
  const n = mEnd - mFirst + 1, nRO = PROJ.ro_name.v.length;
  const raised = new Float64Array(n), closed = new Float64Array(n), dOpen = new Float64Array(n + 1), dOver = new Float64Array(n + 1);
  const roOpen = Array.from({ length: nRO }, () => new Float64Array(n + 1)), roOver = Array.from({ length: nRO }, () => new Float64Array(n + 1)), roRaised = Array.from({ length: nRO }, () => new Float64Array(n));
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue;
    const r = monIx(DF.rd[i]) - mFirst; if (r < 0) continue;
    const cdx = closeDay(i), c = cdx !== NULLDAY ? Math.max(r, monIx(cdx) - mFirst) : n;
    const ro = PROJ.ro_name.c[DF.p[i]];
    raised[r]++; roRaised[ro][r]++;
    if (c < n) closed[Math.max(c, 0)]++;
    if (c > r) { dOpen[r]++; dOpen[Math.min(c, n)]--; roOpen[ro][r]++; roOpen[ro][Math.min(c, n)]-- }
    if (DF.dd[i] !== NULLDAY) {
      const o = Math.max(r, monIx(DF.dd[i]) - mFirst);
      if (o < c && o < n) { dOver[o]++; dOver[Math.min(c, n)]--; roOver[ro][o]++; roOver[ro][Math.min(c, n)]-- }
    }
  }
  // current month is not over: show today's snapshot (open now, past due vs today)
  let oNow = 0, xNow = 0; const roO = new Float64Array(nRO), roX = new Float64Array(nRO);
  for (let i = 0; i < N; i++) { if (!DM[i] || DF.st[i] !== 0) continue; const ro = PROJ.ro_name.c[DF.p[i]]; oNow++; roO[ro]++; if (DF.od[i]) { xNow++; roX[ro]++ } }
  const fix = (arr, v) => { arr[n - 1] = v; return arr };
  const cum = d => { const o = new Float64Array(n); let s = 0; for (let k = 0; k < n; k++) { s += d[k]; o[k] = s } return o };
  MONDATA = { mFirst, n, raised, closed, open: fix(cum(dOpen), oNow), over: fix(cum(dOver), xNow), roOpen: roOpen.map((a, r) => fix(cum(a), roO[r])), roOver: roOver.map((a, r) => fix(cum(a), roX[r])), roRaised };
}
function renderMonthly() {
  computeMonthly(); const D = MONDATA;
  const k0 = MON_SPAN ? Math.max(0, D.n - MON_SPAN) : 0, ks = Array.from({ length: D.n - k0 }, (_, i) => k0 + i), months = ks.map(k => D.mFirst + k);
  const pick = arr => ks.map(k => arr[k]);
  lineChart($('#mo-backlog'), 'Open defects at month end', 'Backlog carried into the next month · shaded part was already past due', months,
    [{ name: 'Open at month end', v: pick(D.open), c: '--warn', area: true }, { name: 'of which past due', v: pick(D.over), c: '--crit', area: true }],
    { extra: i => row('Past due share', pc(D.over[ks[i]] / Math.max(1, D.open[ks[i]]))) });
  lineChart($('#mo-flow'), 'Raised vs closed in each month', 'The gap between the lines is the change in backlog', months,
    [{ name: 'Raised', v: pick(D.raised), c: '--s2' }, { name: 'Closed', v: pick(D.closed), c: '--s1' }],
    { extra: i => { const d = D.raised[ks[i]] - D.closed[ks[i]]; return row('Net change', (d > 0 ? '+' : '') + fmt(d)) } });
  // heat RO x month
  const src = MON_HEAT === 'open' ? D.roOpen : MON_HEAT === 'over' ? D.roOver : D.roRaised;
  const ros = A.ro.filter(r => r.total > 0).map(r => r.r).sort((a, b) => src[b][D.n - 1] - src[a][D.n - 1] || (PROJ.ro_name.v[a] || '').localeCompare(PROJ.ro_name.v[b] || ''));
  let mx = 1; ros.forEach(r => ks.forEach(k => { if (src[r][k] > mx) mx = src[r][k] }));
  const ramp = ['--heat1', '--heat2', '--heat3', '--heat4', '--heat5'];   // v5: reds = more open defects carried over
  const col = v => v <= 0 ? 'var(--surface-3)' : `var(${ramp[Math.min(4, Math.floor(Math.sqrt(v / mx) * 5))]})`;
  let h = `<table class="dt" style="min-width:${180 + ks.length * 34}px"><thead><tr><th style="cursor:default">Regional Office</th>${months.map(m => `<th class="n" style="cursor:default;padding:9px 2px;text-align:center">${monShort(m)}<br><span style="color:var(--muted);font-weight:400">${String(2020 + Math.floor(m / 12)).slice(2)}</span></th>`).join('')}</tr></thead><tbody>`;
  ros.forEach(r => { h += `<tr><td>${esc((PROJ.ro_name.v[r] || '(not set)').replace('RO-', ''))}</td>${ks.map((k, j) => `<td data-r="${r}" data-k="${k}" style="padding:2px"><i style="display:block;height:22px;border-radius:4px;background:${col(src[r][k])}"></i></td>`).join('')}</tr>` });
  h += '</tbody></table>';
  const heat = $('#mo-heat'); heat.innerHTML = ros.length ? h + `<div class="legend" style="margin-top:10px"><span>Fewer</span>${ramp.map(c => `<i class="sw" style="background:var(${c})"></i>`).join('')}<span>More (max ${fmt(mx)})</span></div>` : '<div class="empty">No data.</div>';
  heat.querySelectorAll('td[data-r]').forEach(td => hoverable(td, () => { const r = +td.dataset.r, k = +td.dataset.k; return `<div class="tt">${esc(PROJ.ro_name.v[r])} · ${monLabel(D.mFirst + k, 1)}</div>${row('Raised in month', fmt(D.roRaised[r][k]))}${row('Open at month end', fmt(D.roOpen[r][k]))}${row('Past due at month end', fmt(D.roOver[r][k]))}` }));
  // table
  const rows = ks.slice().reverse().map(k => [D.mFirst + k, D.raised[k], D.closed[k], D.raised[k] - D.closed[k], D.open[k], D.over[k], D.open[k] ? D.over[k] / D.open[k] : 0]);
  $('#mo-table').innerHTML = `<table class="dt"><thead><tr><th style="cursor:default">Month</th><th class="n">Raised</th><th class="n">Closed</th><th class="n">Net change</th><th class="n">Open at month end</th><th class="n">Past due at month end</th><th class="n">Past due share</th></tr></thead><tbody>${rows.map(r => `<tr><td>${monLabel(r[0], 1)}${r[0] === monIx(TODAY) ? ' <span class="badge">to date</span>' : ''}</td><td class="n">${fmt(r[1])}</td><td class="n">${fmt(r[2])}</td><td class="n" style="color:${r[3] > 0 ? 'var(--crit)' : 'var(--good)'}">${r[3] > 0 ? '+' : ''}${fmt(r[3])}</td><td class="n">${fmt(r[4])}</td><td class="n">${fmt(r[5])}</td><td class="n">${pc(r[6])}</td></tr>`).join('')}</tbody></table>`;
  EXPORTS.monthly = () => csvDownload(`month_wise_${stamp()}.csv`, ['Month', 'Raised', 'Closed', 'Net change', 'Open at month end', 'Past due at month end', 'Past due share'], rows.map(r => [monLabel(r[0], 1), r[1], r[2], r[3], r[4], r[5], (r[6] * 100).toFixed(1) + '%']));
}
$$('#monSpan button').forEach(b => b.onclick = () => { MON_SPAN = +b.dataset.v; $$('#monSpan button').forEach(x => x.classList.toggle('on', x === b)); renderMonthly() });
$$('#monHeatM button').forEach(b => b.onclick = () => { MON_HEAT = b.dataset.v; $$('#monHeatM button').forEach(x => x.classList.toggle('on', x === b)); renderMonthly() });
registerPage('monthly', renderMonthly);

/* =====================================================================
   Regional tables: RO → PIU → Project summary, joint-inspection summary
   ===================================================================== */
let REG_VIEW = 'abs', REG_OPEN = new Set(), REG_SORT = { k: 'open', d: -1 }, JI_VIEW = 'tbl', REG_ROWS = [];
const REG_COLS = [
  ['proj', 'Projects'], ['t', 'Total defects'], ['o', 'Open'], ['od', 'Open & delayed'], ['cl', 'Closed'],
  ['b1', 'ATR not submitted'], ['b2', 'ATR pending verification'], ['b3', 'ATR rejected'], ['cr', '% closed'],
];
function regTree() {
  const u = A.ucc, ro = new Map();
  const add = (o, i) => { o.t += u.t[i]; o.o += u.o[i]; o.od += u.od[i]; o.cl += u.cl[i]; o.b1 += u.b1[i]; o.b2 += u.b2[i]; o.b3 += u.b3[i] };
  const blank = (k, name) => ({ k, name, t: 0, o: 0, od: 0, cl: 0, b1: 0, b2: 0, b3: 0, U: new Set(), kids: new Map() });
  for (let i = 0; i < PROJ.n; i++) {
    if (!PM[i]) continue;
    const U = PROJ.u[i]; if (!(A.bench[U] || A.upcDef[U])) continue;
    const r = PROJ.ro_name.c[i], pi = PROJ.piu_name.c[i];
    if (!ro.has(r)) ro.set(r, blank('r' + r, PROJ.ro_name.v[r] || '(RO not set)'));
    const R = ro.get(r); if (!R.kids.has(pi)) R.kids.set(pi, blank('r' + r + 'p' + pi, PROJ.piu_name.v[pi] || '(PIU not set)'));
    const P = R.kids.get(pi); if (!P.kids.has(U)) P.kids.set(U, blank('u' + U, PROJ.upcList[U] + ' – ' + PROJ.upcName[U]));
    const X = P.kids.get(U);
    [R, P, X].forEach(o => { add(o, i); o.U.add(U) });
  }
  return [...ro.values()];
}
function regRender() {
  const tree = regTree(), tot = { t: 0, o: 0, od: 0, cl: 0, b1: 0, b2: 0, b3: 0, U: new Set() };
  tree.forEach(r => { for (const k of ['t', 'o', 'od', 'cl', 'b1', 'b2', 'b3']) tot[k] += r[k]; r.U.forEach(x => tot.U.add(x)) });
  const val = (o, k) => k === 'proj' ? o.U.size : k === 'cr' ? (o.t ? o.cl / o.t : 0) : o[k];
  const sorter = (a, b) => REG_SORT.k === 'name' ? REG_SORT.d * -1 * a.name.localeCompare(b.name) : REG_SORT.d * (val(a, REG_SORT.k) - val(b, REG_SORT.k));
  const cell = (o, k) => {
    const v = val(o, k);
    if (k === 'cr') return pc(v);
    if (REG_VIEW === 'pct' && k !== 'proj' && k !== 't') { const den = (k === 'b1' || k === 'b2' || k === 'b3' || k === 'od') ? o.o : o.t; return den ? pc(v / den) : '–' }
    return fmt(v);
  };
  REG_ROWS = [];
  let h = `<table class="dt"><thead><tr><th data-s="name">Regional Office / PIU / Project<span class="ar">${REG_SORT.k === 'name' ? (REG_SORT.d > 0 ? '▲' : '▼') : '↕'}</span></th>${REG_COLS.map(([k, l]) => `<th class="n ${REG_SORT.k === k ? 'sorted' : ''}" data-s="${k}">${l}<span class="ar">${REG_SORT.k === k ? (REG_SORT.d > 0 ? '▲' : '▼') : '↕'}</span></th>`).join('')}</tr></thead><tbody>`;
  const line = (o, lvl, hasKids) => {
    REG_ROWS.push([['', '  ', '    '][lvl] + o.name, ...REG_COLS.map(([k]) => k === 'cr' ? (val(o, k) * 100).toFixed(1) + '%' : val(o, k))]);
    return `<tr class="lvl${lvl} ${hasKids ? 'click' : ''}" data-k="${o.k}"><td title="${esc(o.name)}">${hasKids ? `<span class="exp">${REG_OPEN.has(o.k) ? '–' : '+'}</span>` : ''}${esc(lvl === 0 ? o.name.replace('RO-', '') : o.name)}</td>${REG_COLS.map(([k]) => `<td class="n" ${k === 'od' && o.od && o.o && o.od / o.o > .85 ? 'style="color:var(--crit)"' : ''}>${cell(o, k)}</td>`).join('')}</tr>`;
  };
  tree.sort(sorter).forEach(r => {
    h += line(r, 0, true);
    if (REG_OPEN.has(r.k)) [...r.kids.values()].sort(sorter).forEach(p => {
      h += line(p, 1, true);
      if (REG_OPEN.has(p.k)) [...p.kids.values()].sort(sorter).forEach(x => h += line(x, 2, false));
    });
  });
  h += `</tbody><tfoot><tr><td>Total</td>${REG_COLS.map(([k]) => `<td class="n">${cell(tot, k)}</td>`).join('')}</tr></tfoot></table>`;
  const el = $('#reg-table'); el.innerHTML = tree.length ? h : '<div class="empty">No data for the current selection.</div>';
  el.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => { const k = tr.dataset.k; REG_OPEN.has(k) ? REG_OPEN.delete(k) : REG_OPEN.add(k); regRender() });
  el.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => { const k = th.dataset.s; if (REG_SORT.k === k) REG_SORT.d *= -1; else REG_SORT = { k, d: k === 'name' ? 1 : -1 }; regRender() });
  EXPORTS.regional = () => csvDownload(`summary_of_defects_${stamp()}.csv`, ['Regional Office / PIU / Project', ...REG_COLS.map(c => c[1])], REG_ROWS);
  $('#regExpand').textContent = REG_OPEN.size ? 'Collapse all' : 'Expand all';
  $('#regExpand').onclick = () => { if (REG_OPEN.size) REG_OPEN.clear(); else tree.forEach(r => { REG_OPEN.add(r.k); r.kids.forEach(p => REG_OPEN.add(p.k)) }); regRender() };
}
function jiRender() {
  const cur = 11, prev = 10;
  const R = A.ro.filter(r => r.proj > 0).map(r => ({ name: PROJ.ro_name.v[r.r] || '(RO not set)', proj: r.proj, c: r.jiN[cur], p: r.jiN[prev] })).sort((a, b) => a.name.localeCompare(b.name));
  const T = R.reduce((s, r) => ({ proj: s.proj + r.proj, c: s.c + r.c, p: s.p + r.p }), { proj: 0, c: 0, p: 0 });
  const arrow = d => d > 0 ? `<span style="color:var(--good)">▲ ${fmt(d)}</span>` : d < 0 ? `<span style="color:var(--crit)">▼ ${fmt(-d)}</span>` : '<span style="color:var(--muted)">0</span>';
  const el = $('#reg-ji'), cm = monLabel(A.jiMon + cur, 1), lm = monLabel(A.jiMon + prev, 1);
  if (JI_VIEW === 'tbl') {
    el.innerHTML = `<div class="tblwrap"><table class="dt"><thead><tr><th>Regional Office</th><th class="n">Projects</th><th class="n">${cm} (to date)</th><th class="n">${lm}</th><th class="n">Change</th><th class="n">Coverage ${cm}</th><th class="n">Coverage ${lm}</th></tr></thead><tbody>
      ${R.map(r => `<tr><td>${esc(r.name.replace('RO-', ''))}</td><td class="n">${fmt(r.proj)}</td><td class="n">${fmt(r.c)}</td><td class="n">${fmt(r.p)}</td><td class="n">${arrow(r.c - r.p)}</td><td class="n">${pc(r.c / r.proj)}</td><td class="n">${pc(r.p / r.proj)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="n">${fmt(T.proj)}</td><td class="n">${fmt(T.c)}</td><td class="n">${fmt(T.p)}</td><td class="n">${arrow(T.c - T.p)}</td><td class="n">${pc(T.c / T.proj)}</td><td class="n">${pc(T.p / T.proj)}</td></tr></tfoot></table></div>
      <div class="note">The current month is still running (to ${dstr(TODAY)}), so its count is naturally lower than a full month. Compare coverage, not raw change, until month end.</div>`;
  } else {
    const max = Math.max(1, ...R.map(r => Math.max(r.c / r.proj, r.p / r.proj)));
    el.innerHTML = `<div class="card"><div class="ct">Share of projects inspected</div><div class="cs">${lm} vs ${cm} (to date)</div>
      ${R.map((r, i) => `<div class="hb" style="grid-template-columns:150px 1fr 120px;cursor:default" data-i="${i}"><div class="t">${esc(r.name.replace('RO-', ''))}</div><div style="display:flex;flex-direction:column;gap:3px"><div class="b" style="background:var(--s7);width:${(r.p / r.proj / max * 100).toFixed(1)}%"></div><div class="b" style="background:var(--s1);width:${(r.c / r.proj / max * 100).toFixed(1)}%"></div></div><div class="n num">${pc(r.p / r.proj)} → ${pc(r.c / r.proj)}</div></div>`).join('')}
      <div class="legend"><span><i class="sw" style="background:var(--s7)"></i>${lm}</span><span><i class="sw" style="background:var(--s1)"></i>${cm} (to date)</span></div></div>`;
    el.querySelectorAll('[data-i]').forEach(n => hoverable(n, () => { const r = R[+n.dataset.i]; return `<div class="tt">${esc(r.name)}</div>${row('Projects', fmt(r.proj))}${row(lm, fmt(r.p) + ' · ' + pc(r.p / r.proj))}${row(cm, fmt(r.c) + ' · ' + pc(r.c / r.proj))}` }));
  }
  EXPORTS.jisum = () => csvDownload(`joint_inspection_summary_${stamp()}.csv`, ['Regional Office', 'Projects', cm + ' (to date)', lm, 'Change'], R.map(r => [r.name, r.proj, r.c, r.p, r.c - r.p]));
}
function renderRegional() { regRender(); jiRender() }
$$('#regView button').forEach(b => b.onclick = () => { REG_VIEW = b.dataset.v; $$('#regView button').forEach(x => x.classList.toggle('on', x === b)); regRender() });
$$('#jiView button').forEach(b => b.onclick = () => { JI_VIEW = b.dataset.v; $$('#jiView button').forEach(x => x.classList.toggle('on', x === b)); jiRender() });
registerPage('regional', renderRegional);

/* =====================================================================
   Defect details: searchable, sortable, paginated table with photos
   ===================================================================== */
let DD = { q: '', st: 'all', sort: { k: 'rd', d: -1 }, page: 0, size: 50, img: true, rows: null };
const dname = (k, i) => M.dicts[k][DF[k][i]] || '';
const pj = (i, f) => { const p = DF.p[i]; return p === 65535 ? '' : f(p) };
const DCOLS = [
  // key, label, cell html, sort value, csv value, numeric?
  // v5: same column order and names as the Power BI "Defects Details" table, then the extra v4 columns
  ['id', 'Defect ID', i => fmt(DF.id[i]).replace(/,/g, ''), i => DF.id[i], null, 1],
  ['code', 'Defect Code', i => `<b>${esc(DF.code[i])}</b>`, i => DF.code[i], i => DF.code[i]],
  ['img', 'Defect Image', null, null, null],
  ['aimg', 'ATR Image', null, null, null],
  ['ro', 'RO', i => esc(pj(i, p => PROJ.roName(p).replace('RO-', ''))), i => pj(i, p => PROJ.roName(p)), i => pj(i, p => PROJ.roName(p))],
  ['piu', 'PIU', i => esc(pj(i, p => PROJ.piuName(p))), i => pj(i, p => PROJ.piuName(p)), i => pj(i, p => PROJ.piuName(p))],
  ['state', 'State', i => esc(pj(i, p => PROJ.state_name.v[PROJ.state_name.c[p]])), i => pj(i, p => PROJ.state_name.v[PROJ.state_name.c[p]]), i => pj(i, p => PROJ.state_name.v[PROJ.state_name.c[p]])],
  ['ucc', 'UCC', i => esc(pj(i, p => PROJ.ucc[p])), i => pj(i, p => PROJ.ucc[p]), i => pj(i, p => PROJ.ucc[p])],
  ['proj', 'Project Name', i => esc(pj(i, p => PROJ.name[p])), i => pj(i, p => PROJ.name[p]), i => pj(i, p => PROJ.name[p])],
  ['agency', 'Agency Name', i => esc(pj(i, p => PROJ.agency_name.v[PROJ.agency_name.c[p]])), i => pj(i, p => PROJ.agency_name.v[PROJ.agency_name.c[p]]), i => pj(i, p => PROJ.agency_name.v[PROJ.agency_name.c[p]])],
  ['ll', 'Latitude, Longitude', i => isNaN(DF.lat[i]) ? '' : `${DF.lat[i].toFixed(5)}, ${DF.lon[i].toFixed(5)}`, i => DF.lat[i] || 0, null],
  ['sc', 'Start Chainage', i => chain(DF.sc[i]), i => DF.sc[i], i => chain(DF.sc[i]), 1],
  ['ec', 'End Chainage', i => chain(DF.ec[i]), i => DF.ec[i], i => chain(DF.ec[i]), 1],
  ['rd', 'Defect Raised Date', i => dstr(DF.rd[i]), i => DF.rd[i], i => diso(DF.rd[i]), 1],
  ['cd', 'Defect Closed Date', i => dstr(DF.cd[i]), i => DF.cd[i] === NULLDAY ? -1 : DF.cd[i], i => diso(DF.cd[i]), 1],
  ['st', 'Defect Status', i => statusHtml(i), i => DF.st[i] * 2 + (DF.od[i] ? 0 : 1), i => DF.st[i] ? 'Closed' : DF.od[i] ? 'Open - past due' : 'Open'],
  ['bk', 'ATR Status', i => esc(BK[DF.bk[i]]), i => DF.bk[i], i => BK[DF.bk[i]]],
  ['t1', 'Defect Type', i => esc(dname('t1', i)), i => dname('t1', i), i => dname('t1', i)],
  ['so', 'Source', i => esc(dname('so', i)), i => dname('so', i), i => dname('so', i)],
  ['as', 'Asset Name', i => esc(dname('as', i)), i => dname('as', i), i => dname('as', i)],
  ['dd', 'Due Date', i => dstr(DF.dd[i]), i => DF.dd[i], i => diso(DF.dd[i]), 1],
  ['due', 'Timeline', i => { const t = dueText(i); return DF.st[i] === 0 && DF.od[i] ? `<span style="color:var(--crit)">${t}</span>` : t }, i => DF.st[i] ? 1e6 : (DF.dd[i] === NULLDAY ? 1e5 : DF.dd[i] - TODAY), i => dueText(i)],
  ['cr', 'Critical', i => DF.cr[i] ? '<span class="badge crit">Critical</span>' : '', i => DF.cr[i], i => DF.cr[i] ? 'Yes' : 'No'],
  ['cs', 'Contractor stage', i => esc(dname('cs', i)), i => dname('cs', i), i => dname('cs', i)],
  ['ae', 'AE/IE stage', i => esc(dname('ae', i)), i => dname('ae', i), i => dname('ae', i)],
];
function ddRows() {
  const q = DD.q.trim().toLowerCase(), st = DD.st, out = [];
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue;
    if (st === 'open' && DF.st[i]) continue; if (st === 'closed' && !DF.st[i]) continue; if (st === 'over' && (DF.st[i] || !DF.od[i])) continue;
    if (st[0] === 'b' && DF.bk[i] !== +st[1]) continue;   // v5: ATR stage quick filters
    if (q) {
      const p = DF.p[i];
      const hay = DF.code[i].toLowerCase() + ' ' + (p !== 65535 ? (PROJ.ucc[p] + ' ' + PROJ.upc[p] + ' ' + PROJ.name[p] + ' ' + PROJ.piuName(p)).toLowerCase() : '') + ' ' + chain(DF.sc[i]) + ' ' + (M.dicts.t1[DF.t1[i]] || '').toLowerCase();
      if (!hay.includes(q)) continue;
    }
    out.push(i);
  }
  const col = DCOLS.find(c => c[0] === DD.sort.k), f = col[3], d = DD.sort.d;
  const keys = new Array(out.length); for (let j = 0; j < out.length; j++) keys[j] = f(out[j]);
  const ord = out.map((_, j) => j);
  const isNum = typeof keys[0] === 'number';
  ord.sort(isNum ? (a, b) => d * (keys[a] - keys[b]) || (out[a] - out[b]) : (a, b) => d * String(keys[a]).localeCompare(String(keys[b])) || (out[a] - out[b]));
  DD.rows = Int32Array.from(ord.map(j => out[j]));
}
function ddRender() {
  const R = DD.rows, n = R.length, pages = Math.max(1, Math.ceil(n / DD.size)); if (DD.page >= pages) DD.page = pages - 1;
  const from = DD.page * DD.size, to = Math.min(n, from + DD.size);
  const cols = DCOLS.filter(c => DD.img || (c[0] !== 'img' && c[0] !== 'aimg'));
  const thumb = (u, lab, i) => u ? `<img class="thumb ph" data-ph="${i}" src="${esc(u)}" alt="${lab} photo" title="Click to view full size and download" loading="lazy" onerror="this.outerHTML='<span class=noimg>n/a</span>'">` : '<span class="noimg">No photo</span>';
  let h = `<table class="dt"><thead><tr>${cols.map(c => `<th class="${c[5] ? 'n' : ''} ${DD.sort.k === c[0] ? 'sorted' : ''}" data-k="${c[0]}" ${c[3] ? '' : 'style="cursor:default"'}>${c[1]}${c[3] ? `<span class="ar">${DD.sort.k === c[0] ? (DD.sort.d > 0 ? '▲' : '▼') : '↕'}</span>` : ''}</th>`).join('')}</tr></thead><tbody>`;
  for (let j = from; j < to; j++) {
    const i = R[j];
    h += `<tr class="click" data-i="${i}">${cols.map(c => c[0] === 'img' ? `<td class="phc">${thumb(defImg(i), 'Defect', i)}</td>` : c[0] === 'aimg' ? `<td class="phc">${DF.st[i] || DF.bk[i] > 1 ? thumb(atrImg(i), 'ATR', i) : '<span class="noimg">Not yet</span>'}</td>` : `<td class="${c[5] ? 'n' : ''}">${c[2](i)}</td>`).join('')}</tr>`;
  }
  h += '</tbody></table>';
  $('#dd-table').innerHTML = n ? h : '<div class="empty">No defects match.</div>';
  $('#dd-table').querySelectorAll('tr[data-i]').forEach(tr => tr.onclick = () => openDefect(+tr.dataset.i));
  $('#dd-table').querySelectorAll('img.ph').forEach(im => im.onclick = e => { e.stopPropagation(); pbPhoto(+im.dataset.ph) });
  $('#dd-table').querySelectorAll('th[data-k]').forEach(th => { const c = DCOLS.find(x => x[0] === th.dataset.k); if (!c[3]) return; th.onclick = () => { const k = th.dataset.k; if (DD.sort.k === k) DD.sort.d *= -1; else DD.sort = { k, d: c[5] ? -1 : 1 }; ddRows(); ddRender() } });
  $('#dd-pager').innerHTML = `<span>Rows ${fmt(n ? from + 1 : 0)}–${fmt(to)} of <b style="color:var(--ink)">${fmt(n)}</b></span>
    <select id="dd-size">${[25, 50, 100, 200].map(s => `<option ${s === DD.size ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <button id="dd-first" ${DD.page ? '' : 'disabled'}>«</button><button id="dd-prev" ${DD.page ? '' : 'disabled'}>‹ Prev</button><span>Page ${fmt(DD.page + 1)} / ${fmt(pages)}</span><button id="dd-next" ${DD.page < pages - 1 ? '' : 'disabled'}>Next ›</button><button id="dd-last" ${DD.page < pages - 1 ? '' : 'disabled'}>»</button>`;
  $('#dd-size').onchange = e => { DD.size = +e.target.value; DD.page = 0; ddRender() };
  $('#dd-first').onclick = () => { DD.page = 0; ddRender() }; $('#dd-prev').onclick = () => { DD.page--; ddRender() };
  $('#dd-next').onclick = () => { DD.page++; ddRender() }; $('#dd-last').onclick = () => { DD.page = pages - 1; ddRender() };
  $('#dd-sub').innerHTML = `${fmt(n)} defects in the current selection${DD.q ? ` matching “${esc(DD.q)}”` : ''}. Click a row for the full record and photos. Export gives every matching row with photo links.`;
}
function renderDefects() { ddRows(); DD.page = 0; ddRender() }
EXPORTS.defects = () => {
  const R = DD.rows || []; const cols = DCOLS.filter(c => c[4]);
  const ci = cols.findIndex(c => c[0] === 'code') + 1;
  const hl = (u, t) => u ? `=HYPERLINK("${u}","${t}")` : '';
  const head = ['Defect ID', ...cols.slice(0, ci).map(c => c[1]), 'Defect Image (click to open)', 'ATR Image (click to open)', ...cols.slice(ci).map(c => c[1]), 'Latitude', 'Longitude', 'UPC', 'Corridor', 'NH', 'Tenant', 'Defect type (master)', 'Side', 'ATR submitted', 'ATR reviewed', 'Inspection', 'Defect photo URL', 'ATR photo URL'];
  if (!IMG) toast('Photo links are still loading — try Export again in a few seconds');
  const rows = new Array(R.length);
  for (let j = 0; j < R.length; j++) {
    const i = R[j], p = DF.p[i];
    const du = defImg(i) || '', au = DF.st[i] || DF.bk[i] > 1 ? atrImg(i) || '' : '';
    rows[j] = [DF.id[i], ...cols.slice(0, ci).map(c => c[4](i)), hl(du, 'Defect photo'), hl(au, 'ATR photo'), ...cols.slice(ci).map(c => c[4](i)), isNaN(DF.lat[i]) ? '' : DF.lat[i].toFixed(6), isNaN(DF.lon[i]) ? '' : DF.lon[i].toFixed(6),
      pj(i, p => PROJ.upc[p]), pj(i, p => PROJ.corridor_name.v[PROJ.corridor_name.c[p]]), pj(i, p => PROJ.nh_number.v[PROJ.nh_number.c[p]]), pj(i, p => PROJ.tenant_name.v[PROJ.tenant_name.c[p]]),
      dname('ty', i), dname('sd', i), diso(DF.ats[i]), diso(DF.atv[i]), DF.ins[i] >= 0 ? inspCode(DF.ins[i]) : '', du, au];
  }
  csvDownload(`defect_details_${stamp()}.csv`, head, rows);
};
let _ddq; $('#dd-q').addEventListener('input', e => { clearTimeout(_ddq); _ddq = setTimeout(() => { DD.q = e.target.value; renderDefects() }, 250) });
$$('#dd-st button').forEach(b => b.onclick = () => { DD.st = b.dataset.v; $$('#dd-st button').forEach(x => x.classList.toggle('on', x === b)); renderDefects() });
$('#dd-img').onchange = e => { DD.img = e.target.checked; ddRender() };
registerPage('defects', renderDefects);

/* =====================================================================
   Joint inspections: tiles, RO×month count, project status grid, register
   ===================================================================== */
let IN = { q: '', page: 0, size: 50, rows: [], open: new Set() };
const I_ = () => M.inspections;
function renderInspections() {
  const I = I_(), m1 = monIx(TODAY), m0 = m1 - 11, nRO = PROJ.ro_name.v.length;
  // universe of projects (UPC) in selection
  const projU = new Set(); for (let i = 0; i < PROJ.n; i++) if (PM[i] && (A.bench[PROJ.u[i]] || A.upcDef[PROJ.u[i]])) projU.add(PROJ.u[i]);
  const cnt = Array.from({ length: nRO }, () => new Uint32Array(12));
  const upcMon = new Map();      // UPC -> Set(month offset)
  const lastJI = new Map();
  let total = 0, thisM = 0, lastM = 0;
  for (let j = 0; j < I.id.length; j++) {
    if (!IM[j]) continue; total++;
    const c = I.cd[j]; if (c === NULLDAY) continue;
    const p = I.p[j], u = PROJ.u[p], m = monIx(c) - m0;
    if (!lastJI.has(u) || lastJI.get(u) < c) lastJI.set(u, c);
    if (m === 11) thisM++; if (m === 10) lastM++;
    if (m >= 0 && m < 12) { cnt[PROJ.ro_name.c[p]][m]++; if (!upcMon.has(u)) upcMon.set(u, new Set()); upcMon.get(u).add(m) }
  }
  let covT = 0, covL = 0, stale = 0;
  projU.forEach(u => { const s = upcMon.get(u); if (s && s.has(11)) covT++; if (s && s.has(10)) covL++; const l = lastJI.get(u); if (l == null || TODAY - l > 60) stale++ });
  const N0 = projU.size, notT = N0 - covT, notL = N0 - covL;
  const tiles = [   // v5: out of all projects, how many were inspected and how many were not
    ['Projects in the selection', fmt(N0), `${fmt(total)} joint inspections on record`, ''],
    [`Inspected in ${monLabel(m1, 1)}`, `${fmt(covT)} <small>of ${fmt(N0)}</small>`, `${pc(N0 ? covT / N0 : 0)} of projects · month to ${dstr(TODAY)}`, 'ok'],
    [`<i class="sw" style="background:var(--crit)"></i>Not inspected in ${monLabel(m1, 1)}`, `${fmt(notT)} <small>of ${fmt(N0)}</small>`, `${pc(N0 ? notT / N0 : 0)} of projects still to be inspected`, 'bad'],
    [`Inspected in ${monLabel(m1 - 1, 1)}`, `${fmt(covL)} <small>of ${fmt(N0)}</small>`, `${pc(N0 ? covL / N0 : 0)} · ${fmt(notL)} projects were not inspected`, ''],
    ['<i class="sw" style="background:var(--crit)"></i>No inspection in 60 days', fmt(stale), 'projects to follow up', 'bad'],
  ];
  $('#in-tiles').innerHTML = tiles.map(t => `<div class="tile ${t[3]}"><div class="l">${t[0]}</div><div class="v num">${t[1]}</div><div class="s">${t[2]}</div></div>`).join('');
  // representative contract of each project (its RO / PIU)
  const rep = new Int32Array(PROJ.nU).fill(-1);
  for (let i = 0; i < PROJ.n; i++) if (PM[i]) { const u = PROJ.u[i]; if (rep[u] < 0 || PROJ.ct[i] === 3) rep[u] = i }
  // count table (v5): each cell = projects inspected that month / projects of the RO; hover for the number of inspections
  const months = Array.from({ length: 12 }, (_, i) => m0 + i);
  const roU = new Map(); projU.forEach(u => { const p0 = rep[u]; if (p0 < 0) return; const r = PROJ.ro_name.c[p0]; if (!roU.has(r)) roU.set(r, []); roU.get(r).push(u) });
  const done = (us, k) => { let c = 0; for (const u of us) { const s2 = upcMon.get(u); if (s2 && s2.has(k)) c++ } return c };
  const ros = [...roU.keys()].sort((a, b) => (PROJ.ro_name.v[a] || '').localeCompare(PROJ.ro_name.v[b] || ''));
  const COV = ['#f6c9c4', '#fadcc2', '#fbeeb8', '#d8eec6', '#b4e0a8'];
  const shade = f => `background:${COV[Math.min(4, Math.floor(f * 5))]}`;
  const cellJ = (c, n, ins, lab) => n ? `<td class="n" style="${shade(c / n)};text-align:center" data-t="${esc(lab)}|${c}|${n}|${ins}"><span class="jx">${fmt(c)} / ${fmt(n)}<small>${pc(c / n)}</small></span></td>` : '<td></td>';
  const allU = [...projU];
  const totDone = months.map((_, k) => done(allU, k)), totIns = months.map((_, k) => ros.reduce((s2, r) => s2 + cnt[r][k], 0));
  $('#in-count').innerHTML = `<table class="dt"><thead><tr><th style="cursor:default">Regional Office</th><th class="n" style="cursor:default">Projects</th>${months.map(m => `<th class="n" style="cursor:default;text-align:center">${monLabel(m)}</th>`).join('')}</tr></thead><tbody>
    ${ros.map(r => { const us = roU.get(r), nm = (PROJ.ro_name.v[r] || '(not set)').replace('RO-', ''); return `<tr><td>${esc(nm)}</td><td class="n"><b>${fmt(us.length)}</b></td>${months.map((m, k) => cellJ(done(us, k), us.length, cnt[r][k], nm + ' · ' + monLabel(m, 1))).join('')}</tr>` }).join('')}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${fmt(allU.length)}</td>${months.map((m, k) => `<td class="n" style="text-align:center">${fmt(totDone[k])} / ${fmt(allU.length)}<br><small>${pc(allU.length ? totDone[k] / allU.length : 0)}</small></td>`).join('')}</tr></tfoot></table>
    <div class="legend" style="margin-top:8px"><span>Share of projects inspected:</span>${['under 20%', '20–40%', '40–60%', '60–80%', '80% and above'].map((l, i) => `<span><i class="sw" style="background:${COV[i]}"></i>${l}</span>`).join('')}</div>`;
  $('#in-count').querySelectorAll('td[data-t]').forEach(td => hoverable(td, () => { const [lab, c, n, ins] = td.dataset.t.split('|'); return `<div class="tt">${esc(lab)}</div>${row('Projects inspected', fmt(+c) + ' of ' + fmt(+n))}${row('Not inspected', fmt(n - c))}${row('Coverage', pc(c / n))}${row('Joint inspections closed', fmt(+ins))}` }));
  EXPORTS.jicount = () => csvDownload(`projects_inspected_by_month_${stamp()}.csv`, ['Regional Office', 'Projects', ...months.flatMap(m => [monLabel(m, 1) + ' – projects inspected', monLabel(m, 1) + ' – not inspected', monLabel(m, 1) + ' – inspections'])],
    ros.map(r => { const us = roU.get(r); return [PROJ.ro_name.v[r], us.length, ...months.flatMap((_, k) => { const c = done(us, k); return [c, us.length - c, cnt[r][k]] })] }));
  // status grid RO -> PIU -> project
  const tree = new Map();
  projU.forEach(u => {
    const p0 = rep[u];
    if (p0 < 0) return;
    const r = PROJ.ro_name.c[p0], pi = PROJ.piu_name.c[p0];
    if (!tree.has(r)) tree.set(r, new Map()); const T = tree.get(r); if (!T.has(pi)) T.set(pi, []); T.get(pi).push(u);
  });
  const yes = '<span style="display:inline-block;width:18px;height:18px;border-radius:5px;background:var(--s3);color:#fff;font-size:11px;line-height:18px;text-align:center">✓</span>';
  const ratio = (us, k) => { let c = 0; us.forEach(u => { const s = upcMon.get(u); if (s && s.has(k)) c++ }); return c };
  let h = `<table class="dt"><thead><tr><th style="cursor:default">RO / PIU / Project</th><th class="n" style="cursor:default">Projects</th>${months.map(m => `<th class="n" style="cursor:default;text-align:center">${monLabel(m)}</th>`).join('')}<th style="cursor:default">Last inspection</th></tr></thead><tbody>`;
  const csv = [];
  [...tree.keys()].sort((a, b) => (PROJ.ro_name.v[a] || '').localeCompare(PROJ.ro_name.v[b] || '')).forEach(r => {
    const T = tree.get(r), allU = [...T.values()].flat(), kr = 'r' + r;   // eslint-disable-line no-shadow
    h += `<tr class="lvl0 click" data-k="${kr}"><td><span class="exp">${IN.open.has(kr) ? '–' : '+'}</span>${esc((PROJ.ro_name.v[r] || '(not set)').replace('RO-', ''))}</td><td class="n">${fmt(allU.length)}</td>${months.map((_, k) => { const c = ratio(allU, k); return `<td class="n" style="text-align:center" title="${pc(c / allU.length)} of projects inspected">${c}/${allU.length}</td>` }).join('')}<td></td></tr>`;
    if (!IN.open.has(kr)) return;
    [...T.keys()].sort((a, b) => (PROJ.piu_name.v[a] || '').localeCompare(PROJ.piu_name.v[b] || '')).forEach(pi => {
      const us = T.get(pi), kp = kr + 'p' + pi;
      h += `<tr class="lvl1 click" data-k="${kp}"><td><span class="exp">${IN.open.has(kp) ? '–' : '+'}</span>${esc(PROJ.piu_name.v[pi] || '(PIU not set)')}</td><td class="n">${fmt(us.length)}</td>${months.map((_, k) => { const c = ratio(us, k); return `<td class="n" style="text-align:center">${c ? c + '/' + us.length : ''}</td>` }).join('')}<td></td></tr>`;
      if (!IN.open.has(kp)) return;
      us.sort((a, b) => PROJ.upcList[a].localeCompare(PROJ.upcList[b])).forEach(u => {
        const s = upcMon.get(u) || new Set(), l = lastJI.get(u);
        h += `<tr class="lvl2"><td title="${esc(PROJ.upcName[u])}">${esc(PROJ.upcList[u])} – ${esc(PROJ.upcName[u])}</td><td></td>${months.map((_, k) => `<td style="text-align:center">${s.has(k) ? yes : ''}</td>`).join('')}<td style="${l == null || TODAY - l > 60 ? 'color:var(--crit)' : ''}">${l != null ? dstr(l) : 'never'}</td></tr>`;
      });
    });
  });
  projU.forEach(u => { const s = upcMon.get(u) || new Set(); const p0 = rep[u]; if (p0 < 0) return; csv.push([PROJ.roName(p0), PROJ.piuName(p0), PROJ.upcList[u], PROJ.upcName[u], ...months.map((_, k) => s.has(k) ? 'Yes' : ''), lastJI.has(u) ? diso(lastJI.get(u)) : '']) });
  h += '</tbody></table>';
  const st = $('#in-status'); st.innerHTML = tree.size ? h : '<div class="empty">No projects in the selection.</div>';
  st.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => { const k = tr.dataset.k; IN.open.has(k) ? IN.open.delete(k) : IN.open.add(k); renderInspections() });
  $('#inExpand').textContent = IN.open.size ? 'Collapse all' : 'Expand all';
  $('#inExpand').onclick = () => { if (IN.open.size) IN.open.clear(); else tree.forEach((T, r) => { IN.open.add('r' + r); T.forEach((_, pi) => IN.open.add('r' + r + 'p' + pi)) }); renderInspections() };
  EXPORTS.jistatus = () => csvDownload(`joint_inspection_status_${stamp()}.csv`, ['Regional Office', 'PIU', 'UPC', 'Project', ...months.map(m => monLabel(m, 1)), 'Last inspection'], csv);
  inRegister();
}
function inRegister() {
  const I = I_(), q = IN.q.trim().toLowerCase(), out = [];
  for (let j = 0; j < I.id.length; j++) {
    if (!IM[j]) continue;
    if (q) { const p = I.p[j]; const hay = (I.code[j] + ' ' + PROJ.ucc[p] + ' ' + PROJ.upc[p] + ' ' + PROJ.name[p] + ' ' + PROJ.piuName(p)).toLowerCase(); if (!hay.includes(q)) continue }
    out.push(j);
  }
  out.sort((a, b) => (I.cd[b] === NULLDAY ? -1 : I.cd[b]) - (I.cd[a] === NULLDAY ? -1 : I.cd[a]));
  IN.rows = out;
  const n = out.length, pages = Math.max(1, Math.ceil(n / IN.size)); if (IN.page >= pages) IN.page = pages - 1;
  const from = IN.page * IN.size, to = Math.min(n, from + IN.size);
  const st = j => I.st.v[I.st.c[j]] || '';
  let h = `<table class="dt"><thead><tr><th>Inspection</th><th>Closed</th><th>Started</th><th>Scheduled</th><th>Status</th><th title="Did the contractor / concessionaire take part in this joint inspection with the AE/IE?">Contractor took part</th><th class="n" title="Defects recorded during this inspection">Defects found</th><th>RO</th><th>PIU</th><th>UCC</th><th>Project</th></tr></thead><tbody>`;
  for (let k = from; k < to; k++) { const j = out[k], p = I.p[j]; h += `<tr><td><b>${esc(I.code[j])}</b></td><td>${dstr(I.cd[j])}</td><td>${dstr(I.sd[j])}</td><td>${dstr(I.sch[j])}</td><td>${esc(st(j))}</td><td>${I.cj[j] ? 'Yes' : 'No'}</td><td class="n">${fmt(I.nd[j])}</td><td>${esc(PROJ.roName(p).replace('RO-', ''))}</td><td>${esc(PROJ.piuName(p))}</td><td>${esc(PROJ.ucc[p])}</td><td title="${esc(PROJ.name[p])}">${esc(PROJ.name[p])}</td></tr>` }
  h += '</tbody></table>';
  $('#in-table').innerHTML = n ? h : '<div class="empty">No inspections match.</div>';
  $('#in-pager').innerHTML = `<span>Rows ${fmt(n ? from + 1 : 0)}–${fmt(to)} of <b style="color:var(--ink)">${fmt(n)}</b></span><button id="in-prev" ${IN.page ? '' : 'disabled'}>‹ Prev</button><span>Page ${IN.page + 1} / ${pages}</span><button id="in-next" ${IN.page < pages - 1 ? '' : 'disabled'}>Next ›</button>`;
  $('#in-prev').onclick = () => { IN.page--; inRegister() }; $('#in-next').onclick = () => { IN.page++; inRegister() };
  EXPORTS.inspections = () => csvDownload(`joint_inspections_${stamp()}.csv`, ['Inspection', 'Closed', 'Started', 'Scheduled', 'Status', 'Type', 'Contractor joined', 'Defects raised', 'Regional Office', 'PIU', 'UCC', 'UPC', 'Project'],
    out.map(j => { const p = I.p[j]; return [I.code[j], diso(I.cd[j]), diso(I.sd[j]), diso(I.sch[j]), st(j), I.ty.v[I.ty.c[j]] || 'Joint Inspection', I.cj[j] ? 'Yes' : 'No', I.nd[j], PROJ.roName(p), PROJ.piuName(p), PROJ.ucc[p], PROJ.upc[p], PROJ.name[p]] }));
}
let _inq; $('#in-q').addEventListener('input', e => { clearTimeout(_inq); _inq = setTimeout(() => { IN.q = e.target.value; IN.page = 0; inRegister() }, 250) });
registerPage('inspections', renderInspections);

/* =====================================================================
   Ask Highway Pulse — plain-English questions answered from the data.
   Today: a deterministic question engine over the data in this file.
   Later: the same page can send the question to the AI/SQL service; the
   SQL shown here is written against the planned rm_report views.
   ===================================================================== */
const ASK = { vocab: null, hist: [], svc: undefined, conv: [] };   // conv: the last questions of this chat, as answered
const askRemember = q => { if (q && ASK.conv[ASK.conv.length - 1] !== q) { ASK.conv.push(q); ASK.conv = ASK.conv.slice(-3) } };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON3 = MONTHS.map(m => m.slice(0, 3));
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function askVocab() {
  if (ASK.vocab) return ASK.vocab;
  const V = { ro: [], state: [], piu: [], type: [], src: [], asset: [], tenant: [], district: [] };
  PROJ.ro_name.v.forEach((n, i) => { if (n) V.ro.push({ i, n, keys: [norm(n), norm(n.replace(/^RO-/, ''))].filter(k => k.length > 2) }) });
  PROJ.state_name.v.forEach((n, i) => { if (n) V.state.push({ i, n, keys: [norm(n)] }) });
  PROJ.piu_name.v.forEach((n, i) => { if (n && n.length > 3) V.piu.push({ i, n, keys: [norm(n)] }) });
  PROJ.tenant_name.v.forEach((n, i) => { if (n) V.tenant.push({ i, n, keys: [norm(n)] }) });
  M.dicts.t1.forEach((n, i) => { const t = norm(n); if (t && t !== 'other') V.type.push({ i, n: n.trim(), keys: [t, t.endsWith('s') ? t.slice(0, -1) : t + 's'] }) });
  M.dicts.so.forEach((n, i) => { const t = norm(n); if (t) V.src.push({ i, n: n.trim(), keys: [t] }) });
  M.dicts.as.forEach((n, i) => { const t = norm(n); if (t) V.asset.push({ i, n: n.trim(), keys: [t] }) });
  if (GEO) GEO.districts.features.forEach((f, i) => (f.properties.n || '').trim().length > 2 && V.district.push({ i, n: f.properties.n, s: f.properties.s, keys: [norm(f.properties.n)] }));
  for (const k in V) V[k].forEach(o => o.res = o.keys.map(x => new RegExp('(^|[^a-z0-9])' + reEsc(x) + '($|[^a-z0-9])')));
  return ASK.vocab = V;
}
// NH numbers are stored as typed ("44", "00044", "44, 765D", "19&44"); compare them in one form (same rule as nh_match)
const nhNorm = t => String(t || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(NH)?0*/, '');
function askNhTok() { return ASK.nhTok || (ASK.nhTok = PROJ.nh_number.v.map(s => s ? [...new Set(String(s).toUpperCase().split(/,|&|\/| AND /).map(nhNorm).filter(Boolean))] : [])) }
// longest-first entity matching; removes matched text so shorter names don't double-match
function grab(q, list) {
  const hits = []; let s = ' ' + q + ' ';
  const cand = list.flatMap(o => o.keys.map((k, j) => ({ o, k, re: o.res[j] }))).sort((a, b) => b.k.length - a.k.length);
  for (const c of cand) if (c.re.test(s)) { if (!hits.includes(c.o)) hits.push(c.o); s = s.replace(c.re, '$1 ¤ $2') }
  return { hits, rest: s.trim() };
}

// edit distance between two short words, and names close to a word the reader does not know (dwaraka ~ Dwarka)
function askEd(a, b) { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c.push(Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1]))); p = c } return p[b.length] }
function askNear(w, kinds) {
  const V = askVocab(), out = [], sc = (a, b) => 1 - askEd(a, b) / Math.max(a.length, b.length);
  for (const kind of kinds) for (const o of V[kind] || []) {
    let best = 0;
    for (const k of o.keys) {
      const kc = k.replace(/[^a-z0-9]/g, '');                       // the whole name, spaces left out (Ranga Reddy)
      if (Math.abs(kc.length - w.length) <= 2) best = Math.max(best, sc(w, kc));
      if (kind !== 'type') for (const part of k.split(/[^a-z0-9]+/)) if (part.length >= 4 && part !== kc && Math.abs(part.length - w.length) <= 2) best = Math.max(best, sc(w, part) * 0.9);
    }
    if (best >= 0.75) out.push({ kind, o, score: best });
  }
  const seen = new Set();
  return out.sort((a, b) => b.score - a.score).filter(c => { const k = c.kind + '|' + norm(c.o.n); if (seen.has(k)) return false; seen.add(k); return true });
}
const ASK_KIND = { ro: ['Regional Office', n => 'RO ' + n.replace(/^RO-/, '')], piu: ['PIU', n => n + ' PIU'], state: ['state', n => n + ' state'], district: ['district', n => n + ' district'], type: ['defect type', n => n] };
// "more than 180 days" etc.: a = the defect's days, c = { op, n }
const askCmp = (a, c) => c.op === '>' ? a > c.n : c.op === '>=' ? a >= c.n : c.op === '<' ? a < c.n : a <= c.n;
const ASK_OPW = { '>': 'more than', '>=': 'at least', '<': 'less than', '<=': 'at most' };

/* ------------------------- time ------------------------- */
const dayOfYMD = (y, m, d) => dayOf(new Date(Date.UTC(y, m, d)));
function monthRange(y, m) { const d0 = dayOfYMD(y, m, 1), d1 = dayOfYMD(y, m + 1, 1) - 1; return { d0, d1: Math.min(d1, TODAY), label: MONTHS[m][0].toUpperCase() + MONTHS[m].slice(1) + ' ' + y, partial: d1 > TODAY, mon: (y - 2020) * 12 + m } }
function parseTime(q) {
  const T = new Date(Date.UTC(2020, 0, 1) + TODAY * 864e5), Y = T.getUTCFullYear(), Mo = T.getUTCMonth();
  let m;
  if (/\btoday\b/.test(q)) return { d0: TODAY, d1: TODAY, label: 'today' };
  if (/\byesterday\b/.test(q)) return { d0: TODAY - 1, d1: TODAY - 1, label: 'yesterday' };
  if (/\bthis month\b|\bcurrent month\b|\bmonth to date\b|\bmtd\b/.test(q)) return { ...monthRange(Y, Mo), label: 'this month (' + MONTHS[Mo][0].toUpperCase() + MONTHS[Mo].slice(1, 3) + ' ' + Y + ')', partial: true };
  if (/\blast month\b|\bprevious month\b|\bpast month\b/.test(q)) { const d = new Date(Date.UTC(Y, Mo - 1, 1)); return monthRange(d.getUTCFullYear(), d.getUTCMonth()) }
  if ((m = q.match(/\b(?:last|past|previous)\s+(\d+)\s+(day|week|month|year)s?\b/))) { const n = +m[1], u = m[2], days = u === 'day' ? n : u === 'week' ? 7 * n : u === 'month' ? 30 * n : 365 * n; return { d0: TODAY - days + 1, d1: TODAY, label: `last ${n} ${u}${n > 1 ? 's' : ''}` } }
  if (/\bthis year\b|\bytd\b|\byear to date\b/.test(q)) return { d0: dayOfYMD(Y, 0, 1), d1: TODAY, label: Y + ' to date' };
  if (/\blast year\b/.test(q)) return { d0: dayOfYMD(Y - 1, 0, 1), d1: dayOfYMD(Y, 0, 1) - 1, label: String(Y - 1) };
  if ((m = q.match(/\b(?:fy|financial year)\s*(20)?(\d{2})\s*[-–\/]\s*(20)?(\d{2})\b/))) { const y0 = 2000 + +m[2]; return { d0: dayOfYMD(y0, 3, 1), d1: Math.min(TODAY, dayOfYMD(y0 + 1, 3, 1) - 1), label: `FY ${y0}-${String(y0 + 1).slice(2)}` } }
  // month names with optional year
  const mre = new RegExp('\\b(' + MONTHS.join('|') + '|' + MON3.join('|') + '|sept)\\b[\\s,\'’-]*(20\\d{2}|\\d{2}(?!\\d))?', 'g'); const ms = [...q.matchAll(mre)];
  const toRange = mm => { const k = mm[1] === 'sept' ? 8 : Math.max(MONTHS.indexOf(mm[1]), MON3.indexOf(mm[1])); let y = mm[2] ? (mm[2].length === 2 ? 2000 + +mm[2] : +mm[2]) : (k <= Mo ? Y : Y - 1); const yr = q.match(/\b(20\d{2})\b/); if (!mm[2] && yr) y = +yr[1]; return monthRange(y, k) };
  if (ms.length >= 2 && /\b(between|from|to|till|until|and|-)\b/.test(q)) { const a = toRange(ms[0]), b = toRange(ms[ms.length - 1]); return { d0: a.d0, d1: b.d1, label: a.label + ' to ' + b.label } }
  if (ms.length >= 1) { const r = toRange(ms[0]); if (/\bsince\b|\bafter\b|\bfrom\b/.test(q)) return { d0: r.d0, d1: TODAY, label: 'since ' + r.label }; return r }
  if ((m = q.match(/\b(?:in|during|for|year)\s+(20\d{2})\b/)) || (m = q.match(/\b(20\d{2})\b/))) { const y = +m[1]; return { d0: dayOfYMD(y, 0, 1), d1: Math.min(TODAY, dayOfYMD(y + 1, 0, 1) - 1), label: String(y) } }
  return null;
}

/* ------------------------- parse ------------------------- */
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, 'twenty five': 25, thirty: 30, fifty: 50 };
function parseQ(raw) {
  const V = askVocab(), q0 = ' ' + norm(raw) + ' '; let q = ' ' + norm(raw).replace(/\bpio(s?)\b/g, 'piu$1').replace(/\b(grouped|group|broken down|broken up|split|split up|break up|breakup|breakdown|categori[sz]ed|sorted)\s+by\b/g, 'by').replace(/[?!.,;:]+/g, ' ').replace(/o&m|o & m|o and m/g, 'onm').replace(/[’']/g, "'") + ' ';
  q = q.replace(/\b(twenty five|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|fifty)\b(?=\s+(pius?|ros?|states?|districts?|projects?|regional|contractors?|types?|nhs?|upcs?|months?|days?|weeks?|years?|most|highest|lowest|worst|best))/g, (w) => NUMW[w]);
  const S = { raw, subject: 'defects', measure: 'count', group: null, rank: null, topN: null, f: {}, notes: [], neg: false };
  // conditions on age first, so their words ("at least", "over") are not read as rankings or statuses
  // "open for more than 180 days", "older than 6 months", "180+ days old", "past due by more than 30 days"
  { const OP = '(more than|over|above|greater than|longer than|older than|at least|minimum of|less than|under|below|fewer than|shorter than|newer than|within|up to|upto|not more than|at most|>=|<=|>|<)';
    const UNIT = '(days?|weeks?|months?|years?)';
    let m = q.match(new RegExp('\\b(?:(past due|overdue|delayed|late|beyond (?:the )?due(?: date)?)\\s+(?:by\\s+|for\\s+)?)?(?:(?:open|pending|outstanding|unresolved|lying|old|aged?)\\s+)?(?:for\\s+|since\\s+)?' + OP + '\\s*(\\d+)\\s*' + UNIT + '(?:\\s+(?:old|ago))?\\b'));
    let op, n, unit, late;
    if (m) { const w = m[2]; op = /more|over|above|greater|longer|older|^>$/.test(w) ? '>' : /least|minimum|^>=$/.test(w) ? '>=' : /less|under|below|fewer|shorter|newer|^<$/.test(w) ? '<' : '<='; n = +m[3]; unit = m[4]; late = !!m[1] }
    else if ((m = q.match(/\b(\d+)\s*\+\s*(days?|weeks?|months?|years?)(?:\s+(?:old|ago))?\b/))) { op = '>='; n = +m[1]; unit = m[2]; late = false }
    if (m) {
      n *= /^week/.test(unit) ? 7 : /^month/.test(unit) ? 30 : /^year/.test(unit) ? 365 : 1;
      if (!late && /\b(past due|overdue|delayed)\b/.test(q.slice(Math.max(0, m.index - 30), m.index)) && !/\bopen\b/.test(q.slice(Math.max(0, m.index - 12), m.index))) late = true;
      if (late) { S.f.late = { op, n }; S.f.status = 'over'; S.notes.push(`Past due by ${ASK_OPW[op]} ${n} days: days since the due date, on the data date`) }
      else { S.f.age = { op, n }; if (!S.f.status || S.f.status === 'closed') S.f.status = 'open'; S.notes.push(`Open for ${ASK_OPW[op]} ${n} days: days since the defect was raised, on the data date`) }
      q = q.replace(m[0], ' ¤ ');
    } }
  // does the question mention anything this data holds? (checked again after statuses are read)
  S.hasTopic = /defect|issue|pothole|crack|complaint|repair|inspect|\bjis?\b|projects?\b|contracts?\b|\bupcs?\b|\buccs?\b|\bkms?\b|kilomet|length|\batr\b|stretch|backlog|overdue|past due|delayed|pending|outstanding|unresolved|critical|rectif|closure|closed\b|raised\b/.test(q);
  // subject
  if (/inspect|\bji\b|\bjis\b|site visit/.test(q)) S.subject = 'inspections';
  else if (/\b(projects?|contracts?|upcs?)\b/.test(q) && /not started|yet to start|no defects|without (any )?defects|haven'?t started|not (yet )?reporting|zero defects|not report/.test(q)) S.subject = 'projects';
  else if ((/\b(project|projects|contract|contracts|upcs?|uccs?|stretch(es)?)\b/.test(q) || /\b(km|kms|kilomet\w*|length)\b/.test(q)) && !/defect|issue|pothole|complaint/.test(q)) S.subject = 'projects';
  if (S.subject === 'projects' && /\b(km|kms|kilomet|length)\b/.test(q)) S.measure = 'length';
  // measure
  if (/percent|percentage|%|\bshare\b|\bratio\b|coverage|\brate\b|proportion/.test(q)) S.measure = 'pct';
  if (/average|\bavg\b|\bmean\b|median|how long|days to (close|resolve|rectify)|time to (close|resolve|rectify)|turnaround|tat\b|ageing|aging/.test(q) && S.subject === 'defects') S.measure = /ageing|aging|how old|oldest/.test(q) ? 'age' : 'tat';
  // negation (inspections not done / projects without)
  { const negW = "(?:not|never|no|zero|without|missed|missing|skipp\\w*|lack\\w*|yet to|(?:did|do|does|has|have|had|is|are|was|were)(?: ?n'?t| not))";
    if (new RegExp('\\b' + negW + '\\b[^.?]{0,40}\\binspect', '').test(q) || /inspect\w*[^.?]{0,25}\b(not|never)\b/.test(q) || /\b(un|non[- ]?)inspected\b/.test(q) || (/inspect/.test(q) && /(did ?n'?t|did not|not|never|no|without|missed|yet to|skipped)\s+(happen|done|doing|conduct\w*|carried|held|take|taking|have|having|had|any|been)/.test(q))) S.neg = true }
  S.allTime = /\bat all\b|\bever\b|\bnever\b|since (launch|start|beginning)|till date|to date so far|so far|all time|since inception/.test(q);
  // ranking
  if (/\b(highest|most|maximum|max|top|best|largest|biggest|leading|worst|greatest)\b/.test(q)) S.rank = 'desc';
  if (/\b(lowest|least|minimum|min|fewest|smallest|bottom|poorest)\b/.test(q)) S.rank = 'asc';
  let m; if ((m = q.match(/\b(?:top|bottom|first|which|what)\s+(\d{1,2})\b/))) S.topN = +m[1];
  // entities first (explicit "RO x" / "x PIU" / "x district" win over plain names); matched text is removed
  let r;
  const ctx = (list, pre, post) => {
    const hits = [];
    const cand = list.flatMap(o => o.keys.map(k => ({ o, k }))).sort((a, b) => b.k.length - a.k.length);
    for (const c of cand) {
      const k = reEsc(c.k), res = [];
      if (pre) res.push(new RegExp('(^|[^a-z0-9])(?:' + pre + ')[\\s:-]*' + k + '($|[^a-z0-9])'));
      if (post) res.push(new RegExp('(^|[^a-z0-9])' + k + '[\\s-]+(?:' + post + ')($|[^a-z0-9])'));
      for (const re of res) if (re.test(q)) { if (!hits.includes(c.o)) hits.push(c.o); q = q.replace(re, '$1 ¤ $2') }
    }
    return hits;
  };
  const put = (k, hits) => { if (hits.length) S.f[k] = [...(S.f[k] || []), ...hits.filter(h => !(S.f[k] || []).includes(h))] };
  r = grab(q, V.tenant); if (r.hits.length) { S.f.tenant = r.hits; q = r.rest }
  put('ro', ctx(V.ro, 'ro|r\\.o\\.?|regional office|region', 'ro|regional office|region'));
  put('piu', ctx(V.piu, 'piu', 'piu'));
  put('district', ctx(V.district, 'district', 'district'));
  put('state', ctx(V.state, 'state of|state', 'state'));
  if (!S.f.ro) { r = grab(q, V.ro); if (r.hits.length) { S.f.ro = r.hits; q = r.rest;
    // a plain name taken as the RO that is also a PIU or a state: remembered, so the reader can ask which one
    const k = norm(r.hits[0].n.replace(/^RO-/, '')), piu = /\bpius?\b/.test(q) ? null : V.piu.find(o => o.keys.includes(k)), st = V.state.find(o => o.keys.includes(k));
    if (r.hits.length === 1 && (piu || st)) S.amb = { word: k, ro: r.hits[0], piu: piu || null, state: st || null } } }
  if (!S.f.state) { r = grab(q, V.state); if (r.hits.length) { S.f.state = r.hits; q = r.rest } }
  if (!S.f.piu) { r = grab(q, V.piu.filter(o => o.n.length >= 4)); if (r.hits.length) { S.f.piu = r.hits; q = r.rest } }
  if (S.subject === 'defects' || /defect/.test(q)) {
    r = grab(q, V.type); if (r.hits.length) { S.f.type = r.hits; q = r.rest }
    r = grab(q, V.asset); if (r.hits.length) { S.f.asset = r.hits; q = r.rest }
    r = grab(q, V.src); if (r.hits.length) { S.f.src = r.hits; q = r.rest }
  }
  if ((m = [...q.matchAll(/\bnh[- ]?(\d+[a-z]{0,2})\b/g)]).length) { S.f.nh = [...new Set(m.map(x => nhNorm(x[1])))]; S.nhTyped = m.map(x => x[1].toUpperCase()); q = q.replace(/\bnh[- ]?(\d+[a-z]{0,2})\b/g, ' ¤ ') }
  if ((m = q.match(/\b([a-z]{2}\/\d{5}\/\d{5}\/[a-z]{2}(?:\/[a-z]+)?)\b/))) S.f.upc = m[1].toUpperCase();
  // group by: the dimension named right after "which / by / per / each / top N / ...", else any remaining dimension word
  const dimRe = [['ro', /^(ro|ros|regional offices?|regions?|r\.o\.?)$/], ['piu', /^pius?$/], ['state', /^states?$/], ['district', /^districts?$/],
    ['month', /^(month|months|monthly|month-wise|trend)$/], ['type', /^(types?|category|categories|kinds?)$/], ['src', /^sources?$/], ['asset', /^assets?$/],
    ['nh', /^(nhs|nh|national highways?|highways?)$/], ['tenant', /^tenants?$/], ['agency', /^(contractors?|agenc(y|ies)|concessionaires?)$/], ['mode', /^modes?$/], ['upc', /^(projects?|upcs?|stretch(es)?|contracts?)$/]];
  const dimOf = w => { for (const [k, re] of dimRe) if (re.test(w)) return k; return null };
  const gm = [...q.matchAll(/\b(?:which|what|by|per|each|every|across|among|for each|for every|top(?:\s+\d+)?|bottom(?:\s+\d+)?|rank(?:ing)?(?:\s+of)?|compare)\s+(?:the\s+|all\s+)?([a-z.]+(?:\s+[a-z]+)?)/g)];
  for (const g of gm) { const w = g[1].split(/\s+/); const k = dimOf(w.slice(0, 2).join(' ')) || dimOf(w[0]); if (k && !(k === 'upc' && S.subject === 'projects' && !S.rank && !/\b(by|per|each|which)\b/.test(g[0]))) { S.group = k; break } }
  if (!S.group && (m = q.match(/\b([a-z]+)[- ]wise\b/))) S.group = dimOf(m[1]);
  if (!S.group && /\b(highest|lowest|most|least|best|worst|top|bottom|breakdown|split|distribution)\b/.test(q)) for (const w of q.split(/[^a-z.]+/)) { const k = dimOf(w); if (k && k !== 'month' && k !== 'upc') { S.group = k; break } }
  // statuses
  if (/past due|overdue|over due|delayed|beyond (the )?due|breach|late\b|exceeded/.test(q)) S.f.status = 'over';
  else if (/within (the )?time|not (yet )?overdue|on time|within due|in time/.test(q)) S.f.status = 'intime';
  else if (/\b(open|unresolved|outstanding|pending|not closed|live|active)\b/.test(q) && S.subject !== 'inspections') S.f.status = 'open';
  if (/\b(closed|resolved|rectified|fixed|completed|attended)\b/.test(q) && S.subject === 'defects' && !S.f.status) S.f.status = 'closed';
  if (/\bcritical\b/.test(q)) S.f.crit = true;
  if (/atr not submitted|not submitted|no atr|without atr/.test(q)) S.f.bk = 1; else if (/pending (verification|approval)|awaiting (verification|approval)|to be verified|under verification/.test(q)) S.f.bk = 2; else if (/\brejected\b|sent back/.test(q)) S.f.bk = 3;
  // scope
  S.scope = /\b(all projects|every project|all contracts|including non|irrespective of scope)\b/.test(q) ? 'all' : /non[- ]?onm|other maintenance|non maintenance|not onm|outside onm/.test(q) ? 'oth' : 'om';
  if (!S.f.tenant && !/\b(all tenants|every tenant|all agencies)\b/.test(q) && S.group !== 'tenant') { const nh = V.tenant.find(t => t.n === 'NHAI'); if (nh) { S.f.tenant = [nh]; S.notes.push('NHAI only (default, as on the dashboard) — say “MoRTH”, “NHIDCL” or “all tenants” to change') } }
  // time + which date it refers to
  S.time = parseTime(q);
  if (/\b(this|last|past|previous|current)\s+week\b|\bweekly\b|\bcompar\w*|\bvs\.?\b|\bversus\b|\bquarter\b|\bfortnight\b|\bweek on week\b|\bmonth on month\b/.test(q) && !/\b(?:last|past|previous)\s+\d+\s+weeks?\b/.test(q)) S.unsure = true;
  S.dateField = S.subject === 'inspections' ? 'cd' : (/\b(closed|resolved|rectified|fixed|attended)\b/.test(q) && S.f.status === 'closed') ? 'cd' : /\b(due|due date)\b/.test(q) && !/past due|overdue/.test(q) ? 'dd' : 'rd';
  if (S.subject === 'inspections' && !S.time && !S.allTime && (S.measure === 'pct' || S.neg)) { const T = new Date(Date.UTC(2020, 0, 1) + TODAY * 864e5), d = new Date(Date.UTC(T.getUTCFullYear(), T.getUTCMonth() - 1, 1)); S.time = monthRange(d.getUTCFullYear(), d.getUTCMonth()); S.notes.push('No month given, so I used the last complete month') }
  if (S.subject === 'inspections' && /pending|scheduled|due|planned/.test(q) && !S.neg) S.insPending = true;
  if ((S.subject === 'inspections' && S.neg || S.notStarted) && S.group === 'upc') S.group = null;   // 'which projects…' = list them
  if (S.subject === 'inspections' && S.allTime && !S.time) S.notes.push('All time: every joint inspection since each RO went live');
  if (S.subject === 'projects' && /not started|yet to start|no defects|without defects|haven'?t started|not reporting|zero defects/.test(q)) S.notStarted = true;
  if (S.subject === 'defects' && S.rank && !S.group) S.group = 'ro';
  // words left over that this parser does not understand: if any, it must not claim to know the meaning
  S.leftover = q.replace(/¤/g, ' ').split(/[^a-z0-9&%]+/).filter(w => w && !ASK_KNOWN.has(w) && !/^\d+$/.test(w) && !/^20\d\d$/.test(w));
  // a word it does not know but that is close to a name: one clear match is used (and said); several are asked about
  S.fixes = [];
  for (const w of [...new Set(S.leftover)]) {
    if (w.length < 4 || ASK_CONDITION.test(w)) continue;
    const qm = q0.match(new RegExp('\\b(piu|pio|ro|regional office|district|state)\\s+' + reEsc(w) + '\\b|\\b' + reEsc(w) + '\\s+(piu|pio|ro|district|state)\\b'));
    const qual = qm ? { piu: 'piu', pio: 'piu', ro: 'ro', 'regional office': 'ro', district: 'district', state: 'state' }[qm[1] || qm[2]] : null;
    const c = askNear(w, qual ? [qual] : ['ro', 'piu', 'state', 'district', 'type']);
    if (!c.length) continue;
    const clear = c[0].score >= (qual ? 0.8 : 0.86) && !(c[1] && c[1].score >= c[0].score - 0.04);
    S.leftover = S.leftover.filter(x => x !== w);
    if (clear) { const { kind, o } = c[0]; S.f[kind] = [...(S.f[kind] || []), o]; S.fixes.push({ typed: w, name: o.n, kind }); S.notes.push(`“${w}” is not a name in the data; read as ${o.n.replace(/^RO-/, 'RO ').replace(/\b[A-Z]{3,}\b/g, x => x[0] + x.slice(1).toLowerCase())} (${ASK_KIND[kind][0]})`) }
    else if (!S.nearAsk) S.nearAsk = { word: w, qual: !!qual, cands: c.slice(0, 4) };
  }
  return S;
}
// words that are conditions: a number shown without them would be wrong, so they are never left out
const ASK_CONDITION = /^(more|less|than|over|above|below|under|least|most|older|newer|before|after|between|within|except|excluding|exclude|only|without|greater|fewer|longer|shorter|exactly|equal|atleast|atmost|upto|beyond|minimum|maximum)$/;
const ASK_KNOWN = new Set(`how many much what which who whose where when is are was were the a an of in on for to by with from and or at as per each every all any there their its it this that these those do does did doing done have has had having be been being give show list tell me us please count number numbers total totals no not top bottom first highest lowest most least maximum minimum max min best worst largest biggest greatest fewest smallest leading poorest rank ranking ranked compare comparison breakdown split distribution wise across among
defects defect issues issue complaints complaint open opened outstanding unresolved pending live active closed close closing resolved rectified fixed completed attended past due overdue over delayed delay late beyond breach breached exceeded within time on critical atr atrs submitted submit not rejected sent back verification approval awaiting verified under
ro ros r o regional office offices region regions piu pius state states district districts nh nhs national highway highways project projects contract contracts upc upcs ucc uccs stretch stretches km kms kilometre kilometer kilometres kilometers length network
month months monthly trend year years yearly day days week weeks today yesterday current previous last next quarter since between till until date dates fy financial ytd mtd so far ever never
january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
type types category categories kind kinds source sources asset assets tenant tenants contractor contractors agency agencies concessionaire concessionaires mode modes
percent percentage share ratio coverage rate proportion average avg mean median long take takes taken old oldest age ageing aging tat turnaround resolve rectify
inspection inspections inspected uninspected joint ji jis happened happen happening conducted conduct carried held yet started start starting reporting report reported raised scheduled planned missed skipped without zero
onm nhai morth nhidcl irrespective including non other maintenance benchmark scope can could you i we our get find see know want need currently presently right now`.split(/\s+/));
// The meaning of a question in a fixed form. Two questions with the same fingerprint ask for the same table,
// so a saved answer can be reused. null = the parser is not sure, so nothing is reused.
function askFingerprint(raw) {
  let S; try { S = parseQ(raw) } catch (e) { return null }
  if (!(S.hasTopic || S.f.status || S.f.bk || S.f.crit || S.f.type || S.f.asset || S.f.src)) return null;
  if (S.leftover.length) return null;
  const ids = k => S.f[k] ? S.f[k].map(o => o.i).sort((a, b) => a - b).join('.') : '';
  return JSON.stringify([S.subject, S.measure, S.neg ? 1 : 0, S.allTime ? 1 : 0, S.insPending ? 1 : 0, S.notStarted ? 1 : 0, S.group || '', S.rank || '', S.topN || 0, S.scope, S.dateField,
    S.f.status || '', S.f.bk || 0, S.f.crit ? 1 : 0, ids('tenant'), ids('ro'), ids('state'), ids('piu'), ids('district'), ids('type'), ids('asset'), ids('src'), (S.f.nh || []).join('.'), S.f.upc || '',
    S.time ? S.time.d0 + '-' + S.time.d1 : '', S.f.age ? S.f.age.op + S.f.age.n : '', S.f.late ? S.f.late.op + S.f.late.n : '']);
}

/* ------------------------- compute ------------------------- */
function askProjPass(S) {
  const scopeArr = PROJ.scopeCC, pm = new Uint8Array(PROJ.n), f = S.f;
  const set = (arr) => arr ? new Set(arr.map(o => o.i)) : null;
  const ro = set(f.ro), st = set(f.state), piu = set(f.piu), tn = set(f.tenant), nh = f.nh ? new Set(f.nh) : null;
  for (let i = 0; i < PROJ.n; i++) {
    if (S.scope === 'om' && !scopeArr[i]) continue; if (S.scope === 'oth' && scopeArr[i]) continue;
    if (ro && !ro.has(PROJ.ro_name.c[i])) continue; if (st && !st.has(PROJ.state_name.c[i])) continue;
    if (piu && !piu.has(PROJ.piu_name.c[i])) continue; if (tn && !tn.has(PROJ.tenant_name.c[i])) continue;
    if (nh && !askNhTok()[PROJ.nh_number.c[i]].some(t => nh.has(t))) continue;
    if (f.upc && PROJ.upc[i] !== f.upc && PROJ.ucc[i] !== f.upc) continue;
    pm[i] = 1;
  }
  return pm;
}
function keyOf(S, kind, i, p) {
  // returns [key, label] for grouping
  switch (S.group) {
    case 'ro': return [PROJ.ro_name.c[p], (PROJ.ro_name.v[PROJ.ro_name.c[p]] || '(RO not set)')];
    case 'piu': return [PROJ.piu_name.c[p], PROJ.piu_name.v[PROJ.piu_name.c[p]] || '(PIU not set)'];
    case 'state': return [PROJ.state_name.c[p], PROJ.state_name.v[PROJ.state_name.c[p]] || '(not set)'];
    case 'tenant': return [PROJ.tenant_name.c[p], PROJ.tenant_name.v[PROJ.tenant_name.c[p]] || '(not set)'];
    case 'agency': return [PROJ.agency_name.c[p], (PROJ.agency_name.v[PROJ.agency_name.c[p]] || '(not set)').trim()];
    case 'mode': return [PROJ.implementation_mode.c[p], PROJ.implementation_mode.v[PROJ.implementation_mode.c[p]] || '(not set)'];
    case 'nh': return [PROJ.nh_number.c[p], 'NH ' + (PROJ.nh_number.v[PROJ.nh_number.c[p]] || '–')];
    case 'upc': return [PROJ.u[p], PROJ.upcList[PROJ.u[p]] + ' – ' + (PROJ.upcName[PROJ.u[p]] || '').slice(0, 70)];
    case 'district': if (kind === 'd' && REG) { const d = REG.d[i]; return d === 65535 ? [-1, '(location missing)'] : [d, GEO.districts.features[d].properties.n + ', ' + GEO.districts.features[d].properties.s] } return [-1, '(n/a)'];
    case 'type': return kind === 'd' ? [DF.t1[i], M.dicts.t1[DF.t1[i]].trim() || '(not set)'] : [-1, '(n/a)'];
    case 'src': return kind === 'd' ? [DF.so[i], M.dicts.so[DF.so[i]].trim() || '(not set)'] : [-1, '(n/a)'];
    case 'asset': return kind === 'd' ? [DF.as[i], M.dicts.as[DF.as[i]].trim() || '(not set)'] : [-1, '(n/a)'];
    case 'month': { const d = kind === 'd' ? (S.dateField === 'cd' ? closeDay(i) : DF[S.dateField][i]) : M.inspections.cd[i]; return [monIx(d), ''] }
  }
  return [0, 'All'];
}
function askDefects(S) {
  const pm = askProjPass(S), f = S.f, t = S.time, df = S.dateField;
  const ty = f.type ? new Set(f.type.map(o => o.i)) : null, as = f.asset ? new Set(f.asset.map(o => o.i)) : null, so = f.src ? new Set(f.src.map(o => o.i)) : null, dist = f.district ? new Set(f.district.map(o => o.i)) : null;
  const pctMode = S.measure === 'pct', G = new Map(); let tot = { n: 0, num: 0, den: 0, sum: 0, cnt: 0, days: [] };
  // for % questions: numerator = the status asked, denominator = open (for past due / ATR) or all defects
  const numStatus = f.status || (f.bk ? 'bk' : f.crit ? 'crit' : 'closed'), denOpen = ['over', 'intime', 'bk'].includes(numStatus) || (numStatus === 'crit' && false);
  const ids = [];
  for (let i = 0; i < N; i++) {
    const p = DF.p[i]; if (p === 65535 || !pm[p] || !DF.sf[i]) continue;
    if (ty && !ty.has(DF.t1[i])) continue; if (as && !as.has(DF.as[i])) continue; if (so && !so.has(DF.so[i])) continue;
    if (dist && !(REG && dist.has(REG.d[i]))) continue;
    if (t) { const d = df === 'cd' ? closeDay(i) : DF[df][i]; if (d === NULLDAY || d < t.d0 || d > t.d1) continue }
    const open = DF.st[i] === 0;
    const isNum = numStatus === 'open' ? open : numStatus === 'closed' ? !open : numStatus === 'over' ? open && DF.od[i] : numStatus === 'intime' ? open && !DF.od[i] : numStatus === 'bk' ? open && DF.bk[i] === f.bk : DF.cr[i];
    if (!pctMode) {
      if (f.status === 'open' && !open) continue; if (f.status === 'closed' && open) continue;
      if (f.status === 'over' && !(open && DF.od[i])) continue; if (f.status === 'intime' && !(open && !DF.od[i])) continue;
      if (f.bk && !(open && DF.bk[i] === f.bk)) continue; if (f.crit && !DF.cr[i]) continue;
    } else {
      if (denOpen && !open) continue; if (f.crit && numStatus !== 'crit' && !DF.cr[i]) continue;
    }
    if (f.age && (!open || DF.rd[i] === NULLDAY || !askCmp(TODAY - DF.rd[i], f.age))) continue;
    if (f.late && (!open || DF.dd[i] === NULLDAY || DF.dd[i] >= TODAY || !askCmp(TODAY - DF.dd[i], f.late))) continue;
    if (S.measure === 'tat' && (open || DF.cd[i] === NULLDAY || DF.rd[i] === NULLDAY)) continue;
    if (S.measure === 'age' && !open) continue;
    const [k, lab] = keyOf(S, 'd', i, p); let g = G.get(k); if (!g) G.set(k, g = { k, lab, n: 0, num: 0, sum: 0, days: [] });
    g.n++; tot.n++; if (isNum) { g.num++; tot.num++ }
    if (S.measure === 'tat') { const d = DF.cd[i] - DF.rd[i]; g.sum += d; g.days.push(d); tot.sum += d; tot.days.push(d) }
    if (S.measure === 'age') { const d = TODAY - DF.rd[i]; g.sum += d; g.days.push(d); tot.sum += d; tot.days.push(d) }
    if (ids.length < 200000) ids.push(i);
  }
  const med = a => { if (!a.length) return null; const s = Float64Array.from(a).sort(); return s[Math.floor(s.length / 2)] };
  const rows = [...G.values()].map(g => ({ lab: g.lab, k: g.k, n: g.n, v: pctMode ? (g.n ? g.num / g.n : 0) : S.measure === 'tat' || S.measure === 'age' ? med(g.days) : g.n, avg: g.days.length ? g.sum / g.days.length : null, num: g.num }));
  return { kind: 'defects', rows, tot: { n: tot.n, num: tot.num, v: pctMode ? (tot.n ? tot.num / tot.n : 0) : S.measure === 'tat' || S.measure === 'age' ? med(tot.days) : tot.n, avg: tot.days.length ? tot.sum / tot.days.length : null }, numStatus, denOpen, ids };
}
function askInspections(S) {
  const pm = askProjPass(S), I = M.inspections, t = S.time, G = new Map();
  const ensure = (k, lab) => { let g = G.get(k); if (!g) G.set(k, g = { k, lab, recs: 0, insU: new Set(), expU: new Set() }); return g };
  // expected = projects in scope (UPC level); for O&M scope, only projects already in the benchmark
  const expU = new Map();
  for (let i = 0; i < PROJ.n; i++) if (pm[i]) { const u = PROJ.u[i]; if (!expU.has(u)) expU.set(u, i) }
  let recs = 0, pend = 0; const insU = new Set();
  for (let j = 0; j < I.id.length; j++) {
    const p = I.p[j]; if (p < 0 || !pm[p]) continue;
    if (S.insPending) { if (I.st.v[I.st.c[j]] !== 'Pending') continue; const d = I.sch[j] !== NULLDAY ? I.sch[j] : I.sd[j]; if (t && (d === NULLDAY || d < t.d0 || d > t.d1)) continue; pend++; const [k, lab] = keyOf(S, 'i', j, p); ensure(k, lab).recs++; continue }
    const c = I.cd[j]; if (c === NULLDAY) continue; if (t && (c < t.d0 || c > t.d1)) continue;
    const L0 = PROJ.launch[p]; if (L0 >= 0 && c < L0) continue;
    recs++; insU.add(PROJ.u[p]);
    const [k, lab] = S.group === 'month' ? keyOf(S, 'i', j, p) : keyOf(S, 'i', j, p); const g = ensure(k, lab); g.recs++; g.insU.add(PROJ.u[p]);
  }
  if (S.group !== 'month') for (const [u, i] of expU) { const [k, lab] = keyOf(S, 'p', i, i); ensure(k, lab).expU.add(u) }
  const rows = [...G.values()].map(g => { const exp = g.expU.size, ins = [...g.insU].filter(u => !S.group || S.group === 'month' || g.expU.has(u) || true).length;
    const notU = [...g.expU].filter(u => !g.insU.has(u)); return { lab: g.lab, k: g.k, recs: g.recs, ins: g.insU.size, exp, not: notU.length, notU, v: S.insPending ? g.recs : S.neg ? notU.length : S.measure === 'pct' ? (exp ? Math.min(1, g.insU.size / exp) : 0) : g.recs } });
  const notU = [...expU.keys()].filter(u => !insU.has(u));
  return { kind: 'inspections', rows, tot: { recs, ins: insU.size, exp: expU.size, not: notU.length, notU, pend, v: S.insPending ? pend : S.neg ? notU.length : S.measure === 'pct' ? (expU.size ? Math.min(1, insU.size / expU.size) : 0) : recs } };
}
function askProjects(S) {
  const pm = askProjPass(S), G = new Map(), seen = new Set(); let n = 0, km = 0;
  for (let i = 0; i < PROJ.n; i++) {
    if (!pm[i]) continue; const u = PROJ.u[i];
    if (S.notStarted && BASE_UPC_DEF[u]) continue;
    if (S.measure === 'length' && PROJ.ruleIn[i] && PROJ.len[i] > 0) km += PROJ.len[i];
    const [k, lab] = keyOf(S, 'p', i, i); let g = G.get(k); if (!g) G.set(k, g = { k, lab, U: new Set(), km: 0 });
    if (S.measure === 'length' && PROJ.ruleIn[i] && PROJ.len[i] > 0) g.km += PROJ.len[i];
    g.U.add(u); if (!seen.has(u)) { seen.add(u); n++ }
  }
  const rows = [...G.values()].map(g => ({ lab: g.lab, k: g.k, n: g.U.size, v: S.measure === 'length' ? g.km : g.U.size, U: [...g.U] }));
  return { kind: 'projects', rows, tot: { n, km, v: S.measure === 'length' ? km : n, U: [...seen] } };
}

/* ------------------------- SQL (for the live service) ------------------------- */
function askSQL(S) {
  const f = S.f, W = [], q = s => "'" + String(s).replace(/'/g, "''") + "'", inl = (col, arr) => arr.length === 1 ? `${col} = ${q(arr[0])}` : `${col} IN (${arr.map(q).join(', ')})`;
  if (S.scope === 'om') W.push('p.is_om_scope'); else if (S.scope === 'oth') W.push('NOT p.is_om_scope');
  if (f.tenant) W.push(inl('p.tenant_name', f.tenant.map(o => o.n))); if (f.ro) W.push(inl('p.ro_name', f.ro.map(o => o.n)));
  if (f.state) W.push(inl('p.state_name', f.state.map(o => o.n))); if (f.piu) W.push(inl('p.piu_name', f.piu.map(o => o.n)));
  // the exact NH in lists such as '44, 765D' or '00044' (never 144 or 44A)
  if (f.nh) W.push('(' + f.nh.map(n => `(',' || REGEXP_REPLACE(REGEXP_REPLACE(UPPER(p.nh_number), '&|/| AND ', ','), '[^A-Z0-9,]', '') || ',') ~ ${q(',(NH)?0*' + n + ',')}`).join(' OR ') + ')'); if (f.upc) W.push(`(p.upc = ${q(f.upc)} OR p.ucc = ${q(f.upc)})`);
  const t = S.time, dl = d => q(diso(d));
  const gcol = { ro: 'p.ro_name', piu: 'p.piu_name', state: 'p.state_name', tenant: 'p.tenant_name', agency: 'p.agency_name', mode: 'p.implementation_mode', nh: 'p.nh_number', upc: 'p.upc', district: 'd.district_name', type: 'd.defect_type', src: 'd.source', asset: 'd.asset_name', month: null }[S.group];
  if (S.subject === 'defects') {
    W.push('d.has_valid_source');
    if (f.type) W.push(inl('d.defect_type', f.type.map(o => o.n))); if (f.asset) W.push(inl('d.asset_name', f.asset.map(o => o.n))); if (f.src) W.push(inl('d.source', f.src.map(o => o.n)));
    if (f.district) W.push(inl('d.district_name', f.district.map(o => o.n)));
    const dcol = S.dateField === 'cd' ? 'd.closed_date' : S.dateField === 'dd' ? 'd.due_date' : 'd.raised_date';
    if (t) W.push(`${dcol} BETWEEN ${dl(t.d0)} AND ${dl(t.d1)}`);
    const stc = { open: "d.status = 'Open'", closed: "d.status = 'Closed'", over: "d.status = 'Open' AND d.is_past_due", intime: "d.status = 'Open' AND NOT d.is_past_due" };
    let sel;
    if (S.measure === 'pct') { const num = { open: "d.status = 'Open'", closed: "d.status = 'Closed'", over: 'd.is_past_due', intime: 'NOT d.is_past_due', bk: `d.atr_stage = ${q(BK[f.bk] || '')}`, crit: 'd.is_critical' }[S.numStatus || 'closed'] || "d.status = 'Closed'"; if (['over', 'intime', 'bk'].includes(S.numStatus)) W.push("d.status = 'Open'"); sel = `ROUND(100.0 * SUM(CASE WHEN ${num} THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) AS pct, COUNT(*) AS defects` }
    else { if (f.status) W.push(stc[f.status]); if (f.bk) W.push(`d.atr_stage = ${q(BK[f.bk])}`); if (f.crit) W.push('d.is_critical');
      if (f.age) W.push(`d.age_days ${f.age.op} ${f.age.n}`); if (f.late) W.push(`d.days_past_due ${f.late.op} ${f.late.n}`);
      sel = S.measure === 'tat' ? "MEDIAN(DATEDIFF(day, d.raised_date, d.closed_date)) AS median_days, ROUND(AVG(DATEDIFF(day, d.raised_date, d.closed_date)::float), 1) AS avg_days" : S.measure === 'age' ? "MEDIAN(DATEDIFF(day, d.raised_date, CURRENT_DATE)) AS median_age_days" : 'COUNT(*) AS defects';
      if (S.measure === 'tat') W.push("d.status = 'Closed'"); if (S.measure === 'age') W.push("d.status = 'Open'") }
    const g = S.group === 'month' ? `DATE_TRUNC('month', ${dcol})` : gcol;
    return `SELECT ${g ? g + ' AS ' + (S.group === 'month' ? 'month' : S.group) + ', ' : ''}${sel}\nFROM rm_report.v_defects d\nJOIN rm_report.v_projects p ON p.ucc_id = d.ucc_id\nWHERE ${W.join('\n  AND ')}${g ? `\nGROUP BY 1\nORDER BY ${S.group === 'month' ? '1' : '2 ' + (S.rank === 'asc' ? 'ASC' : 'DESC')}` : ''}${S.topN ? '\nLIMIT ' + S.topN : ''};`;
  }
  if (S.subject === 'inspections') {
    const win = t ? `i.close_date BETWEEN ${dl(t.d0)} AND ${dl(t.d1)}` : 'i.close_date IS NOT NULL';
    const g = gcol && !['type', 'src', 'asset', 'district'].includes(S.group) ? gcol : null;
    if (S.measure === 'pct' || S.neg) return `-- projects expected to have a joint inspection vs projects that had one\nSELECT ${g ? g + ' AS ' + S.group + ', ' : ''}COUNT(DISTINCT p.upc) AS projects,\n       COUNT(DISTINCT CASE WHEN i.upc IS NOT NULL THEN p.upc END) AS inspected,\n       COUNT(DISTINCT p.upc) - COUNT(DISTINCT CASE WHEN i.upc IS NOT NULL THEN p.upc END) AS not_inspected,\n       ROUND(100.0 * COUNT(DISTINCT CASE WHEN i.upc IS NOT NULL THEN p.upc END) / NULLIF(COUNT(DISTINCT p.upc), 0), 1) AS coverage_pct\nFROM rm_report.v_projects p\nLEFT JOIN rm_report.v_inspections i\n  ON i.upc = p.upc AND ${win} AND i.close_date >= p.ro_launch_date\nWHERE ${W.join('\n  AND ')}${g ? `\nGROUP BY 1\nORDER BY coverage_pct ${S.rank === 'asc' ? 'ASC' : 'DESC'}` : ''};`;
    if (S.insPending) return `SELECT ${g ? g + ' AS ' + S.group + ', ' : ''}COUNT(*) AS pending_inspections\nFROM rm_report.v_inspections i JOIN rm_report.v_projects p ON p.ucc_id = i.ucc_id\nWHERE i.status = 'Pending'${t ? ` AND COALESCE(i.scheduled_date, i.start_date) BETWEEN ${dl(t.d0)} AND ${dl(t.d1)}` : ''}\n  AND ${W.join('\n  AND ')}${g ? '\nGROUP BY 1 ORDER BY 2 DESC' : ''};`;
    const gm = S.group === 'month' ? "DATE_TRUNC('month', i.close_date)" : g;
    return `SELECT ${gm ? gm + ' AS ' + S.group + ', ' : ''}COUNT(*) AS inspections, COUNT(DISTINCT i.upc) AS projects_inspected\nFROM rm_report.v_inspections i JOIN rm_report.v_projects p ON p.ucc_id = i.ucc_id\nWHERE ${win} AND i.close_date >= p.ro_launch_date\n  AND ${W.join('\n  AND ')}${gm ? `\nGROUP BY 1\nORDER BY ${S.group === 'month' ? '1' : '2 ' + (S.rank === 'asc' ? 'ASC' : 'DESC')}` : ''};`;
  }
  const g = gcol && !['type', 'src', 'asset', 'district'].includes(S.group) ? gcol : null;
  if (S.notStarted) W.push('NOT EXISTS (SELECT 1 FROM rm_report.v_defects d WHERE d.upc = p.upc AND d.has_valid_source)');
  return `SELECT ${g ? g + ' AS ' + S.group + ', ' : ''}${S.measure === 'length' ? 'ROUND(SUM(CASE WHEN p.passes_benchmark_rule THEN p.length_km END), 0) AS length_km' : 'COUNT(DISTINCT p.upc) AS projects'}\nFROM rm_report.v_projects p\nWHERE ${W.join('\n  AND ')}${g ? '\nGROUP BY 1\nORDER BY 2 ' + (S.rank === 'asc' ? 'ASC' : 'DESC') : ''};`;
}

/* ------------------------- answer text ------------------------- */
function askAnswer(raw) {
  const S = parseQ(raw);
  if (!(S.hasTopic || S.f.status || S.f.bk || S.f.crit || S.f.type || S.f.asset || S.f.src)) return { off: true };
  const R = S.subject === 'inspections' ? askInspections(S) : S.subject === 'projects' ? askProjects(S) : askDefects(S);
  if (S.group === 'month') R.rows.forEach(r => r.lab = r.k >= 0 ? monLabel(r.k, 1) : '(no date)');
  const pct = S.measure === 'pct', tl = S.time ? ` ${S.time.label.startsWith('last') || S.time.label.startsWith('since') || S.time.label === 'today' || S.time.label === 'yesterday' ? '' : 'in '}${S.time.label}${S.time.partial ? ', to date' : ''}` : '';
  const where = [S.f.ro && S.f.ro.map(o => o.n).join(', '), S.f.state && S.f.state.map(o => o.n).join(', '), S.f.piu && 'PIU ' + S.f.piu.map(o => o.n).join(', '), S.f.district && S.f.district.map(o => o.n + ' district').join(', '), S.f.nh && 'NH ' + S.f.nh.join(', '), S.f.upc].filter(Boolean).join(' · ');
  const scopeW = S.scope === 'om' ? 'O&amp;M' : S.scope === 'oth' ? 'other maintenance' : '';
  const stW = { open: 'open', closed: 'closed', over: 'open and past-due', intime: 'open, within-time', bk: BK[S.f.bk] || '', crit: 'critical' };
  let rows = R.rows.filter(r => r.k !== -1 || S.group === 'district');
  const desc = S.rank !== 'asc';
  if (S.group === 'month') rows.sort((a, b) => a.k - b.k); else rows.sort((a, b) => desc ? (b.v ?? -1) - (a.v ?? -1) : (a.v ?? 1e12) - (b.v ?? 1e12));
  if (pct && S.subject === 'inspections') rows = rows.filter(r => r.exp > 0);
  if (pct && S.subject === 'defects') rows = rows.filter(r => r.n >= 20);
  const fv = v => v == null ? '–' : pct ? (v * 100).toFixed(1) + '%' : S.measure === 'tat' || S.measure === 'age' ? fmt(Math.round(v)) + ' days' : S.measure === 'length' ? fmt(Math.round(v)) + ' km' : fmt(v);
  let head = '', sub = '', cols = [], trows = [];
  const T = R.tot;
  if (S.subject === 'defects') {
    const noun = `${S.f.crit && !pct ? 'critical ' : ''}${!pct && S.f.status && !(S.f.status === 'closed' && S.dateField === 'cd') ? stW[S.f.status] + ' ' : ''}${!pct && S.f.bk ? '“' + BK[S.f.bk] + '” ' : ''}${S.f.type ? S.f.type.map(o => o.n).join('/') + ' ' : ''}defects`;
    const dw = S.dateField === 'cd' ? 'closed' : S.dateField === 'dd' ? 'due' : 'raised';
    if (pct) { const what = stW[R.numStatus] || 'closed'; head = `<b>${fv(T.v)}</b> of ${R.denOpen ? 'open ' : ''}defects are ${what}`; sub = `${fmt(T.num)} of ${fmt(T.n)} ${R.denOpen ? 'open ' : ''}defects${tl ? ' ' + dw + tl : ''}` }
    else if (S.measure === 'tat') { head = `Half of the closed ${S.f.type ? S.f.type.map(o => o.n.toLowerCase()).join('/') + ' ' : ''}defects were closed within <b>${fv(T.v)}</b>`; sub = `median time from raising to closing · average ${T.avg != null ? Math.round(T.avg) + ' days' : '–'} · ${fmt(T.n)} closed defects${tl ? ' closed' + tl : ''}` }
    else if (S.measure === 'age') { head = `Open defects are <b>${fv(T.v)}</b> old (median)`; sub = `average age ${T.avg != null ? Math.round(T.avg) + ' days' : '–'} · ${fmt(T.n)} open defects` }
    else { head = `<b>${fmt(T.v)}</b> ${noun}${where ? ' in ' + esc(where.replace(/RO-/g, 'RO ')) : ''}${tl ? ' ' + dw + tl : ''}${S.f.age ? `, open for ${ASK_OPW[S.f.age.op]} ${fmt(S.f.age.n)} days` : ''}${S.f.late ? `, past due by ${ASK_OPW[S.f.late.op]} ${fmt(S.f.late.n)} days` : ''}`; sub = '' }
    cols = [S.group ? ({ ro: 'Regional Office', piu: 'PIU', state: 'State', district: 'District', month: 'Month', type: 'Defect type', src: 'Source', asset: 'Asset', nh: 'NH', tenant: 'Tenant', agency: 'Agency', mode: 'Mode', upc: 'Project' })[S.group] : '', pct ? '%' : S.measure === 'tat' ? 'Median days to close' : S.measure === 'age' ? 'Median age' : 'Defects', pct ? 'Defects' : S.measure === 'tat' || S.measure === 'age' ? 'Average' : 'Share'];
    trows = rows.map(r => [r.lab.replace(/^RO-/, ''), fv(r.v), pct ? fmt(r.n) : S.measure === 'tat' || S.measure === 'age' ? (r.avg != null ? Math.round(r.avg) + ' d' : '–') : pc(r.v / Math.max(1, T.n))]);
  } else if (S.subject === 'inspections') {
    if (S.insPending) { head = `<b>${fmt(T.pend)}</b> joint inspections are pending${tl ? ' (scheduled' + tl + ')' : ''}`; cols = [S.group ? 'Group' : '', 'Pending', '']; trows = rows.map(r => [r.lab.replace(/^RO-/, ''), fmt(r.v), '']) }
    else if (S.neg) { head = `<b>${fmt(T.not)}</b> of ${fmt(T.exp)} ${scopeW} projects${where ? ' in ' + esc(where.replace(/RO-/g, 'RO ')) : ''} ${S.allTime && !S.time ? 'have never had a joint inspection' : 'had <u>no</u> joint inspection' + tl}`; sub = `${fmt(T.ins)} projects were inspected (${pc(T.ins / Math.max(1, T.exp))} coverage) · ${fmt(T.recs)} inspections completed`; cols = [S.group ? 'Group' : 'Project not inspected', S.group ? 'Not inspected' : 'RO', S.group ? 'Coverage' : 'PIU'];
      trows = S.group ? rows.map(r => [r.lab.replace(/^RO-/, ''), fmt(r.not) + ' of ' + fmt(r.exp), pc(r.ins / Math.max(1, r.exp))]) : T.notU.slice(0, 300).map(u => { const i = PROJ.u.indexOf(u); return [PROJ.upcList[u] + ' – ' + (PROJ.upcName[u] || '').slice(0, 60), PROJ.roName(i).replace(/^RO-/, ''), PROJ.piuName(i)] }) }
    else if (pct) { head = S.group && rows.length ? `<b>${esc(rows[0].lab.replace(/^RO-/, ''))}</b> has the ${desc ? 'highest' : 'lowest'} joint-inspection coverage${tl}: <b>${fv(rows[0].v)}</b>` : `Joint-inspection coverage${tl}: <b>${fv(T.v)}</b>`; sub = `${fmt(T.ins)} of ${fmt(T.exp)} ${scopeW} projects inspected overall (${pc(T.v)})`;
      cols = [S.group ? ({ ro: 'Regional Office', piu: 'PIU', state: 'State' })[S.group] || 'Group' : '', 'Coverage', 'Inspected / projects']; trows = rows.map(r => [r.lab.replace(/^RO-/, ''), fv(r.v), fmt(r.ins) + ' / ' + fmt(r.exp)]) }
    else { head = `<b>${fmt(T.recs)}</b> joint inspections were completed${tl}`; sub = `covering ${fmt(T.ins)} of ${fmt(T.exp)} ${scopeW} projects (${pc(T.ins / Math.max(1, T.exp))}) · ${fmt(T.not)} projects had none`;
      cols = [S.group ? 'Group' : '', 'Inspections', 'Projects inspected']; trows = rows.map(r => [r.lab.replace(/^RO-/, ''), fmt(r.recs), fmt(r.ins) + (r.exp ? ' of ' + fmt(r.exp) : '')]) }
  } else {
    if (S.measure === 'length') head = `<b>${fv(T.km)}</b> of ${scopeW} contract length`; else head = `<b>${fmt(T.n)}</b> ${scopeW} projects${S.notStarted ? ' have not started reporting defects' : ''}`;
    cols = [S.group ? 'Group' : 'Project', S.measure === 'length' ? 'Length' : 'Projects', '']; trows = S.group ? rows.map(r => [r.lab.replace(/^RO-/, ''), fv(r.v), '']) : (S.notStarted ? T.U.slice(0, 300).map(u => { const i = PROJ.u.indexOf(u); return [PROJ.upcList[u] + ' – ' + (PROJ.upcName[u] || '').slice(0, 60), PROJ.roName(i).replace(/^RO-/, ''), PROJ.piuName(i)] }) : []);
    if (S.notStarted && !S.group) cols = ['Project', 'RO', 'PIU'];
  }
  if (S.group && rows.length && !(S.subject === 'inspections' && pct) && S.group !== 'month') { const top = rows[0]; head += `<span class="ask-lead">${desc ? 'Highest' : 'Lowest'}: <b>${esc(top.lab.replace(/^RO-/, ''))}</b> — ${fv(top.v)}</span>` }
  if (S.topN) { rows = rows.slice(0, S.topN); trows = trows.slice(0, S.topN) }
  if (!S.group && trows.length === 1 && trows[0][0] === 'All') trows = [];
  const chips = [
    ['Asked about', S.subject + (S.measure !== 'count' ? ' · ' + ({ pct: 'percentage', tat: 'time to close', age: 'age', length: 'length' })[S.measure] : '')],
    S.group && ['Grouped by', ({ ro: 'Regional Office', piu: 'PIU', state: 'state', district: 'district', month: 'month', type: 'defect type', src: 'source', asset: 'asset', nh: 'NH', tenant: 'tenant', agency: 'agency', mode: 'mode', upc: 'project' })[S.group]],
    ['Projects', S.scope === 'om' ? 'O&M benchmark' : S.scope === 'oth' ? 'other maintenance' : 'all'],
    S.f.tenant && ['Tenant', S.f.tenant.map(o => o.n).join(', ')], where && ['Where', where],
    S.time && ['When', S.time.label + (S.subject === 'defects' ? ` (${S.dateField === 'cd' ? 'closed' : S.dateField === 'dd' ? 'due' : 'raised'} date)` : ' (inspection closed)')],
    S.f.status && ['Status', stW[S.f.status]], S.f.bk && ['ATR stage', BK[S.f.bk]], S.f.crit && ['Only', 'critical'], S.f.type && ['Defect type', S.f.type.map(o => o.n).join(', ')], S.f.asset && ['Asset', S.f.asset.map(o => o.n).join(', ')], S.f.src && ['Source', S.f.src.map(o => o.n).join(', ')],
  ].filter(Boolean);
  return { S, R, head, sub, cols, trows, rows, chips, sql: askSQL({ ...S, numStatus: R.numStatus }), fv };
}

/* ------------------------- UI ------------------------- */
const ASK_SUGGEST = [
  'How many joint inspections happened in October?',
  'How many projects did not have a joint inspection in October?',
  'Which RO has the highest percentage of joint inspections last month?',
  'How many defects are past due by RO?',
  'Top 10 PIUs with the most open critical defects',
  'Average time to close potholes by state',
  'How many defects were raised this month in Rajasthan?',
  'Percentage of open defects past due by RO',
  'Defects raised by month this year',
  'How many O&M projects have not started reporting defects?',
  'Which district has the most open defects?',
  'How many ATR rejected defects are there in RO Patna?',
];
function renderAsk() {
  askVocab(); if (ASK.svc === undefined) askProbe();
  const sug = $('#askSug'); if (!sug.dataset.done) { sug.dataset.done = 1; sug.innerHTML = ASK_SUGGEST.map(s => `<button>${esc(s)}</button>`).join(''); sug.querySelectorAll('button').forEach(b => b.onclick = () => { $('#askQ').value = b.textContent; askRun() }) }
}
function askBuiltin(q, why, force) {
  let A2; const t0 = performance.now();
  try { A2 = askAnswer(q) } catch (e) { console.error(e); A2 = null }
  const ms = Math.round(performance.now() - t0);
  const card = document.createElement('div'); card.className = 'ask-card';
  if (!A2) { card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"><div class="ask-head" style="font-size:20px">I couldn't work that one out, so no number is shown.</div><div class="ask-sub">Try naming what to count (defects, inspections, projects), a place (RO, state, PIU, district) and a period (a month, “last month”, “this year”).</div></div>`; $('#askOut').prepend(card); return }
  if (A2.S && A2.S.unsure) { card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"><div class="ask-head" style="font-size:20px">I can't answer that one without the AI, so no number is shown.</div><div class="ask-sub">${why ? esc(why) + '. ' : ''}The built-in reader does not handle weeks or comparisons between periods. ${ASK.svc && ASK.svc.ai ? 'Ask again in a moment for an AI answer.' : 'Start the Ask program (start_ask.bat) for AI answers.'}</div></div>`; $('#askOut').prepend(card); return }
  const cl = !force && askBuiltinClarify(q, A2.S);
  if (cl) { card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"></div>`; $('#askOut').prepend(card); cl.ms = ms; askClarify(card, q, cl); return }
  if (A2.off) { card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"><div class="ask-head" style="font-size:20px">That is not a question about the dashboard data, so no number is shown.</div><div class="ask-sub">Ask about defects, joint inspections or projects, for example “open defects in RO Patna” or “joint inspections in October by RO”.</div></div>`; $('#askOut').prepend(card); return }
  // words the built-in reader did not understand (a contractor name, an unusual condition): it must not
  // quietly drop them and show a number for a wider question, as happened with "agency named G R Infra…"
  if (!force && A2.S && A2.S.leftover && A2.S.leftover.length && A2.S.leftover.some(w => ASK_CONDITION.test(w))) {
    const words = [...new Set(A2.S.leftover)].slice(0, 8).map(w => '“' + esc(w) + '”').join(', ');
    card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"><div class="ask-head" style="font-size:20px">No number is shown: the built-in reader cannot apply ${words}.</div><div class="ask-sub">${why ? esc(why) + '. ' : ''}Those words are a condition, and a number without them would be wrong. ${ASK.svc && ASK.svc.ai && !ASK.svc.demo ? 'Ask again in a moment for an AI answer.' : 'Rephrase the condition (for example “open for more than 180 days”), or start the Ask program for AI answers.'}</div></div>`;
    $('#askOut').prepend(card); return;
  }
  if (!force && A2.S && A2.S.leftover && A2.S.leftover.length) {
    const words = [...new Set(A2.S.leftover)].slice(0, 8).map(w => '“' + esc(w) + '”').join(', ');
    card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"><div class="ask-head" style="font-size:20px">No number is shown: the built-in reader does not understand ${words}.</div><div class="ask-sub">${why ? esc(why) + '. ' : ''}${ASK.svc && ASK.svc.ai ? 'Ask again in a moment for an AI answer, or rephrase without those words.' : 'For questions like this (names of contractors, unusual conditions), start the Ask program (start_ask.bat) for AI answers.'}</div><div class="ask-act"><button class="btn" data-force>Show the answer without those words</button></div></div>`;
    $('#askOut').prepend(card); card.querySelector('[data-force]').onclick = () => { card.remove(); askBuiltin(q, 'ignoring: ' + A2.S.leftover.join(' '), true) }; return;
  }
  const { head, sub, cols, trows, rows, chips, sql, S, fv } = A2;
  const chartRows = rows.filter(r => r.v != null).slice(0, S.group === 'month' ? 36 : 15);
  const max = Math.max(1e-9, ...chartRows.map(r => r.v || 0));
  const chart = S.group && chartRows.length > 1 ? (S.group === 'month' ? `<div class="ask-cols">${chartRows.map(r => `<div title="${esc(r.lab)}: ${fv(r.v)}"><i style="height:${Math.max(2, r.v / max * 100)}%"></i><span>${esc(r.lab.replace(/ 20(\d\d)$/, ' ’$1').slice(0, 7))}</span></div>`).join('')}</div>`
    : `<div class="ask-bars">${chartRows.map(r => `<div class="hb"><div class="t" title="${esc(r.lab)}">${esc(r.lab.replace(/^RO-/, ''))}</div><div><div class="b" style="width:${(r.v / max * 100).toFixed(1)}%"></div></div><div class="n num">${fv(r.v)}</div></div>`).join('')}</div>`) : '';
  const table = trows.length ? `<div class="tblwrap ask-tbl"><table class="dt"><thead><tr>${cols.map((c, i) => `<th class="${i ? 'n' : ''}" style="cursor:default">${esc(c)}</th>`).join('')}</tr></thead><tbody>${trows.slice(0, 200).map(r => `<tr>${r.map((c, i) => `<td class="${i ? 'n' : ''}">${esc(String(c))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${trows.length > 200 ? `<div class="note">Showing 200 of ${fmt(trows.length)} rows — export for all.</div>` : ''}` : '';
  card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div>
    <div class="ask-a"><div class="ask-head">${head}</div>${sub ? `<div class="ask-sub">${sub}</div>` : ''}
      <div class="ask-chips">${chips.map(([k, v]) => `<span><em>${esc(k)}</em>${esc(v)}</span>`).join('')}</div>
      ${S.notes.length ? `<div class="ask-note">${S.notes.map(esc).join(' · ')}</div>` : ''}
      ${chart}${table}
      <details class="ask-sql"><summary>SQL for the live Redshift connection</summary><pre>${esc(sql)}</pre><button class="ib" data-copy>Copy SQL</button></details>
      <div class="ask-act">${S.subject === 'defects' || S.subject === 'inspections' ? '<button class="btn g-btn" data-guide title="An animated walk to the answer on the dashboard: which filters to set and where">▶ Guide me</button>' : ''}${S.subject === 'defects' ? '<button class="btn pri" data-go>Show these defects</button>' : ''}${trows.length ? '<button class="btn" data-csv>Export CSV</button>' : ''}<span class="ask-ms">Built-in answer${why ? ' (' + esc(why) + ')' : ''} · ${ms} ms</span></div></div>`;
  $('#askOut').prepend(card); askRemember(q);        // built-in answers can be followed up too
  card.querySelector('[data-copy]').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(sql); toast('SQL copied') };
  const csv = card.querySelector('[data-csv]'); if (csv) csv.onclick = () => csvDownload(`ask_${stamp()}.csv`, cols, trows);
  const go = card.querySelector('[data-go]'); if (go) go.onclick = () => askGoParsed(S, 'defects');
  const gd = card.querySelector('[data-guide]'); if (gd) gd.onclick = () => { const pg = S.subject === 'inspections' ? 'inspections' : 'defects'; guideRun(askViewFromParsed(S, pg), { builtin: true, as_of: dstr(TODAY), head: card.querySelector('.ask-head').textContent }, card) };
  $('#askQ').select();
}

/* ---------- "Show me": move the dashboard to where the answer can be seen ---------- */
const ASK_PAGE_BTN = { defects: 'Show these defects', map: 'Show on the map', regional: 'Open in Regional tables', monthly: 'Open Month-wise', inspections: 'Open Joint inspections', projects: 'Open Projects', overview: 'Open Pulse' };
const syncScope = () => $$('#scopeSeg button').forEach(x => x.classList.toggle('on', x.dataset.v === F.scope));
// from the built-in reader's understanding of the question (used when no AI view is available)
function askPageFor(S) {
  if (S.subject === 'inspections') return 'inspections';
  if (S.subject === 'projects') return 'projects';
  return S.group === 'month' ? 'monthly' : (S.group === 'ro' || S.group === 'piu') ? 'regional' : (S.group === 'district' || S.group === 'state' || S.f.district) ? 'map' : 'defects';
}
function askGoParsed(S, page) {
  setDefaultFilters(); F.scope = S.scope; syncScope();
  F.tenant.clear(); (S.f.tenant || []).forEach(o => F.tenant.add(o.i)); (S.f.ro || []).forEach(o => F.ro.add(o.i)); (S.f.state || []).forEach(o => F.state.add(o.i)); (S.f.piu || []).forEach(o => F.piu.add(o.i));
  (S.f.nh || []).forEach(n => PROJ.nhAll.filter(t => nhNorm(t) === n).forEach(t => F.nh.add(t))); (S.f.type || []).forEach(o => F.type.add(o.i)); (S.f.src || []).forEach(o => F.src.add(o.i)); (S.f.asset || []).forEach(o => F.asset.add(o.i));
  if (S.f.status && S.measure !== 'pct') F.status = S.f.status; if (S.f.bk) F.bk.add(S.f.bk); if (S.f.crit) F.crit = true;
  const dated = S.time && (page === 'inspections' ? S.subject === 'inspections' : S.dateField === 'rd');
  if (dated) { F.d0 = S.time.d0; F.d1 = S.time.d1 }
  refresh(); showPage(page);
  if (page === 'map' && window.MAPAPI && MAPAPI.fit) MAPAPI.fit();
  if (S.time && !dated) toast('Note: the dashboard date filter uses the raised date, so no date was set');
  if (S.f.age || S.f.late) toast('The dashboard has no age filter: all matching open defects are shown. Sort by age in Defect details.');
}
// v5: the built-in reader's understanding as a "view" (stored names), so Guide me can walk it like an AI answer
function askViewFromParsed(S, page) {
  const nm = (col, o) => PROJ[col].v[o.i], dn = (d, o) => M.dicts[d][o.i];
  const filters = {
    tenant: (S.f.tenant || []).map(o => nm('tenant_name', o)), ro: (S.f.ro || []).map(o => nm('ro_name', o)), state: (S.f.state || []).map(o => nm('state_name', o)),
    piu: (S.f.piu || []).map(o => nm('piu_name', o)), type: (S.f.type || []).map(o => dn('t1', o)), src: (S.f.src || []).map(o => dn('so', o)), asset: (S.f.asset || []).map(o => dn('as', o)),
    nh: (S.f.nh || []).flatMap(n => PROJ.nhAll.filter(t => nhNorm(t) === n)),
  };
  const v = { page, scope: S.scope, filters, all_tenants: !filters.tenant.length };
  if (S.f.status && S.measure !== 'pct') v.status = S.f.status; if (S.f.bk) v.atr = S.f.bk; if (S.f.crit) v.critical = true;
  const dated = S.time && (page === 'inspections' ? S.subject === 'inspections' : S.dateField === 'rd');
  if (dated) { v.from = diso(S.time.d0); v.to = diso(S.time.d1) }
  return v;
}
// the view the AI suggested, already checked by the Ask program: names are stored spellings
function askViewDesc(v) {
  const f = v.filters || {}, parts = [], nm = s => String(s).replace(/^RO-/, 'RO ');
  for (const k of ['tenant', 'ro', 'piu', 'state', 'corridor', 'agency', 'upc', 'type', 'src', 'asset']) if (f[k] && f[k].length) parts.push(f[k].slice(0, 2).map(nm).join(', ') + (f[k].length > 2 ? ` +${f[k].length - 2}` : ''));
  if (f.nh && f.nh.length) parts.push('NH ' + f.nh.join(', '));
  if (v.status) parts.push(STATUS_LBL[v.status]); if (v.atr) parts.push(BK[v.atr]); if (v.critical) parts.push('critical only');
  if (v.from || v.to) parts.push((v.page === 'inspections' ? 'inspected ' : 'raised ') + (v.from || 'start') + ' → ' + (v.to || 'today'));
  if (v.scope && v.scope !== 'om') parts.push(v.scope === 'all' ? 'all projects' : 'other maintenance');
  return parts.join(' · ');
}
function askGoView(v) {
  const f = v.filters || {}, miss = [...(v.unmatched || [])];
  setDefaultFilters(); if (v.all_tenants || (f.tenant || []).length) F.tenant.clear();
  F.scope = v.scope || 'om'; syncScope();
  const find = (arr, s) => { let i = arr.indexOf(s); if (i < 0) { const t = String(s).trim(); i = arr.findIndex(x => String(x == null ? '' : x).trim() === t) } return i };
  const PCOL = { tenant: 'tenant_name', ro: 'ro_name', piu: 'piu_name', state: 'state_name', corridor: 'corridor_name', agency: 'agency_name' };
  const DCOL = { type: 't1', src: 'so', asset: 'as' };
  for (const k in PCOL) (f[k] || []).forEach(s => { const i = find(PROJ[PCOL[k]].v, s); i >= 0 ? F[k].add(i) : miss.push(s) });
  for (const k in DCOL) (f[k] || []).forEach(s => { const i = find(M.dicts[DCOL[k]], s); i >= 0 ? F[k].add(i) : miss.push(s) });
  (f.nh || []).forEach(t => PROJ.nhAll.includes(t) ? F.nh.add(t) : miss.push('NH ' + t));
  (f.upc || []).forEach(s => { const u = PROJ.upcList.indexOf(s); u >= 0 ? F.upc.add(u) : miss.push(s) });
  if (v.status) F.status = v.status; if (v.atr) F.bk.add(v.atr); if (v.critical) F.crit = true;
  const day = s => s ? dayOf(new Date(s + 'T00:00:00Z')) : null;
  if (v.from || v.to) { F.d0 = day(v.from); F.d1 = day(v.to) }
  refresh(); showPage(v.page);
  if (v.page === 'map' && window.MAPAPI && MAPAPI.fit) MAPAPI.fit();
  if (miss.length) toast('Not found on the dashboard, left out: ' + miss.slice(0, 4).join(', '));
}
/* ---------- AI answers: the Ask program on the PC/server (ask_server.py) ---------- */
const ASK_API = (HP_CFG.askUrl || 'api').replace(/\/$/, '');
async function askProbe() {
  ASK.svc = null;
  if (location.protocol !== 'file:') {
    try { const r = await fetch(ASK_API + '/health', { signal: AbortSignal.timeout(3000) }); const j = await r.json(); if (j && j.ok) ASK.svc = j } catch (e) { }
  }
  const el = $('#askMode'); if (!el) return;
  if (ASK.svc && ASK.svc.ai) el.innerHTML = `<i class="on"></i><b>AI answers are on</b> · ${esc(ASK.svc.provider)} · ${esc(ASK.svc.model)} · data as of ${esc(ASK.svc.as_of)}. ${fmt(ASK.svc.saved || 0)} saved questions answer instantly; new ones go to the AI, which only writes the query.`;
  else if (ASK.svc) el.innerHTML = `<i></i><b>Saved and built-in answers</b> · the Ask program is running but found no API key, so new questions are not sent to the AI.`;
  else el.innerHTML = `<i></i><b>Built-in answers</b> · for AI answers to any question, start the Ask program (start_ask.bat) and use the page it opens.`;
}
const askCell = v => v == null ? '–' : typeof v === 'number' ? (Number.isInteger(v) ? fmt(v) : v.toLocaleString(LOC, { maximumFractionDigits: 2 })) : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
/* ---------- live steps: what the Ask program is doing, as it happens (from /api/ask_stream) ---------- */
const ASK_COL = { piu_name: 'a PIU', ro_name: 'a Regional Office', state_name: 'a state', agency_name: 'a contractor', defect_type: 'a defect type', asset_name: 'an asset', source: 'a source', corridor_name: 'a corridor' };
function askLive(card) {
  const box = card.querySelector('.ask-a');
  box.innerHTML = `<div class="ask-live"><div class="al-head"><i></i>Working on it <span class="ask-ms" data-t></span></div><ol></ol>
    <div class="al-sql" hidden><div class="al-cap"></div><pre></pre></div></div>`;
  const ol = box.querySelector('ol'), sqlBox = box.querySelector('.al-sql'), pre = sqlBox.querySelector('pre'), cap = sqlBox.querySelector('.al-cap');
  const t0 = Date.now(), tick = setInterval(() => { const el = box.querySelector('[data-t]'); if (el) el.textContent = ((Date.now() - t0) / 1000).toFixed(1) + ' s'; else clearInterval(tick) }, 100);
  let raw = '', shown = 0, typer = null;
  const add = (html, cls = 'on') => { ol.querySelectorAll('li.run').forEach(li => li.className = 'on'); const li = document.createElement('li'); li.className = cls; li.innerHTML = html; ol.appendChild(li); return li };
  // the SQL inside the model's JSON reply, as far as it has arrived
  const sqlSoFar = () => { const m = raw.match(/"sql"\s*:\s*"((?:[^"\\]|\\.)*)/); return m ? m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\') : '' };
  // shows what has arrived, a few letters at a time, so bursts read smoothly (never ahead of what was received)
  const type = () => { if (typer) return; typer = setInterval(() => { const t = sqlSoFar(); if (shown < t.length) { shown = Math.min(t.length, shown + (t.length - shown > 120 ? 6 : 3)); pre.textContent = t.slice(0, shown) } else { clearInterval(typer); typer = null } }, 16) };
  // steps that come after the query wait until the query has been shown in full, so the story reads in order
  const queue = []; let flushing = false;
  const later = async d => { queue.push(d); if (flushing) return; flushing = true; while (queue.length) { while (typer) await new Promise(r => setTimeout(r, 30)); show(queue.shift()) } flushing = false };
  const api = {
    on(d) { if (d.step !== 'sql' && (typer || queue.length)) later(d); else show(d) },
    async finish() { for (let k = 0; k < 120 && (typer || queue.length || flushing); k++) await new Promise(r => setTimeout(r, 40)); clearInterval(tick); ol.querySelectorAll('li.run').forEach(li => li.className = 'on'); await new Promise(r => setTimeout(r, 350)); return ol.outerHTML },
  };
  return api;
  function show(d) {
    {
      if (d.step === 'saved') { add(d.pattern ? `Same question as “${esc(d.matched)}” — only the ${esc((d.changed || []).map(c => `${c.label} changed (${c.from.replace(/^RO-/, 'RO ')} → ${c.to.replace(/^RO-/, 'RO ')})`).join(', ') || 'names changed')}. Reusing its checked query — no AI call needed`
        : d.matched ? `Found a saved answer with the same meaning: “${esc(d.matched)}”` : 'Found this question among the saved answers — no AI call needed'); sqlBox.hidden = false; cap.textContent = 'Saved query' + (d.verified ? ' · verified' : ''); pre.textContent = d.sql || '' }
      else if (d.step === 'names') { if (d.hints.length) d.hints.forEach(h => add(h.word === 'contractor name' ? 'A contractor name is in the question — it will be matched loosely' : `“${esc(h.word)}” found in the data as ${esc(h.cols.map(c => ASK_COL[c] || c).join(' and '))}${h.cols.length > 1 && ASK_COL[h.use] ? ` → <b>using ${esc(ASK_COL[h.use].replace(/^an? /, 'the '))}</b>` : ''}`)); else add('No place or contractor names to look up') }
      else if (d.step === 'model') { add(`Asking ${esc(d.provider === 'gemini' ? 'Gemini' : d.provider)} <span class="al-dim">(${esc(d.model)}${d.tier === 'strong' ? ' · stronger model' + (d.why ? ': ' + esc(d.why) : '') : ''})</span> to write one query`, 'run'); sqlBox.hidden = false; cap.textContent = 'Being written by the AI'; raw = ''; shown = 0; pre.textContent = '' }
      else if (d.step === 'sql') { raw += d.text; type() }
      else if (d.step === 'followup') add(`A follow-up: read with your earlier question as <b>“${esc(d.read_as)}”</b>`, 'on ok');
      else if (d.step === 'typo') add('Not in the data as typed: ' + d.fixes.map(f => `“${esc(f.typed)}” read as <b>${esc(f.name)}</b>`).join(', '), 'warn');
      else if (d.step === 'clarify') { sqlBox.hidden = true; add(d.by === 'program' ? 'Checked the names and NH numbers against the data: the question needs one detail from you' : d.saved ? 'Asked the same question before: the data cannot answer it as asked' : 'The AI found that the data cannot answer it as asked, and suggested close questions', 'warn') }
      else if (d.step === 'retry') add('↻ ' + esc(d.reason), 'warn');
      else if (d.step === 'check') add(d.ok ? 'Safety check passed: one read-only SELECT' : 'Rejected by the safety check: ' + esc(d.why || ''), d.ok ? 'on ok' : 'bad');
      else if (d.step === 'run') add(`Ran it on the data of ${esc(d.as_of)}: <b>${fmt(d.rows)}</b> row${d.rows === 1 ? '' : 's'}${d.truncated ? '+' : ''} · ${fmt(d.ms)} ms`, 'on ok');
    }
  }
}
async function askStream(q, live) {
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, fp: askFingerprint(q), history: ASK.conv }), signal: AbortSignal.timeout(150000) };
  const res = await fetch(ASK_API + '/ask_stream', opts);
  if (res.status === 404 || !res.body) return await (await fetch(ASK_API + '/ask', opts)).json();   // an older Ask program
  const rd = res.body.getReader(), dec = new TextDecoder(); let buf = '', out = null;
  for (;;) {
    const { value, done } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true }); let n;
    while ((n = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1); if (!line) continue; const d = JSON.parse(line); if (d.step === 'done') out = d.result; else live.on(d) }
  }
  return out || { ok: false, kind: 'unreachable', message: 'The Ask program stopped before answering.' };
}
/* ---------- "Did you mean": the question needs a detail, or the data cannot answer it as asked ---------- */
// r = { message, options: [{ question, note }], by: 'program' | 'ai' | 'builtin', model, ms }
function askClarify(card, q, r, how) {
  const opts = r.options || [];
  card.classList.add('ask-clar');
  card.querySelector('.ask-a').innerHTML = `<div class="ask-head" style="font-size:19px">${esc(r.message || 'Which one do you mean?')}</div>
    <div class="ask-opts">${opts.map((o, i) => `<button class="ask-opt" data-i="${i}"><span>${esc(o.question)}</span>${o.note ? `<em>${esc(o.note)}</em>` : ''}</button>`).join('')}</div>
    <div class="ask-sub">No number is shown yet. Pick one, or type your own question.</div>
    ${how ? `<details class="ask-how"><summary>How this was decided</summary><div class="ask-live">${how}</div></details>` : ''}
    <div class="ask-act"><span class="ask-ms">${r.by === 'ai' ? `AI (${esc(r.model || '')})${r.saved ? ' · asked before, no new AI call' : ''}` : r.by === 'builtin' ? 'Built-in reader, checked against the data' : 'Checked against the data by the Ask program · no AI call'} · ${fmt(r.ms || 0)} ms</span></div>`;
  card.querySelectorAll('.ask-opt').forEach(b => b.onclick = () => {
    card.querySelectorAll('.ask-opt').forEach(x => x.classList.toggle('on', x === b));
    const o = opts[+b.dataset.i];
    $('#askQ').value = o.question; askRun();
  });
}
// the same checks as the Ask program, for the built-in reader: an NH number with no project, a name that is both
// an RO and a PIU (or a state)
function askBuiltinClarify(q, S) {
  if (!S) return null;
  if (S.nearAsk) {
    const { word, qual, cands } = S.nearAsk, re = new RegExp((qual ? '(?:\\b(?:piu|pio|ro|regional office|district|state)\\s+)?' : '') + '\\b' + reEsc(word) + '\\b' + (qual ? '(?:\\s+(?:piu|pio|ro|district|state)\\b)?' : ''), 'i');
    return { by: 'builtin', message: `“${word}” is not a name in the data. Did you mean:`,
      options: cands.map(c => ({ question: q.replace(re, ASK_KIND[c.kind][1](c.o.n)), note: ASK_KIND[c.kind][0] + (c.kind === 'district' && c.o.s ? ' in ' + c.o.s : '') })) };
  }
  const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const tn = S.f.tenant ? new Set(S.f.tenant.map(o => o.i)) : null;
  const inScope = i => !(S.scope === 'om' && !PROJ.scopeCC[i]) && !(S.scope === 'oth' && PROJ.scopeCC[i]) && !(tn && !tn.has(PROJ.tenant_name.c[i]));
  const projects = test => { const u = new Set(); for (let i = 0; i < PROJ.n; i++) if (inScope(i) && test(i)) u.add(PROJ.upc[i]); return u.size };
  if (S.f.nh) {
    const pool = new Map(), tok = askNhTok();
    for (let i = 0; i < PROJ.n; i++) if (inScope(i)) for (const t of tok[PROJ.nh_number.c[i]]) { const m = pool.get(t) || new Set(); m.add(PROJ.upc[i]); pool.set(t, m) }
    const ed = (a, b) => { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c.push(Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1]))); p = c } return p[b.length] };
    const near1 = (n, c) => c.startsWith(n) || n.startsWith(c) ? 0 : 1;
    for (const [k, n] of S.f.nh.entries()) {
      if (pool.has(n)) continue;
      const typed = (S.nhTyped && S.nhTyped[k]) || n;
      const near = [...pool.keys()].sort((a, b) => ed(n, a) - ed(n, b) || near1(n, a) - near1(n, b) || pool.get(b).size - pool.get(a).size).slice(0, 3);
      const re = new RegExp('\\bnh[- ]?' + reEsc(typed) + '\\b', 'i');
      return { by: 'builtin', message: `NH ${typed} has no ${S.scope === 'om' ? 'O&M ' : ''}project in this data. The closest NH numbers that do:`,
        options: near.map(c => ({ question: q.replace(re, 'NH ' + c), note: plural(pool.get(c).size, 'project') })) };
    }
  }
  const a = S.amb;
  if (a) {
    const T = a.word.replace(/\b\w/g, c => c.toUpperCase()), re = new RegExp('(?:\\bthe\\s+)?\\b' + reEsc(a.word) + '\\b', 'i');
    const forms = [['a Regional Office', 'RO ' + T, projects(i => PROJ.ro_name.c[i] === a.ro.i)],
      a.piu && ['a PIU', T + ' PIU', projects(i => PROJ.piu_name.c[i] === a.piu.i)],
      a.state && ['a state', T + ' state', projects(i => PROJ.state_name.c[i] === a.state.i)]].filter(f => f && f[2]);
    if (forms.length > 1) return { by: 'builtin', message: `“${T}” is both ${forms.map(f => f[0]).join(' and ')}. Which one do you mean?`, options: forms.map(f => ({ question: q.replace(re, f[1]), note: plural(f[2], 'project') })) };
  }
  return null;
}
async function askAI(q) {
  const card = document.createElement('div'); card.className = 'ask-card';
  card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"></div>`;
  $('#askOut').prepend(card);
  const live = askLive(card);
  let r;
  try { r = await askStream(q, live) }
  catch (e) { r = { ok: false, kind: 'unreachable', message: 'The Ask program did not respond.' } }
  const how = await live.finish();
  if (r.kind === 'clarify') {
    const full = r.read_as || q;
    askRemember(full);            // a follow-up to this question ("by PIU", "RO") links to it, even though it was asked back
    askClarify(card, q, r, how); return;
  }
  if (!r.ok) {
    if (['unreachable', 'no_key', 'ai_error', 'busy', 'error'].includes(r.kind)) { card.remove(); askBuiltin(q, r.kind === 'busy' ? 'AI is busy' : r.kind === 'no_key' ? 'no API key' : 'AI not available: ' + (r.message || '')); if (r.kind === 'unreachable') askProbe(); return }
    // the tables behind the AI cannot answer it (e.g. districts): use the built-in answer if it understands the question
    if (r.kind === 'no_answer') { let ok = false; try { const a = askAnswer(q); ok = a && !a.off } catch (e) { } if (ok) { card.remove(); askBuiltin(q, 'not in the AI tables'); return } }
    card.querySelector('.ask-a').innerHTML = `<div class="ask-head" style="font-size:19px">${esc(r.message || 'No answer.')}</div><div class="ask-sub">No number is shown because the query could not be checked or run.</div>${r.sql ? `<details class="ask-sql" open><summary>Query that was not used</summary><pre>${esc(r.sql)}</pre></details>` : ''}<div class="ask-act"><button class="btn" data-bi>Try the built-in answer</button></div>`;
    card.querySelector('[data-bi]').onclick = () => askBuiltin(q, 'asked for'); return;
  }
  const C = r.columns, R = r.rows, one = R.length === 1 && C.length === 1;
  const isNum = j => R.some(x => typeof x[j] === 'number') && R.every(x => x[j] == null || typeof x[j] === 'number');
  let head = '';
  if (!R.length) head = `<div class="ask-head">No rows match.</div><div class="ask-sub">${esc(r.title)}</div>`;
  else if (one) head = `<div class="ask-head"><b>${esc(askCell(R[0][0]))}</b></div><div class="ask-sub">${esc(r.title || C[0])}</div>`;
  else if (R.length === 1 && C.length <= 6) head = `<div class="ask-head" style="font-size:19px">${esc(r.title)}</div><div class="ask-kv">${C.map((c, j) => { const v = R[0][j], ch = /change/i.test(c) && typeof v === 'number'; return `<div><span>${esc(c)}</span><b${ch ? ` class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}"` : ''}>${ch ? (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '') : ''}${esc(askCell(v))}${ch ? '%' : ''}</b></div>` }).join('')}</div>`;
  else head = `<div class="ask-head" style="font-size:20px">${esc(r.title || 'Result')}</div><div class="ask-sub">${fmt(R.length)}${r.truncated ? '+' : ''} rows${r.truncated ? ' shown; export for all' : ''}</div>`;
  // chart: first text column vs first numeric column
  let chart = ''; const nj = C.findIndex((_, j) => j > 0 && isNum(j));
  if (R.length >= 2 && R.length <= 60 && nj > 0 && !isNum(0)) {
    const top = R.slice(0, 15), max = Math.max(1e-9, ...top.map(x => Math.abs(x[nj] || 0)));
    chart = `<div class="ask-bars">${top.map(x => `<div class="hb"><div class="t" title="${esc(String(x[0]))}">${esc(String(x[0] ?? '–').replace(/^RO-/, ''))}</div><div><div class="b" style="width:${(Math.abs(x[nj] || 0) / max * 100).toFixed(1)}%"></div></div><div class="n num">${esc(askCell(x[nj]))}</div></div>`).join('')}</div><div class="ask-note">Bars: ${esc(C[nj])}${R.length > 15 ? ' · top 15 of ' + R.length : ''}</div>`;
  }
  const table = (R.length > 1 || (R.length === 1 && C.length > 6)) ? `<div class="tblwrap ask-tbl"><table class="dt"><thead><tr>${C.map((c, j) => `<th class="${isNum(j) ? 'n' : ''}" style="cursor:default">${esc(c)}</th>`).join('')}</tr></thead><tbody>${R.slice(0, 300).map(x => `<tr>${x.map((v, j) => `<td class="${isNum(j) ? 'n' : ''}">${esc(askCell(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${R.length > 300 ? `<div class="note">Showing 300 of ${fmt(R.length)}${r.truncated ? '+' : ''} rows. Export gives all.</div>` : ''}` : '';
  // "Show me": the AI's checked view; for older saved answers without one, the built-in reader's view when it
  // understands every word of the question
  const goV = r.view && r.view.page ? r.view : null; let goS = null;
  if (!goV) { try { const S = parseQ(q); if (S.hasTopic && !S.leftover.length) goS = S } catch (e) { } }
  const goPage = goV ? goV.page : goS ? askPageFor(goS) : null, goDesc = goV ? askViewDesc(goV) : '';
  const nm = s => String(s).replace(/^RO-/, 'RO ');
  if (r.ok) askRemember(r.read_as || q);
  const notes = [...(r.name_notes || []), r.read_as ? `Read as: “${r.read_as}”` + (r.fixes && r.fixes.length ? ` (${r.fixes.map(f => `“${f.typed}” is not in the data; read as ${f.name}`).join(', ')})` : ' (with your earlier question)') : '', r.pattern ? `Same question as “${r.matched}”, only the ${(r.changed || []).map(c => `${c.label} changed: ${nm(c.from)} → ${nm(c.to)}`).join(', ')} — answered with its checked query, without the AI`
    : r.matched ? `Same meaning as a saved question: “${r.matched}”` : '', r.assumptions, ...(r.hints || []),
    goV && goV.unmatched && goV.unmatched.length ? 'Not found among the dashboard filters: ' + goV.unmatched.join(', ') : ''].filter(Boolean);
  card.querySelector('.ask-a').innerHTML = `${head}
    <div class="ask-chips"><span><em>Scope</em>${/\ball_(defects|projects|inspections)\b/i.test(r.sql) ? 'as stated in the query' : 'NHAI · O&M projects'}</span><span><em>Data as of</em>${esc(r.as_of)}</span></div>
    ${notes.length ? `<div class="ask-note">${notes.map(esc).join(' · ')}</div>` : ''}
    ${chart}${table}
    <details class="ask-sql" open><summary>The query that produced this</summary><pre>${esc(r.sql)}</pre><button class="ib" data-copy>Copy SQL</button></details>
    <details class="ask-how"><summary>How this answer was made</summary><div class="ask-live">${how}</div></details>
    ${goPage ? `<div class="ask-note">${esc(ASK_PAGE_BTN[goPage])} opens the dashboard${goDesc ? ' with: ' + esc(goDesc) : goS ? ' with the filters read from your question' : ''}</div>` : ''}
    <div class="ask-act">${goV ? '<button class="btn g-btn" data-guide title="An animated walk to the answer on the dashboard">▶ Guide me</button>' : ''}${goPage ? `<button class="btn${goV ? '' : ' pri'}" data-view>${esc(ASK_PAGE_BTN[goPage])} →</button>` : ''}<a class="btn${goPage ? '' : ' pri'}" href="${ASK_API}/export?id=${encodeURIComponent(r.id)}" download>Export CSV</a>
      <span class="ask-fb">Was this right? <button class="ib" data-fb="1" title="Correct">👍</button><button class="ib" data-fb="0" title="Wrong">👎</button></span>
      <span class="ask-ms">${r.pattern ? `Saved question pattern, new name filled in · no AI call · ${fmt(r.ms)} ms` : r.saved ? `Saved answer${r.verified ? ' · verified' : ''} · query run again on the current data · ${fmt(r.ms)} ms` : `AI wrote the query (${esc(r.model)}${r.tier === 'strong' ? ' · stronger model' + (r.why ? ': ' + esc(r.why) : '') : ''}) · checked: single SELECT, row limit · ${fmt(r.ms)} ms · saved for next time`}</span></div>
    ${(r.also || []).length ? `<div class="ask-opts ask-also">${r.also.map((o, i) => `<button class="ask-opt" data-also="${i}"><span>${esc(o.question)}</span>${o.note ? `<em>${esc(o.note)}</em>` : ''}</button>`).join('')}</div>` : ''}
    <div class="ask-fbx" hidden><input placeholder="What was wrong? (optional)" maxlength="300"><button class="btn">Send</button></div>`;
  card.querySelectorAll('[data-also]').forEach(b => b.onclick = () => { $('#askQ').value = r.also[+b.dataset.also].question; askRun() });
  card.querySelector('[data-copy]').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(r.sql); toast('SQL copied') };
  const gv = card.querySelector('[data-view]'); if (gv) gv.onclick = () => goV ? askGoView(goV) : askGoParsed(goS, goPage);
  const gd = card.querySelector('[data-guide]'); if (gd) gd.onclick = () => guideRun(goV, r, card);
  const send = (good, comment) => fetch(ASK_API + '/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id, good, comment }) }).catch(() => { });
  const fb = card.querySelector('.ask-fb'), fbx = card.querySelector('.ask-fbx');
  fb.querySelector('[data-fb="1"]').onclick = () => { send(true, ''); fb.textContent = 'Thanks, marked as correct.' };
  fb.querySelector('[data-fb="0"]').onclick = () => { fbx.hidden = false; fbx.querySelector('input').focus() };
  fbx.querySelector('button').onclick = () => { send(false, fbx.querySelector('input').value); fbx.hidden = true; fb.textContent = 'Thanks, marked for review.' };
}
// greetings and thanks: answered here, no AI call
const ASK_HELLO = /^\s*(hi+|hello+|hey+|namaste|namaskar|good (morning|afternoon|evening)|thanks?|thank you|thank u|thx|ok+|okay|bye|great|nice|cool)\b[\s!.,]*(there|ji|sir|madam|a lot|so much)?[\s!.,]*$/i;
function askHello(q) {
  const card = document.createElement('div'); card.className = 'ask-card';
  card.innerHTML = `<div class="ask-q"><span>You asked</span>${esc(q)}</div><div class="ask-a"></div>`;
  $('#askOut').prepend(card);
  const thanks = /thank|thx|great|nice|cool|bye|ok/i.test(q);
  askClarify(card, q, { by: 'page', message: thanks ? 'You are welcome. Ask another question any time.' : 'Hello. I answer questions about defects, joint inspections and projects in this data. For example:',
    options: (thanks ? [] : ASK_SUGGEST.slice(0, 4).map(x => ({ question: x, note: '' }))) });
  card.querySelector('.ask-sub').textContent = thanks ? '' : 'Pick one, or type your own question.';
  card.querySelector('.ask-ms').textContent = 'Answered by the page · no AI call';
}
function askRun() {
  const q = $('#askQ').value.trim(); if (!q) return;
  if (ASK_HELLO.test(q)) { askHello(q); $('#askQ').select(); return }
  if (!ASK.svc) askBuiltin(q, ''); else askAI(q);
  $('#askQ').select();
}
$('#askGo').onclick = askRun;
$('#askQ').addEventListener('keydown', e => { if (e.key === 'Enter') askRun() });
registerPage('ask', renderAsk);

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

/* =====================================================================
   Chat — "Ask about the data", available on every page.
   The chat panel holds the same elements the Ask page had (#askMode, #askSug, #askOut, #askQ, #askGo), so the Ask
   engine in ask.js (saved answers, patterns, AI, live steps, built-in reader, Show me, Guide me) runs unchanged.
   This file only adds the chat around it:
     - a launcher button at the bottom right of every page, opening / closing the panel
     - the conversation reads top to bottom (newest at the bottom) and follows new answers as they grow
     - Show me and Guide me fold the chat away so the dashboard can be seen; the launcher brings it back
     - the Ask service is checked as soon as the data is loaded, so the first question already reaches the AI
   ===================================================================== */
const CHAT = { open: false, wide: false, started: false };
try { CHAT.wide = localStorage.getItem('hp.chatWide') === '1' } catch (e) { }
delete PAGES.ask;                        // there is no Ask page any more: the chat replaces it

function chatEl() { return $('#chat') }
function chatOpen(focus = true) {
  const c = chatEl(); if (!c) return;
  if (!CHAT.started) { CHAT.started = true; renderAsk() }          // suggestions, mode line, Ask service check
  c.hidden = false; requestAnimationFrame(() => c.classList.add('on'));
  CHAT.open = true; $('#chatFab').setAttribute('aria-expanded', 'true'); $('#chatFab').classList.add('open');
  $('#chatFab .chat-dot').hidden = true;
  chatScroll(true);
  if (focus) setTimeout(() => $('#askQ').focus(), 60);
}
function chatClose() {
  const c = chatEl(); if (!c || !CHAT.open) return;
  c.classList.remove('on'); CHAT.open = false;
  $('#chatFab').setAttribute('aria-expanded', 'false'); $('#chatFab').classList.remove('open');
  setTimeout(() => { if (!CHAT.open) c.hidden = true }, 220);
}
function chatToggle() { CHAT.open ? chatClose() : chatOpen() }
function chatWide(on) {
  CHAT.wide = on; chatEl().classList.toggle('wide', on);
  try { localStorage.setItem('hp.chatWide', on ? '1' : '0') } catch (e) { }
}
// keep the newest answer in sight while it is being written, unless the user has scrolled up to read:
// CHAT.stick is true while the reader is at the bottom (set by their own scrolling, not by content growing)
CHAT.stick = true;
function chatScroll(force) {
  const b = $('#chatBody'); if (!b) return;
  if (force) CHAT.stick = true;
  if (CHAT.stick && b.scrollHeight - b.scrollTop - b.clientHeight > 1) { CHAT.prog = true; b.scrollTop = b.scrollHeight }
}

(function chatInit() {
  const c = chatEl(); if (!c) return;
  chatWide(CHAT.wide);
  const body = $('#chatBody');
  // any scroll the reader makes (wheel, scrollbar, keys, touch) decides whether to keep following; our own do not
  body.addEventListener('scroll', () => { if (CHAT.prog) { CHAT.prog = false; return } CHAT.stick = body.scrollHeight - body.scrollTop - body.clientHeight < 40 }, { passive: true });
  $('#chatFab').onclick = chatToggle;
  $('#chatClose').onclick = chatClose;
  $('#chatWide').onclick = () => chatWide(!CHAT.wide);
  $('#chatHelpBtn').onclick = () => { const h = $('#chatHelp'); h.hidden = !h.hidden };
  $('#chatClear').onclick = () => { $('#askOut').innerHTML = ''; ASK.conv = []; $('#chatHello').hidden = false; $('#askQ').focus() };
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && CHAT.open && $('#guide') && !$('#guide').hidden) return;      // Esc belongs to the guide then
    if (e.key === 'Escape' && CHAT.open && !$('#fpanel').classList.contains('open') && !$('#drawer').classList.contains('open')) chatClose();
  });
  // new answers: newest at the bottom (askOut lists newest first; CSS shows it reversed), SQL folded to keep it short
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList && n.classList.contains('ask-card')) { $('#chatHello').hidden = true; chatScroll(true) }
      if (n.matches && n.matches('details.ask-sql[open]')) n.open = false;
      n.querySelectorAll && n.querySelectorAll('details.ask-sql[open]').forEach(d => d.open = false);
    }
    chatScroll(false);
    if (!CHAT.open) $('#chatFab .chat-dot').hidden = false;          // an answer arrived while the chat was folded
  }).observe($('#askOut'), { childList: true, subtree: true, characterData: true });
  // the launcher appears once the dashboard data is loaded; the Ask service is checked straight away
  const ready = setInterval(() => {
    if (typeof PROJ === 'undefined' || !PROJ || typeof A === 'undefined' || !A) return;
    clearInterval(ready);
    $('#chatFab').hidden = false;
    if (ASK.svc === undefined) askProbe();
  }, 300);
})();

// Show me and Guide me move the dashboard: fold the chat away first (the conversation is kept)
{ const _view = askGoView; askGoView = function () { chatClose(); return _view.apply(this, arguments) } }
{ const _parsed = askGoParsed; askGoParsed = function () { chatClose(); return _parsed.apply(this, arguments) } }
// Guide me starts by showing "What I did" on the answer in the chat, then folds the chat as it starts on the dashboard
{ const _op = gOperate; gOperate = function () { chatClose(); return _op.apply(this, arguments) } }
{ const _press = gPress; gPress = function (tok, el) { if (CHAT.open && !(el && el.closest && el.closest('#chat'))) chatClose(); return _press.apply(this, arguments) } }

/* =====================================================================
   v5 – Power BI look: slicer bar, the "Road Maintenance - Dashboard" page
   (KPI cards, summary tables, bar charts, defects map) and the
   year / month tiles on the detail pages. Same numbers as every other page:
   everything reads A (aggregate of the current selection) and DM / IM masks.
   ===================================================================== */
const PB = { view: 'abs', ji: 'tbl', open: new Set(), drop: null, rd0: null, srcCol: null };
// Power BI default palette (data colours in the report)
const PBI_PAL = ['#118DFF', '#12239E', '#E66C37', '#6B007B', '#E044A7', '#744EC2', '#D9B300', '#D64550', '#197278', '#1AAB40'];
const PB_STATUS = [['', 'All'], ['open', 'Open'], ['over', 'Open & Delayed'], ['intime', 'Open (within time)'], ['closed', 'Closed']];
const PB_STAGE = [['om', 'O&M'], ['oth', 'Other Maintenance'], ['all', 'All']];
const PB_ATR = ['Closed', 'ATR Not Submitted By Contractor', 'ATR Pending Of Verification By AE/IE', 'ATR Rejected By AE/IE'];
const SLICERS = [   // sp = width in a 34-column grid (Power BI layout: 2 rows, date range on the right of both)
  { k: 'nh', l: 'NH' }, { k: 'corridor', l: 'Corridor Name' }, { k: 'agency', l: 'Agency Name' }, { k: 'ro', l: 'RO' },
  { k: 'piu', l: 'PIU' }, { k: 'state', l: 'State' }, { k: 'src', l: 'Source' }, { k: 'date', l: 'Defects Created Date' },
  { k: 'mode', l: 'Mode', sp: 3 }, { k: 'upc', l: 'Search By UCC - Project Name', sp: 6 }, { k: 'type', l: 'Defect Type', sp: 4 },
  { k: 'bk', l: 'ATR Status', sp: 5 }, { k: 'status', l: 'Defect Status', sp: 4, one: true }, { k: 'tenant', l: 'Tenant Name', sp: 3 },
  { k: 'scope', l: 'Project Stage', sp: 3, one: true },
];
const PB_MON = { k: 'mon', l: 'Month' };   // the one month filter on the detail pages: pick any months, or whole years
const pbSlicer = k => k === 'mon' ? PB_MON : SLICERS.find(x => x.k === k);
const PB_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monFull = m => PB_MONTHS[m % 12] + ' ' + (2020 + Math.floor(m / 12));
function monRange() { const m1 = monIx(TODAY), m0 = Math.max(monIx(PB.rd0), (2022 - 2020) * 12); return [m0, m1] }
const pbDim = k => DIMS.find(d => d.k === k) || DDIMS.find(d => d.k === k);

/* ------------------------- slicer options ------------------------- */
let PB_DICTN = null;   // defect-level dictionaries: values that occur at all, by name
function pbOptions(s) {
  const k = s.k;
  if (k === 'status') return PB_STATUS.map(([v, l]) => [v, l]);
  if (k === 'scope') return PB_STAGE.map(([v, l]) => [v, l]);
  if (k === 'bk') return [1, 2, 3, 0].map(v => [v, PB_ATR[v]]);
  if (k === 'mon') { const [m0, m1] = monRange(), o = []; for (let y = 2020 + Math.floor(m1 / 12); y >= 2020 + Math.floor(m0 / 12); y--) { o.push(['y' + y, 'Whole year ' + y, 'yr']); for (let m = Math.min(m1, (y - 2020) * 12 + 11); m >= Math.max(m0, (y - 2020) * 12); m--) o.push([m, monFull(m)]) } return o }
  if (k === 'src' || k === 'type') {
    if (!PB_DICTN) {
      PB_DICTN = {};
      for (const [kk, dc] of [['src', 'so'], ['type', 't1']]) { const c = new Uint32Array(M.dicts[dc].length); const col = DF[dc]; for (let i = 0; i < N; i++) c[col[i]]++; PB_DICTN[kk] = M.dicts[dc].map((l, i) => [i, (l || '').trim() || '(not set)', c[i]]).filter(o => o[2] > 0).sort((a, b) => a[1].localeCompare(b[1])) }
    }
    return PB_DICTN[k];
  }
  const d = pbDim(k), cnt = optionCounts(d, F);
  if (k === 'nh') return PROJ.nhAll.filter(t => cnt.has(t) || F.nh.has(t)).map(t => [t, t]);
  if (k === 'upc') {
    const seen = new Map(); for (const u of new Set([...cnt.keys(), ...F.upc])) seen.set(u, PROJ.upcList[u] + ' - ' + PROJ.upcName[u]);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([v, l]) => [v, l]);
  }
  return PROJ[d.col].v.map((l, i) => [i, l || '(not set)', cnt.get(i) || 0]).filter(o => o[2] > 0 || F[k].has(o[0])).sort((a, b) => String(a[1]).localeCompare(b[1]));
}
function pbSel(k) {   // selected values as a Set-like list
  if (k === 'status') return F.status ? [F.status] : [];
  if (k === 'scope') return [F.scope];
  if (k === 'mon') { const [m0, m1] = monRange(), out = [...F.mon]; for (let y = 2020 + Math.floor(m0 / 12); y <= 2020 + Math.floor(m1 / 12); y++) { let all = true; for (let m = Math.max(m0, (y - 2020) * 12); m <= Math.min(m1, (y - 2020) * 12 + 11); m++) if (!F.mon.has(m)) { all = false; break } if (all) out.push('y' + y) } return out }
  return [...F[k]];
}
function pbText(s) {
  const sel = pbSel(s.k);
  if (s.k === 'scope') return (PB_STAGE.find(x => x[0] === F.scope) || [, 'All'])[1];
  if (s.k === 'mon') { const n = F.mon.size; return !n ? 'All months' : n === 1 ? monFull([...F.mon][0]) : n + ' months selected' }
  if (!sel.length) return 'All';
  if (sel.length > 1) return 'Multiple selections';
  const v = sel[0];
  if (s.k === 'status') return (PB_STATUS.find(x => x[0] === v) || [, v])[1];
  if (s.k === 'bk') return PB_ATR[v];
  if (s.k === 'nh') return v;
  if (s.k === 'upc') return PROJ.upcList[v] + ' - ' + PROJ.upcName[v];
  if (s.k === 'src') return M.dicts.so[v]; if (s.k === 'type') return M.dicts.t1[v];
  return PROJ[pbDim(s.k).col].v[v] || '(not set)';
}
function pbToggle(k, v) {
  if (k === 'status') F.status = F.status === v || !v ? null : v;
  else if (k === 'scope') { F.scope = v; $$('#scopeSeg button').forEach(x => x.classList.toggle('on', x.dataset.v === F.scope)) }
  else if (k === 'mon' && typeof v === 'string') {   // whole year: add all its months, or take them all off
    const y = +v.slice(1), [m0, m1] = monRange(), ms = []; for (let m = Math.max(m0, (y - 2020) * 12); m <= Math.min(m1, (y - 2020) * 12 + 11); m++) ms.push(m);
    const all = ms.every(m => F.mon.has(m)); ms.forEach(m => all ? F.mon.delete(m) : F.mon.add(m));
  }
  else { const S = F[k]; S.has(v) ? S.delete(v) : S.add(v) }
  refresh();
}

/* ------------------------- slicer bar (replaces the v4 filter bar) ------------------------- */
function renderFbar() {
  if (PB.rd0 == null) { let m = 1e9; for (let i = 0; i < N; i++) { const r = DF.rd[i]; if (r !== NULLDAY && r < m && DF.sf[i]) m = r } PB.rd0 = m }
  const box = s => {
    if (s.k === 'date') return `<div class="pbsl pbdate"><label>Defects Created Date</label>
      <div class="pbdr"><input type="date" id="pbD0" value="${diso(F.d0 != null ? F.d0 : PB.rd0)}"><input type="date" id="pbD1" value="${diso(F.d1 != null ? F.d1 : TODAY)}"></div>
      <div class="pbdq">${[['m', 'This month'], ['l', 'Last month'], ['y', 'This year'], ['', 'All']].map(([v, l]) => `<button data-q="${v}">${l}</button>`).join('')}</div></div>`;
    const t = pbText(s), on = s.k === 'scope' ? F.scope !== 'all' : pbSel(s.k).length > 0;
    return `<div class="pbsl" style="grid-column:span ${s.sp || 4}"><label>${esc(s.l)}</label><button class="pbdd ${on ? 'on' : ''}" data-k="${s.k}" title="${esc(t)}"><span>${esc(t)}</span><i></i></button></div>`;
  };
  $('#pbSlicers').innerHTML = `<button class="pbclear" id="pbClear">Clear All</button><div class="pbgrid">${SLICERS.map(box).join('')}</div>`;
  $('#pbClear').onclick = () => { setDefaultFilters(); F.scope = 'om'; $$('#scopeSeg button').forEach(x => x.classList.toggle('on', x.dataset.v === 'om')); pbClose(); refresh() };
  $$('#pbSlicers .pbdd').forEach(b => b.onclick = e => { e.stopPropagation(); PB.drop === b.dataset.k ? pbClose() : pbOpen(b.dataset.k) });
  const day = v => v ? dayOf(new Date(v + 'T00:00:00Z')) : null;
  $('#pbD0').onchange = e => { const d = day(e.target.value); F.d0 = d != null && d > PB.rd0 ? d : null; refresh() };
  $('#pbD1').onchange = e => { const d = day(e.target.value); F.d1 = d != null && d < TODAY ? d : null; refresh() };
  $$('#pbSlicers .pbdq button').forEach(b => b.onclick = () => {
    const q = b.dataset.q, m = monIx(TODAY);
    if (q === 'm') { F.d0 = monStart(m); F.d1 = null } else if (q === 'l') { F.d0 = monStart(m - 1); F.d1 = monStart(m) - 1 }
    else if (q === 'y') { F.d0 = monStart(m - (m % 12)); F.d1 = null } else F.d0 = F.d1 = null;
    refresh();
  });
  if (PB.drop) pbOpen(PB.drop, true);
  renderChips();
  if (!$('#pbRef').textContent) $('#pbRef').textContent = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(ASOF).replace(/ /g, '-');
  pbMon();
}
function pbClose() { PB.drop = null; const d = $('#pbDrop'); if (d) d.remove(); $$('.pbdd').forEach(b => b.classList.remove('open')) }
function pbOpen(k, keep) {
  const s = pbSlicer(k), anchor = k === 'mon' ? $('.page.on .pbmon .pbdd') : $(`#pbSlicers .pbdd[data-k="${k}"]`); if (!s || !anchor) return;
  let d = $('#pbDrop'); const q = keep && d ? (d.querySelector('input.q') || {}).value || '' : '', st = keep && d ? (d.querySelector('.pbopts') || {}).scrollTop || 0 : 0;
  if (!d) { d = document.createElement('div'); d.id = 'pbDrop'; d.onclick = e => e.stopPropagation(); document.body.appendChild(d) }
  PB.drop = k; $$('.pbdd').forEach(b => b.classList.toggle('open', b === anchor));
  const opts = pbOptions(s), sel = new Set(pbSel(k).map(String)), one = s.one || k === 'scope';
  const MAX = 600;
  const draw = () => {
    const ql = (d.querySelector('input.q') || { value: q }).value.toLowerCase();
    const list = opts.filter(o => !ql || String(o[1]).toLowerCase().includes(ql) || String(o[0]).toLowerCase() === ql);
    d.querySelector('.pbopts').innerHTML = (one ? '' : `<label class="all"><input type="checkbox" data-v="__all" ${sel.size ? '' : 'checked'}><span>Select all</span></label>`) +
      list.slice(0, MAX).map(o => `<label class="${o[2] === 'yr' ? 'yr' : ''}"><input type="${one ? 'radio' : 'checkbox'}" name="pbr" data-v="${esc(String(o[0]))}" ${sel.has(String(o[0])) ? 'checked' : ''}><span title="${esc(o[1])}">${esc(o[1])}</span></label>`).join('') +
      (list.length > MAX ? `<div class="more">${fmt(list.length - MAX)} more — type to search</div>` : list.length ? '' : '<div class="more">No match</div>');
    d.querySelectorAll('.pbopts input').forEach(inp => inp.onchange = () => {
      const v = inp.dataset.v;
      if (v === '__all') { if (k === 'status') F.status = null; else F[k].clear(); refresh(); return }
      const raw = opts.find(o => String(o[0]) === v)[0];
      if (k === 'status' && raw === '') { F.status = null; refresh(); return }
      pbToggle(k, raw);
    });
  };
  d.innerHTML = `${opts.length > 8 ? `<input class="q" placeholder="Search" autocomplete="off">` : ''}<div class="pbopts"></div>`;
  const qi = d.querySelector('input.q'); if (qi) { qi.value = q; qi.oninput = draw }
  draw(); d.querySelector('.pbopts').scrollTop = st;
  const r = anchor.getBoundingClientRect(), w = Math.max(r.width, 280);
  d.style.left = Math.min(r.left + scrollX, scrollX + innerWidth - w - 10) + 'px'; d.style.top = (r.bottom + scrollY + 2) + 'px'; d.style.width = w + 'px';
  if (qi && !keep) qi.focus();
}
document.addEventListener('click', () => { if (PB.drop) pbClose() });
addEventListener('resize', () => { if (PB.drop) pbClose() });

/* ------------------------- month filter on the detail pages (any months at once) ------------------------- */
function pbMon() {
  const t = pbText(PB_MON), on = F.mon.size > 0;
  $$('.pbmon').forEach(el => {
    el.innerHTML = `<div class="pbsl"><label>${esc(el.dataset.cap)}</label><button class="pbdd ${on ? 'on' : ''}" data-k="mon" title="${esc(t)}"><span>${esc(t)}</span><i></i></button></div>
      <div class="pbmq">${[['3', 'Last 3 months'], ['6', 'Last 6 months'], ['12', 'Last 12 months'], ['', 'All months']].map(([v, l]) => `<button data-mq="${v}">${l}</button>`).join('')}</div>`;
    el.querySelector('.pbdd').onclick = e => { e.stopPropagation(); PB.drop === 'mon' ? pbClose() : pbOpen('mon') };
    el.querySelectorAll('[data-mq]').forEach(b => b.onclick = () => { F.mon.clear(); const n = +b.dataset.mq, m1 = monIx(TODAY); for (let m = m1 - n + 1; n && m <= m1; m++) F.mon.add(m); pbClose(); refresh() });
  });
}

/* ------------------------- dashboard page ------------------------- */
function pbStats() {
  const m1 = monIx(TODAY), so = M.dicts.so.length, t1 = M.dicts.t1.length;
  const S = { type: new Uint32Array(t1), srcL: new Uint32Array(so), srcC: new Uint32Array(so), srcAll: new Uint32Array(so) };
  for (let i = 0; i < N; i++) {
    if (!DM[i]) continue;
    S.type[DF.t1[i]]++; S.srcAll[DF.so[i]]++;
    const m = monIx(DF.rd[i]); if (m === m1) S.srcC[DF.so[i]]++; else if (m === m1 - 1) S.srcL[DF.so[i]]++;
  }
  S.jiC = A.ro.reduce((s, r) => s + (r.proj ? r.jiN[11] : 0), 0); S.jiL = A.ro.reduce((s, r) => s + (r.proj ? r.jiN[10] : 0), 0);
  S.jiP = A.ro.reduce((s, r) => s + r.proj, 0);
  return S;
}
function srcColor(i) {   // fixed colour per source, in Power BI order (alphabetical, as in its legend)
  if (!PB.srcCol) { const names = M.dicts.so.map((n, j) => [j, (n || '').trim()]).filter(x => x[1]).sort((a, b) => a[1].localeCompare(b[1])); PB.srcCol = {}; names.forEach(([j], k) => PB.srcCol[j] = PBI_PAL[k % PBI_PAL.length]) }
  return PB.srcCol[i] || '#999';
}
function pbKpis(S) {
  const a = A, P = PB.view === 'pct';
  const v = (n, den) => P && den != null ? pc(den ? n / den : 0, 1) : fmt(n);
  const K = [
    ['Total Projects', fmt(a.nProj), '#6A4B62', ''],
    ['Total Defects', fmt(a.total), '#6D5A00', ''],
    ['Open Defects', v(a.open, a.total), '#702254', P ? 'of total defects' : ''],
    ['Open & Delayed Defects', v(a.over, a.open), '#A1343C', P ? 'of open defects' : '', 'w'],
    ['Closed Defects', v(a.closed, a.total), '#027243', P ? 'of total defects' : ''],
    ['ATR Not Submitted By Contractor', v(a.bk[1], a.open), '#702254', P ? 'of open defects' : ''],
    ['ATR Pending Of Verification By AE/IE', v(a.bk[2], a.open), '#702254', P ? 'of open defects' : ''],
    ['ATR Rejected By AE/IE', v(a.bk[3], a.open), '#702254', P ? 'of open defects' : ''],
    ['Last Month Joint Inspections', v(S.jiL, S.jiP), '#702254', P ? 'of projects inspected' : ''],
    ['Current Month Joint Inspections', v(S.jiC, S.jiP), '#702254', P ? 'of projects inspected' : ''],
  ];
  const go = [null, () => { F.status = null; refresh(); showPage('defects') }, () => { F.status = 'open'; refresh(); showPage('defects') }, () => { F.status = 'over'; refresh(); showPage('defects') }, () => { F.status = 'closed'; refresh(); showPage('defects') },
    () => { F.bk.clear(); F.bk.add(1); refresh(); showPage('defects') }, () => { F.bk.clear(); F.bk.add(2); refresh(); showPage('defects') }, () => { F.bk.clear(); F.bk.add(3); refresh(); showPage('defects') }, () => showPage('inspections'), () => showPage('inspections')];
  $('#pbKpis').innerHTML = `<div class="r1">${K.slice(0, 5).map((k, i) => card(k, i)).join('')}</div><div class="r2">${K.slice(5).map((k, i) => card(k, i + 5)).join('')}</div>`;
  function card(k, i) { return `<div class="pbk ${k[4] || ''} ${go[i] ? 'go' : ''}" data-i="${i}" ${go[i] ? 'title="Open the list"' : ''}><div class="h" style="background:${k[2]}">${esc(k[0])}</div><div class="v num">${k[1]}</div>${k[3] ? `<div class="s">${k[3]}</div>` : ''}</div>` }
  $$('#pbKpis .pbk.go').forEach(n => n.onclick = () => go[+n.dataset.i]());
}
const PB_COLS = [['proj', 'Total Projects'], ['t', 'Total Defects'], ['o', 'Open Defects'], ['od', 'Open & Delayed Defects'], ['cl', 'Closed Defects'], ['b2', 'ATR Pending of Verification by AE/IE'], ['b1', 'ATR Not Submitted By Contractor'], ['b3', 'ATR Rejected By AE/IE']];
function pbSummary() {
  const tree = regTree().sort((a, b) => a.name.localeCompare(b.name)), tot = { t: 0, o: 0, od: 0, cl: 0, b1: 0, b2: 0, b3: 0, U: new Set() };
  tree.forEach(r => { for (const k of ['t', 'o', 'od', 'cl', 'b1', 'b2', 'b3']) tot[k] += r[k]; r.U.forEach(x => tot.U.add(x)) });
  const P = PB.view === 'pct';
  const cell = (o, k) => { if (k === 'proj') return fmt(o.U.size); const v = o[k]; if (!P || k === 't') return fmt(v); const den = (k === 'b1' || k === 'b2' || k === 'b3' || k === 'od') ? o.o : o.t; return den ? pc(v / den, 1) : '–' };
  const line = (o, lvl, kids) => `<tr class="l${lvl} ${kids ? 'x' : ''}" data-k="${o.k}"><td title="${esc(o.name)}">${kids ? `<i class="pm">${PB.open.has(o.k) ? '−' : '+'}</i>` : ''}${esc(o.name)}</td>${PB_COLS.map(([k]) => `<td class="n">${cell(o, k)}</td>`).join('')}</tr>`;
  let h = `<table class="pbt"><thead><tr><th>RO Name</th>${PB_COLS.map(c => `<th class="n">${c[1]}</th>`).join('')}</tr></thead><tbody>`;
  tree.forEach(r => {
    h += line(r, 0, true);
    if (PB.open.has(r.k)) [...r.kids.values()].sort((a, b) => a.name.localeCompare(b.name)).forEach(p => {
      h += line(p, 1, true);
      if (PB.open.has(p.k)) [...p.kids.values()].sort((a, b) => a.name.localeCompare(b.name)).forEach(x => h += line(x, 2, false));
    });
  });
  h += `</tbody><tfoot><tr><td></td>${PB_COLS.map(([k]) => `<td class="n">${cell(tot, k)}</td>`).join('')}</tr></tfoot></table>`;
  const el = $('#pbSum'); el.innerHTML = tree.length ? h : '<div class="empty">No data for the current selection.</div>';
  el.querySelectorAll('tr.x').forEach(tr => tr.onclick = () => { const k = tr.dataset.k; PB.open.has(k) ? PB.open.delete(k) : PB.open.add(k); pbSummary() });
}
function pbJi(S) {
  const R = A.ro.filter(r => r.proj > 0).map(r => ({ r: r.r, name: PROJ.ro_name.v[r.r] || '(RO not set)', proj: r.proj, c: r.jiN[11], p: r.jiN[10] })).sort((a, b) => a.name.localeCompare(b.name));
  const ch = (c, p) => { const d = c - p; return d < 0 ? `<span class="pbchg dn" title="${fmt(-d)} fewer than last month"><i>&#11015;</i>${fmt(-d)}</span>` : d > 0 ? `<span class="pbchg up" title="${fmt(d)} more than last month"><i>&#11014;</i>${fmt(d)}</span>` : `<span class="pbchg">0</span>` };
  const cm = monLabel(A.jiMon + 11, 1), lm = monLabel(A.jiMon + 10, 1);
  $('#pbJiCap').textContent = PB.ji === 'tbl' ? 'Table View Joint Inspections' : 'Chart View Joint Inspections';
  if (PB.ji === 'tbl') {
    $('#pbJi').innerHTML = `<div class="pbtbl"><table class="pbt"><thead><tr><th>RO Name</th><th class="n">Total Projects</th><th class="n" title="${cm}, to date">Current Month Joint Inspections</th><th class="n" title="${lm}">Last Month Joint Inspections</th><th class="n">Change in Joint Inspections</th></tr></thead><tbody>
      ${R.map(r => `<tr class="x" data-r="${r.r}" title="Show ${esc(r.name)} on the Joint inspections page"><td>${esc(r.name)}</td><td class="n">${fmt(r.proj)}</td><td class="n">${fmt(r.c)}</td><td class="n">${fmt(r.p)}</td><td class="n">${ch(r.c, r.p)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td class="n">${fmt(S.jiP)}</td><td class="n">${fmt(S.jiC)}</td><td class="n">${fmt(S.jiL)}</td><td class="n">${ch(S.jiC, S.jiL)}</td></tr></tfoot></table></div>
      <div class="pbnote">Projects (UPC) with at least one joint inspection closed in the month · current month = ${cm} to ${dstr(TODAY)} · last month = ${lm}.</div>`;
    $$('#pbJi tr.x').forEach(tr => tr.onclick = () => { F.ro.clear(); F.ro.add(+tr.dataset.r); refresh(); showPage('inspections') });
  } else {
    $('#pbJi').innerHTML = pbGroupBars(R.map(r => ({ l: r.name.replace('RO-', ''), a: r.p, b: r.c, go: () => { F.ro.clear(); F.ro.add(r.r); refresh() } })), ['Last Month Joint Inspections', 'Current Month Joint Inspections'], 240, true);
    pbWireBars($('#pbJi'), R.map(r => () => { F.ro.clear(); F.ro.add(r.r); refresh() }));
  }
}
/* simple HTML column charts in the Power BI style: value on top, label under */
function pbBars(items, h) {
  const max = Math.max(1, ...items.map(x => x.v));
  return `<div class="pbbars" style="--h:${h}px">${items.map((x, i) => `<div class="col ${x.on ? 'on' : ''}" data-i="${i}"><div class="plot"><b class="num">${x.v}</b><div class="bar" style="height:${(x.v / max * 100).toFixed(2)}%;background:${x.c}"></div></div><div class="lab">${esc(x.l)}</div></div>`).join('')}</div>`;
}
function pbGroupBars(items, names, h, rot) {
  const max = Math.max(1, ...items.map(x => Math.max(x.a, x.b)));
  return `<div class="pbbars grp ${rot ? 'many' : ''}" style="--h:${h}px">${items.map((x, i) => `<div class="col" data-i="${i}"><div class="plot"><div class="pair"><div><b class="num">${x.a}</b><div class="bar" style="height:${(x.a / max * 100).toFixed(2)}%;background:#D2A26B"></div></div><div><b class="num">${x.b}</b><div class="bar" style="height:${(x.b / max * 100).toFixed(2)}%;background:#7A4419"></div></div></div></div><div class="lab">${esc(x.l)}</div></div>`).join('')}</div>
    <div class="pbleg c"><span><i style="background:#D2A26B"></i>${names[0]}</span><span><i style="background:#7A4419"></i>${names[1]}</span></div>`;
}
function pbWireBars(el, fns, tips) { el.querySelectorAll('.col').forEach(c => { const i = +c.dataset.i; if (fns[i]) { c.classList.add('go'); c.onclick = fns[i] } if (tips && tips[i]) hoverable(c, tips[i]) }) }
function pbCharts(S) {
  // defect types: the most frequent types in the selection (all statuses), like the report
  const ty = [...S.type].map((v, i) => [i, v]).filter(x => x[1] > 0 && !/^(others?|\(not set\)|)$/i.test((M.dicts.t1[x[0]] || '').trim())).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('#pbTypes').innerHTML = ty.length ? pbBars(ty.map(([i, v]) => ({ l: (M.dicts.t1[i] || '(not set)').trim(), v, c: '#8B5A2B', on: F.type.has(i) })), 250) + `<div class="pbnote">Top ${ty.length} defect types by number of defects ("Other" left out) · click a bar to filter</div>` : '<div class="empty">No defects.</div>';
  pbWireBars($('#pbTypes'), ty.map(([i]) => () => toggleIn(F.type, i)), ty.map(([i, v]) => () => `<div class="tt">${esc(M.dicts.t1[i])}</div>${row('Defects', fmt(v))}${row('Share', pc(v / A.total, 1))}`));
  // status of open defects by ATR stage
  const st = [[1, '#E08A00'], [2, '#50005C'], [3, '#D64550']];
  $('#pbStatus').innerHTML = pbBars(st.map(([b, c]) => ({ l: PB_ATR[b], v: A.bk[b], c, on: F.bk.has(b) })), 250);
  pbWireBars($('#pbStatus'), st.map(([b]) => () => toggleIn(F.bk, b)), st.map(([b]) => () => `<div class="tt">${PB_ATR[b]}</div>${row('Open defects', fmt(A.bk[b]))}${row('of which past due', fmt(A.bkOver[b]))}`));
  // source-wise last vs current month
  const m1 = monIx(TODAY), src = [...S.srcAll].map((v, i) => i).filter(i => S.srcL[i] || S.srcC[i]).sort((a, b) => (M.dicts.so[a] || '').localeCompare(M.dicts.so[b] || ''));
  $('#pbSrc').innerHTML = src.length ? pbGroupBars(src.map(i => ({ l: (M.dicts.so[i] || '(not set)').trim(), a: S.srcL[i], b: S.srcC[i] })), [`Last Month Defects (${monLabel(m1 - 1)})`, `Current Month Defects (${monLabel(m1)})`], 250) : '<div class="empty">No defects raised in the last two months for this selection.</div>';
  pbWireBars($('#pbSrc'), src.map(i => () => toggleIn(F.src, i)));
}

/* ------------------------- defects map (coloured by source, like the report) ------------------------- */
let PBMAP = null, PBOVL = null, PBPTS = null;
const PB_STREETS = { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'], attr: 'Esri, HERE, Garmin, © OpenStreetMap contributors' };
function pbPoints() {
  const by = new Map(); let n = 0; for (let i = 0; i < N; i++) if (DM[i] && !isNaN(DF.lat[i])) n++;
  const step = Math.max(1, Math.ceil(n / 90000)); let k = 0;
  for (let i = 0; i < N; i++) {
    if (!DM[i] || isNaN(DF.lat[i])) continue;
    if ((k++ % step) !== 0 && DF.st[i] === 1) continue;     // thin out closed defects only; every open one is drawn
    const s = DF.so[i]; if (!by.has(s)) by.set(s, []); by.get(s).push(i);
  }
  PBPTS = [...by.entries()].sort((a, b) => b[1].length - a[1].length).map(([s, arr]) => { const pos = new Float32Array(arr.length * 2); arr.forEach((i, j) => { pos[2 * j] = DF.lon[i]; pos[2 * j + 1] = DF.lat[i] }); return { s, idx: arr, pos } });
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  $('#pbMapLeg').innerHTML = [...PBPTS].sort((a, b) => (M.dicts.so[a.s] || '').localeCompare(M.dicts.so[b.s] || '')).map(p => `<span><i style="background:${srcColor(p.s)}"></i>${esc((M.dicts.so[p.s] || '(not set)').trim())}</span>`).join('') + (step > 1 ? `<span class="m">closed defects thinned 1 in ${step}</span>` : '');
  return PBPTS.map(p => new deck.ScatterplotLayer({ id: 'pb-' + p.s, data: { length: p.idx.length, attributes: { getPosition: { value: p.pos, size: 2 } } },
    getFillColor: [...hex(srcColor(p.s)), 220], getLineColor: [255, 255, 255, 160], stroked: true, lineWidthMinPixels: .4,
    radiusUnits: 'meters', getRadius: 600, radiusMinPixels: 2.2, radiusMaxPixels: 9, pickable: true, autoHighlight: true, highlightColor: [0, 0, 0, 200] }));
}
function pbMap() {
  if (!window.maplibregl || !window.deck) { $('#pbMap').innerHTML = '<div class="empty">The map library did not load.</div>'; return }
  const layers = pbPoints();
  if (PBMAP) { PBOVL.setProps({ layers }); return }
  const style = { version: 8, sources: { base: { type: 'raster', tiles: PB_STREETS.tiles, tileSize: 256, maxzoom: 17, attribution: PB_STREETS.attr } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#aad3df' } }, { id: 'base', type: 'raster', source: 'base' }] };
  if (GEO) { style.sources.outline = { type: 'geojson', data: GEO.outline }; style.layers.push({ id: 'outline', type: 'line', source: 'outline', paint: { 'line-color': '#5b6b7f', 'line-width': 1 } }) }
  try {
    PBMAP = new maplibregl.Map({ container: 'pbMap', style, bounds: INDIA_BB, fitBoundsOptions: { padding: 10 }, minZoom: 2.5, maxZoom: 17, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
  } catch (e) { $('#pbMap').innerHTML = '<div class="empty">This browser could not start the map.</div>'; return }
  PBMAP.touchZoomRotate.disableRotation();
  PBMAP.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  const pick = info => { const p = info.layer && PBPTS.find(x => 'pb-' + x.s === info.layer.id); return p && info.index >= 0 ? p.idx[info.index] : -1 };
  PBOVL = new deck.MapboxOverlay({ interleaved: false, layers,
    onHover: info => { const i = pick(info); if (i >= 0) { const box = $('#pbMap').getBoundingClientRect(); showTip({ clientX: info.x + box.left, clientY: info.y + box.top }, defTip(i)); PBMAP.getCanvas().style.cursor = 'pointer' } else { hideTip(); PBMAP.getCanvas().style.cursor = '' } },
    onClick: info => { const i = pick(info); if (i >= 0) { hideTip(); openDefect(i) } } });
  PBMAP.addControl(PBOVL);
}
function renderDash() {
  const S = pbStats();
  pbKpis(S); pbSummary(); pbJi(S); pbCharts(S);
  requestAnimationFrame(() => { pbMap(); if (PBMAP) PBMAP.resize() });
}
$$('#pbView button').forEach(b => b.onclick = () => { PB.view = b.dataset.v; $$('#pbView button').forEach(x => x.classList.toggle('on', x === b)); renderDash() });
$$('#pbJiView button').forEach(b => b.onclick = () => { PB.ji = b.dataset.v; $$('#pbJiView button').forEach(x => x.classList.toggle('on', x === b)); pbJi(pbStats()) });
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g && PAGES[g.dataset.go]) { showPage(g.dataset.go); scrollTo({ top: 0, behavior: 'smooth' }) } });
registerPage('dash', renderDash);

/* ------------------------- photo viewer: defect + repair (ATR) photo, full size, with download ------------------------- */
function pbPhoto(i) {
  let v = $('#pbPh'); if (!v) { v = document.createElement('div'); v.id = 'pbPh'; document.body.appendChild(v); addEventListener('keydown', e => { if (e.key === 'Escape') v.classList.remove('on') }) }
  const p = DF.p[i], name = DF.code[i].replace(/[\/\\]/g, '-');
  const one = (u, cap, fn) => `<figure><figcaption>${cap}</figcaption>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="${cap}"></a>
      <div class="acts"><a class="btn pri" href="${esc(u)}" download="${esc(fn)}" target="_blank" rel="noopener">Download</a><a class="btn" href="${esc(u)}" target="_blank" rel="noopener">Open full size ↗</a></div>` : '<div class="na">No photo on record</div>'}</figure>`;
  const ext = u => (u && (u.match(/\.(png|jpe?g|webp)(\?|$)/i) || [])[1]) || 'jpg';
  const du = defImg(i), au = DF.st[i] || DF.bk[i] > 1 ? atrImg(i) : null;
  v.innerHTML = `<div class="box"><header><div><b>${esc(DF.code[i])}</b><span>${esc((M.dicts.t1[DF.t1[i]] || '').trim())} · ${p !== 65535 ? esc(PROJ.roName(p)) + ' · ' + esc(PROJ.piuName(p)) + ' · ' : ''}raised ${dstr(DF.rd[i])} · ${DF.st[i] ? 'Closed' : DF.od[i] ? 'Open & delayed' : 'Open'}</span></div><button class="ib" id="pbPhX" aria-label="Close">✕</button></header>
    <div class="two">${one(du, 'Defect photo', name + '_defect.' + ext(du))}${one(au, 'Repair photo (ATR)', name + '_ATR.' + ext(au))}</div>
    <div class="hint">If Download opens the photo instead of saving it, right-click the photo and choose “Save image as…”. Export CSV on this page lists every photo link.</div></div>`;
  v.classList.add('on');
  v.onclick = e => { if (e.target === v) v.classList.remove('on') };
  $('#pbPhX').onclick = () => v.classList.remove('on');
}

/* =====================================================================
   Projects: benchmark, defects-not-started, eligibility reasons, register
   ===================================================================== */
let PR = { q: '', seg: 'scope', page: 0, size: 50, reason: null, rows: [] };
function renderProjects() {
  const scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC, nhai = PROJ.tenant_name.v.indexOf('NHAI');
  // tiles
  let othU = new Set(), dataIssue = 0;
  for (let i = 0; i < PROJ.n; i++) {
    if (!scopeArr[i] && A.upcDef[PROJ.u[i]] && PM[i]) othU.add(PROJ.u[i]);
    if (PROJ.ct[i] === 3 && PROJ.tenant_name.c[i] === nhai && (PROJ.eligibility_reason.v[PROJ.eligibility_reason.c[i]] || '').startsWith('OUT: DATA')) dataIssue++;
  }
  const tiles = [
    ['O&amp;M projects (benchmark)', fmt(A.nBench), 'UPCs passing the O&amp;M rule in the selection', 'scope'],
    ['With defects', fmt(A.nWithDef), 'projects with at least one defect in view', 'scope'],
    ['<i class="sw" style="background:var(--s3)"></i>Defects not started', fmt(A.nNotStarted), 'O&amp;M projects with no defect recorded yet', 'ns'],
    ['Other maintenance projects', fmt(othU.size), 'non-O&amp;M projects with defects in view', null],
    ['<i class="sw" style="background:var(--crit)"></i>Excluded for missing data', fmt(dataIssue), 'NHAI O&amp;M contracts with status/mode/work type missing', 'out'],
  ];
  $('#pr-tiles').innerHTML = tiles.map(t => `<div class="tile ${t[3] ? 'click' : ''}" data-s="${t[3] || ''}"><div class="l">${t[0]}</div><div class="v num">${t[1]}</div><div class="s">${t[2]}</div></div>`).join('');
  $$('#pr-tiles .tile.click').forEach(el => el.onclick = () => { PR.seg = el.dataset.s; PR.reason = null; segSync(); prTable() });
  // reasons (NHAI, contract_type 3)
  const rc = new Map();
  for (let i = 0; i < PROJ.n; i++) if (PROJ.ct[i] === 3 && PROJ.tenant_name.c[i] === nhai) { const r = PROJ.eligibility_reason.c[i]; rc.set(r, (rc.get(r) || 0) + 1) }
  const pairs = [...rc.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, PROJ.eligibility_reason.v[k]]);
  const el = $('#pr-reasons'); const max = Math.max(...pairs.map(p => p[1]));
  el.innerHTML = pairs.map(([k, v, l]) => { const inn = l.startsWith('IN'), data = l.startsWith('OUT: DATA'); return `<div class="hb ${PR.reason === k ? 'sel' : ''}" data-k="${k}" style="grid-template-columns:minmax(160px,1.2fr) 1fr 60px"><div class="t" title="${esc(l)}">${esc(l.replace('OUT: ', '').replace('IN: ', ''))}</div><div><div class="b" style="width:${(v / max * 100).toFixed(1)}%;background:var(${inn ? '--s1' : data ? '--crit' : '--axis'})"></div></div><div class="n num">${fmt(v)}</div></div>` }).join('') +
    `<div class="legend"><span><i class="sw" style="background:var(--s1)"></i>In the O&amp;M report</span><span><i class="sw" style="background:var(--crit)"></i>Out because master data is missing (fix in database)</span><span><i class="sw" style="background:var(--axis)"></i>Out by rule</span></div>`;
  el.querySelectorAll('.hb').forEach(n => { hoverable(n, () => `<div class="tt">${esc(PROJ.eligibility_reason.v[+n.dataset.k])}</div>${row('NHAI O&M contracts', fmt(rc.get(+n.dataset.k)))}<div style="color:var(--muted);margin-top:4px">Click to list them</div>`); n.onclick = () => { hideTip(); PR.reason = PR.reason === +n.dataset.k ? null : +n.dataset.k; PR.seg = 'every'; segSync(); renderProjects() } });
  // not started by RO
  const ns = new Map(); const seen = new Set();
  for (let i = 0; i < PROJ.n; i++) { const u = PROJ.u[i]; if (PM[i] && A.bench[u] && !BASE_UPC_DEF[u] && !seen.has(u)) { seen.add(u); const r = PROJ.ro_name.c[i]; ns.set(r, (ns.get(r) || 0) + 1) } }
  const nsp = [...ns.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, (PROJ.ro_name.v[k] || '(not set)').replace('RO-', '')]);
  hbars($('#pr-ns'), nsp, k => { F.ro.clear(); F.ro.add(k); PR.seg = 'ns'; segSync(); refresh() }, F.ro, 'Projects not started');
  if (!nsp.length) $('#pr-ns').innerHTML = '<div class="empty">Every O&amp;M project in the selection has defects recorded.</div>';
  prTable();
}
function segSync() { $$('#pr-seg button').forEach(x => x.classList.toggle('on', x.dataset.v === PR.seg)) }
function prTable() {
  const scopeArr = F.rule === 'pcc' ? PROJ.scopePCC : PROJ.scopeCC, nhai = PROJ.tenant_name.v.indexOf('NHAI'), q = PR.q.trim().toLowerCase(), u = A.ucc;
  const out = [];
  for (let i = 0; i < PROJ.n; i++) {
    const U = PROJ.u[i], reason = PROJ.eligibility_reason.v[PROJ.eligibility_reason.c[i]] || '';
    if (PR.seg === 'scope' && !(PM[i] && (A.bench[U] || A.upcDef[U]))) continue;
    if (PR.seg === 'ns' && !(PM[i] && A.bench[U] && !BASE_UPC_DEF[U])) continue;
    if (PR.seg === 'out' && !(PROJ.ct[i] === 3 && PROJ.tenant_name.c[i] === nhai && reason.startsWith('OUT'))) continue;
    if (PR.reason != null && PROJ.eligibility_reason.c[i] !== PR.reason) continue;
    if (q && !(PROJ.upc[i] + ' ' + PROJ.ucc[i] + ' ' + PROJ.name[i] + ' ' + PROJ.piuName(i) + ' ' + PROJ.roName(i)).toLowerCase().includes(q)) continue;
    out.push(i);
  }
  out.sort((a, b) => (u.o[b] - u.o[a]) || PROJ.upc[a].localeCompare(PROJ.upc[b]));
  PR.rows = out;
  const n = out.length, pages = Math.max(1, Math.ceil(n / PR.size)); if (PR.page >= pages) PR.page = pages - 1;
  const from = PR.page * PR.size, to = Math.min(n, from + PR.size);
  const v = (c, i) => PROJ[c].v[PROJ[c].c[i]] || '';
  const tag = i => { const U = PROJ.u[i]; return scopeArr[i] ? (BASE_UPC_DEF[U] ? '<span class="badge om">O&amp;M</span>' : '<span class="badge ns">Not started</span>') : '<span class="badge oth">Other</span>' };
  let h = `<table class="dt"><thead><tr><th>UPC</th><th>UCC</th><th>Project</th><th>Scope</th><th>Eligibility reason</th><th class="n">Defects</th><th class="n">Open</th><th class="n">Past due</th><th>Last defect</th><th>Contract type</th><th>Mode</th><th>Status</th><th>Work type</th><th>RO</th><th>PIU</th><th>State</th><th class="n">Length km</th><th>Agency</th></tr></thead><tbody>`;
  for (let k = from; k < to; k++) {
    const i = out[k], reason = v('eligibility_reason', i);
    h += `<tr class="click" data-i="${i}"><td><b>${esc(PROJ.upc[i])}</b></td><td>${esc(PROJ.ucc[i])}</td><td title="${esc(PROJ.name[i])}">${esc(PROJ.name[i])}</td><td>${tag(i)}</td><td style="${reason.startsWith('OUT: DATA') ? 'color:var(--crit)' : reason.startsWith('IN') ? 'color:var(--s1)' : 'color:var(--ink-2)'}">${esc(reason)}</td><td class="n">${fmt(u.t[i])}</td><td class="n">${fmt(u.o[i])}</td><td class="n">${fmt(u.od[i])}</td><td>${u.last[i] ? dstr(u.last[i]) : ''}</td><td>${PROJ.ct[i] === 3 ? 'O&amp;M (3)' : PROJ.ct[i] === 1 ? 'Main (1)' : PROJ.ct[i] >= 0 ? PROJ.ct[i] : ''}</td><td>${esc(v('implementation_mode', i))}</td><td>${esc(v('project_status', i))}</td><td>${esc(v('work_type', i))}</td><td>${esc(PROJ.roName(i).replace('RO-', ''))}</td><td>${esc(PROJ.piuName(i))}</td><td>${esc(v('state_name', i))}</td><td class="n">${PROJ.len[i] > 0 ? fmt(PROJ.len[i]) : ''}</td><td>${esc(v('agency_name', i))}</td></tr>`;
  }
  h += '</tbody></table>';
  $('#pr-table').innerHTML = n ? h : '<div class="empty">No contracts match.</div>';
  $('#pr-table').querySelectorAll('tr[data-i]').forEach(tr => tr.onclick = () => { const i = +tr.dataset.i; F.upc.clear(); F.upc.add(PROJ.u[i]); if (!PM[i]) { F.scope = 'all'; $$('#scopeSeg button').forEach(x => x.classList.toggle('on', x.dataset.v === 'all')); for (const d of DIMS) if (d.k !== 'upc') F[d.k].clear() } refresh(); showPage('defects') });
  $('#pr-pager').innerHTML = `<span>Rows ${fmt(n ? from + 1 : 0)}–${fmt(to)} of <b style="color:var(--ink)">${fmt(n)}</b> contracts${PR.reason != null ? ` · reason: ${esc(PROJ.eligibility_reason.v[PR.reason])} <button id="pr-rx">clear</button>` : ''}</span><button id="pr-prev" ${PR.page ? '' : 'disabled'}>‹ Prev</button><span>Page ${PR.page + 1} / ${pages}</span><button id="pr-next" ${PR.page < pages - 1 ? '' : 'disabled'}>Next ›</button>`;
  $('#pr-prev').onclick = () => { PR.page--; prTable() }; $('#pr-next').onclick = () => { PR.page++; prTable() };
  const rx = $('#pr-rx'); if (rx) rx.onclick = () => { PR.reason = null; renderProjects() };
  EXPORTS.projects = () => csvDownload(`projects_${stamp()}.csv`, ['UPC', 'UCC', 'Project', 'Scope', 'Eligibility reason', 'Defects', 'Open', 'Past due', 'Last defect', 'Contract type', 'Tenant', 'Mode', 'Status', 'Work type', 'RO', 'PIU', 'State', 'Corridor', 'NH', 'Length km', 'Agency'],
    out.map(i => [PROJ.upc[i], PROJ.ucc[i], PROJ.name[i], scopeArr[i] ? (BASE_UPC_DEF[PROJ.u[i]] ? 'O&M' : 'O&M - defects not started') : 'Other', v('eligibility_reason', i), u.t[i], u.o[i], u.od[i], u.last[i] ? diso(u.last[i]) : '', PROJ.ct[i], v('tenant_name', i), v('implementation_mode', i), v('project_status', i), v('work_type', i), PROJ.roName(i), PROJ.piuName(i), v('state_name', i), v('corridor_name', i), v('nh_number', i), PROJ.len[i] > 0 ? PROJ.len[i] : '', v('agency_name', i)]));
}
let _prq; $('#pr-q').addEventListener('input', e => { clearTimeout(_prq); _prq = setTimeout(() => { PR.q = e.target.value; PR.page = 0; prTable() }, 250) });
$$('#pr-seg button').forEach(b => b.onclick = () => { PR.seg = b.dataset.v; PR.reason = null; PR.page = 0; segSync(); prTable() });
registerPage('projects', renderProjects);

/* ------------------------- boot ------------------------- */
(async function boot() {
  try {
    document.documentElement.dataset.theme = 'light';   // v5: the Power BI look is light only
  } catch (e) { }
  try {
    await loadAll();
    baseCounts(); setDefaultFilters(); wireShell();
    computeMasks(); aggregate(); renderFbar();
    let start = 'dash';   // v5: always open on the dashboard, like the Power BI report
    $('#loader').style.display = 'none';
    showPage(start);
    loadImagesLater();
  } catch (e) {
    console.error(e);
    loadMsg('Could not load the data: ' + e.message + '. Keep the data folder next to index.html (or check config.js), and use a recent Chrome or Edge.', 100);
  }
})();
