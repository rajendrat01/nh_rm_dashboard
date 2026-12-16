# Changes — what was done, when and why

Newest first. Each entry is one commit in this repository (`git log` shows the same list). How the parts work is
explained in `docs/PROJECT_GUIDE.md`; how to install and run in `docs/GETTING_STARTED.md`.

---

## 10 December 2026 — the chat understands questions the way people type them

Tested with about 90 questions written the way users really type them (informal wording, typos, Hindi words,
follow-ups, made-up names, questions the data cannot answer). Each problem found was fixed in a general way, not
for one question only. The 21 standard checks pass.

### Ask program refuses to start twice — `3725808`
- **Problem:** Windows let several copies of the Ask program listen on port 8000 at once, without any error. An
  old copy kept answering with old code, so fixes seemed not to work.
- **Change:** the program checks first and stops with a clear message ("Another Ask program is already running…"),
  and takes the port for itself alone.

### Names match however they are written; an unknown name is never answered as 0 — `b752575`
- "Rangareddy", "Ranga Reddy" and "rangaredy" all find the district **Ranga Reddy** (spaces and punctuation are
  ignored when names are compared).
- A word where a place name goes ("in X", "X district", "PIU X") that is in no list gets *"X is not a name in the
  data"* with the closest names — before, the AI guessed a column and answered **0**.
- Ordinary words are never read as names ("more **than** 50" is not Thane district).

### One name resolver for every kind of name; districts as a real column — `e302f64`
- **New file `ask_service/names.py`.** Every name in a question is looked up in every list at once: Regional
  Offices, PIUs, states, districts, corridors, contractors, defect types and assets. Then:
  - found once → answered; other places that contain the name are mentioned (*"Dwarka" read as the PIU. Also in
    the data: Devbhumi Dwarka (district); Dwarka Expressway (corridor)*);
  - found in several lists → the chat asks which one, with each one's RO or state and its size (*Patna: RO Patna ·
    Patna PIU · Patna district*);
  - "X district" when no district is called X → the names that do exist, from every list;
  - misspelt → one clear match is read as that name ("Read as…"); otherwise the closest names are offered.
  Counts follow the report scope (NHAI, O&M). This replaced three separate checks (RO/PIU, typos, districts).
- **Districts are a real column.** `build/build_data.py` now saves each defect's district (worked out from its map
  location, the same as the dashboard map) to `data/defect_districts_000.parquet`. The Ask program adds
  `district_name` and `district_state` to the defects table, so the AI answers district questions with the map's
  numbers (Nizamabad 93, Devbhumi Dwarka 32).
- The names the program settles are passed to the AI with their exact column and spelling.
- An empty result gets one second look by the other model (a filter written wrong gave "0 rows").
- AI rule: group only by what is asked (a PIU was being split into two rows by state).

### Closest district names; filler words before follow-ups; "grouped by" — `d321303`
- "okay then by PIU", "so by RO": words like *okay, then, so* in front no longer hide a follow-up.
- The page's built-in reader understands "grouped by", "broken down by", "split by".

### Follow-ups after a question the chat asked back on; PIO read as PIU — `87cc337`
- The chat remembers every question it handled, including ones it asked back on, so "by PIU" or just "RO" links to
  the question before it.
- "PIO" is read as PIU.

### Follow-up questions, typo correction, period comparisons, greetings — `a7ee48a`
- **Follow-ups:** "What are the total defects in RO Jaipur?" then "how many of them are open?" is read as *open
  defects in RO Jaipur*; the answer shows "Read as: …". A follow-up typed with nothing before it is asked back.
- **Periods:** one number for one period also shows the previous period and the change (▲ / ▼). "This week" =
  the 7 days ending on the data date. Comparisons ("October vs September") work; the AI is given the exact query
  shape, because it first counted the previous period as 0.
- **Numbers first:** "defects raised in the last 7 days" gives the count, not a 2,000-row list.
- **Defect types match exactly:** potholes = "Pothole", the same as the dashboard (158, not 159); related types
  ("Pothole or issues on deck") are offered as a next question.
- **Every question reaches the Ask program;** the page answers only greetings and thanks itself. Before, the page
  refused "How is RO Patna doing?" or "status of NH 44" because they had no word like "defect".
- **The built-in reader** (used when the AI is not available) says it cannot answer weeks or comparisons instead of
  showing a wrong number.
- **Tester:** `test_questions.py` takes follow-ups (lines starting with `+`) and `--pause=N` to space out AI calls
  (free AI keys allow only a few questions a minute).

## 4 December 2026

### Chat on every page, "did you mean" answers, exact NH matching, question tester — `a8b71c7`
- The Ask page became a chat panel ("Ask about the data") on every page, using the same engine (saved answers,
  patterns, AI, live steps, Show me, Guide me), built so it can later be embedded in another application.
- When the data cannot answer a question as asked ("how many bridges are there on NH 44"), the chat says what is
  missing and offers 2–3 close questions it can answer, as buttons — instead of answering a different question.
- NH numbers match exactly: NH 44 no longer counts NH 144, 344 or 44A (`LIKE '%44%'` overcounted NH 44 by 1,611
  open defects).
- `ask_service/test_questions.py`: test any list of questions in one go; CSV report of what each one gave.

### Getting-started guide — `de6ad44`
- `docs/GETTING_STARTED.md`: from zero to a running dashboard, step by step, for new team members.

## 3 December 2026

### First version in this repository — `10e4d4a`
- The dashboard, the data build, the Ask program (AI answers with checked SQL), Show me / Guide me, the export SQL
  with placeholders, and `docs/PROJECT_GUIDE.md`. Internal names are kept in a private configuration file that is
  not in the repository.
