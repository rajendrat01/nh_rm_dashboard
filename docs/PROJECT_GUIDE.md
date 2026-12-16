# Highway Pulse — Project Guide for the Team

This guide explains how the project is built, why it is built that way, and how to work on it. Read the main `README.md` first for the folder layout and the run commands; this guide goes deeper.

**Contents**
1. What the project does
2. The approach, step by step
3. How data flows through the system
4. Source tables in Redshift
5. Data dictionary — the five input files
6. Report rules — what they are and where they live
7. The data build (Python)
8. The dashboard (JavaScript)
9. The browser data format
10. Maps — where the map data comes from
11. Ask — AI answers (APIs, models, safety)
12. Libraries and tools
13. Working protocols — rules everyone follows
14. How to start (new team member)
15. Next steps: direct Redshift access, automation

---

## 1. What the project does

Highway Pulse shows the state of NHAI road maintenance: defects raised on O&M projects, how many are open and past their due date, the ATR (Action Taken Report) stage of each open defect, joint inspections, and which projects are in the report. It is a web page that runs in the browser, built from a snapshot of the NHAI DataLake (Amazon Redshift).

On top of the dashboard there is an **Ask** chatbot (the **Ask about the data** button on every page): a user types a question in plain English ("How many past-due defects are there in RO Patna?"), an AI model writes one read-only SQL query, the program runs it on the same data, and the answer is shown with the query. **Show me** and **Guide me** then take the user to the same answer on the dashboard.

All numbers come from the data, never from the AI. The AI only writes the query.

## 2. The approach, step by step

The work was done in this order. Each step builds on the one before.

| Step | What was done | Result in the repository |
|---|---|---|
| 1. Understand the report rules | Checked which projects the existing report includes and why, on live data, read-only | `sql/01_project_benchmark.sql` (one row per contract with an eligibility reason) |
| 2. Export the data | Wrote three SELECTs (projects, defects, inspections) with the rules as **columns**, not filters, and exported them with UNLOAD to S3 as Parquet | `sql/02_export_dashboard_data.sql`, `sql/03_unload_commands.sql` |
| 3. Encode for the browser | Packed the Parquet data into compact compressed columns so 8 lakh+ defects load in a browser | `build/build_data.py` |
| 4. Build the dashboard | Plain JavaScript pages computing every figure in the browser from the detail data; maps with MapLibre and deck.gl | `build/app/*.js`, `build/build_site.py`, `dashboard/site/` |
| 5. Ask with built-in answers | A question reader in the page that understands common question patterns, without AI | `build/app/ask.js` (built-in part) |
| 6. Ask with AI | A local program that loads the same data into DuckDB, applies the same rules, and has an AI model write one SELECT; 21 checked questions | `ask_service/` |
| 7. Show me | The AI also suggests the dashboard page and filters; names are checked against the data | `ask_service/view_note.md`, `resolve_view()` in `ask_server.py`, `ask.js` |
| 8. Guide me | An animated walk: an inspection-drone guide sets the filters through the real Filters panel and flies along the road to the defect | `build/app/guide.js` |
| 9. Live steps | The answer card shows each real step as it happens, including the SQL as the AI writes it | `/api/ask_stream` in `ask_server.py`, `ask.js` |
| 10. Question patterns | The same question with another place name reuses the saved query without the AI | `pattern_of()` / `from_pattern()` in `ask_server.py` |
| 11. Public repository | Internal names moved to a private configuration file; plain documentation | `config/`, `README.md`, this guide |
| 12. Chatbot | The Ask page became a chat panel on every page, using the same engine; a batch tester reports which questions are answered | `build/app/chat.js`, `ask_service/test_questions.py` |
| 13. Did you mean | When a question needs one more detail or the data cannot answer it as asked, the chat asks back with clickable questions taken from the data, instead of answering a different question. NH numbers match exactly (NH 44 is not NH 144). | `clarify()` in `ask_server.py`, `ask_service/clarify_note.md`, `askClarify()` in `ask.js` |
| 14. Conversation | Follow-up questions ("how many of them are open?", "by PIU") are read with the earlier questions of the chat; one-period answers show the previous period and the change; counts come first | `followup()` in `ask_server.py`, `ask.js` |
| 15. Names | Every name in a question is looked up in every list (RO, PIU, state, district, corridor, contractor, defect type, asset), however it is written: answered, asked which one, or the closest names offered — never answered as 0 when the name does not exist. Districts are a real column, from each defect's map location | `ask_service/names.py`, `data/defect_districts_000.parquet` (made by `build_data.py`) |

