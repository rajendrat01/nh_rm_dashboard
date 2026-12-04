# Highway Pulse — NHAI Road Maintenance Dashboard

A browser dashboard for NHAI road-maintenance data (defects, joint inspections, projects), built from Amazon Redshift exports. It includes an **Ask** chatbot — the **Ask about the data** button at the bottom right of every page — where plain-English questions are answered with read-only SQL written by an AI model, and a **Guide me** walk-through that takes the user to the answer on the dashboard.

The project specification is in `Highway_Pulse_Standalone_Master_System_Prompt - v3.md` (v2 is the earlier version). This README describes what the code in this repository does. **`docs/PROJECT_GUIDE.md`** explains the approach, the data dictionary, the rules, the code, the AI integration, the libraries and the working protocols in detail.

**New to the project? Start with [`docs/GETTING_STARTED.md`](docs/GETTING_STARTED.md)**: which private files to get, what to install, and how to build, run and check everything with Python, step by step.

---

## 1. How it works

```
Amazon Redshift (read-only)
   │  sql/03_unload_commands.sql  (UNLOAD → Parquet, written to S3)
   ▼
data/*.parquet                      projects, defects, inspections (+ alignments, images)
   │                                                     │
   │  build/build_data.py   encode into compact columns  │  ask_service/ask_server.py
   ▼                                                     ▼
build/enc/*.b64 ──► build/build_site.py ──► dashboard/site/     DuckDB in memory + ask_service/rules.sql
                                            index.html, app.js,       │
                                            data/*.bin + data/*.js    │  /api/ask, /api/ask_stream
                                                     │                │
                                                     └──── browser ◄──┘
                                                 (dashboard pages, Ask, Guide me)
```

1. **Export.** Three UNLOAD commands write `projects`, `defects` and `inspections` from Redshift to S3 as Parquet. The report rules that need source tables (O&M eligibility, exclusion list, defect source rule) are written as **columns**, so the dashboard can switch them without re-exporting.
2. **Build.** `build_data.py` reads the Parquet files and writes each dataset as gzip-compressed columns (dictionary-encoded text, dates as days since 2020-01-01, coordinates as 16-bit numbers). `build_site.py` copies the page code, libraries, fonts and the encoded data into `dashboard/site/`.
3. **View.** `dashboard/site/index.html` loads the data and computes every figure in the browser. Opened from disk it reads `data/*.js`; served over http it reads the smaller `data/*.bin`.
4. **Ask.** `ask_service/ask_server.py` serves the same site at `http://localhost:8000` and adds the AI answers. It loads the Parquet files into DuckDB, applies `rules.sql`, and runs the single SELECT the AI model writes.

## 2. Folder structure

```
.
├── README.md                     this file
├── Highway_Pulse_Standalone_Master_System_Prompt - v3.md   project specification (v2 = earlier version)
├── docs/GETTING_STARTED.md       step-by-step setup and running for a new team member
├── docs/PROJECT_GUIDE.md         detailed guide for the team
├── .gitignore                    keeps data, keys, logs and private configuration out of Git
├── config/
│   └── project_config.example.json   template; copy to project_config.json (not committed)
├── sql/
│   ├── 01_project_benchmark.sql      which contracts / projects are in the O&M report and why (audit query)
│   ├── 02_export_dashboard_data.sql  readable SELECTs behind the three exports
│   ├── 03_unload_commands.sql        the UNLOAD commands that write the Parquet files to S3
│   └── render_sql.py                 fills the placeholders from the project configuration → sql/rendered/
├── data/
│   └── README.md                     the expected Parquet files and their columns (files not committed)
├── build/
│   ├── build_data.py                 Parquet → build/enc/*.b64
│   ├── build_site.py                 app + enc → dashboard/site/
│   ├── build_app_js.py               rebuilds only dashboard/site/app.js and app.css (page code changes)
│   ├── app/                          page source: shell.html, app.css and one .js per page
│   ├── assets/                       NHAI logo, road illustration, calendar photographs (page header)
│   └── geo/                          simplified India state / district boundaries and national outline
├── dashboard/
│   └── site/                         the built dashboard (code only; its data/ folder is not committed)
└── ask_service/
    ├── ask_server.py                 web server + Ask API (DuckDB, AI provider calls)
    ├── rules.sql                     report rules applied to the Parquet files at start
    ├── table_note.md                 instructions sent to the AI model with every question
    ├── view_note.md                  instructions for the dashboard view behind "Show me" / "Guide me"
    ├── seed_questions.json           ready-made answers for the suggested questions
    ├── check_ask.py, run_checks.bat  21 test questions compared with reference queries
    ├── test_questions.py, test_questions.txt   batch test: a list of questions → report of what was answered
    ├── start_ask.bat                 starts the Ask program
    └── README.md                     the Ask program in detail
```

Not committed (created locally): `config/project_config.json`, `api/` (AI key), `data/*.parquet`, `build/enc/`, `dashboard/site/data/`, `sql/rendered/`, `libs/`, `ask_service/saved_questions.json`, `ask_service/logs/`, `ask_service/config.json`.

## 3. Tools and libraries

