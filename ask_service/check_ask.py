"""Checked list: asks the AI each question and compares its answer with a reference query
that was verified against the dashboard. Run after any change to table_note.md:
    python check_ask.py            (or double-click run_checks.bat)
A question passes when every reference number/name appears in the AI's result
(first row for "which / top" questions)."""
import sys, time
import ask_server as A

OCT = "BETWEEN DATE '2026-10-01' AND DATE '2026-10-31'"
SEP = "BETWEEN DATE '2026-09-01' AND DATE '2026-09-30'"
# (question, reference SQL, "any" = values anywhere in the result | "top" = values in the first row)
CHECKS = [
    ("How many joint inspections happened in October 2026?", f"SELECT COUNT(*) FROM inspections WHERE completed_date {OCT}", 'any'),
    ("How many projects did not have a joint inspection in October 2026?", f"SELECT COUNT(DISTINCT upc) FROM projects p WHERE NOT EXISTS (SELECT 1 FROM inspections i WHERE i.upc = p.upc AND i.completed_date {OCT})", 'any'),
    ("Joint inspections in September 2026 for Kamareddy PIU", f"SELECT COUNT(*) FROM inspections WHERE piu_name ILIKE '%kamareddy%' AND completed_date {SEP}", 'any'),
    ('How many projects are there in the agency named "G R infra projects limited"?', "SELECT COUNT(DISTINCT upc) FROM projects WHERE regexp_replace(lower(agency_name), '[^a-z0-9]', '', 'g') LIKE '%grinfraprojects%'", 'any'),
    ("How many joint inspections were done in Nellore PIU in October 2026?", f"SELECT COUNT(*) FROM inspections WHERE piu_name ILIKE '%nellore%' AND completed_date {OCT}", 'any'),
    ("Which PIUs have the lowest joint inspection coverage in October 2026? Show projects, projects inspected and joint inspections", f"SELECT COUNT(*) FROM inspections WHERE piu_name ILIKE '%nellore%' AND completed_date {OCT}", 'nellore'),
    ("How many projects in Kamareddy PIU had no joint inspection in October 2026?", f"SELECT COUNT(DISTINCT upc) FROM projects p WHERE piu_name ILIKE '%kamareddy%' AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.upc = p.upc AND i.completed_date {OCT})", 'any'),
    ("How many open defects are there in RO Hyderabad?", "SELECT COUNT(*) FROM defects WHERE ro_name ILIKE '%hyderabad%' AND status = 'Open'", 'any'),
    ("In RO Hyderabad which PIU has the most outstanding defects?", "SELECT piu_name, COUNT(*) FROM defects WHERE ro_name ILIKE '%hyderabad%' AND status = 'Open' GROUP BY 1 ORDER BY 2 DESC LIMIT 1", 'top'),
    ("Open defects in Hyderabad PIU", "SELECT COUNT(*) FROM defects WHERE piu_name ILIKE '%hyderabad%' AND status = 'Open'", 'count'),   # a count or the list of the 136 defects are both right
    ("Defect types open in Kamareddy PIU", "SELECT defect_type, COUNT(*) FROM defects WHERE piu_name ILIKE '%kamareddy%' AND status = 'Open' GROUP BY 1 ORDER BY 2 DESC LIMIT 1", 'top'),
    ("How many past-due defects are there in RO Patna?", "SELECT COUNT(*) FROM defects WHERE ro_name ILIKE '%patna%' AND is_past_due", 'any'),
    ("How many defects are open and delayed in total?", "SELECT COUNT(*) FROM defects WHERE is_past_due", 'any'),
    ("Which RO has the highest joint inspection coverage in October 2026?", f"SELECT p.ro_name, ROUND(100.0 * COUNT(DISTINCT i.upc) / COUNT(DISTINCT p.upc), 1) FROM projects p LEFT JOIN inspections i ON i.upc = p.upc AND i.completed_date {OCT} GROUP BY 1 ORDER BY 2 DESC LIMIT 1", 'top'),
    ("How many O&M projects have not started reporting defects?", "SELECT COUNT(DISTINCT upc) FROM projects WHERE NOT has_started_reporting_defects", 'any'),
    ("How many defects were closed in October 2026?", f"SELECT COUNT(*) FROM defects WHERE closed_date {OCT}", 'any'),
    ("What are the projects in RO Hyderabad which are not doing joint inspections at all?", "SELECT COUNT(DISTINCT upc) FROM projects p WHERE ro_name ILIKE '%hyderabad%' AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.upc = p.upc AND i.completed_date IS NOT NULL)", 'count'),
    ("How many joint inspections are pending?", "SELECT COUNT(*) FROM inspections WHERE status = 'Pending'", 'any'),
    ("How many critical defects are open?", "SELECT COUNT(*) FROM defects WHERE status = 'Open' AND is_critical", 'any'),
    ("Past due defects by RO, highest first", "SELECT ro_name, COUNT(*) FROM defects WHERE is_past_due GROUP BY 1 ORDER BY 2 DESC LIMIT 1", 'top'),
    ("How many open defects does MoRTH have in O&M projects?", "SELECT COUNT(*) FROM all_defects WHERE tenant_name = 'MoRTH' AND is_om_scope AND status = 'Open'", 'any'),
]


def same(a, b):
    try:
        return abs(float(a) - float(b)) < 0.06
    except (TypeError, ValueError):
        return str(a).strip().lower() == str(b).strip().lower()


def main():
    A.CFG['open_browser'] = False
    asker = A.build()
    if not asker.model:
        sys.exit('No API key found, so the AI cannot be checked.')
    A.CFG['questions_per_minute'] = 1000
    ok = 0
    for n, (q, ref, mode) in enumerate(CHECKS, 1):
        want = list(asker.data.con.execute(ref).fetchone())
        r = asker.ask(q, 'check')
        if not r.get('ok'):
            print(f'{n:2}. FAIL  {q}\n      {r.get("message")}'); continue
        rows = r['rows']
        if mode == 'nellore':      # the Nellore row must show 2 joint inspections, not a doubled count
            row = next((x for x in rows if any(str(v).lower() == 'nellore' for v in x)), None)
            good = row is not None and row.count(want[0]) >= 1 and 4 not in row[1:] if row else False
        elif mode == 'count':
            good = len(rows) == want[0] or any(same(want[0], c) for row in rows[:5] for c in row)
        else:
            pool = rows[:1] if mode == 'top' else rows[:50]
            good = all(any(same(w, c) for row in pool for c in row) for w in want)
        ok += good
        print(f'{n:2}. {"ok  " if good else "FAIL"}  {q}\n      expected {want}  got {rows[:2]}{" ..." if len(rows) > 2 else ""}')
        if not good:
            print('      SQL:', r['sql'])
        time.sleep(0.5)
    print(f'\n{ok} of {len(CHECKS)} passed.' + ('' if ok == len(CHECKS) else '  Fix table_note.md for the failed ones and run again.'))


if __name__ == '__main__':
    main()
