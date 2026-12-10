"""Highway Pulse - Ask program.

Serves the dashboard and answers plain-English questions:
  question -> AI model writes ONE SELECT -> checked -> run on the downloaded files -> rows + SQL + CSV.

What leaves this PC: the question, the table note (table_note.md) and column-name hints.
What never leaves: data rows, results, photos, logins. The API key stays on this PC.

Start:  python ask_server.py      (or double-click start_ask.bat)
"""
import os, sys, re, json, time, threading, csv, io, uuid, datetime, decimal, collections, webbrowser
import urllib.request, urllib.error, urllib.parse
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

try:
    import duckdb
except ImportError:
    sys.exit('The "duckdb" package is missing. Run:  python -m pip install duckdb')

HERE = os.path.dirname(os.path.abspath(__file__))
V1 = os.path.dirname(HERE)
CFG = {
    'data_dir': os.path.join(V1, 'data'),            # parquet exports
    'site_dir': os.path.join(V1, 'dashboard', 'site'),
    'key_dir': os.path.join(V1, 'api'),              # folder holding the API key file
    'host': '127.0.0.1',                             # '0.0.0.0' = reachable from the office network
    'port': 8000,
    'provider': 'auto',                              # auto | gemini | grok | groq
    'model': 'auto',                                 # one model for everything; 'auto' = use the two tiers below
    'model_fast': 'auto',                            # default model (Gemini: newest Flash-Lite)
    'model_strong': 'auto',                          # for complex questions and second tries (Gemini: newest Flash)
    'rows_shown': 2000, 'rows_export': 200000,
    'query_timeout_s': 20, 'ai_timeout_s': 40,
    'questions_per_minute': 20,
    'open_browser': True,
}
_cf = os.path.join(HERE, 'config.json')
if os.path.exists(_cf):
    CFG.update(json.load(open(_cf, encoding='utf-8')))
# the project configuration (HP_CONFIG, else ../config/project_config.json): here only the exclusion-list switch
_pc = os.environ.get('HP_CONFIG') or os.path.join(V1, 'config', 'project_config.json')
PROJECT_CFG = json.load(open(_pc, encoding='utf-8')) if os.path.exists(_pc) else {}
APPLY_EXCLUSION = bool(PROJECT_CFG.get('apply_exclusion_list', False))   # false: the excluded UPCs stay in the O&M scope
LOG_DIR = os.path.join(HERE, 'logs'); os.makedirs(LOG_DIR, exist_ok=True)
_log_lock = threading.Lock()


def log(rec):
    rec['time'] = datetime.datetime.now().isoformat(timespec='seconds')
    with _log_lock, open(os.path.join(LOG_DIR, 'ask_log.jsonl'), 'a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')


# --------------------------------------------------------------------------- API key
KEY_PATTERNS = [('gemini', r'AIza[0-9A-Za-z_\-]{30,}'), ('grok', r'xai-[0-9A-Za-z]{20,}'), ('groq', r'gsk_[0-9A-Za-z]{20,}')]
ENV_KEYS = [('gemini', 'GEMINI_API_KEY'), ('gemini', 'GOOGLE_API_KEY'), ('grok', 'XAI_API_KEY'), ('grok', 'GROK_API_KEY'), ('groq', 'GROQ_API_KEY')]


def find_key():
    """Returns (provider, key) or (None, None). The key is never printed or logged."""
    want = CFG['provider'].lower()
    for prov, name in ENV_KEYS:
        v = os.environ.get(name, '').strip()
        if v and want in ('auto', prov):
            return prov, v
    d = CFG['key_dir']
    if not os.path.isdir(d):
        return None, None
    for fn in sorted(os.listdir(d)):
        p = os.path.join(d, fn)
        if not os.path.isfile(p) or os.path.getsize(p) > 20000:
            continue
        try:
            txt = open(p, encoding='utf-8-sig', errors='ignore').read()
        except OSError:
            continue
        for prov, pat in KEY_PATTERNS:
            m = re.search(pat, txt)
            if m and want in ('auto', prov):
                return prov, m.group(0)
        # unknown key format: take the longest token and use the provider named in config or in the file
        toks = sorted(re.findall(r'[A-Za-z0-9_\-\.]{24,}', txt), key=len, reverse=True)
        if toks:
            low = (txt + ' ' + fn).lower()
            prov = want if want != 'auto' else ('gemini' if ('gemini' in low or 'google' in low) else 'groq' if 'groq' in low else 'grok' if ('grok' in low or 'xai' in low) else None)
            if prov:
                return prov, toks[0]
            print('  A key file was found but its type is unclear. Set "provider" in config.json to gemini, grok or groq.')
    return None, None


# --------------------------------------------------------------------------- AI model
class AIError(Exception):
    pass


def _http(url, headers, body=None, timeout=60):
    req = urllib.request.Request(url, data=(json.dumps(body).encode() if body is not None else None),
                                 headers=dict(headers, **({'Content-Type': 'application/json'} if body is not None else {})),
                                 method='POST' if body is not None else 'GET')
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        msg = e.read().decode('utf-8', 'ignore')
        try:
            j = json.loads(msg); msg = (j.get('error', {}).get('message') if isinstance(j.get('error'), dict) else j.get('error')) or msg
        except Exception:
            pass
        raise AIError(f'HTTP {e.code}: {str(msg)[:300]}')
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise AIError(f'could not reach the AI service ({getattr(e, "reason", e)})')


def _http_stream(url, headers, body, timeout, on_data):
    """POST that reads a server-sent-events reply ('data: {...}' lines) and passes each JSON object to on_data."""
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=dict(headers, **{'Content-Type': 'application/json'}), method='POST')
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            for raw in r:
                line = raw.decode('utf-8', 'ignore').strip()
                if line.startswith('data:'):
                    d = line[5:].strip()
                    if d and d != '[DONE]':
                        on_data(json.loads(d))
    except urllib.error.HTTPError as e:
        msg = e.read().decode('utf-8', 'ignore')
        try:
            j = json.loads(msg); msg = (j.get('error', {}).get('message') if isinstance(j.get('error'), dict) else j.get('error')) or msg
        except Exception:
            pass
        raise AIError(f'HTTP {e.code}: {str(msg)[:300]}')
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise AIError(f'could not reach the AI service ({getattr(e, "reason", e)})')