| Part | Tools |
|---|---|
| Source data | Amazon Redshift (database named in the project configuration), UNLOAD to S3 as Parquet |
| Data build | Python 3, pandas, NumPy, PyArrow, shapely (boundaries) |
| Dashboard | HTML / CSS / JavaScript (no framework); MapLibre GL 4.7.1 (maps); deck.gl 9.0.38 (map layers); fonts Source Serif 4 and Inter (@fontsource 5.1.0) |
| Map base layers | Built-in India map from `build/geo` (works offline); online Esri street map, Esri imagery and OpenStreetMap tiles |
| Ask program | Python 3 standard library web server, DuckDB, AI provider REST API: Google Gemini (default), xAI Grok or Groq |

## 4. Report rules — where they are applied

| Rule | Where |
|---|---|
| **O&M project scope.** A contract qualifies when `contract_type = 3` and it passes the tenant / implementation-mode / project-status / work-type conditions in the `eligibility_reason` CASE. A project (UPC) is in scope when any of its contracts qualifies and it is not on the exclusion list; all contracts of that UPC then carry their defects. | `sql/02_export_dashboard_data.sql` (columns `eligibility_reason`, `ucc_rule_in`, `upc_rule_in`, `is_on_exclusion_list`); applied in `build_data.py` and `rules.sql` |
| **Exclusion list** (18 UPCs). Flagged in the export (`is_on_exclusion_list`). **Currently not applied**: `apply_exclusion_list` is `false`, so these projects stay in the O&M scope. Set it to `true` and rebuild to remove them. | `excluded_upcs` in the project configuration → `{{EXCLUDED_UPCS}}` in the SQL; switch `apply_exclusion_list` read by `build_data.py` and `ask_server.py` (`rules.sql`) |
| **Rule versions.** Current rule counts status 'CC Issued'; the older rule also counts 'PCC Issued, CC Pending'. Both are exported (`upc_rule_in`, `upc_rule_in_if_pcc`); the dashboard switches between them under Filters → Report rules. | `sql/02…`, `build_data.py` (`scope`, `scope_pcc`) |
| **Defect source rule.** NHAI / NHIDCL (tenant 1, 3 or none): source must be present. MoRTH (tenant 2): source must not be 'DAMS'. | `source_flag` in `sql/02…`; the dashboard's "Apply source rule" filter; `rules.sql` keeps `source_flag = 1` |
| **Status.** `defect_status = 'close'` → Closed; every other non-archived status → Open. Archived defects are not exported. | `build_data.py`, `rules.sql` |
| **Snapshot date.** The latest of `defects.created_at` and `inspections.close_date` in the export. | `build_data.py` (`asof`), `rules.sql` (`snapshot`) |
| **Past due.** Open and `due_date` before the snapshot date. No due date → not past due. | `build/app/core.js`, `rules.sql` |
| **ATR stage** (open defects). Contractor stage 'ATR Submitted' with AE/IE stage 'Pending Approval' → pending AE/IE verification; 'ATR Submitted' otherwise → rejected by AE/IE; any other contractor stage → not submitted. | `build/app/core.js`, `rules.sql` |
| **Closed date.** `defect_closed_date`; when a closed defect has none, `last_updated_at`. | `core.js`, `rules.sql` |
| **Joint-inspection coverage.** Distinct projects with an inspection closed in the month, on or after the RO launch date ÷ projects in the selection. | `core.js` (`aggregate`), `rules.sql` (`completed_date`) |

## 5. The dashboard

Pages: **Pulse** (headline, KPI cards with 12-month trends, map of open defects, backlog curve, ATR stages, RO pulse, raised vs closed, top defect types) · **Network map** (India / streets / satellite / OSM base maps, state and district boundaries, points / heatmap / 3-D, search by UPC, UCC, defect code or district, photos on hover) · **Month-wise** (open and past-due backlog at each month end, raised vs closed, RO × month heat-map) · **Regional tables** (RO → PIU → project, joint-inspection summary) · **Defect details** (every defect, defect and ATR photos, CSV export) · **Joint inspections** · **Projects** (which projects are in the report, which have not started reporting, and why others are out).

Filters (top bar) cascade: tenant, Regional Office, PIU, state, corridor, national highway, agency, implementation mode, project (UPC), source, defect type, asset, status, ATR stage, critical, raised-date range, source rule, rule version. Project scope (O&M / other maintenance / all) is the switch in the header. Default view: NHAI, O&M projects, source rule on.

`dashboard/site/config.js` holds only non-secret settings: `dataUrl` (where the data files are), `askUrl` (the Ask API) and `version`.

## 6. Ask — AI answers (the chatbot)

The **Ask about the data** button at the bottom right of every page opens a chat panel (`build/app/chat.js`): suggested questions, the conversation (newest at the bottom), and the input box. Show me and Guide me fold the chat away to show the dashboard; the button brings it back with the conversation kept. The chat uses the Ask engine described below.

The full description is in `ask_service/README.md`. In short:

