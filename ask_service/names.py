"""Which names a question refers to.

Every name the data holds is looked up in every list at once: Regional Offices, PIUs, states, districts (from each
defect's map location), corridors, contractors, defect types and assets. For each name in the question:

  - found in one list (or the question says which: "RO Patna", "Dwarka PIU", "Nizamabad district")  -> go ahead
  - found in several lists and the question does not say which ("Hyderabad": RO, PIU and district)  -> ask which,
    with what each one is (its RO or state) and how big it is
  - said to be of one kind, but no such name of that kind ("Dwarka district")                          -> say so, and
    offer the names that do exist, from every list (Dwarka PIU, Devbhumi Dwarka district, ...)
  - not in the data as typed, but close to names that are ("dwaraka", "hydrabad")                    -> one clearly
    closest name: read as that name, and the answer says so; several: ask which, from every list

Only the program looks here; the AI is told the names it settled on. Nothing here is sent anywhere."""
import collections
import difflib
import re

KINDS = {   # kind: (column, label, "a ..." in a sentence, how the name is written into a question)
    'ro': ('ro_name', 'Regional Office', 'a Regional Office', lambda n: 'RO ' + n),
    'piu': ('piu_name', 'PIU', 'a PIU', lambda n: n + ' PIU'),
    'state': ('state_name', 'state', 'a state', lambda n: n + ' state'),
    'district': ('district_name', 'district', 'a district', lambda n: n + ' district'),
    'corridor': ('corridor_name', 'corridor', 'a corridor', lambda n: 'the ' + n + ' corridor'),
    'contractor': ('agency_name', 'contractor', 'a contractor', lambda n: 'contractor ' + n),
    'type': ('defect_type', 'defect type', 'a defect type', lambda n: n),
    'asset': ('asset_name', 'asset', 'an asset', lambda n: n + ' (asset)'),
}
PRIORITY = ['ro', 'piu', 'state', 'district', 'corridor', 'type', 'asset', 'contractor']
PLACES = {'ro', 'piu', 'state', 'district', 'corridor'}   # only these are matched on a part of their name ("Dwarka" in Devbhumi Dwarka)
# where each kind of name can be used in the AI's tables
WHERE = {'ro_name': 'every table', 'piu_name': 'every table', 'state_name': 'every table', 'district_name': 'defects only',
         'corridor_name': 'projects / upc_projects only (for defects or inspections join on upc)', 'agency_name': 'projects and defects',
         'defect_type': 'defects', 'asset_name': 'defects'}
ORG = {'ro', 'piu', 'state'}          # same name in two of these and the question does not say which: always ask
# words next to a name that say which kind it is: "RO Patna", "Kamareddy PIU", "state of Bihar", "Nizamabad district"
QUALIFIERS = [('ro', r'ro|r\.o\.?|regional office|region'), ('piu', r'pius?|pio'), ('state', r'state of|states?'),
              ('district', r'districts?|dist\.?|zilla'), ('corridor', r'corridors?'),
              ('contractor', r'contractors?|agency|agencies|concessionaires?|company'), ('asset', r'assets?')]
# names that are also ordinary words in questions, and words that do not tell names apart
NOT_NAMES = {'other', 'others', 'misc', 'highway', 'open', 'closed', 'all', 'na', 'nil', 'none', 'test', 'testing', 'tbd',
             'state road', 'not set', 'others', 'general', 'na na'}
GENERIC = set('''road roads highway highways section sections expressway express corridor stretch stretches spur with from and
the of to near via package pkg phase lane lanes laning four two six eight bypass ring new old east west north south central
construction constructions infra infrastructure infraprojects projects project private limited ltd pvt company co corporation
engineering enterprises enterprise builders developers india services consultancy consultants joint venture jv works
international group industries national bridge bridges'''.split())


# words that follow "in / of / for" but are not places ("in total", "for each", "in October")
NOT_PLACES = set('''total each every detail details general overall numbers number terms short brief words english hindi table
chart graph list order time future past current india nation country network system whole entire them these those
january february march april may june july august september october november december week weeks month months year years
today yesterday days last next this that which what percentage percent share average median average count counts
progress status maintenance scope tenant tenants contractor contractors projects project defects defect inspections
inspection'''.split())


