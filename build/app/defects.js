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