class Model:
    def __init__(self, provider, key):
        self.provider, self.key, self.model = provider, key, None
        self.base = {'gemini': 'https://generativelanguage.googleapis.com/v1beta',
                     'grok': 'https://api.x.ai/v1', 'groq': 'https://api.groq.com/openai/v1'}[provider]
        self.fallback = {'gemini': 'gemini-2.5-flash', 'grok': 'grok-4', 'groq': 'llama-3.3-70b-versatile'}[provider]

    def scrub(self, s):
        return str(s).replace(self.key, '***')

    def headers(self):
        return {'x-goog-api-key': self.key} if self.provider == 'gemini' else {'Authorization': 'Bearer ' + self.key}

    def list_models(self):
        if self.provider == 'gemini':
            js = _http(self.base + '/models?pageSize=200', self.headers(), timeout=20)
            bad = ('embedding', 'image', 'tts', 'audio', 'live', 'vision', 'robotics', 'computer', 'learnlm', 'gemma', 'aqa', 'nano', 'thinking')
            c = [m['name'].split('/')[-1] for m in js.get('models', []) if 'generateContent' in m.get('supportedGenerationMethods', [])]
            return [n for n in c if n.startswith('gemini') and not any(x in n for x in bad)]
        js = _http(self.base + '/models', self.headers(), timeout=20)
        bad = ('image', 'imagine', 'vision', 'video', 'whisper', 'tts', 'guard', 'embed')
        return [m['id'] for m in js.get('data', []) if not any(x in m['id'] for x in bad)]

    def pick_model(self):
        """Two tiers: fast (default) and strong (complex questions, second tries)."""
        fb_fast = {'gemini': 'gemini-2.5-flash-lite', 'grok': 'grok-4-fast-non-reasoning', 'groq': 'llama-3.3-70b-versatile'}[self.provider]
        fb_strong = {'gemini': 'gemini-2.5-flash', 'grok': 'grok-4', 'groq': 'llama-3.3-70b-versatile'}[self.provider]
        if CFG['model'] != 'auto':
            self.fast = self.strong = CFG['model']
        else:
            try:
                c = self.list_models()
            except AIError as e:
                print('  Could not list models:', self.scrub(e)); c = []
            ver = lambda n: float((re.search(r'(\d+(?:\.\d+)?)', n) or [0, 0])[1])
            stable = lambda n: not re.search(r'preview|exp|latest', n)
            best = lambda xs: sorted(xs, key=lambda n: (stable(n), ver(n), -len(n)), reverse=True)[0] if xs else None
            if self.provider == 'gemini':
                fast = best([n for n in c if 'flash-lite' in n])
                strong = best([n for n in c if 'flash' in n and 'lite' not in n])
            elif self.provider == 'grok':
                fast = best([n for n in c if n.startswith('grok') and 'fast' in n and 'code' not in n])
                strong = best([n for n in c if n.startswith('grok') and 'fast' not in n and 'mini' not in n and 'code' not in n])
            else:
                fast = strong = best([n for n in c if '70b' in n or 'versatile' in n])
            self.fast, self.strong = fast or fb_fast, strong or fb_strong
            if CFG.get('model_fast', 'auto') != 'auto': self.fast = CFG['model_fast']
            if CFG.get('model_strong', 'auto') != 'auto': self.strong = CFG['model_strong']
        self.model = self.fast

    def _post_retry(self, url, body):
        """One quick retry when the provider says it is busy (HTTP 503 / 429 'overloaded')."""
        try:
            return _http(url, self.headers(), body, CFG['ai_timeout_s'])
        except AIError as e:
            if re.search(r'HTTP (503|500|502)|high demand|overloaded|UNAVAILABLE', str(e)):
                time.sleep(2)
                return _http(url, self.headers(), body, CFG['ai_timeout_s'])
            raise

    def _stream_retry(self, url, body, on_data):
        """Streaming call with the same one quick retry as _post_retry, only while nothing has arrived yet."""
        got = []
        def take(d):
            got.append(1); on_data(d)
        try:
            return _http_stream(url, self.headers(), body, CFG['ai_timeout_s'], take)
        except AIError as e:
            if not got and re.search(r'HTTP (503|500|502)|high demand|overloaded|UNAVAILABLE', str(e)):
                time.sleep(2)
                return _http_stream(url, self.headers(), body, CFG['ai_timeout_s'], take)
            raise

    def chat_stream(self, system, turns, model, on_delta):
        """Like chat(), but passes the reply text to on_delta piece by piece as the model writes it."""
        parts = []
        def piece(t):
            if t:
                parts.append(t); on_delta(t)
        if self.provider == 'gemini':
            if not hasattr(self, 'think'):
                self.think = {}
            opts = self.think.get(model, [{'thinkingLevel': 'low'}, {'thinkingBudget': 512}, None])
            for k, tc in enumerate(list(opts)):
                gc = {'temperature': 0, 'responseMimeType': 'application/json'}
                if tc: gc['thinkingConfig'] = tc
                body = {'systemInstruction': {'parts': [{'text': system}]},
                        'contents': [{'role': 'user' if r == 'user' else 'model', 'parts': [{'text': t}]} for r, t in turns],
                        'generationConfig': gc}
                def take(d):
                    for c in d.get('candidates', [])[:1]:
                        for p in (c.get('content') or {}).get('parts', []):
                            if not p.get('thought'):
                                piece(p.get('text', ''))
                try:
                    self._stream_retry(f'{self.base}/models/{model}:streamGenerateContent?alt=sse', body, take)
                    self.think[model] = opts[k:]
                    break
                except AIError as e:
                    if tc and 'HTTP 400' in str(e) and k + 1 < len(opts) and not parts:
                        continue
                    raise
        else:
            body = {'model': model, 'temperature': 0, 'stream': True,
                    'messages': [{'role': 'system', 'content': system}] + [{'role': r, 'content': t} for r, t in turns]}
            self._stream_retry(self.base + '/chat/completions', body,
                               lambda d: piece(((d.get('choices') or [{}])[0].get('delta') or {}).get('content') or ''))
        if not parts:
            raise AIError('the AI service returned no answer')
        return ''.join(parts)

    def chat(self, system, turns, model=None):
        """turns = [(role, text)] with role 'user' or 'assistant'. Returns the reply text."""
        model = model or self.model
        if self.provider == 'gemini':
            # writing one query needs little "thinking"; keeping it low makes answers much faster.
            # Newer models take thinkingLevel, older ones thinkingBudget; whichever the model refuses is dropped.
            if not hasattr(self, 'think'):
                self.think = {}
            opts = self.think.get(model, [{'thinkingLevel': 'low'}, {'thinkingBudget': 512}, None])
            for k, tc in enumerate(list(opts)):
                gc = {'temperature': 0, 'responseMimeType': 'application/json'}
                if tc: gc['thinkingConfig'] = tc
                body = {'systemInstruction': {'parts': [{'text': system}]},
                        'contents': [{'role': 'user' if r == 'user' else 'model', 'parts': [{'text': t}]} for r, t in turns],
                        'generationConfig': gc}
                try:
                    js = self._post_retry(f'{self.base}/models/{model}:generateContent', body)
                    self.think[model] = opts[k:]
                    break
                except AIError as e:
                    if tc and 'HTTP 400' in str(e) and k + 1 < len(opts):
                        continue
                    raise
            try:
                parts = js['candidates'][0]['content']['parts']
                return ''.join(p.get('text', '') for p in parts if not p.get('thought'))
            except (KeyError, IndexError):
                raise AIError('the AI service returned no answer' + (': ' + json.dumps(js.get('promptFeedback'))[:200] if js.get('promptFeedback') else ''))
        body = {'model': model, 'temperature': 0,
                'messages': [{'role': 'system', 'content': system}] + [{'role': r, 'content': t} for r, t in turns]}
        js = self._post_retry(self.base + '/chat/completions', body)
        try:
            return js['choices'][0]['message']['content'] or ''
        except (KeyError, IndexError):
            raise AIError('the AI service returned no answer')


def parse_reply(text):
    t = text.strip()
    a, b = t.find('{'), t.rfind('}')
    if a >= 0 and b > a:
        try:
            j = json.loads(t[a:b + 1])
            if isinstance(j, dict):
                return j
        except json.JSONDecodeError:
            pass
    m = re.search(r'```(?:sql)?\s*(.+?)```', t, re.S | re.I)
    if m:
        return {'sql': m.group(1).strip(), 'title': '', 'assumptions': ''}
    if re.match(r'\s*(with|select)\b', t, re.I):
        return {'sql': t, 'title': '', 'assumptions': ''}
    return {'sql': None, 'message': 'The AI reply could not be read.'}


# --------------------------------------------------------------------------- which model: fast by default, strong when needed
_COMPLEX = [
    (r'\b(percent|percentage|%|share|ratio|rate|coverage|proportion)\b', 'percentage / coverage'),
    (r'\b(compare|comparison|versus|vs\.?|against|difference|change|growth|increase|decrease|trend|month on month|year on year|compared)\b', 'comparison over time or groups'),
    (r'\b(not|never|no|without|missed|missing|didn\'?t|haven\'?t|hasn\'?t|zero)\b', 'negation (projects without ...)'),
    (r'\b(average|avg|mean|median|days to|time to|how long|turnaround|age|ageing|aging)\b', 'average / time to close'),
    (r'\b(both|either|as well as|along with|together with|and also|each of)\b', 'more than one measure'),
    (r'\b(between|from .+ to|since|before|after|during)\b', 'date range'),
    (r'\b(all tenants|morth|nhidcl|non[- ]?o&?m|all projects|other maintenance)\b', 'other tenants / scope'),
    (r'\b(contractor|agency|concessionaire|chainage|nh\s*\d|corridor|side|lhs|rhs)\b', 'less common column'),
]


def hint_text(question, word, cols):
    """One hint for the model. A name that is both an RO and a PIU (e.g. Hyderabad) follows the table-note rule in
    code: unless the question says PIU, the hint names ro_name only. Left to the model, the faster one often
    picked the PIU (3 projects instead of 14 in the checked list)."""
    if 'ro_name' in cols and 'piu_name' in cols:
        q, w = ' ' + question.lower() + ' ', re.escape(word)
        says_piu = re.search(r'\bpiu\s*-?\s*' + w + r'\b|\b' + w + r'\s+piu\b', q)
        says_ro = re.search(r'\b(ro|r\.o|regional office)\s*-?\s*' + w + r'\b|\b' + w + r'\s+(ro|regional office)\b', q)
        if says_piu and not says_ro:
            return f'"{word}" -> piu_name (the question says PIU)'
        if not says_piu:
            return f'"{word}" -> ro_name (it is also a PIU name, but the question does not say PIU: use ro_name, not piu_name)'
    return f'"{word}" -> {", ".join(cols)}'


def route(question, hints, fp):
    """Returns ('fast' | 'strong', reason)."""
    q = ' ' + question.lower() + ' '
    why = [r for pat, r in _COMPLEX if re.search(pat, q)]
    if len(re.findall(r'[a-z0-9]+', q)) > 18:
        why.append('long question')
    # a name found in several columns, and not labelled "RO x" / "x PIU" / "x district" / "state"
    amb = [w for w, cols in hints if len(cols) > 1 and not re.search(r'\b(ro|r\.o|regional office|piu|district|state)\s*-?\s*' + re.escape(w) + r'\b|\b' + re.escape(w) + r'\s+(ro|piu|district|state)\b', q)]
    if amb or len(hints) >= 3:
        why.append('ambiguous or several names')
    # these alone are enough to need the stronger model: they need joins / sub-queries where counts go wrong
    heavy = {'percentage / coverage', 'comparison over time or groups', 'negation (projects without ...)'}
    score = sum(2 if r in heavy else 1 for r in why)
    if score >= 2:
        return 'strong', ', '.join(why)
    return 'fast', ', '.join(why) or 'simple'


# --------------------------------------------------------------------------- data
class Rejected(Exception):
    pass


# --------------------------------------------------------------------------- NH numbers (same rules as the nh_match macro)
def nh_split(v):
    return re.split(r',|&|/| AND ', str(v or '').upper())


def nh_norm(t):
    return re.sub(r'^(NH)?0*', '', re.sub(r'[^A-Z0-9]', '', str(t or '').strip().upper()))