# ordinary English words that are close to place names ("than" ~ Thane, "mile" ~ ...): never read as names
ENGLISH = set('''than then that this they them their there these those what when where which while with were have been being
does doing done more most less least much many some such into onto over under upon very also just only even ever every
each both either about above after again against below between could should would might must shall will your yours from
make made take taken give given show shown tell told want need like same than other another first last next much'''.split())


def norm(s):
    s = re.sub(r'^\s*ro\s*[-:]\s*', '', str(s or '').lower())
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9&]+', ' ', s)).strip()


def nice(s):
    """How a stored name reads in a sentence: no "RO-" prefix, no capitals-only."""
    s = re.sub(r'^RO-\s*', '', str(s).strip())
    return ' '.join(w.capitalize() if w.isupper() and len(w) > 2 else w for w in s.split())


class Names:
    def __init__(self, con):
        self.entries = []
        # n = how big it is in the report scope (NHAI, O&M projects), as the answers count by default; names found only
        # outside it (other tenants, non-O&M) are kept, marked, and offered last
        add = lambda kind, name, ctx, n, unit, n_all=None: self.entries.append(
            {'kind': kind, 'name': str(name).strip(), 'show': nice(name), 'key': norm(name), 'ctx': ctx, 'n': int(n or 0), 'unit': unit,
             'outside': not n and bool(n_all), 'n_all': int(n_all or 0)})
        scope = "is_om_scope AND tenant_name = 'NHAI'"
        for kind in ('ro', 'piu', 'state', 'corridor'):
            col = KINDS[kind][0]
            for name, n, n_all, ro in con.execute(f'SELECT {col}, COUNT(DISTINCT upc) FILTER (WHERE {scope}), COUNT(DISTINCT upc), mode(ro_name) '
                                                  f'FROM all_upc_projects WHERE {col} IS NOT NULL GROUP BY 1').fetchall():
                add(kind, name, 'RO ' + nice(ro) if kind in ('piu', 'corridor') and ro else '', n, 'project', n_all)
        for name, st, n, n_all in con.execute(f"SELECT district_name, mode(district_state), COUNT(*) FILTER (WHERE status = 'Open' AND {scope}), "
                                              f"COUNT(*) FILTER (WHERE status = 'Open') FROM all_defects WHERE district_name IS NOT NULL GROUP BY 1").fetchall():
            add('district', name, nice(st or ''), n, 'open defect', n_all)
        for kind in ('type', 'asset'):
            col = KINDS[kind][0]
            for name, n, n_all in con.execute(f"SELECT {col}, COUNT(*) FILTER (WHERE status = 'Open' AND {scope}), COUNT(*) FILTER (WHERE status = 'Open') "
                                              f"FROM all_defects WHERE {col} IS NOT NULL GROUP BY 1").fetchall():
                add(kind, name, '', n, 'open defect', n_all)
        # contractors are written many ways ("M/s X Pvt Ltd", "X PRIVATE LIMITED"): one entry each, its commonest spelling
        firms = collections.defaultdict(collections.Counter)
        for name, n in con.execute(f'SELECT agency_name, COUNT(DISTINCT upc) FILTER (WHERE {scope}) FROM all_projects WHERE agency_name IS NOT NULL GROUP BY 1').fetchall():
            k = re.sub(r'\b(m s|ms|pvt|private|ltd|limited|the|company|co|inc|llp)\b', ' ', norm(name))
            firms[re.sub(r'[^a-z0-9]', '', k)][(str(name).strip(), n)] += n
        for spellings in firms.values():
            (name, _), _ = spellings.most_common(1)[0]
            add('contractor', name, '', sum(n for (_, n) in spellings), 'project')
        self.entries = [e for e in self.entries if len(e['key']) >= 3 and e['key'] not in NOT_NAMES]
        self.by_key = collections.defaultdict(list)
        for e in self.entries:
            self.by_key[e['key']].append(e)
            e['words'] = {w for w in e['key'].split() if len(w) >= 4 and w not in GENERIC}
        self.longest = max(len(k.split()) for k in self.by_key)
        self.by_compact = collections.defaultdict(list)
        for e in self.entries:
            self.by_compact[e['key'].replace(' ', '')].append(e)

    # ------------------------------------------------------------------ looking up
    def _exact(self, text):
        k = norm(text)
        for f in (k, re.sub(r's$', '', k), re.sub(r'es$', '', k)):      # "potholes" -> "pothole"
            if f in self.by_key:
                return self.by_key[f]
        for f in (k, re.sub(r's$', '', k)):                              # written together or apart: Rangareddy / Ranga Reddy
            if len(f) >= 5 and f.replace(' ', '') in self.by_compact:
                return self.by_compact[f.replace(' ', '')]
        return []

    def _near(self, word, kinds=None, cut=0.8):
        """Names close to a typed word: the whole name ("hydrabad" ~ Hyderabad) or one of its words ("dwarka" in
        Devbhumi Dwarka; places only). Returns [(score, entry, 'full' | 'part')], best first."""
        out = []
        for e in self.entries:
            if kinds and e['kind'] not in kinds or e['kind'] == 'contractor':
                continue                       # contractors: only as typed in full; a part of one goes to the AI's loose match
            best, how = 0.0, 'full'
            k = e['key']
            kc = k.replace(' ', '')                  # the whole name, spaces left out ("rangaredy" ~ Ranga Reddy)
            if (' ' not in k or len(k.split()) <= 3) and abs(len(kc) - len(word)) <= 2:
                best = difflib.SequenceMatcher(None, word, kc).ratio()
            parts = e['words'] if e['kind'] in PLACES and not (e['kind'] == 'corridor' and len(e['words']) > 1) else ()   # "Nagpur - Hyderabad" is not "Hyderabad"
            for w in parts:
                r = 0.9 if w == word else difflib.SequenceMatcher(None, word, w).ratio() * 0.9 if abs(len(w) - len(word)) <= 2 else 0
                if r >= 0.765 and r > best:
                    best, how = r, 'part'
            if best >= cut:
                out.append((best, e, how))
        out.sort(key=lambda x: (x[1]['outside'], -x[0], PRIORITY.index(x[1]['kind']), -x[1]['n']))
        return out

    # ------------------------------------------------------------------ the decision
    def resolve(self, question, common=(), about_data=True):
        """Returns {'ask': reply or None, 'question': the question with names settled, 'fixes': [...], 'notes': [...]}"""
        q = question
        toks = [(m.group(0), m.start(), m.end()) for m in re.finditer(r"[A-Za-z0-9&]+", q)]
        low = [t[0].lower() for t in toks]
        used, found = set(), []
        # 1. names exactly as stored, longest first ("Andhra Pradesh" before "Andhra")
        for n in range(min(self.longest, 6), 0, -1):
            for i in range(len(toks) - n + 1):
                span = range(i, i + n)
                if used & set(span) or all(low[j] in common or low[j].isdigit() for j in span) and n == 1 and not self._exact(low[i]):
                    continue
                text = q[toks[i][1]:toks[i + n - 1][2]]
                hits = self._exact(text)
                if hits and not (n == 1 and low[i] in ('nh',)):
                    found.append({'i': i, 'j': i + n - 1, 'text': text, 'exact': hits})
                    used |= set(span)
        # 2. words that are not names as typed, but close to names (only in questions about this data)
        if about_data:
            for i, w in enumerate(low):
                if i in used or len(w) < 4 or not w.isalpha() or w in common or w in GENERIC or w in ENGLISH or self._qualifier_at(low, i):
                    continue
                if len(w) < 5 and not self._place_slot(low, i):
                    continue                           # short words ("than", "were") only where a place name goes
                near = self._near(w)
                if near:
                    found.append({'i': i, 'j': i, 'text': toks[i][0], 'exact': [], 'near': near})
                    used.add(i)
                elif self._place_slot(low, i) and w not in NOT_PLACES:
                    found.append({'i': i, 'j': i, 'text': toks[i][0], 'exact': [], 'unknown': True,
                                  'near': [x for x in self._near(w, PLACES, 0.65) if not x[1]['outside']]})
                    used.add(i)
        found.sort(key=lambda f: f['i'])
        fixes, notes, settled = [], [], []
        for f in found:
            f['qual'], f['qspan'] = self._qualifier(low, f['i'], f['j'])
            kinds = list(dict.fromkeys(e['kind'] for e in f['exact']))
            if f['exact']:
                if not about_data:
                    continue                                               # "weather in Delhi": the AI says it is not about the data
                inside = [e for e in f['exact'] if not e['outside']]       # names outside the report scope only when nothing else fits
                if inside:
                    f['exact'] = inside; kinds = list(dict.fromkeys(e['kind'] for e in inside))
                if f['qual'] and f['qual'] in kinds:
                    settled.append((f['text'], next(e for e in f['exact'] if e['kind'] == f['qual'])))
                    continue                                               # "RO Patna", "Dwarka PIU": settled
                if f['qual']:                                              # "Dwarka district": no district called that
                    word = norm(f['text']).split()[-1]
                    opts = [x[1] for x in self._near(word, {f['qual']})][:2] + sorted(f['exact'], key=lambda e: PRIORITY.index(e['kind'])) \
                        + [x[1] for x in self._near(word)]
                    return self._ask(q, toks, f, opts, f'There is no {KINDS[f["qual"]][1]} called “{f["text"]}” in the data. Did you mean:')
                org = [k for k in kinds if k in ORG]
                counted_piu = 'ro' in org and re.search(r'\bpius?\b', q, re.I)   # "which PIU in Patna": Patna is the RO
                if len(org) >= 2 and not counted_piu:
                    opts = sorted(f['exact'], key=lambda e: PRIORITY.index(e['kind']))
                    what = ', '.join(KINDS[k][2] for k in kinds[:-1]) + ' and ' + KINDS[kinds[-1]][2] if len(kinds) > 1 else KINDS[kinds[0]][2]
                    return self._ask(q, toks, f, opts, f'“{nice(f["text"])}” is {what} in the data. Which one do you mean?')
                top = min(kinds, key=PRIORITY.index)
                settled.append((f['text'], next(e for e in f['exact'] if e['kind'] == top)))
                also = [e for e in f['exact'] if e['kind'] != top and e['kind'] in ('district', 'corridor')]
                if f['i'] == f['j'] and top not in ('type', 'asset'):           # places that contain the name as a word
                    chosen = {e['key'].replace(' ', '') for e in f['exact']}
                    also += [x[1] for x in self._near(low[f['i']], {'district', 'corridor', 'piu', 'ro'}) if x[0] >= 0.9 and x[2] == 'part'
                             and x[1]['key'].replace(' ', '') not in chosen and not x[1]['outside']][:2]
                if also:
                    notes.append(f'“{nice(f["text"])}” read as the {KINDS[top][1]}. Also in the data: '
                                 + '; '.join(f'{e["show"]} ({KINDS[e["kind"]][1]})' for e in also[:3]) + ' - name it to ask about it.')
                continue
            if f.get('unknown'):
                opts = [x[1] for x in f['near']][:4]
                return self._ask(q, toks, f, opts, f'“{f["text"]}” is not a name in the data: no RO, PIU, state, district or corridor is called that. '
                                 + ('The closest names are:' if opts else 'Please check the spelling, or ask by RO, PIU or state.'))
            near = [x for x in f['near'] if not x[1]['outside']] or f['near']      # other tenants only when nothing else fits
            if not about_data and near[0][2] == 'part':
                continue
            if f['qual']:                                                 # the kind the question names comes first
                near = [x for x in near if x[1]['kind'] == f['qual']] + [x for x in near if x[1]['kind'] != f['qual']]
            best, e, how = near[0]
            rivals = [x for x in near[1:] if x[0] >= best - 0.05 and (x[1]['kind'], x[1]['key']) != (e['kind'], e['key'])
                      and (not f['qual'] or x[1]['kind'] == f['qual'])]           # "kamaredy PIU": only PIUs compete
            if best >= 0.88 and how == 'full' and not rivals and (not f['qual'] or e['kind'] == f['qual']):   # a part of a name is offered, never put in silently
                shown = KINDS[e['kind']][3](e['show']) if not f['qual'] and len(self.by_key[e['key']]) > 1 else e['show']
                fixes.append({'typed': f['text'], 'name': e['show'], 'kind': KINDS[e['kind']][1]})
                f['replace'] = shown
                settled.append((e['show'], e))
                continue
            return self._ask(q, toks, f, [x[1] for x in near][:4], f'“{f["text"]}” is not a name in the data. The closest names are:')
        # names corrected: written into the question (right to left, so positions stay valid)
        for f in sorted((f for f in found if f.get('replace')), key=lambda f: -f['i']):
            a, b = toks[f['i']][1], toks[f['j']][2]
            q = q[:a] + f['replace'] + q[b:]
        # what the AI is told: each settled name, its column, its stored spelling and where that column exists
        hints = [f'"{text}" = {KINDS[e["kind"]][0]} \'{e["name"]}\' ({WHERE[KINDS[e["kind"]][0]]})' for text, e in settled]
        return {'ask': None, 'question': q, 'fixes': fixes, 'notes': notes, 'hints': hints}

    def _place_slot(self, low, i):
        """Whether a word stands where a place name goes: "in X", "for the X", "X district", "PIU X"."""
        j = i - 1
        if j >= 0 and low[j] == 'the':
            j -= 1
        if j >= 0 and low[j] in ('in', 'at', 'of', 'for', 'on', 'near', 'under', 'from', 'within', 'across'):
            return True
        return bool(self._qualifier(low, i, i)[0])

    def _qualifier_at(self, low, i):
        return any(re.fullmatch(p, low[i]) for _, p in QUALIFIERS)

    def _qualifier(self, low, i, j):
        """The kind word right before or after the name, and the token span it covers."""
        for kind, p in QUALIFIERS:
            for a, b in ((i - 2, i - 1), (i - 1, i - 1)):                     # "state of Bihar", "RO Patna"
                if a >= 0 and re.fullmatch(p, ' '.join(low[a:b + 1])):
                    return kind, (a, b)
            for a, b in ((j + 1, j + 2), (j + 1, j + 1)):                     # "Patna RO", "Nizamabad district"
                if b < len(low) and re.fullmatch(p, ' '.join(low[a:b + 1])):
                    return kind, (a, b)
        return None, None

    def _ask(self, q, toks, f, entries, message):
        """A "which one" reply: each option is the question with the name written as that one."""
        a, b = f['i'], f['j']
        if f.get('qspan'):
            a, b = min(a, f['qspan'][0]), max(b, f['qspan'][1])
        start = toks[a][1]
        pre = q[:start]
        pre = re.sub(r'\bthe\s+$', '', pre, flags=re.I)
        seen, opts = set(), []
        for e in entries:
            if (e['kind'], e['key']) in seen:
                continue
            seen.add((e['kind'], e['key']))
            note = ' · '.join(x for x in (e['ctx'] if e['kind'] != 'district' else (e['ctx'] and 'in ' + e['ctx']), KINDS[e['kind']][1] if e['kind'] in ('district', 'corridor', 'contractor', 'type', 'asset') else '',
                                          f"{e['n']:,} {e['unit']}{'' if e['n'] == 1 else 's'}" if not e['outside'] else 'other tenants / outside O&M only') if x)
            opts.append({'question': pre + KINDS[e['kind']][3](e['show']) + q[toks[b][2]:], 'note': note})
            if len(opts) == 4:
                break
        return {'ask': {'ok': False, 'kind': 'clarify', 'by': 'program', 'message': message, 'options': opts}, 'question': q, 'fixes': [], 'notes': []}
