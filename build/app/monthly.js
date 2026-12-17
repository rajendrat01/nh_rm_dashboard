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