The full list of changes, with dates, is in `docs/CHANGES.md`.

## 3. How data flows through the system

```
 ┌──────────────────────────┐
 │ Amazon Redshift          │  read only (database named in the project configuration)
 │ (NHAI DataLake)          │
 └────────────┬─────────────┘
              │ 1. UNLOAD (sql/rendered/03_unload_commands.sql, run in Query Editor v2)
              ▼
 ┌──────────────────────────┐
 │ Amazon S3                │  Parquet parts, one folder per dataset and snapshot date
 └────────────┬─────────────┘
              │ 2. download + combine parts → data/<name>_000.parquet
              ▼
 ┌──────────────────────────┐        ┌───────────────────────────────────────┐
 │ data/*.parquet           │───────►│ ask_service/ask_server.py             │
 └────────────┬─────────────┘        │  DuckDB (in memory) + rules.sql       │
              │ 3. build_data.py     │  AI provider writes ONE SELECT        │
              ▼                      │  /api/ask, /api/ask_stream, ...       │
 ┌──────────────────────────┐        └──────────────────┬────────────────────┘
 │ build/enc/*.b64          │                           │
 └────────────┬─────────────┘                           │
              │ 4. build_site.py                        │ serves the same site
              ▼                                         ▼
 ┌──────────────────────────────────────────────────────────────────────────┐
 │ dashboard/site/  index.html · app.js · app.css · lib/ · data/*.bin|*.js  │
 │ browser: decodes data, applies filters, computes all figures, draws maps │
 └──────────────────────────────────────────────────────────────────────────┘
```

Two programs read the same Parquet files and apply the same rules: the **browser** (in JavaScript, for the dashboard pages) and the **Ask program** (in SQL, for questions). The 21 checks in `ask_service/check_ask.py` keep the two in agreement.

## 4. Source tables in Redshift

The export SQL reads these tables (schemas `redshift_sync` and `tenant_nhai`):

| Table | Used for |
|---|---|
| `redshift_sync.ucc_master` | contracts (UCC): UPC, contract type, tenant, status, mode, work types, RO / PIU, state, corridor, agency, length |
| `redshift_sync.ucc_nh_details` | national highway numbers of each contract |
| `redshift_sync.state_code_master` | state names (LGD code) |
| `redshift_sync.ro_launch` | RO launch dates (joint-inspection coverage) |
| `redshift_sync.rm_defect_management` | latest defect stage record: source, critical, contractor / AE stage, location, chainage |
| `tenant_nhai.rm_defect_master` | defects: code, status, raised / closed / due dates, defect type, asset, inspection |
| `tenant_nhai.rm_atr_management` | latest ATR per defect: submission and review dates, status |
| `tenant_nhai.rm_inspection` | joint inspections |
| `tenant_nhai.ml_status_master`, `ml_stage_master`, `ml_side_master` | status, stage and side names |
| `tenant_nhai.ucc_implementation_mode`, `type_of_work` | implementation mode, work type names |
| `tenant_nhai.or_office_master` | RO and PIU names |
| `tenant_nhai.project_corridor_master`, `joint_ventures` | corridor and agency (contractor) names |
| `tenant_nhai.rm_defect_type`, `rm_asset_master` | defect type and asset names |

"Latest" record = highest `created_at` (then highest id) per defect, using `ROW_NUMBER()`.

## 5. Data dictionary — the five input files

The export writes the report rules as columns, so the dashboard can switch them without exporting again.

### 5.1 `projects_000.parquet` — one row per contract (UCC)

