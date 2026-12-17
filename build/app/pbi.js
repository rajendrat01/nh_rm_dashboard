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
  return `<div class="pbbars grp ${rot ? 'many' : ''}" style="--h:${h}px">${items.map((x, i) => `<div class="col" data-i="${i}"><div class="plot"><div class="pair"><div><b class="num">${x.a}</b><div class="bar" style="height:${(x.a / max * 100).toFixed(2)}%;background:#118DFF"></div></div><div><b class="num">${x.b}</b><div class="bar" style="height:${(x.b / max * 100).toFixed(2)}%;background:#12239E"></div></div></div></div><div class="lab">${esc(x.l)}</div></div>`).join('')}</div>
    <div class="pbleg c"><span><i style="background:#118DFF"></i>${names[0]}</span><span><i style="background:#12239E"></i>${names[1]}</span></div>`;
}
function pbWireBars(el, fns, tips) { el.querySelectorAll('.col').forEach(c => { const i = +c.dataset.i; if (fns[i]) { c.classList.add('go'); c.onclick = fns[i] } if (tips && tips[i]) hoverable(c, tips[i]) }) }
function pbCharts(S) {
  // defect types: the most frequent types in the selection (all statuses), like the report
  const ty = [...S.type].map((v, i) => [i, v]).filter(x => x[1] > 0 && !/^(others?|\(not set\)|)$/i.test((M.dicts.t1[x[0]] || '').trim())).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('#pbTypes').innerHTML = ty.length ? pbBars(ty.map(([i, v]) => ({ l: (M.dicts.t1[i] || '(not set)').trim(), v, c: '#118DFF', on: F.type.has(i) })), 250) + `<div class="pbnote">Top ${ty.length} defect types by number of defects ("Other" left out) · click a bar to filter</div>` : '<div class="empty">No defects.</div>';
  pbWireBars($('#pbTypes'), ty.map(([i]) => () => toggleIn(F.type, i)), ty.map(([i, v]) => () => `<div class="tt">${esc(M.dicts.t1[i])}</div>${row('Defects', fmt(v))}${row('Share', pc(v / A.total, 1))}`));
  // status of open defects by ATR stage
  const st = [[1, '#118DFF'], [2, '#50005C'], [3, '#D64550']];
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