# "NH 44", "NH-44", "nh44", "national highway 44"
NH_MENTION = re.compile(r'\b(?:nh|national\s+highway)\s*[-#.]?\s*(\d{1,4}[a-z]{0,2})\b', re.I)


def _edits(a, b):
    """Edit distance between two short strings (NH numbers)."""
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


# words that show a question is about this data (only then is a place name worth asking about)
_TOPIC = re.compile(r'defect|issue|pothole|crack|complaint|repair|inspect|\bjis?\b|project|contract|\bupcs?\b|\bkms?\b|kilomet|length'
                    r'|\batr\b|stretch|backlog|overdue|past.due|delayed|pending|outstanding|unresolved|critical|rectif|closed|raised|\bopen\b'
                    r'|contractor|agency|concessionaire|corridor|asset|bridge|culvert|pavement|drain|status|coverage|\bdue\b', re.I)

# a follow-up that only makes sense with the question before it ("and in Jaipur?", "how many of them are open?")
FOLLOWUP = re.compile(r"^\s*(?:by\s+)?(?:ro|piu|pio|state|regional office)s?\s*(?:wise)?\s*[?.!]*\s*$"
                      r"|^\s*(and|but|also|what about|how about|then|now|same|only|just|of (them|these|those)|in|for|by|with|out of)\b"
                      r"|\b(them|these|those|same|above|previous|earlier|instead|that one|of it|of that)\b", re.I)
DISTRICT = re.compile(r'\bdistricts?\b|\bdistrict[- ]?wise\b', re.I)
# ordinary words that must never be "corrected" into a place or defect name
_COMMON_WORDS = set('''about above accident accidents across after again against agency all also among answer anything asked
average because before being below between bridge bridges brothers budget budgets chairman change changed check closed collection
compare compared comparison contractor contractors count current daily delete delayed details different doing during each
earlier every fixed former given going happened happening highest highway highways ignore increase increased decrease decreased
inspected inspection inspections kitne latest least list lowest maintenance major maximum minimum month monthly months
national number officer officers others overall overdue pending people percent percentage performing period plaza please
previous problem problems projects quarter rather really recent remaining report reported reports roads rules section shown
since stretch stretches summary table thank thanks there these those today total toward under until weather where which
while within without worst would yesterday weekly between versus status statuses currently performance managed managing
system systems please hello namaste dhanyavad'''.split())

# questions that name other tenants or all projects use the all_* tables (table_note.md)
_WIDE_SCOPE = re.compile(r'\b(all tenants|every tenant|morth|nhidcl|non[- ]?o&?m|all projects|other maintenance)\b', re.I)


# --------------------------------------------------------------------------- dashboard view ("Show me")
# The AI suggests where on the dashboard the answer can be seen. Every name in it is checked against the stored
# names here; only stored spellings go to the page, and anything that does not match is dropped and reported.
VIEW_PAGES = {'overview', 'map', 'monthly', 'regional', 'defects', 'inspections', 'projects'}
VIEW_LISTS = {   # view key -> (table, column) holding the stored names; the page has a filter for each
    'tenant': ('all_projects', 'tenant_name'), 'ro': ('all_projects', 'ro_name'), 'piu': ('all_projects', 'piu_name'),
    'state': ('all_projects', 'state_name'), 'corridor': ('all_projects', 'corridor_name'),
    'agency': ('all_projects', 'agency_name'), 'upc': ('all_projects', 'upc'),
    'type': ('all_defects', 'defect_type'), 'src': ('all_defects', 'source'), 'asset': ('all_defects', 'asset_name'),
}
VIEW_STATUS = {'open', 'over', 'intime', 'closed'}
VIEW_ATR = {'not_submitted': 1, 'pending': 2, 'rejected': 3}
VIEW_SCOPE = {'om', 'oth', 'all'}


def _vkey(s, col):
    """Comparable form of a name: letters and digits only; 'RO-' / 'PIU' prefixes and Ltd / Pvt words ignored."""
    s = str(s or '').lower().strip()
    if col == 'ro_name':
        s = re.sub(r'^(ro|r\.o\.?|regional office)\b[\s\-:]*', '', s)
    elif col == 'piu_name':
        s = re.sub(r'^piu\b[\s\-:]*|[\s\-]*piu$', '', s)
    elif col == 'agency_name':
        s = re.sub(r'\b(m/s|ms|limited|ltd|pvt|private|the|company|co|inc|llp)\b', '', s)
    return re.sub(r'[^a-z0-9]', '', s)


def resolve_view(data, v):
    """Turns the AI's suggested view into one the page can apply safely, or None.
    Returns {'page', 'filters': {key: [stored names]}, 'status', 'atr', 'critical', 'from', 'to', 'scope',
    'all_tenants', 'unmatched': [names that matched nothing]}."""
    if not isinstance(v, dict):
        return None
    page = str(v.get('page') or '').strip().lower()
    if page not in VIEW_PAGES:
        return None
    out, unmatched = {'page': page, 'filters': {}}, []
    for k, (tbl, col) in VIEW_LISTS.items():
        want = v.get(k)
        if want in (None, '', []):
            continue
        for w in (want if isinstance(want, list) else [want])[:10]:
            wk = _vkey(w, col)
            if not wk:
                continue
            names = data.view_names[k]
            hits = [s for nk, s in names if nk == wk]
            if not hits and len(wk) >= 4:
                hits = [s for nk, s in names if wk in nk]
            if hits and len(hits) <= (10 if k == 'agency' else 5):
                out['filters'].setdefault(k, [])
                out['filters'][k] += [h for h in hits if h not in out['filters'][k]]
            else:
                unmatched.append(str(w)[:60] + (' (too many matches)' if hits else ''))
    nh = v.get('nh')
    for n in ((nh if isinstance(nh, list) else [nh]) if nh not in (None, '', []) else [])[:10]:
        t = re.sub(r'^\s*nh[\s\-]*', '', str(n), flags=re.I).strip().upper()
        if t in data.nh_tokens:
            out['filters'].setdefault('nh', []).append(t)
        else:
            unmatched.append('NH ' + str(n)[:20])
    if str(v.get('status') or '').lower() in VIEW_STATUS:
        out['status'] = str(v['status']).lower()
    if str(v.get('atr') or '').lower() in VIEW_ATR:
        out['atr'] = VIEW_ATR[str(v['atr']).lower()]
    if v.get('critical') is True:
        out['critical'] = True
    if v.get('all_tenants') is True:
        out['all_tenants'] = True
    if str(v.get('scope') or '').lower() in VIEW_SCOPE:
        out['scope'] = str(v['scope']).lower()
    for k in ('from', 'to'):
        try:
            out[k] = datetime.date.fromisoformat(str(v.get(k))[:10]).isoformat()
        except ValueError:
            pass
    if unmatched:
        out['unmatched'] = unmatched
    return out