| Column | Meaning |
|---|---|
| `ucc_id`, `ucc`, `upc` | contract id, contract code, project code (a project = UPC, it can have several contracts) |
| `project_name`, `contract_type` | name; contract type (3 = O&M) |
| `tenant_id`, `tenant_name` | 1 / empty = NHAI, 2 = MoRTH, 3 = NHIDCL |
| `implementation_mode`, `project_status`, `work_type`, `work_types_id` | mode name, status name, first work type name, all work type ids |
| `ro_name`, `piu_name`, `state_name`, `corridor_name`, `nh_number`, `agency_name` | Regional Office, PIU (first PIU), state (first state), corridor, NH numbers, contractor |
| `contract_length` | contract length (km) |
| `launch_date` | launch date of the contract's RO |
| `is_on_exclusion_list` | 1 if the UPC is on the exclusion list in the configuration |
| `eligibility_reason` | `IN: …` / `OUT: …` — why the contract is in or out of the O&M benchmark |
| `ucc_rule_in`, `ucc_rule_in_if_pcc` | contract qualifies (current rule / older rule that also counts 'PCC Issued, CC Pending') |
| `upc_rule_in`, `upc_rule_in_if_pcc` | any contract of the UPC qualifies (current / older rule) |

### 5.2 `defects_000.parquet` — one row per non-archived defect

| Column | Meaning |
|---|---|
| `defect_id`, `defect_code`, `ucc_id`, `upc`, `tenant_id` | identifiers |
| `defect_status` | lower-case status; `close` = closed |
| `defect_raised_date`, `defect_closed_date`, `due_date`, `created_at`, `last_updated_at` | dates |
| `inspection_id` | the joint inspection that raised it, if any |
| `defect_type_name`, `defect_type_1` | defect type; `defect_type_1` renames DAMS "Other" to "Illegal Median Opening" (used for the Defect type filter) |
| `asset_name`, `source`, `critical`, `defect_segment` | asset, source system, critical flag, segment |
| `dm_date_closed` | closed date in the stage record |
| `latitude`, `longitude`, `start_chainage_km/m`, `end_chainage_km/m` | location |
| `status_name`, `side_name`, `contractor_stage_name`, `ae_stage_name` | latest stage names |
| `atr_id`, `atr_code`, `atr_submission_date`, `atr_review_date`, `atr_status` | latest ATR |
| `source_flag` | 1 = passes the defect source rule |

### 5.3 `inspections_000.parquet` — one row per joint inspection

`inspection_id`, `inspection_code`, `ucc_id`, `upc`, `tenant_id`, `start_date`, `close_date`, `initial_scheduled_date`, `rescheduled_date`, `status_id`, `inspection_status`, `inspection_type_v2` (empty or 'Joint Inspection'), `contractor_has_joined`, `is_active`, `defects_raised` (count of defects with this inspection id).

### 5.4 `alignments_000.parquet` — road alignment points (optional)

`ucc`, `chainage_id` (e.g. `123+450`), `lat`, `lon`. The export SQL for this file is not yet in the repository.

### 5.5 `images_000.parquet` — photo references (optional)

`module_type` (`defect` or `atr`), `module_type_id` (defect id or ATR id), `key_name` (path of the photo), `created_at`. The export SQL for this file is not yet in the repository. Photo links are built as `photo_url_prefix` (configuration) + `key_name`.

## 6. Report rules — what they are and where they live

