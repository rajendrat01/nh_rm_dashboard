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
  const tiles = [
    ['Joint inspections', fmt(total), 'in the selection, all time'],
    [`${monLabel(m1, 1)}`, fmt(thisM), `inspections closed · to ${dstr(TODAY)}`],
    [`${monLabel(m1 - 1, 1)}`, fmt(lastM), 'inspections closed'],
    ['Projects inspected this month', pc(projU.size ? covT / projU.size : 0), `${fmt(covT)} of ${fmt(projU.size)} · last month ${pc(projU.size ? covL / projU.size : 0)}`],
    ['<i class="sw" style="background:var(--crit)"></i>No inspection in 60 days', fmt(stale), 'projects to follow up'],
  ];
  $('#in-tiles').innerHTML = tiles.map(t => `<div class="tile"><div class="l">${t[0]}</div><div class="v num">${t[1]}</div><div class="s">${t[2]}</div></div>`).join('');
  // count table
  const months = Array.from({ length: 12 }, (_, i) => m0 + i);
  const ros = [...Array(nRO).keys()].filter(r => cnt[r].some(v => v) || A.ro[r].proj).sort((a, b) => (PROJ.ro_name.v[a] || '').localeCompare(PROJ.ro_name.v[b] || ''));
  const mx = Math.max(1, ...ros.flatMap(r => [...cnt[r]]));
  const shade = v => v ? `background:color-mix(in srgb,var(--s1) ${Math.round(12 + 60 * v / mx)}%,transparent)` : '';
  const tot = months.map((_, k) => ros.reduce((s, r) => s + cnt[r][k], 0));
  $('#in-count').innerHTML = `<table class="dt"><thead><tr><th style="cursor:default">Regional Office</th>${months.map(m => `<th class="n" style="cursor:default">${monLabel(m)}</th>`).join('')}<th class="n" style="cursor:default">12 months</th></tr></thead><tbody>
    ${ros.map(r => `<tr><td>${esc((PROJ.ro_name.v[r] || '(not set)').replace('RO-', ''))}</td>${[...cnt[r]].map(v => `<td class="n" style="${shade(v)}">${v ? fmt(v) : ''}</td>`).join('')}<td class="n"><b>${fmt(cnt[r].reduce((a, b) => a + b, 0))}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Total</td>${tot.map(v => `<td class="n">${fmt(v)}</td>`).join('')}<td class="n">${fmt(tot.reduce((a, b) => a + b, 0))}</td></tr></tfoot></table>`;
  EXPORTS.jicount = () => csvDownload(`joint_inspections_count_${stamp()}.csv`, ['Regional Office', ...months.map(m => monLabel(m, 1)), 'Total'], ros.map(r => [PROJ.ro_name.v[r], ...cnt[r], cnt[r].reduce((a, b) => a + b, 0)]));
  // status grid RO -> PIU -> project
  const tree = new Map(), rep = new Int32Array(PROJ.nU).fill(-1);
  for (let i = 0; i < PROJ.n; i++) if (PM[i]) { const u = PROJ.u[i]; if (rep[u] < 0 || PROJ.ct[i] === 3) rep[u] = i }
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
    const T = tree.get(r), allU = [...T.values()].flat(), kr = 'r' + r;
    h += `<tr class="lvl0 click" data-k="${kr}"><td><span class="exp">${IN.open.has(kr) ? '–' : '+'}</span>${esc((PROJ.ro_name.v[r] || '(not set)').replace('RO-', ''))}</td><td class="n">${fmt(allU.length)}</td>${months.map((_, k) => { const c = ratio(allU, k); return `<td class="n" style="text-align:center">${c ? pc(c / allU.length) : ''}</td>` }).join('')}<td></td></tr>`;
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
  let h = `<table class="dt"><thead><tr><th>Inspection</th><th>Closed</th><th>Started</th><th>Scheduled</th><th>Status</th><th>Contractor joined</th><th class="n">Defects raised</th><th>RO</th><th>PIU</th><th>UCC</th><th>Project</th></tr></thead><tbody>`;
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