class Data:
    def __init__(self):
        d = CFG['data_dir'].replace('\\', '/')
        for f in ('projects_000.parquet', 'defects_000.parquet', 'inspections_000.parquet'):
            if not os.path.exists(os.path.join(CFG['data_dir'], f)):
                sys.exit(f'Data file not found: {os.path.join(CFG["data_dir"], f)}')
        self.con = duckdb.connect(':memory:')
        rules = open(os.path.join(HERE, 'rules.sql'), encoding='utf-8').read().replace('{DATA}', d.replace("'", "''")) \
            .replace('{APPLY_EXCLUSION}', 'TRUE' if APPLY_EXCLUSION else 'FALSE')
        for st in self.con.extract_statements(rules):
            self.con.execute(st)
        # names typed by people rarely match the stored spelling ("G R infra projects" vs "G R Infraprojects Limited"):
        # name_match compares letters and digits only, ignoring case, spaces and punctuation
        self.con.execute(r"""CREATE MACRO name_norm(x) AS
            regexp_replace(regexp_replace(lower(COALESCE(x, '')), '\b(m/s|ms|limited|ltd|pvt|private|the|company|co|inc|llp)\b', '', 'g'), '[^a-z0-9]', '', 'g')""")
        self.con.execute(r"""CREATE MACRO name_match(a, b) AS
            length(name_norm(b)) >= 4 AND regexp_replace(lower(COALESCE(a, '')), '[^a-z0-9]', '', 'g') LIKE '%' || name_norm(b) || '%'""")
        # NH numbers are stored as typed ("44", "00044", "44, 765D", "19&44"): nh_match finds the exact NH in such a
        # list, so NH 44 never matches 144, 344 or 44A (as LIKE '%44%' did)
        self.con.execute(r"""CREATE MACRO nh_norm(x) AS
            regexp_replace(regexp_replace(upper(trim(COALESCE(x, ''))), '[^A-Z0-9]', '', 'g'), '^(NH)?0*', '')""")
        self.con.execute(r"""CREATE MACRO nh_match(col, n) AS
            list_contains(list_transform(regexp_split_to_array(upper(COALESCE(col, '')), ',|&|/| AND '), lambda t: nh_norm(t)), nh_norm(n))""")
        # from here on the database can read nothing from disk or network, and settings are frozen
        self.con.execute("SET enable_external_access = false")
        self.con.execute("SET lock_configuration = true")
        self.as_of = self.con.execute('SELECT as_of_date FROM snapshot').fetchone()[0]
        self.counts = dict(zip(('projects', 'defects', 'inspections'),
                               self.con.execute('SELECT (SELECT COUNT(DISTINCT upc) FROM projects), (SELECT COUNT(*) FROM defects), (SELECT COUNT(*) FROM inspections)').fetchone()))
        # local name lists, used only on this PC to tell the model WHICH COLUMN a word belongs to
        self.vocab = collections.defaultdict(set)
        skip = {'other', 'others', 'misc', 'highway', 'open', 'closed', 'all', 'na', 'nil', 'none', 'test', 'testing'}
        for tbl, cols in (('all_projects', ('ro_name', 'piu_name', 'state_name')), ('all_defects', ('defect_type', 'asset_name', 'source'))):
            for col in cols:
                for (v,) in self.con.execute(f'SELECT DISTINCT {col} FROM {tbl} WHERE {col} IS NOT NULL').fetchall():
                    w = re.sub(r'^ro-', '', str(v).strip().lower())
                    w = re.sub(r'\s+', ' ', w)
                    if len(w) >= 3 and w not in skip:
                        self.vocab[w].add(col)
        # stored names per dashboard filter, used to check the "view" the AI suggests (stays on this PC)
        self.view_names = {}
        for k, (tbl, col) in VIEW_LISTS.items():
            vals = [str(v) for (v,) in self.con.execute(f'SELECT DISTINCT {col} FROM {tbl} WHERE {col} IS NOT NULL').fetchall() if str(v).strip()]
            self.view_names[k] = [(_vkey(v, col), v) for v in vals]
        self.nh_tokens = {t.strip().upper() for (v,) in self.con.execute('SELECT DISTINCT nh_number FROM all_projects WHERE nh_number IS NOT NULL').fetchall() for t in str(v).split(',') if t.strip()}
        # projects per NH (exact, normalised): in the report scope (NHAI O&M) and in all projects - for "did you mean"
        self.nh_scope, self.nh_any = collections.Counter(), collections.Counter()
        for (v, om) in self.con.execute("SELECT nh_number, is_om_scope AND tenant_name = 'NHAI' FROM all_upc_projects WHERE nh_number IS NOT NULL").fetchall():
            for t in {nh_norm(x) for x in nh_split(v)} - {''}:
                self.nh_any[t] += 1
                if om:
                    self.nh_scope[t] += 1
        # stored defect types with their counts: "pothole" is matched to the exact type, and types that only contain
        # the word ("Pothole or issues on deck") are offered as an extra, never added silently
        self.type_counts = {str(t).strip(): n for t, n in self.con.execute(
            'SELECT trim(defect_type), COUNT(*) FROM defects WHERE defect_type IS NOT NULL GROUP BY 1').fetchall() if str(t).strip()}
        # names a misspelt word may be meant as (RO, PIU, state, defect type), and the words of contractor names
        self.names = {w: c for w, c in self.vocab.items() if c & {'ro_name', 'piu_name', 'state_name', 'defect_type'}}
        self.agency_words = {w for (a,) in self.con.execute('SELECT DISTINCT agency_name FROM all_projects WHERE agency_name IS NOT NULL').fetchall()
                             for w in re.findall(r'[a-z]{4,}', str(a).lower())}

    def hints(self, question):
        q = ' ' + re.sub(r'\s+', ' ', question.lower()) + ' '
        out = []
        if not hasattr(self, 'agencies'):
            self.agencies = {re.sub(r'[^a-z0-9]', '', str(a).lower()) for (a,) in self.con.execute('SELECT DISTINCT agency_name FROM all_projects WHERE agency_name IS NOT NULL').fetchall()}
            self.agencies = {a for a in self.agencies if len(a) >= 8}
        qn = re.sub(r'[^a-z0-9]', '', q)
        if re.search(r'\b(agency|agencies|contractor|concessionaire|company|firm|limited|ltd|pvt|m/s)\b', q) or any(a in qn for a in self.agencies):
            out.append(('contractor name', ['agency_name']))
        for w in sorted(self.vocab, key=len, reverse=True):
            if w in q and re.search(r'(?<![a-z0-9])' + re.escape(w) + r'(?:s|es)?(?![a-z0-9])', q):
                out.append((w, sorted(self.vocab[w])))
                q = q.replace(w, ' ')
        return out

    def check(self, sql):
        sql = (sql or '').strip().rstrip(';').strip()
        if not sql:
            raise Rejected('empty query')
        if len(sql) > 8000:
            raise Rejected('query too long')
        if re.search(r'\b(duckdb_\w+\s*\(|information_schema\.|pg_catalog\.|sqlite_master\b|getenv\s*\(|current_setting\s*\(|read_\w+\s*\(|glob\s*\()', sql, re.I):
            raise Rejected('only the report tables may be used')
        try:
            sts = self.con.extract_statements(sql)
        except Exception as e:
            raise Rejected('not valid SQL: ' + str(e).split('\n')[0][:200])
        if len(sts) != 1:
            raise Rejected('exactly one statement is allowed')
        if sts[0].type != duckdb.StatementType.SELECT:
            raise Rejected('only SELECT is allowed')
        return sql

    def run(self, sql, limit):
        """Runs a checked SELECT with a row limit and a time limit. Returns (columns, rows, truncated)."""
        cur = self.con.cursor()
        timer = threading.Timer(CFG['query_timeout_s'], cur.interrupt)
        timer.start()
        try:
            cur.execute(f'SELECT * FROM (\n{sql}\n) AS _q LIMIT {int(limit) + 1}')
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
        finally:
            timer.cancel(); cur.close()
        trunc = len(rows) > limit
        return cols, [[_cell(v) for v in r] for r in rows[:limit]], trunc


def _cell(v):
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return None if v != v else v
    if isinstance(v, decimal.Decimal):
        return float(v)
    if isinstance(v, (datetime.date, datetime.datetime)):
        return v.isoformat()[:19]
    return str(v)


# --------------------------------------------------------------------------- saved questions
def q_key(question):
    return ' '.join(re.findall(r'[a-z0-9&%]+', str(question).lower()))


_MONTHS = r'jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?'


def time_scope(question):
    """How long a saved answer to this wording stays right: None = always, 'month' = while the data is in
    the same month, 'day' = only for the same data date. (Saved queries have their dates written in.)"""
    q = ' ' + question.lower() + ' '
    if re.search(r'\b(today|yesterday|this week|last week|so far|till date|to date|recent|latest|(last|past|previous)\s+\d+\s+(day|week|month|year)s?)\b', q):
        return 'day'
    if re.search(r'\b(this|last|previous|current|next)\s+(month|year|quarter|fy)\b|\b(mtd|ytd)\b', q):
        return 'month'
    if re.search(r'\b(' + _MONTHS + r')\b', q) and not re.search(r'\b20\d\d\b', q):
        return 'month'
    return None


def rules_version():
    """Changes whenever table_note.md, rules.sql or clarify_note.md is edited."""
    import hashlib
    h = hashlib.sha1()
    for f in ('table_note.md', 'rules.sql', 'clarify_note.md'):
        h.update(open(os.path.join(HERE, f), 'rb').read())
    return h.hexdigest()[:10]


# saved queries written before nh_match: NH 44 also matched 144 / 344 / 44A, so they are asked again
LOOSE_NH = re.compile(r'nh_number\s+(not\s+)?i?like\b', re.I)


