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