1. **Saved answers first.** Same wording, same meaning (the page reads the question into a fixed form), or the same question with another RO / PIU / state / defect type / asset / source name: the saved query is run again on the current data with the new name put in. No AI call.
2. **New question.** The program sends the AI provider the question, `table_note.md`, `view_note.md`, the snapshot date and hints (which column a word was found in). It never sends data rows, results, photos, contractor lists or keys. The model returns one SQL query, a title and a suggested dashboard view.
3. **Model choice.** Simple questions go to the fast model (Gemini Flash-Lite); questions with percentages, comparisons, negation, several conditions or ambiguous names go to the stronger model (Gemini Flash). If one fails, is slow or busy, the other is tried once.
4. **Safety.** Only a single SELECT is accepted; access to system tables, files and settings is refused; a row limit and a 20-second time limit are added; the in-memory database cannot read files or the network after start.
5. **Live steps.** `/api/ask_stream` shows each step on the page as it happens: names found, model asked, the query as it is written, safety check, run.
6. **Show me / Guide me.** The suggested view is checked against the stored names. **Show me** opens the page with those filters. **Guide me** plays an animated walk: an inspection-drone guide replays the steps, sets the filters through the real Filters panel, opens the page and, on the map, follows the project's road alignment to the defect and shows its photo.

Answers: 👍 marks a saved answer as verified; 👎 stops it being reused.

## 7. Setup and running

**Prerequisites:** Python 3.9+ (`pip install pandas numpy pyarrow shapely duckdb`), Node.js and npm (to fetch the map libraries and fonts), Chrome or Edge.

1. **Configuration.** Copy `config/project_config.example.json` to `config/project_config.json` and fill in the database, workgroup, IAM role name, S3 export folder, photo address, the excluded UPCs and `apply_exclusion_list` (`true` / `false`). Alternatively keep the file elsewhere and set the environment variable `HP_CONFIG` to its path.
2. **SQL.** `cd sql` → `python render_sql.py <YYYY-MM-DD>` → run `sql/rendered/03_unload_commands.sql` in Redshift Query Editor v2.
3. **Data.** Download the Parquet files from S3 into `data/` as described in `data/README.md`.
4. **Libraries** (once): in the repository root, `mkdir libs`, `cd libs`, `npm install maplibre-gl@4.7.1 deck.gl@9.0.38 @fontsource/source-serif-4@5.1.0 @fontsource/inter@5.1.0`.
5. **Build:**
   ```
   cd build
   python build_data.py ../data enc
   python build_site.py enc ../dashboard/site
   ```
6. **Open** `dashboard/site/index.html` (built-in answers in the chat), **or** start the Ask program for AI answers:
   - put an AI provider key in a text file in `api/` (repository root) or in an environment variable (`GEMINI_API_KEY`, `GOOGLE_API_KEY`, `XAI_API_KEY`, `GROK_API_KEY` or `GROQ_API_KEY`);
   - double-click `ask_service/start_ask.bat` (or `python ask_service/ask_server.py`) and use `http://localhost:8000`.
7. **Checks:** `ask_service/run_checks.bat` runs the 21 test questions. The expected values are computed from the data, so the checks work on any snapshot.
8. **Batch test of any questions:** put questions in `ask_service/test_questions.txt` (one per line) and run `python ask_service/test_questions.py` (add `--fresh` to ignore saved answers and test the AI itself). It prints which were answered, how, and the first values, and writes `ask_service/test_reports/report_<date>.csv`. Saved answers and logs are not changed.

Page code only changed (`build/app/*`)? `python build/build_app_js.py` rewrites `dashboard/site/app.js` and `app.css` without rebuilding the data.

## 8. Security

- No keys, passwords or tokens are stored in any committed file. The AI key is read from `api/` or an environment variable and is never written to the page, the log or the screen.
- Internal names (workgroup, S3 path, photo address, exclusion list) live in `config/project_config.json`, which is not committed.
- Redshift is only read (SELECT and UNLOAD); nothing in production is modified.
- The Ask program listens only on the PC (`127.0.0.1`) unless `host` is changed in `ask_service/config.json`.
- Data files are never committed. Note: uploading through the GitHub web page ignores `.gitignore` — use `git` to upload, or make sure the ignored folders are not selected.

## 9. MCP servers that could be used (not part of this repository)

The Ask program calls the AI provider directly and does not need MCP. For people working on the project, these official servers could help:

| MCP server | Use |
|---|---|
| Amazon Redshift MCP (AWS Labs) | Explore source schemas and test SQL with a read-only database user |
| Amazon S3 / CloudWatch MCP (AWS Labs) | Check exports and scheduled jobs, once the data refresh is automated |
| Browser automation (Playwright) | Repeatable tests of the dashboard pages, the chat and Guide me |

## 10. Known limitations

- The export SQL for `alignments` and `images` is not in this repository; the build uses those files when they are present in `data/`.
- The snapshot date is taken from the data, not supplied as a parameter.
- Month-end backlog is computed from current status and dates (raised, due, closed), not from a status history.
- There are no automated tests for the dashboard pages; `ask_service/check_ask.py` tests the Ask answers.
- Map tiles other than the built-in India map, and defect / ATR photos, need internet access.