class Saved:
    """Questions already answered. A hit skips the AI: the saved query is run again on the current data.
    Answers the AI wrote under an older table note are not reused (asked again), unless someone marked them 👍."""
    def __init__(self):
        self.version = rules_version()
        self.path = os.path.join(HERE, 'saved_questions.json')
        self.lock = threading.Lock()
        self.items = {}
        if os.path.exists(self.path):
            try:
                self.items = json.load(open(self.path, encoding='utf-8'))
            except Exception as e:
                print('  saved_questions.json could not be read (' + str(e)[:80] + '); starting empty.')
        seed = os.path.join(HERE, 'seed_questions.json')
        if os.path.exists(seed):
            for it in json.load(open(seed, encoding='utf-8')):
                k = q_key(it['question'])
                old = self.items.get(k)
                if old is None or (old.get('source') == 'seed' and not old.get('disabled')):
                    self.items[k] = dict(it, source='seed', verified=True, dynamic=True, hits=(old or {}).get('hits', 0))

    def get(self, question, as_of, fp=None):
        """Exact wording first; then the same meaning (fingerprint from the page's question reader).
        Returns (key, item, matched_by_meaning) or None."""
        key = q_key(question)
        it, by_meaning = self.items.get(key), False
        if (not it or it.get('disabled')) and fp:
            for k, v in self.items.items():
                # a saved question with a moving date ("last month") only shares a meaning within the same data month
                if time_scope(v.get('question', '')) and str(v.get('fp_as_of') or v.get('as_of'))[:7] != as_of[:7]:
                    continue
                if v.get('source') == 'ai' and not v.get('verified') and v.get('rules') != self.version:
                    continue
                if v.get('fp') == fp and not v.get('disabled'):
                    key, it, by_meaning = k, v, True
                    if v.get('verified'):
                        break
        if not it or it.get('disabled') or LOOSE_NH.search(it.get('sql') or ''):
            return None
        if it.get('source') == 'ai' and not it.get('verified') and it.get('rules') != self.version:
            return None
        if fp and not by_meaning and (not it.get('fp') or it.get('fp_as_of') != as_of):
            it['fp'], it['fp_as_of'] = fp, as_of
        if not it.get('dynamic'):
            sc = time_scope(it.get('question', question))
            if (sc == 'day' and it.get('as_of') != as_of) or (sc == 'month' and str(it.get('as_of'))[:7] != as_of[:7]):
                return None
        return key, it, by_meaning

    def usable(self, it, as_of):
        """Whether a saved answer may be reused now (the same rules get() applies)."""
        if not it or it.get('disabled') or LOOSE_NH.search(it.get('sql') or ''):
            return False
        if it.get('source') == 'ai' and not it.get('verified') and it.get('rules') != self.version:
            return False
        if not it.get('dynamic'):
            sc = time_scope(it.get('question', ''))
            if (sc == 'day' and it.get('as_of') != as_of) or (sc == 'month' and str(it.get('as_of'))[:7] != as_of[:7]):
                return False
        return True

    def _write(self):
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(self.items, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    def put(self, question, sql, title, assumptions, as_of, fp=None, view=None):
        with self.lock:
            self.items[q_key(question)] = {'question': question, 'fp': fp, 'fp_as_of': as_of, 'sql': sql, 'title': title, 'assumptions': assumptions, 'as_of': as_of,
                                           'view': view if isinstance(view, dict) else None,
                                           'source': 'ai', 'rules': self.version, 'verified': False, 'hits': 0, 'saved_at': datetime.datetime.now().isoformat(timespec='seconds')}
            self._write()

    def touch(self, key, **changes):
        with self.lock:
            it = self.items.get(key)
            if it:
                it.update(changes); self._write()

    def hit(self, key):
        it = self.items.get(key)
        if it:
            it['hits'] = it.get('hits', 0) + 1
            if it['hits'] % 10 == 1:
                with self.lock:
                    self._write()


# --------------------------------------------------------------------------- question patterns
# "open defects in Kamareddy PIU" and "open defects in Nellore PIU" are the same question with another name.
# A saved answer is also kept as a pattern: the names in it (found in the data, as for the hints) become slots,
# in the question and in its SQL. A new question with the same pattern reuses the saved SQL with the new names
# put in - no AI call. Only names from the data's own lists are used (places, defect types, assets, sources);
# contractor names, typed freely, still go to the AI.
PATTERN_COLS = {'ro_name', 'piu_name', 'state_name', 'defect_type', 'asset_name', 'source'}
PATTERN_VIEW = {'ro_name': 'ro', 'piu_name': 'piu', 'state_name': 'state', 'defect_type': 'type', 'asset_name': 'asset', 'source': 'src'}
COL_LABEL = {'ro_name': 'Regional Office', 'piu_name': 'PIU', 'state_name': 'state', 'defect_type': 'defect type', 'asset_name': 'asset', 'source': 'source'}
_ILIKE = re.compile(r"ILIKE\s+'((?:[^']|'')*)'", re.I)


def pattern_of(data, question, sql=None):
    """(pattern key, [(word, column), ...] in question order, SQL with slots or None) - or None when the question
    has no names, or a name that cannot be put in a slot safely."""
    hints = data.hints(question)
    if not hints:
        return None
    key, found = ' ' + q_key(question) + ' ', []
    for w, cols in hints:
        if w == 'contractor name':
            return None
        col = cols[0] if len(cols) == 1 else None
        if len(cols) > 1:      # a name that is both an RO and a PIU: the column the program decided (see hint_text)
            m = re.match(r'"[^"]*" -> (ro_name|piu_name) \(', hint_text(question, w, cols)); col = m.group(1) if m else None
        wk = q_key(w)
        m = re.search(r'(?<![a-z0-9<])' + re.escape(wk) + r'(?:s|es)?(?![a-z0-9>])', key) if wk else None
        if col not in PATTERN_COLS or not m:
            return None
        found.append((m.start(), w, col))
        key = key[:m.start()] + '<' + col + '>' + key[m.end():]
    slots = [(w, c) for _, w, c in sorted(found)]
    tpl = None
    if sql is not None:
        # every place the name appears in the SQL must be inside an ILIKE '...' pattern (as table_note asks for names)
        tpl = sql
        for i, (w, c) in enumerate(slots):
            total = len(re.findall(re.escape(w), tpl, re.I))
            inside = sum(len(re.findall(re.escape(w), m.group(1), re.I)) for m in _ILIKE.finditer(tpl))
            if not total or total != inside:
                return None
            tpl = _ILIKE.sub(lambda m: m.group(0).replace(m.group(1), re.sub(re.escape(w), '\x00%d\x00' % i, m.group(1), flags=re.I)), tpl)
    return ' '.join(key.split()), slots, tpl


class Asker:
    def __init__(self, data, model):
        self.data, self.model = data, model
        self.note = open(os.path.join(HERE, 'table_note.md'), encoding='utf-8').read()
        # how to suggest the dashboard view; kept apart from table_note.md so saved queries stay valid when it changes
        vn = os.path.join(HERE, 'view_note.md')
        if os.path.exists(vn):
            self.note += '\n\n' + open(vn, encoding='utf-8').read()
        # NH numbers and what to do when the data cannot answer as asked (kept apart for the same reason)
        cn = os.path.join(HERE, 'clarify_note.md')
        if os.path.exists(cn):
            self.note += '\n\n' + open(cn, encoding='utf-8').read()
        self.common = set(re.findall(r'[a-z]{3,}', self.note.lower())) | _COMMON_WORDS
        self.results = collections.OrderedDict()      # id -> (sql, title, saved key) for export / feedback
        self.saved = Saved()
        self.sem = threading.Semaphore(4)
        self.hits = collections.defaultdict(collections.deque)

    def _pattern(self, key, it):
        """The pattern of a saved answer (cached; recomputed when its question or SQL changes)."""
        if not hasattr(self, '_pat'):
            self._pat = {}
        c = self._pat.get(key)
        if not c or c[0] != (it.get('question'), it.get('sql')):
            c = ((it.get('question'), it.get('sql')), pattern_of(self.data, it.get('question', ''), it.get('sql') or ''))
            self._pat[key] = c
        return c[1]

    def _display(self, word, col):
        """The stored spelling of a name, for titles and the dashboard view (e.g. nellore -> Nellore)."""
        k = _vkey(word, col)
        return next((s for nk, s in self.data.view_names.get(PATTERN_VIEW[col], []) if nk == k), word.title())

    def from_pattern(self, question, as_of):
        """A saved answer to the same question with other names, rewritten for this one - or None."""
        p = pattern_of(self.data, question)
        if not p:
            return None
        tkey, slots, _ = p
        best = None
        for k, it in list(self.saved.items.items()):
            if not self.saved.usable(it, as_of):
                continue
            sp = self._pattern(k, it)
            if not sp or sp[0] != tkey or sp[2] is None or [c for _, c in sp[1]] != [c for _, c in slots]:
                continue
            if [w for w, _ in sp[1]] == [w for w, _ in slots]:
                continue                                  # same names: that is the exact question, not a pattern
            if best is None or (it.get('verified') and not best[1].get('verified')):
                best = (k, it, sp)
        if not best:
            return None
        k, it, sp = best
        sql = sp[2]
        for i, (w, c) in enumerate(slots):
            sql = sql.replace('\x00%d\x00' % i, w.replace("'", "''"))
        pairs = [{'from': self._display(ow, c), 'to': self._display(nw, c), 'col': c, 'label': COL_LABEL[c], 'old': ow, 'new': nw}
                 for (ow, c), (nw, _) in zip(sp[1], slots)]
        changed = [{k: p[k] for k in ('from', 'to', 'col', 'label')} for p in pairs if _vkey(p['old'], p['col']) != _vkey(p['new'], p['col'])]
        def title_name(p):    # how a name reads in a title: no "RO-" prefix, states not in capitals
            s = re.sub(r'^RO-', '', p['to']); return s.title() if s.isupper() else s
        def swap(text):       # the old name, as it reads in the text ("RO Patna", "potholes"), becomes the new one
            for p in pairs:
                new = title_name(p)
                text = re.sub(r'(?<![A-Za-z0-9])' + re.escape(p['old']) + r'(?=(?:s|es)?(?![A-Za-z0-9]))', lambda m: new.lower() if m.group(0).islower() else new, text, flags=re.I)
            return text
        view = json.loads(json.dumps(it.get('view'))) if isinstance(it.get('view'), dict) else None
        if view:
            for ch in changed:
                vk = PATTERN_VIEW[ch['col']]
                if isinstance(view.get(vk), list):
                    view[vk] = [ch['to'] if _vkey(s, ch['col']) == _vkey(ch['from'], ch['col']) else s for s in view[vk]]
        return {'key': k, 'item': it, 'sql': sql, 'title': swap(it.get('title') or ''), 'assumptions': swap(it.get('assumptions') or ''), 'view': view, 'changed': changed}

    def clarify(self, question):
        """Checks the program makes before any answer, from the data itself (no AI). Returns a "did you mean"
        reply, or None when the question can go ahead:
          - an NH number that is not in the data (or has no project in the report scope): the closest ones that exist
          - a name that is both an RO and a PIU (or a state), when the question does not say which: both, with counts"""
        q = question
        wide = bool(_WIDE_SCOPE.search(q))
        pool = self.data.nh_any if wide else self.data.nh_scope
        plural = lambda k, w: f'{k} {w}' + ('' if k == 1 else 's')
        for m in NH_MENTION.finditer(q):
            typed = m.group(1).upper(); n = nh_norm(typed)
            if not n or pool.get(n):
                continue
            near = sorted(pool, key=lambda c: (_edits(n, c), not (c.startswith(n) or n.startswith(c)), -pool[c]))[:3]
            opts = [{'question': q[:m.start()] + 'NH ' + c + q[m.end():], 'note': plural(pool[c], 'project')} for c in near]
            k = self.data.nh_any.get(n, 0)
            if not wide and k:
                msg = f'NH {typed} has no NHAI O&M project in this data; it is on {plural(k, "project")} of other tenants or outside O&M. Did you mean:'
                opts = opts[:2] + [{'question': q.rstrip(' ?.') + ' in all tenants and all projects?', 'note': plural(k, 'project')}]
            else:
                msg = f'NH {typed} is not in this data. The closest NH numbers that are:'
            return {'ok': False, 'kind': 'clarify', 'by': 'program', 'message': msg, 'options': opts}
        ql = ' ' + q.lower() + ' '
        if not _TOPIC.search(ql):
            return None                                    # not about this data ("weather in Delhi"): the AI says so
        label = {'ro_name': ('a Regional Office', lambda t: 'RO ' + t), 'piu_name': ('a PIU', lambda t: t + ' PIU'), 'state_name': ('a state', lambda t: t + ' state')}
        for w, cols in self.data.hints(q):
            kinds = [c for c in ('ro_name', 'piu_name', 'state_name') if c in cols]
            if len(kinds) < 2:
                continue
            e = re.escape(w)
            if re.search(r'\b(ro|r\.o|regional office|piu|district|state|state of)\s*-?\s*' + e + r'\b|\b' + e + r'\s+(ro|r\.o|piu|district|state|regional office)\b', ql):
                continue                                   # the question says which
            if 'ro_name' in kinds and re.search(r'\bpius?\b', ql):
                continue                                   # "which PIU in Patna ...": PIUs are counted, so Patna is the RO
            T = w.title()
            forms = []
            for c in kinds:
                n = self.data.con.execute(f"SELECT COUNT(DISTINCT upc) FROM {'all_upc_projects' if wide else 'upc_projects'} WHERE {c} ILIKE ?", ['%' + w + '%']).fetchone()[0]
                if n:
                    forms.append((c, n))
            if len(forms) < 2:
                continue
            rx = re.compile(r'(?:\bthe\s+)?(?<![a-z0-9])' + e + r'(?![a-z0-9])', re.I)
            opts = [{'question': rx.sub(label[c][1](T), q, count=1), 'note': plural(n, 'project')} for c, n in forms]
            what = ' and '.join(label[c][0] for c, _ in forms)
            return {'ok': False, 'kind': 'clarify', 'by': 'program', 'message': f'“{T}” is both {what}. Which one do you mean?', 'options': opts}
        return None

    def _options(self, raw, question):
        """The questions the AI offers instead (when the data cannot answer as asked): at most 3, each one a
        plain question that passes the same name checks."""
        out, seen = [], {q_key(question)}
        for o in (raw if isinstance(raw, list) else [])[:5]:
            s = re.sub(r'\s+', ' ', str(o.get('question') if isinstance(o, dict) else o or '')).strip()
            if not (8 <= len(s) <= 200) or q_key(s) in seen or self.clarify(s):
                continue
            seen.add(q_key(s)); out.append({'question': s, 'note': ''})
        return out[:3]

    def allowed(self, ip):
        q, now = self.hits[ip], time.time()
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= CFG['questions_per_minute']:
            return False
        q.append(now); return True

    def followup(self, question, history):
        """The follow-up written out in full with the earlier questions of this chat (one short call to the fast model)."""
        system = ('You rewrite a follow-up question from a chat about NHAI road-maintenance data (defects, joint inspections, '
                  'projects) into ONE complete question that can be understood on its own, using the earlier questions. Keep '
                  'the subject, names, places, periods and conditions of the earlier question unless the follow-up changes them. '
                  '"How many of them are open" after "total defects in RO Jaipur" becomes "How many open defects are there in RO Jaipur?". '
                  'If the follow-up is already complete, return it unchanged. Reply with JSON only: {"question": "<the complete question>"}')
        user = 'Earlier questions, oldest first:\n' + '\n'.join('- ' + h for h in history) + '\nFollow-up: ' + question
        j = parse_reply(self.model.chat(system, [('user', user)], self.model.fast))
        q = re.sub(r'\s+', ' ', str(j.get('question') or '')).strip()
        return q if 5 <= len(q) <= 400 else None

    def typos(self, question):
        """Words that are not in the data but are one slip away from a name that is (hydrabad -> Hyderabad).
        One close name: corrected, and the answer says so. Several: asked back. Returns (question, fixes, reply or None)."""
        import difflib
        names, fixes = self.data.names, []
        singles = [n for n in names if ' ' not in n and len(n) >= 4]
        for m in re.finditer(r'[A-Za-z]{5,}', question):
            w = m.group(0).lower(); forms = {w, re.sub(r's$', '', w), re.sub(r'es$', '', w)}   # potholes -> pothole
            if forms & (set(names) | self.common | self.data.agency_words):
                continue
            sc = sorted(((difflib.SequenceMatcher(None, w, n).ratio(), n) for n in singles if abs(len(n) - len(w)) <= 2), reverse=True)
            if not sc or sc[0][0] < 0.8:
                continue
            close = [n for r, n in sc if r >= sc[0][0] - 0.04][:3]
            rx = re.compile(r'(?<![A-Za-z])' + re.escape(m.group(0)) + r'(?![A-Za-z])')
            if len(close) > 1 or sc[0][0] < 0.86:          # several, or not close enough to correct without asking
                return question, [], {'ok': False, 'kind': 'clarify', 'by': 'program', 'message': f'“{m.group(0)}” is not a name in the data. Did you mean:',
                                      'options': [{'question': rx.sub(n.title(), question, count=1), 'note': ''} for n in close]}
            fixes.append((m.group(0), close[0].title()))
        for typed, n in fixes:
            question = re.sub(r'(?<![A-Za-z])' + re.escape(typed) + r'(?![A-Za-z])', n, question, count=1)
        return question, fixes, None

    def ask(self, question, ip='-', fp=None, emit=None, history=None):
        """A question from the chat. history = the earlier questions of this chat (used only for a follow-up).
        emit(step, **details), when given, is told each real step as it happens (the page shows them live)."""
        say = emit or (lambda step, **kw: None)
        t0 = time.time()
        asked = question = re.sub(r'\s+', ' ', str(question or '')).strip()[:600]
        question = re.sub(r'\bPIO(s?)\b', r'PIU\1', question, flags=re.I)        # a common slip for PIU
        hist = [re.sub(r'\s+', ' ', h).strip()[:300] for h in (history or []) if isinstance(h, str) and h.strip()][-3:]
        extra = {}
        # "okay then by PIU", "so what about Patna": the filler words in front do not change what is asked
        core = re.sub(r'^\s*(?:(?:ok|okay|k|then|so|now|fine|alright|all right|right|yes|yeah|hmm+|please|well|great|cool|thanks|thank you)\b[\s,.!]*)+', '', question, flags=re.I)
        # a follow-up: written out in full with the earlier questions, then answered like any other question
        if question and hist and FOLLOWUP.search(core):
            full = None
            if self.model and self.allowed(ip):
                try:
                    full = self.followup(question, hist)
                except AIError as e:
                    log({'ip': ip, 'question': question, 'note': 'follow-up rewrite failed: ' + self.model.scrub(e)[:200]})
            if not full:
                return {'ok': False, 'kind': 'clarify', 'by': 'program', 'as_of': self.data.as_of.isoformat(), 'ms': int((time.time() - t0) * 1000),
                        'message': 'This looks like a follow-up to your last question, but it could not be linked to it just now. Please ask it in full:',
                        'options': [{'question': hist[-1], 'note': 'your last question'}]}
            if q_key(full) != q_key(question):
                say('followup', read_as=full)
                question, fp = full, None
                extra['read_as'] = full
        # a short follow-up with nothing before it ("and in Jaipur?" as the first question): ask for the whole question
        elif question and not hist and len(core.split()) <= 8 and (re.match(r'^\s*(and|but|also|what about|how about|same|by)\b', core, re.I)
                                                                     or re.search(r'\b(of them|of these|of those|of it|the same)\b', core, re.I)):
            return {'ok': False, 'kind': 'clarify', 'by': 'program', 'as_of': self.data.as_of.isoformat(), 'ms': int((time.time() - t0) * 1000), 'options': [],
                    'message': 'This reads like a follow-up, but there is no earlier question in this chat. Please ask it in full, '
                               'for example “How many open defects are there in RO Jaipur?”'}
        # districts are not in the AI's tables: say so (the page offers the dashboard's own district figures)
        if DISTRICT.search(question):
            say('clarify', by='program')
            return dict(extra, ok=False, kind='clarify', by='program', district=True, as_of=self.data.as_of.isoformat(), ms=int((time.time() - t0) * 1000), options=[],
                        message='Districts are not in the tables the AI uses (the dashboard works districts out from the map location of each defect). '
                                'Ask by RO, PIU or state instead.')
        # a misspelt name: corrected when only one name is close, asked back when several are
        if question and _TOPIC.search(question) and not re.search(r'\b(agency|agencies|contractor|concessionaire|company|limited|ltd|pvt|m/s)\b', question, re.I):
            q2, fixes, back = self.typos(question)
            if back:
                say('clarify', by='program')
                return dict(back, **extra, as_of=self.data.as_of.isoformat(), ms=int((time.time() - t0) * 1000))
            if fixes:
                say('typo', fixes=[{'typed': a, 'name': b} for a, b in fixes])
                question, fp = q2, None
                extra.update(read_as=q2, fixes=[{'typed': a, 'name': b} for a, b in fixes])
        r = self._ask(question, ip, fp, emit)
        r.update(extra)
        if extra.get('read_as'):
            r['asked'] = asked
        return r

    def type_hints(self, hints):
        """For a defect type word: the exact stored type to use, and the types that only contain the word."""
        out, related = [], []
        tc = self.data.type_counts
        for w, cols in hints:
            if 'defect_type' not in cols:
                continue
            exact = [t for t in tc if t.lower() in (w, w + 's', w + 'es') or w in (t.lower() + 's', t.lower() + 'es')]
            rel = sorted((t for t in tc if w in t.lower() and t not in exact), key=lambda t: -tc[t])[:4]
            if not exact:
                continue
            txt = f'"{w}" -> trim(defect_type) = ' + ' OR '.join("'" + t.replace("'", "''") + "'" for t in exact)
            if rel:
                txt += ' (related types, NOT included unless the question asks for them: ' + ', '.join("'" + t + "'" for t in rel) + ')'
                related += rel
            out.append(txt)
        return out, related

    def _ask(self, question, ip='-', fp=None, emit=None):
        """emit(step, **details), when given, is told each real step as it happens (the page shows them live)."""
        say = emit or (lambda step, **kw: None)
        t0 = time.time()
        question = re.sub(r'\s+', ' ', str(question or '')).strip()[:600]
        if not question:
            return {'ok': False, 'kind': 'empty', 'message': 'Type a question first.'}
        as_of = self.data.as_of.isoformat()
        # 1. asked before? run the saved query again on today's data - no AI call, no waiting
        fp = fp if isinstance(fp, str) and 0 < len(fp) < 2000 else None
        got = self.saved.get(question, as_of, fp)
        # 0. a name or NH number that does not fit the data: ask back, with the options the data has. An answer
        #    someone verified (👍) for exactly this question still wins - it was checked, so there is nothing to ask.
        pre = self.clarify(question)
        if pre and not (got and got[1].get('verified')):
            say('clarify', by='program')
            log({'ip': ip, 'question': question, 'ok': False, 'clarify': 'program', 'message': pre['message']})
            return dict(pre, as_of=as_of, ms=int((time.time() - t0) * 1000))
        if got:
            key, it, by_meaning = got
            try:
                say('saved', matched=it.get('question') if by_meaning else None, verified=bool(it.get('verified')), sql=it['sql'])
                sql = self.data.check(it['sql'])
                say('check', ok=True)
                cols, rows, trunc = self.data.run(sql, CFG['rows_shown'])
                say('run', rows=len(rows), truncated=trunc, ms=int((time.time() - t0) * 1000), as_of=as_of)
                self.saved.hit(key)
                rid = self._remember(sql, it.get('title') or question, key)
                ms = int((time.time() - t0) * 1000)
                log({'ip': ip, 'question': question, 'ok': True, 'id': rid, 'saved': True, 'matched': it.get('question') if by_meaning else None, 'rows': len(rows), 'ms': ms})
                return {'ok': True, 'id': rid, 'saved': True, 'matched': it.get('question') if by_meaning else None, 'verified': bool(it.get('verified')), 'title': it.get('title') or '', 'assumptions': it.get('assumptions') or '',
                        'hints': [], 'columns': cols, 'rows': rows, 'truncated': trunc, 'sql': sql, 'ms': ms, 'model': '', 'as_of': as_of,
                        'view': resolve_view(self.data, it.get('view'))}
            except Exception as e:      # saved query no longer runs (rules changed): forget it and ask the AI
                self.saved.touch(key, disabled=True, error=str(e)[:200])
        # 1b. the same question with other names (e.g. another PIU)? reuse that query with these names - no AI call
        try:
            pm = self.from_pattern(question, as_of)
        except Exception as e:
            pm = None; log({'ip': ip, 'question': question, 'note': 'pattern lookup failed: ' + repr(e)[:200]})
        if pm:
            it = pm['item']
            try:
                say('saved', matched=it.get('question'), pattern=True, changed=pm['changed'], verified=bool(it.get('verified')), sql=pm['sql'])
                sql = self.data.check(pm['sql'])
                say('check', ok=True)
                cols, rows, trunc = self.data.run(sql, CFG['rows_shown'])
                say('run', rows=len(rows), truncated=trunc, ms=int((time.time() - t0) * 1000), as_of=as_of)
                self.saved.put(question, sql, pm['title'], pm['assumptions'], as_of, fp, pm['view'])   # next time: an exact hit
                rid = self._remember(sql, pm['title'] or question, q_key(question))
                ms = int((time.time() - t0) * 1000)
                log({'ip': ip, 'question': question, 'ok': True, 'id': rid, 'saved': True, 'pattern': it.get('question'), 'changed': pm['changed'], 'rows': len(rows), 'ms': ms})
                return {'ok': True, 'id': rid, 'saved': True, 'pattern': True, 'matched': it.get('question'), 'changed': pm['changed'], 'verified': False,
                        'title': pm['title'], 'assumptions': pm['assumptions'], 'hints': [], 'columns': cols, 'rows': rows, 'truncated': trunc,
                        'sql': sql, 'ms': ms, 'model': '', 'as_of': as_of, 'view': resolve_view(self.data, pm['view'])}
            except Exception as e:      # the rewritten query did not run: ask the AI instead
                log({'ip': ip, 'question': question, 'note': 'pattern answer failed, asking the AI: ' + str(e)[:200]})
                say('retry', reason='the saved pattern did not fit this question; asking the AI')
        # 2. new question: ask the AI (a "did you mean" it gave for this question since the program started is reused)
        if not hasattr(self, 'asked_back'):
            self.asked_back = {}
        ab = self.asked_back.get(q_key(question))
        if ab and ab['as_of'] == as_of:
            say('clarify', by='ai', saved=True)
            return dict(ab, ms=int((time.time() - t0) * 1000), saved=True)
        if not self.model:
            return {'ok': False, 'kind': 'no_key', 'message': 'No API key was found on this PC, so AI answers are off.'}
        if not self.allowed(ip):
            return {'ok': False, 'kind': 'busy', 'message': 'Too many questions in the last minute. Please wait a little.'}
        hints = self.data.hints(question)
        def used_col(w, c):   # the column the hint tells the model to use, when the program decided it (RO vs PIU)
            t = hint_text(question, w, c); m = re.match(r'"[^"]*" -> (ro_name|piu_name) \(', t)
            return m.group(1) if m else (c[0] if len(c) == 1 else '')
        say('names', hints=[{'word': w, 'cols': c, 'use': used_col(w, c)} for w, c in hints])
        user = f'as_of_date: {self.data.as_of.isoformat()}\nQuestion: {question}'
        if hints:
            user += '\nHints (word -> column(s) where it was found): ' + '; '.join(hint_text(question, w, c) for w, c in hints)
        th, related = self.type_hints(hints)
        if th:
            user += '\nDefect types: ' + '; '.join(th)
        tier, why = route(question, hints, fp)
        rec = {'ip': ip, 'question': question, 'tier': tier, 'why': why}
        m = self.model
        # second try always uses the other model: stronger if the fast one failed, faster if the strong one is slow or busy
        plan = [m.fast, m.strong] if tier == 'fast' else [m.strong, m.fast]
        turns, used, escalated, last = [('user', user)], [], None, None
        with self.sem:
            for attempt, model in enumerate(plan, 1):
                used.append(model)
                say('model', model=model, provider=m.provider, attempt=attempt, tier='strong' if model == m.strong and m.strong != m.fast else 'fast', why=why if attempt == 1 else escalated)
                try:
                    reply = m.chat_stream(self.note, turns, model, lambda t: say('sql', text=t)) if emit else m.chat(self.note, turns, model)
                except AIError as e:
                    msg = m.scrub(e)
                    if attempt == 1:                               # model slow / busy / out of quota: try the other one
                        escalated = model + ' unavailable: ' + msg[:80]; say('retry', reason=escalated); continue
                    rec.update(ok=False, models=used, error='ai: ' + msg); log(rec)
                    return {'ok': False, 'kind': 'ai_error', 'message': 'The AI service did not answer: ' + msg}
                j = parse_reply(reply)
                sql = j.get('sql')
                opts = None if sql else self._options(j.get('options'), question)
                if opts:                                   # the data cannot answer it as asked; the AI offers close questions
                    last = ('clarify', str(j.get('message') or 'This data cannot answer that as asked.')[:300], None)
                    break
                if not sql:
                    last = ('no_answer', j.get('message') or 'This question cannot be answered from the report tables.', None)
                    if attempt == 1 and model != plan[1]:
                        escalated = model + ' gave no query'; turns = [('user', user)]; say('retry', reason=escalated); continue
                    break
                try:
                    sql = self.data.check(sql)
                    say('check', ok=True)
                except Rejected as e:
                    last = ('rejected', f'The query was rejected ({e}). No number is shown.', sql)
                    say('check', ok=False, why=str(e))
                    if attempt == 1:
                        escalated = 'query rejected'; turns = [('user', user)]; say('retry', reason=escalated); continue
                    break
                try:
                    cols, rows, trunc = self.data.run(sql, CFG['rows_shown'])
                    say('run', rows=len(rows), truncated=trunc, ms=int((time.time() - t0) * 1000), as_of=as_of)
                    last = None
                    break
                except Exception as e:
                    err = str(e).split('\n')[0][:300]
                    last = ('sql_error', 'The query could not be run: ' + err, sql)
                    escalated = escalated or 'query failed: ' + err[:80]
                    say('retry', reason='the query failed (' + err[:80] + '); asking for a corrected one')
                    turns = turns + [('assistant', json.dumps({'sql': sql})), ('user', f'That query failed with this error: {err}\nReply with corrected JSON in the same format.')]
            if last:
                kind, msg, bad_sql = last
                rec.update(ok=False, models=used, escalated=escalated, error=kind + ': ' + msg[:200], sql=bad_sql); log(rec)
                out = {'ok': False, 'kind': kind, 'message': msg}
                if bad_sql: out['sql'] = bad_sql
                if kind == 'clarify':
                    say('clarify', by='ai')
                    out.update(by='ai', options=opts, as_of=as_of, model=f'{m.provider} · {used[-1]}')
                    self.asked_back[q_key(question)] = dict(out)
                    out['ms'] = int((time.time() - t0) * 1000)
                return out
        self.saved.put(question, sql, j.get('title') or '', j.get('assumptions') or '', as_of, fp, j.get('view'))
        rid = self._remember(sql, j.get('title') or question, q_key(question))
        ms = int((time.time() - t0) * 1000)
        rec.update(ok=True, id=rid, sql=sql, rows=len(rows), truncated=trunc, ms=ms, models=used, escalated=escalated); log(rec)
        res = {'ok': True, 'id': rid, 'saved': False, 'title': j.get('title') or '', 'assumptions': j.get('assumptions') or '',
                'hints': [f'“{w}” found in {", ".join(c)}' for w, c in hints],
                'columns': cols, 'rows': rows, 'truncated': trunc, 'sql': sql, 'ms': ms,
                'model': f'{m.provider} · {used[-1]}', 'tier': 'strong' if used[-1] == m.strong and m.strong != m.fast else 'fast',
                'why': (escalated and 'second try: ' + escalated) or (why if tier == 'strong' else ''), 'as_of': self.data.as_of.isoformat(),
                'view': resolve_view(self.data, j.get('view'))}
        # related defect types the answer did not count ("Pothole or issues on deck"): offered as a next question
        also = [t for t in related if t.lower() not in sql.lower()]
        if also:
            res['also'] = [{'question': question.rstrip(' ?.') + ', including ' + t + '?', 'note': f'{self.data.type_counts[t]:,} defects of this type in all'} for t in also[:2]]
        return res

    def _remember(self, sql, title, key):
        rid = uuid.uuid4().hex[:12]
        self.results[rid] = (sql, title, key)
        while len(self.results) > 300:
            self.results.popitem(last=False)
        return rid

    def feedback(self, rid, good):
        """Thumbs up marks the saved answer as verified; thumbs down stops it being reused."""
        if rid in self.results:
            key = self.results[rid][2]
            self.saved.touch(key, verified=True) if good else self.saved.touch(key, disabled=True, verified=False)

    def export(self, rid):
        if rid not in self.results:
            return None
        sql, title, _ = self.results[rid]
        cols, rows, _ = self.data.run(sql, CFG['rows_export'])
        buf = io.StringIO(); w = csv.writer(buf); w.writerow(cols); w.writerows(rows)
        return ('﻿' + buf.getvalue()).encode('utf-8')


# --------------------------------------------------------------------------- web server
def make_handler(asker):
    class H(SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=CFG['site_dir'], **k)

        def log_message(self, fmt, *args):
            pass

        def _json(self, obj, code=200):
            b = json.dumps(obj, ensure_ascii=False).encode('utf-8')
            self.send_response(code); self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(b)

        def end_headers(self):
            if self.path.split('?')[0].endswith(('.html', '/', 'config.js', 'app.js', 'app.css')):
                self.send_header('Cache-Control', 'no-cache')
            super().end_headers()

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            if u.path == '/api/health':
                m = asker.model
                return self._json({'ok': True, 'ai': bool(m), 'provider': m.provider if m else None, 'model': (m.fast + (' / ' + m.strong if m.strong != m.fast else '')) if m else None,
                                   'as_of': asker.data.as_of.isoformat(), 'counts': asker.data.counts,
                                   'saved': sum(1 for v in asker.saved.items.values() if not v.get('disabled'))})
            if u.path == '/api/export':
                rid = urllib.parse.parse_qs(u.query).get('id', [''])[0]
                try:
                    b = asker.export(rid)
                except Exception as e:
                    return self._json({'ok': False, 'message': str(e)[:200]}, 500)
                if b is None:
                    return self._json({'ok': False, 'message': 'This result has expired. Ask the question again.'}, 404)
                self.send_response(200); self.send_header('Content-Type', 'text/csv; charset=utf-8')
                self.send_header('Content-Disposition', f'attachment; filename="ask_{rid}.csv"')
                self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b); return
            if u.path.startswith('/api/'):
                return self._json({'ok': False, 'message': 'unknown'}, 404)
            return super().do_GET()

        def do_POST(self):
            u = urllib.parse.urlparse(self.path)
            # JSON only: a web page on another site cannot send this without permission we never give
            if 'application/json' not in (self.headers.get('Content-Type') or ''):
                return self._json({'ok': False, 'message': 'JSON required'}, 415)
            try:
                n = int(self.headers.get('Content-Length') or 0)
                body = json.loads(self.rfile.read(min(n, 20000)).decode('utf-8') or '{}')
            except Exception:
                return self._json({'ok': False, 'message': 'bad request'}, 400)
            ip = self.client_address[0]
            if u.path == '/api/ask':
                try:
                    return self._json(asker.ask(body.get('question'), ip, body.get('fp'), None, body.get('history') if isinstance(body.get('history'), list) else None))
                except Exception as e:
                    log({'ip': ip, 'question': body.get('question'), 'ok': False, 'error': 'crash: ' + repr(e)[:300]})
                    return self._json({'ok': False, 'kind': 'error', 'message': 'Something went wrong in the Ask program.'}, 500)
            if u.path == '/api/ask_stream':
                # the same answer as /api/ask, plus each real step as it happens, one JSON object per line
                self.send_response(200); self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
                self.send_header('Cache-Control', 'no-store'); self.send_header('X-Accel-Buffering', 'no'); self.end_headers()
                def emit(step, **kw):
                    try:
                        self.wfile.write((json.dumps(dict(kw, step=step), ensure_ascii=False, default=str) + '\n').encode('utf-8')); self.wfile.flush()
                    except OSError:
                        pass
                try:
                    res = asker.ask(body.get('question'), ip, body.get('fp'), emit, body.get('history') if isinstance(body.get('history'), list) else None)
                except Exception as e:
                    log({'ip': ip, 'question': body.get('question'), 'ok': False, 'error': 'crash: ' + repr(e)[:300]})
                    res = {'ok': False, 'kind': 'error', 'message': 'Something went wrong in the Ask program.'}
                emit('done', result=res)
                return
            if u.path == '/api/feedback':
                log({'ip': ip, 'feedback': 'good' if body.get('good') else 'bad', 'id': str(body.get('id'))[:20], 'comment': str(body.get('comment') or '')[:500]})
                asker.feedback(str(body.get('id')), bool(body.get('good')))
                return self._json({'ok': True})
            return self._json({'ok': False, 'message': 'unknown'}, 404)
    return H


