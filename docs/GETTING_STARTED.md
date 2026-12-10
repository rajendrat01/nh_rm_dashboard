# Getting started — from zero to a running Highway Pulse

Follow this page in order. Every command was tested on Windows with the versions listed in step 2. Commands are for **Command Prompt**, run from the repository folder unless a step says otherwise.

What each part does and why is explained in `docs/PROJECT_GUIDE.md`.

---

## 1. What is on GitHub, and what you must get separately

GitHub has the **code and documents only**. These files are private and are handed over by the project lead through a shared folder that only you can open (never by e-mail, chat or GitHub):

| File | Size | Needed for | Put it in |
|---|---|---|---|
| `project_config.json` | ~1 KB | export SQL, photo links, the exclusion-list switch | `config\` |
| AI key — a text file holding your Gemini key | tiny | AI answers in the chat | `api\` (any file name) |
| `projects_000.parquet`, `defects_000.parquet`, `inspections_000.parquet`, `alignments_000.parquet`, `images_000.parquet` | ~163 MB | AI answers, and building the dashboard | `data\` |
| *optional:* the built dashboard data folder | ~71 MB | skipping the build (step 6, option A) | `dashboard\site\data\` |

Notes:
- Prefer **your own AI key** (Google AI Studio → Get API key) so usage and limits are per person. Use a paid key for real NHAI data: on the free tier Google may use prompts to improve its products. Only questions and table descriptions are sent, never data rows.
- Without `project_config.json` the dashboard still works; photo links do not open and the exclusion list stays off.
- All of these are listed in `.gitignore`, so `git` never uploads them.

## 2. Install the tools (once)

| Tool | Version tested | Used for |
|---|---|---|
| Python | 3.12.1 (3.9 or newer) — tick **"Add python.exe to PATH"** when installing | build scripts and the Ask program |
| Python packages | pandas 2.3.1, numpy 2.0.2, pyarrow 21.0.0, shapely 2.0.6, duckdb 2.0.0 | reading Parquet, encoding, boundaries, SQL |
| Node.js with npm | 24.19 / 11.17 | only to download the map libraries for a full build |
| Git | any recent | getting the code, sending changes |
| Chrome or Edge | recent | the dashboard |

Install the Python packages:
```
pip install pandas numpy pyarrow shapely duckdb
```
Check:
```
python -c "import pandas, numpy, pyarrow, shapely, duckdb; print('ok')"
```

## 3. Get the code

```
git clone https://github.com/rajendrat01/nh_rm_dashboard.git
cd nh_rm_dashboard
```

## 4. Put the handover files in place

```
config\project_config.json
api\<your key file>.txt
data\projects_000.parquet   (and the other four)
dashboard\site\data\...      (only if you received the built data)
```
Create the `api` folder yourself (`mkdir api`).

## 5. Look at the folders

```
sql\             export SQL (placeholders) + render_sql.py
data\            the five Parquet files (yours, not in Git)
build\           build_data.py, build_site.py, build_app_js.py, page source in build\app\
dashboard\site\  the dashboard that the browser opens
ask_service\     the Ask program (AI answers)
config\          project configuration (template in Git, yours not)
docs\            this page and the project guide
```

## 6. Build the dashboard

**Option A — you received the built data folder:** nothing to build. Go to step 7.

**Option B — build from the Parquet files** (what everyone does after a new data download):

1. Download the map libraries and fonts, once:
   ```
   mkdir libs
   cd libs
   npm install maplibre-gl@4.7.1 deck.gl@9.0.38 @fontsource/source-serif-4@5.1.0 @fontsource/inter@5.1.0
   cd ..
   ```
2. Encode the data (a few minutes; it places ~8 lakh defects in states and districts):
   ```
   cd build
   python build_data.py ..\data enc
   ```
   It prints whether the exclusion list is applied, then one line per dataset. It also writes
   `data\defect_districts_000.parquet` (the district of each defect, from its map location), which the Ask
   program uses for district questions — run this step once on every PC, even if you received the built data.
3. Build the site:
   ```
   python build_site.py enc ..\dashboard\site
   cd ..
   ```

## 7. Run it

**With AI answers (recommended):**
```
python ask_service\ask_server.py
```
The window shows the data date, the counts and the AI models, then opens `http://localhost:8000` in your browser. Keep the window open; close it (or press Ctrl+C) to stop. The same as double-clicking `ask_service\start_ask.bat`.

**Without the Ask program:** double-click `dashboard\site\index.html`. Every page works; the chat uses its built-in reader only.

## 8. Check it works

1. **Pulse page:** the headline, KPI cards and map show numbers, and the footer gives the snapshot date.
2. **Chat:** click **Ask about the data** at the bottom right; the top line says "AI answers are on". Ask *"How many past-due defects are there in RO Patna?"*; the steps appear live, then the answer, the SQL and the buttons.
3. Click **▶ Guide me**: the filters are set through the Filters panel and the page opens.
4. Run the checks — all must pass:
   ```
   python ask_service\check_ask.py
   ```
   Expected last line: `21 of 21 passed.` (or double-click `ask_service\run_checks.bat`).