| Rule | Definition | Applied in |
|---|---|---|
| **O&M contract** | `contract_type = 3`, UPC present, and: MoRTH / NHIDCL → in; NHAI PBMC → status not 'Bid to invited' and work type 'Routine/Regular Maintenance Works'; NHAI other modes → mode not 'TBD', status 'Completed & Under DLP period' / 'Under O&M' / 'CC Issued', work type 'Regular Civil Works' or 'Routine/Regular Maintenance Works' | `eligibility_reason` in `sql/02…` |
| **O&M project** | a UPC with at least one qualifying contract; all contracts of that UPC then carry their defects | `build_data.py` (`scope`), `rules.sql` (`is_om_scope`) |
| **Exclusion list** | the 18 UPCs in `excluded_upcs` are flagged in the export. **Currently not applied** (`apply_exclusion_list: false`): they stay in the O&M scope. Set it to `true` and rebuild to remove them. | export: `is_on_exclusion_list`; switch: `build_data.py`, `rules.sql` via `ask_server.py` |
| **Rule version** | current rule counts 'CC Issued'; older rule also counts 'PCC Issued, CC Pending' | `upc_rule_in` / `upc_rule_in_if_pcc`; dashboard: Filters → Report rules |
| **Source rule** | NHAI / NHIDCL: source must be present; MoRTH: source must not be 'DAMS' | `source_flag` in `sql/02…`; dashboard "Apply source rule" (on by default); `rules.sql` |
| **Status** | `close` → Closed, else Open; archived not exported | `build_data.py`, `rules.sql` |
| **Snapshot date** | latest `defects.created_at` or `inspections.close_date` | `build_data.py` (`asof`), `rules.sql` (`snapshot`) |
| **Past due** | open and due date before the snapshot date; no due date → not past due | `core.js` (`DF.od`), `rules.sql` (`is_past_due`) |
| **ATR stage** | contractor 'ATR Submitted' + AE/IE 'Pending Approval' → pending verification; 'ATR Submitted' + other → rejected; otherwise → not submitted | `core.js` (`DF.bk`), `rules.sql` (`atr_stage`) |
| **Closed date** | `defect_closed_date`, else `last_updated_at` for closed defects | `core.js` (`closeDay`), `rules.sql` |
| **Joint-inspection coverage** | distinct projects with an inspection closed in the month on/after the RO launch date ÷ projects | `core.js` (`aggregate`), `rules.sql` (`completed_date`) |
| **Default view** | tenant NHAI, O&M projects, source rule on | `core.js` (`setDefaultFilters`), `rules.sql` views |

**If a rule changes, change it in every place in its row**, then run `ask_service/run_checks.bat`.

## 7. The data build (Python)

| Script | What it does |
|---|---|
| `sql/render_sql.py` | Fills `{{…}}` placeholders in the SQL from the configuration (excluded UPCs, S3 folder, snapshot date, workgroup, role) → `sql/rendered/` |
| `build/build_data.py` | Reads the Parquet files with pandas; sorts; dictionary-encodes text; converts dates to day numbers; quantises coordinates; thins alignments; places every defect in a state and district with shapely (LGD-coded boundaries in `build/geo`; invalid outlines repaired first); writes `build/enc/*.b64` |
| `build/build_site.py` | Copies the page code (joined into `app.js`), CSS with fonts, MapLibre / deck.gl, logo and photos, and the encoded data (`.bin` + `.js`) into `dashboard/site/`; writes `config.js` and `manifest.json` |
| `build/build_app_js.py` | Rewrites only `app.js` and `app.css` (after page-code changes; no data rebuild) |
| `ask_service/ask_server.py` | The Ask program (section 11) |
| `ask_service/check_ask.py` | 21 questions; each answer compared with a reference query |
| `ask_service/test_questions.py` | batch test: any list of questions → which were answered, how, first values, SQL (CSV report) |

## 8. The dashboard (JavaScript)

No framework: one page (`index.html`), one script (`app.js`, joined from the files below in this order), one stylesheet.

