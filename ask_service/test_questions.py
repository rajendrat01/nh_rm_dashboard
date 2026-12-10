"""Test a list of questions against the Ask program and report which ones it can answer.

Usage:
  python test_questions.py [questions.txt] [--fresh]

  questions.txt  one question per line; empty lines and lines starting with # are skipped.
                 A line starting with + is a follow-up: it is asked with the questions before it, as in the chat.
                 (default: test_questions.txt next to this file)
  --pause=N      wait N seconds after each question that went to the AI (free AI keys allow only a few
                 questions a minute; without a pause a long list runs into "quota exceeded")
  --fresh        start with an empty question bank, so every question is answered now (by the AI, or by a
                 pattern made during this run) — tests the AI itself. Without it, saved answers are used
                 first, as in normal use.

The real saved_questions.json and logs are never changed: the test uses a temporary copy.
Results: ok (answered), none (answered, no rows), ask? (asked back: "did you mean", with options),
FAIL (not answered). Output: a summary on screen and test_reports/report_<date>_<time>.csv (not committed: it contains data values).
"""
import csv, datetime, os, shutil, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ask_server as A

args = [a for a in sys.argv[1:] if not a.startswith('--')]
FRESH = '--fresh' in sys.argv
PAUSE = float(next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--pause=')), 0) or 0)
qfile = args[0] if args else os.path.join(HERE, 'test_questions.txt')
questions = [l.strip() for l in open(qfile, encoding='utf-8') if l.strip() and not l.strip().startswith('#')]
if not questions:
    sys.exit(f'No questions in {qfile}')

tmp = tempfile.mkdtemp()
A.CFG['open_browser'] = False
A.LOG_DIR = tmp                                            # test log kept apart from the real one
asker = A.build()
saved_copy = os.path.join(tmp, 'saved_questions.json')
if os.path.exists(asker.saved.path) and not FRESH:
    shutil.copy(asker.saved.path, saved_copy)
asker.saved.path = saved_copy                              # answers made during the test are not kept
if FRESH:
    asker.saved.items = {}
A.CFG['questions_per_minute'] = 100000

rows_out, counts = [], {'answered': 0, 'no rows': 0, 'clarified': 0, 'not answered': 0}
print(f'\nTesting {len(questions)} questions' + (' (fresh: empty question bank)' if FRESH else ' (saved answers used first)') + '\n')
conv = []
for n, q in enumerate(questions, 1):
    t0 = time.time()
    follow = q.startswith('+')
    q = q.lstrip('+ ').strip()
    if not follow:
        conv = []
    try:
        r = asker.ask(q, 'test', None, None, conv[-3:] if follow else None)
    except Exception as e:
        r = {'ok': False, 'kind': 'error', 'message': repr(e)[:200]}
    secs = round(time.time() - t0, 1)
    if PAUSE and secs > 0.3:
        time.sleep(PAUSE)
    if r.get('ok'):
        how = 'pattern (' + ', '.join(f"{c['label']}: {c['from']} -> {c['to']}" for c in r.get('changed', [])) + ')' if r.get('pattern') \
            else 'saved answer' if r.get('saved') else 'AI: ' + str(r.get('model', ''))
        result = 'answered' if r.get('rows') else 'no rows'
        first = '; '.join(f'{c}={v}' for c, v in zip(r.get('columns', []), (r.get('rows') or [[]])[0]))[:200]
        view = (r.get('view') or {}).get('page', '')
    elif r.get('kind') == 'clarify':      # asked back: "did you mean ..." with the options shown to the user
        how = 'asked back by ' + ('the AI' if r.get('by') == 'ai' else 'the program (names / NH checked against the data)')
        result, view = 'clarified', ''
        first = (str(r.get('message', '')) + ' Options: ' + ' | '.join(o['question'] for o in r.get('options', [])))[:400]
    else:
        how, result, first, view = r.get('kind', ''), 'not answered', str(r.get('message', ''))[:200], ''
    counts[result] += 1
    if r.get('ok'):
        conv.append(r.get('read_as') or q)
    if r.get('read_as'):
        how = f'read as "{r["read_as"]}" | ' + how
    rows_out.append({'no': n, 'question': ('+ ' if follow else '') + q, 'read_as': r.get('read_as', ''), 'result': result, 'how': how, 'rows': len(r.get('rows') or []),
                     'first_row_or_reason': first, 'dashboard_view': view, 'seconds': secs, 'sql': r.get('sql', '') or ''})
    mark = {'answered': 'ok  ', 'no rows': 'none', 'clarified': 'ask?', 'not answered': 'FAIL'}[result]
    print(f'{n:3}. {mark} {q}\n       {how} | {len(r.get("rows") or [])} rows | {secs}s | {first[:110]}')
    for o in r.get('options', []) if result == 'clarified' else []:
        print(f'         > {o["question"]}' + (f'  ({o["note"]})' if o.get('note') else ''))

out_dir = os.path.join(HERE, 'test_reports'); os.makedirs(out_dir, exist_ok=True)
path = os.path.join(out_dir, 'report_' + datetime.datetime.now().strftime('%Y%m%d_%H%M%S') + '.csv')
with open(path, 'w', newline='', encoding='utf-8-sig') as f:
    w = csv.DictWriter(f, fieldnames=list(rows_out[0])); w.writeheader(); w.writerows(rows_out)
print(f"\n{counts['answered']} answered, {counts['no rows']} answered with no rows, {counts['clarified']} asked back (did you mean), {counts['not answered']} not answered "
      f"(of {len(questions)}).\nReport: {path}")
shutil.rmtree(tmp, ignore_errors=True)
