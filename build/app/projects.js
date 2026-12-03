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
    const th = localStorage.getItem('hp.theme'); if (th) document.documentElement.dataset.theme = th;
  } catch (e) { }
  try {
    await loadAll();
    baseCounts(); setDefaultFilters(); wireShell();
    computeMasks(); aggregate(); renderFbar();
    let start = 'overview'; try { const p = localStorage.getItem('hp.page'); if (p && PAGES[p]) start = p } catch (e) { }
    $('#loader').style.display = 'none';
    showPage(start);
    loadImagesLater();
  } catch (e) {
    console.error(e);
    loadMsg('Could not load the data: ' + e.message + '. Keep the data folder next to index.html (or check config.js), and use a recent Chrome or Edge.', 100);
  }
})();