| File | Role |
|---|---|
| `core.js` | loads and decodes the data files; the filter state `F`; `computeMasks()` (which projects / defects / inspections pass the filters); `aggregate()` (all totals, ATR stages, RO figures, trends, coverage); formatting helpers |
| `ui.js` | page switching (`showPage`), `refresh()`, the filter bar and the Filters panel (cascading lists), the defect detail drawer |
| `pulse.js` | the Pulse page (headline, KPI cards, map of open defects, charts), header buttons, alerts |
| `map.js` | the Network map: base maps, boundaries, defect points / heatmap / 3-D, alignments, search, zoom (`MAPAPI`) |
| `monthly.js` | Month-wise: month-end open and past-due backlog, raised vs closed, RO × month |
| `regional.js` | Regional tables: RO → PIU → project, joint-inspection summary |
| `defects.js` | Defect details table, photos, CSV export |
| `inspections.js` | Joint inspections page |
| `ask.js` | Ask engine: built-in question reader; calls to the Ask program (live steps); answer cards; Show me |
| `guide.js` | Guide me: the drone guide, spotlight, operating the real Filters panel, road fly-along, photos, voice |
| `chat.js` | the chat around the Ask engine: launcher button on every page, panel, conversation order and scrolling, folding away for Show me / Guide me |
| `projects.js` | Projects page; at the end, the start-up sequence (`boot`) that loads data and draws the first page |

How a figure is produced: the user changes a filter → `refresh()` → `computeMasks()` marks every project and defect that passes → `aggregate()` adds them up → the visible page redraws. Everything happens in the browser, so the dashboard needs no server.

`dashboard/site/config.js`: `dataUrl` (where the data files are), `askUrl` (Ask API, default `api`), `version` (cache stamp). No secrets.

## 9. The browser data format

Written by `build_data.py`, read by `core.js`. Keep both in step.

| Resource | Content |
|---|---|
| `meta` | JSON: `asof` (snapshot), `epoch` ('2020-01-01'), `projects` (all contract columns; text as dictionary codes), `inspections`, `dicts` (dictionaries of defect text columns), the column layout of `defects` / `align` / `images`, `img_prefix` (photo address), `exclusion_applied` |
| `defects` | column block: `id` (delta-encoded), `code`, `p` (contract index), `st` (0 open / 1 closed), `rd` / `cd` / `dd` / `ud` (raised / closed / due / updated day), `ty`, `t1`, `as`, `so`, `cs`, `ae`, `sn`, `sd`, `ast` (dictionary codes), `cr` (critical), `la` / `lo` (16-bit coordinates), `sc` / `ec` (chainage in metres), `sf` (source flag), `ins` (inspection id), `hasatr`, `ats` / `atv` (ATR submitted / reviewed day) |
| `align` | `xy` (lon/lat pairs), `off` (where each line starts), `own` (contract index) |
| `images` | `d` (defect photo key), `a` (ATR photo key), one per defect |
| `reg` | `s` (state), `d` (district) of each defect |
| `geo` | JSON: simplified state and district boundaries, national outline, label points |

Each resource is gzip-compressed: `.bin` for http, `.js` (base64) for opening from disk. A column block stores each column as a typed array or newline-separated text at an 8-byte-aligned offset listed in `meta`. Dates are days since 2020-01-01 (65535 = none). Coordinates are 16-bit numbers across India's bounds (about 50 m precision).

## 10. Maps — where the map data comes from

