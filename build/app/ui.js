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
