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