| Map data | Source |
|---|---|
| State and district boundaries, India outline | `build/geo/` — simplified shapes with LGD codes from the open datta07/INDIAN-SHAPEFILES set; embedded in the data, so the "India" base map works offline |
| Defect points | defect latitude / longitude (outside India's bounding box = no point) |
| Road lines | `alignments_000.parquet` — about every fifth point, new line where points are more than ~8 km apart |
| City labels | a list of major cities in `map.js` |
| Online base maps (need internet) | Esri World Street Map, Esri World Imagery (satellite), OpenStreetMap tiles |
| Photos (need internet) | NHAI DataLake, address from `photo_url_prefix` |

## 11. Ask — AI answers (APIs, models, safety)

**Program:** `ask_service/ask_server.py`, Python standard-library web server on `http://localhost:8000` (this PC only by default).

**Its web addresses (API):**

| Address | Purpose |
|---|---|
| `GET /api/health` | is AI on, model names, snapshot date, counts |
| `POST /api/ask` | answer a question (JSON reply) — used by the checks |
| `POST /api/ask_stream` | the same answer plus each step as it happens (one JSON line per step) — used by the page |
| `GET /api/export?id=…` | CSV of an answer |
| `POST /api/feedback` | 👍 / 👎 |

**What happens to a question:**
0. **Follow-up?** "how many of them are open?", "by PIU", "and in RO Bhopal?" — written out in full with the chat's earlier questions (one short call to the fast model), then handled like any question. The answer shows "Read as: …".
0b. **Which names, exactly?** Checked by the program against the data, no AI (`names.py`). Every name is looked up in every list, ignoring spaces and small spelling slips. One match → go ahead, and the AI is told its exact column and spelling. The same name in several lists and the question does not say which (Patna: RO, PIU, district) → asked which, with each one's RO or state and size. A name where a place goes that is in no list → "not a name in the data" with the closest names. An NH number with no project → the closest NH numbers. A saved answer someone marked 👍 for exactly this question still wins.
1. **Saved answer?** Same wording; same meaning (the page's reader turns the question into a fixed form); or the same pattern with another RO / PIU / state / defect type / asset / source name → the saved query runs again (with the new name). No AI call.
2. **New question → AI provider.** Sent: the question, `table_note.md` (tables, columns, rules, examples), `view_note.md` (how to suggest the dashboard view), `clarify_note.md` (exact NH matching; what the data does not hold, and to offer 2–3 close questions instead of answering a different one), the snapshot date, hints (which column a word was found in). **Never sent:** data rows, results, photos, contractor lists, keys.
3. **Model.** Simple questions → fast model (Gemini Flash-Lite); percentages, comparisons, negation, several conditions or ambiguous names → stronger model (Gemini Flash). If the first fails, is slow (40 s) or busy, the other is tried once.
4. **Check.** One statement, SELECT only, no system tables / file readers / settings; row limit and 20 s time limit added. The DuckDB database cannot read files or the network after start. A query that finds no rows gets one second look by the other model.
5. **Run** on the in-memory tables created by `rules.sql`: `projects`, `defects`, `inspections`, `upc_projects` (NHAI O&M default) and `all_…` versions (every tenant), `snapshot`. `defects` also has `district_name` / `district_state` when `data/defect_districts_000.parquet` is there.
6. **Show** the table, the query, CSV export, Show me / Guide me; save the answer for next time. A "did you mean" reply shows the options as buttons; clicking one asks that question.

Editing `table_note.md`, `clarify_note.md` or `rules.sql` makes every unverified saved answer go back to the AI once (answers marked 👍 are kept). Saved queries that matched NH numbers with `LIKE` are not reused (they counted NH 144 as NH 44).

**AI provider APIs** (REST, key from `api/` or environment variable; the provider is recognised from the key):

| Provider | Address | Used |
|---|---|---|
| Google Gemini (default) | `https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` and `:streamGenerateContent?alt=sse` | yes |
| xAI Grok | `https://api.x.ai/v1/chat/completions` | supported |
| Groq | `https://api.groq.com/openai/v1/chat/completions` | supported |

Models are picked automatically from the key's model list (newest stable Flash-Lite and Flash), or fixed in `ask_service/config.json`.

**Teaching the AI:** edit `table_note.md` (rules and examples), `view_note.md` or `clarify_note.md`, restart, run `run_checks.bat`. Every line must say `ok`.

## 12. Libraries and tools

| Area | Library / tool | Version | Why |
|---|---|---|---|
| Source | Amazon Redshift, S3, Query Editor v2 | — | data and export |
| Build | Python | 3.9+ | scripts |
| Build | pandas, NumPy, PyArrow | — | read Parquet, encode columns |
| Build | shapely | 2.x | place defects in states / districts |
| Ask | DuckDB | — | in-memory SQL on the Parquet files |
| Ask | Python standard library (`http.server`, `urllib`, `json`, `threading`) | — | web server, API calls |
| Page | MapLibre GL | 4.7.1 | map rendering |
| Page | deck.gl | 9.0.38 | defect points, heatmap, 3-D, road lines on the map |
| Page | Source Serif 4, Inter (@fontsource) | 5.1.0 | fonts, bundled (no font download at run time) |
| Page | browser APIs: `DecompressionStream`, `fetch` streams, `localStorage`, `speechSynthesis` | — | unzip data, live steps, preferences, guide voice |
| Libraries download | Node.js / npm | — | fetch MapLibre, deck.gl and fonts into `libs/` for `build_site.py` |

## 13. Working protocols — rules everyone follows

**Data and source systems**
1. Redshift is read-only: SELECT and UNLOAD only. Never INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE.
2. Never overwrite an accepted snapshot in S3; each export goes to a new date folder.
3. Data files never go into Git (`data/`, `dashboard/site/data/`, `build/enc/`).

**Secrets and internal names**
4. AI keys live only in `api/` or environment variables; never in code, chat, screenshots or Git.
5. Internal names (workgroup, IAM role, S3 path, photo address, exclusion list) live only in `config/project_config.json` (not committed). Commit placeholders, never real values.
6. Upload with `git`; the GitHub web upload ignores `.gitignore`.

**Rules and numbers**
7. Every number comes from a query on the data. The AI writes queries; it never supplies numbers.
8. A rule lives in more than one place (section 6). Change all of them together, then run the checks.
9. Do not add a fallback that hides a missing value (no fake IDs, no zero for unknown, no guessed coordinates).

**Code**
10. Edit page code in `build/app/`, never in `dashboard/site/app.js` (it is generated). Then `python build/build_app_js.py`.
11. After changing `table_note.md`, `view_note.md`, `clarify_note.md`, `rules.sql`, `names.py` or `ask_server.py`, run `ask_service/run_checks.bat` — all 21 must pass. Test real questions with `test_questions.py --pause=6`.
12. Test every change, then commit it with a clear message; one change per commit.

**AI provider**
13. Use a paid tier (or an approved provider) before real users: on free tiers the provider may use prompts to improve its products. Only questions and table descriptions are sent, never data rows.

## 14. How to start (new team member)

The full step-by-step version, with the files to hand over, tested versions and troubleshooting, is `docs/GETTING_STARTED.md`. In short:

1. Clone the repository.
2. Get from the project lead: `project_config.json`, an AI key, and the latest Parquet files (or Redshift access).
3. Put `project_config.json` in `config/`, the key file in `api/`, the Parquet files in `data/`.
4. `pip install pandas numpy pyarrow shapely duckdb`
5. Libraries once: `mkdir libs && cd libs && npm install maplibre-gl@4.7.1 deck.gl@9.0.38 @fontsource/source-serif-4@5.1.0 @fontsource/inter@5.1.0`
6. `cd build` → `python build_data.py ../data enc` → `python build_site.py enc ../dashboard/site`
7. Double-click `ask_service/start_ask.bat`, open `http://localhost:8000`.
8. Double-click `ask_service/run_checks.bat` — expect `21 of 21 passed`.
9. Read sections 6 (rules) and 13 (protocols) before changing anything.

## 15. Next steps: direct Redshift access, automation

Today steps 1 and 2 of the data flow are manual (run UNLOAD in Query Editor, download from S3). With command-line access to Redshift (AWS CLI with a read-only role and the Redshift Data API):

1. **Automated export:** `aws redshift-data execute-statement` runs the rendered UNLOAD commands; `aws s3 cp` / `sync` downloads the result; a small script combines the parts; `build_data.py` and `build_site.py` run; the Ask program restarts. Scheduled daily, this removes all manual steps.
2. **Alignments and images:** add their export SQL to `sql/` so the whole snapshot is reproducible.
3. **Live questions (optional):** the Ask program could query Redshift directly through read-only views that contain the rules of section 6. The dashboard should stay on snapshots (fast, no load on Redshift).
4. **Useful MCP servers for people building the project** (not used by the program itself): Amazon Redshift MCP (AWS Labs) with a read-only user to explore schemas and test SQL; Amazon S3 / CloudWatch MCP to check scheduled exports; browser automation (Playwright) for repeatable dashboard tests.
5. **Daily briefing:** fixed SQL checks find the top problems after each refresh (defects about to breach, rising backlog, stuck ATRs), the AI writes the explanation, and the dashboard shows them on opening.