def build():
    print('Highway Pulse - Ask program')
    print('  Loading data from', CFG['data_dir'], '...')
    t0 = time.time(); data = Data()
    print(f'  Data as of {data.as_of}: {data.counts["projects"]:,} projects, {data.counts["defects"]:,} defects, {data.counts["inspections"]:,} inspections ({time.time() - t0:.1f}s)')
    prov, key = find_key()
    model = None
    if key:
        model = Model(prov, key); model.pick_model()
        print(f'  API key found ({prov}). Models: {model.fast} (default)  ->  {model.strong} (complex questions, second tries)')
    else:
        print('  No API key found in', CFG['key_dir'], '- AI answers are off; the built-in answers still work.')
    asker = Asker(data, model)
    print(f'  Saved questions: {sum(1 for v in asker.saved.items.values() if not v.get("disabled"))} (answered instantly, no AI call)')
    return asker


def main():
    asker = build()
    srv = ThreadingHTTPServer((CFG['host'], CFG['port']), make_handler(asker))
    url = f'http://localhost:{CFG["port"]}/'
    print(f'  Dashboard: {url}   (keep this window open; close it to stop)')
    if CFG['host'] != '127.0.0.1':
        print('  Also reachable from other PCs on the network at  http://<this PC name or IP>:%d/' % CFG['port'])
    if CFG['open_browser']:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')


if __name__ == '__main__':
    main()