5. Test your own questions in bulk: list them in `ask_service\test_questions.txt` (one per line), then
   ```
   python ask_service\test_questions.py --pause=6
   ```
   Each question is printed as `ok` (answered), `none` (answered, no rows), `ask?` (asked back with "did you mean" options, which are listed) or `FAIL` (not answered, with the reason), and a CSV report is written to `ask_service\test_reports\`. Add `--fresh` to test the AI itself, without saved answers. Check the answers, not only the count: a question the data cannot answer (for example "how many bridges are there on NH 44") should be asked back with close questions, not answered as a different question.

## 9. Load a new data snapshot

1. Create the SQL for the date (needs `config\project_config.json`):
   ```
   python sql\render_sql.py 2026-12-01
   ```
2. Open `sql\rendered\03_unload_commands.sql`, run the three UNLOAD commands in Redshift Query Editor v2 (read-only source; Parquet to S3).
3. Download each dataset's folder from S3, then combine its parts into one file (example for defects; repeat for projects and inspections):
   ```
   python -c "import pyarrow.dataset as ds, pyarrow.parquet as pq; pq.write_table(ds.dataset('<downloaded defects folder>', format='parquet').to_table(), 'data/defects_000.parquet')"
   ```
4. Rebuild (step 6, option B, parts 2 and 3) and restart the Ask program (step 7).
5. Run the checks (step 8.4).

`alignments_000.parquet` and `images_000.parquet` change rarely; their export SQL is not yet in the repository, so keep the current files.

## 10. Make a change

| You change | Then |
|---|---|
| Page code in `build\app\` | `python build\build_app_js.py`, refresh the browser with Ctrl+F5. Never edit `dashboard\site\app.js` directly — it is generated. |
| `ask_service\table_note.md`, `view_note.md`, `clarify_note.md`, `rules.sql` or `ask_server.py` | restart the Ask program, run `python ask_service\check_ask.py` — 21 of 21 must pass |
| A report rule | change it in every place listed in `docs/PROJECT_GUIDE.md` section 6, rebuild, run the checks |
| The exclusion list on / off | `apply_exclusion_list` in `config\project_config.json` (`true` / `false`), then rebuild (step 6B) and restart the Ask program |

Send your change:
```
git status
git add .
git commit -m "what changed and why"
git push
```
Read `git status` before committing: no `api\`, `config\project_config.json`, `.parquet` or `dashboard\site\data\` may appear (they are ignored; if one appears, stop and ask).

## 11. Settings of the Ask program (optional)

Create `ask_service\config.json` (not committed), for example:
```json
{ "port": 8000, "host": "127.0.0.1", "provider": "auto", "model_fast": "auto", "model_strong": "auto", "questions_per_minute": 20 }
```
- `port`: change if 8000 is in use.
- `host`: `"0.0.0.0"` lets other PCs on the office network open it — anyone who can reach it uses your key.
- `provider`: `gemini`, `grok` or `groq`; `auto` recognises it from the key.
- `model_fast` / `model_strong`: `auto` picks the newest stable Gemini Flash-Lite / Flash, or write a model name.

## 12. When something goes wrong

| What you see | Cause | Fix |
|---|---|---|
| `The "duckdb" package is missing` | packages not installed for this Python | `pip install duckdb` with the same `python` you run; do not use `python -I` (it hides packages installed with `--user`) |
| `Data file not found: ...data\projects_000.parquet` | Parquet files missing or misnamed | put the five files in `data\` with the exact names |
| "No API key found" / "AI answers are off" | no key file in `api\` and no environment variable | put the key in a text file in `api\`, or set `GEMINI_API_KEY` |
| "The AI service did not answer" | network blocks Google, or the model is busy | try again; on an office network that blocks it, use another network. Saved answers still work. |
| The first question, asked the moment the page opened, gets the built-in reader | the page asked before its check for the Ask program finished | ask again a second later |
| "Another Ask program is already running on port 8000" | a copy is still open (another window, or started twice) | close it, or run `taskkill /F /IM python.exe` in Command Prompt, then start one copy |
| Old answers or messages after an update | a copy started before the update (older versions did not stop a second copy) | the same: end every `python.exe`, start one copy, press Ctrl+F5 |
| District questions answered "not in the data" | `data\defect_districts_000.parquet` missing | run the data build (step 6B part 2), restart the Ask program |
| "Could not load the data … not found" | `dashboard\site\data\` missing | build (step 6B) or copy the built data folder |
| Map is dark / no satellite picture | online map tiles blocked | use the **India** base map (works offline) |
| Photos say "could not be loaded" | no internet, or no `photo_url_prefix` in the configuration | check the configuration and the connection |
| Old numbers after a rebuild | browser cache | Ctrl+F5 |
| `build_site.py` fails on `libs\node_modules\...` | map libraries not downloaded | step 6B part 1 |
| A check in `check_ask.py` fails | the AI wrote a different query | read the printed SQL, fix the rule or example in `table_note.md`, restart, run again |
