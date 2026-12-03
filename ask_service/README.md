# Ask program — AI answers on the downloaded files

Answers plain-English questions on the Ask page. The AI model only writes a query; the numbers come from the parquet files in `data\` (repository root).

## Start

Double-click **`start_ask.bat`**. A black window opens, loads the data (about 10 seconds) and opens the dashboard at `http://localhost:8000`. Keep the window open; close it to stop.

- First run installs one Python package (DuckDB). Python 3.9 or newer must be installed.
- Use the page that opens (`http://localhost:8000`), not `index.html` from the folder. Opened from the folder, the Ask page uses the built-in answers only.

## What happens to a question

1. **Asked before?** The program first looks for the same wording (ignoring capitals and punctuation), then for the **same meaning**. The page reads the question into a fixed form: what is counted, status (open / past due / critical / ATR stage), RO / PIU / state / district / NH, grouping, top N, period. Two questions with the same form share the saved answer: "top 10 PIUs with outstanding defects" = "top ten PIUs by pending defects". Any difference in meaning gives a different form ("…which are delayed", "top 5", "in RO Patna", "critical"). If the question has a word the reader does not know (e.g. "bridges"), nothing is reused and the AI is asked. A hit runs the saved query again on the current data and answers at once, with no AI call; the card says which saved question it matched.
   **Same question, another name?** Every saved answer also counts as a pattern: the names in it that the data knows (RO, PIU, state, defect type, asset, source) become slots. "Defect types open in Nellore PIU" matches the saved "Defect types open in Kamareddy PIU": its checked query is run again with Nellore put in — no AI call — and the card says which name changed. A pattern is used only when each name sits inside an `ILIKE '…'` in the saved query; contractor names (typed freely) always go to the AI. The new wording is then saved too.
2. **New question:** the program sends the AI provider the question, the table note (`table_note.md`), the data date, and hints such as `"hyderabad" -> ro_name, piu_name` (your own word and column names only). The provider returns one SQL query.
   - **Which model:** simple questions go to the fast, cheap model (Gemini **Flash-Lite**). Questions with a percentage or coverage, a comparison, a "not / without / never", or two or more of: average, date range, other tenants, a long question, an unlabelled name, go straight to the stronger model (Gemini **Flash**).
   - **Second try:** if the first model's query is rejected, fails or is missing, or the model is slow / busy / out of quota (no reply within 40 seconds, "high demand"), the question goes once to the *other* model: Flash-Lite → Flash, or Flash → Flash-Lite. A "high demand" reply is retried once after 2 seconds first. If both fail, no number is shown.
   - **Speed:** the program asks Gemini for low "thinking" (one query does not need long reasoning), which keeps most answers to a few seconds. Models that do not accept the setting are called without it.
   - **Contractor / agency names:** people type them differently from the stored spelling ("G R infra projects limited" vs "G R Infraprojects Limited"). The model is told to use `name_match(agency_name, '…')`, which compares letters and digits only and ignores Limited / Ltd / Pvt / M/s. Stored contractor names are never sent; the program only tells the model that a contractor name is in the question.
   - The card says which model wrote the query and why the stronger one was used; `logs\ask_log.jsonl` records both.
3. The program accepts the query only if it is a single SELECT. It adds the row limit and a 20-second time limit itself. The database inside the program cannot read any file or the network.
4. The query runs on the files; the page shows the table, the query, and Export CSV. The question and its query are saved for next time.
   **Show me:** the model also suggests where on the dashboard the answer can be seen (`view`: a page plus filters such as RO, PIU, status, ATR stage, dates). The program checks every name against the stored names (same matching as contractor names) and drops anything that does not match; the card lists what was dropped. The button opens that page with those filters set (the map also zooms to them). Older saved answers have no view: the button then uses the page's own question reader, only when it understands every word. The instructions are in `view_note.md`; editing it does not make saved answers be asked again.
5. If the AI cannot be reached, or the tables behind it cannot answer (for example districts), the page uses the built-in answer and says so — **but only when the built-in reader understands every word**. If it does not (a contractor name, an unusual condition), no number is shown and the card lists the words it did not understand, with a button to see the answer without them.

Saved answers: 👍 marks one as verified; 👎 stops it being reused, so the next time the question goes to the AI again. A saved answer to a question with a moving date ("last month", "today", "October" without a year) is reused only while the data is still in the same month (or day); after that the AI is asked again.

Never sent to the provider: data rows, results, photos, contractor lists, any login. The API key is read from `api\` at the repository root (not committed) or an environment variable, and is never written to the page, the log or the screen.

## Files

| File | Purpose |
|---|---|
| `ask_server.py` | The program: dashboard + `/api/ask`, `/api/ask_stream` (the same answer plus each real step as it happens — names found, model asked, the query as the AI writes it, safety check, run — shown live on the Ask page), `/api/export`, `/api/feedback` |
| `rules.sql` | The report rules, applied to the parquet files at start (O&M scope, valid source, past due, ATR stage, counted inspections) |
| `table_note.md` | The one page sent with every question. **Edit this to teach the model** (the "grooming"). Restart after editing. |
| `view_note.md` | Sent with it: how to suggest the dashboard page and filters for the "Show me" button. Restart after editing. |
| `check_ask.py` / `run_checks.bat` | The checked list: 21 questions compared with reference queries verified against the dashboard |
| `seed_questions.json` | Ready-made answers for the suggested questions (verified against the dashboard; dates follow the data) |
| `saved_questions.json` | Created by the program: every question answered so far, with its query. This is the growing question bank. |
| `logs\ask_log.jsonl` | Every question, its query, and the 👍/👎 feedback (stays on this PC) |
| `config.json` (optional) | Settings, see below |

## Tables the model can use

`upc_projects` (one row per project/UPC), `projects` (one row per contract/UCC — a project often has 2+ contracts), `defects`, `inspections` = NHAI + O&M projects (the report's default). The same with `all_` in front = every tenant, for questions that name MoRTH / NHIDCL / non-O&M. `snapshot` = the data date.

When `table_note.md` or `rules.sql` is edited, answers the AI saved under the old version are asked again (not reused), except those marked 👍.

## Settings (`config.json`, optional)

```json
{ "provider": "auto", "model_fast": "auto", "model_strong": "auto", "port": 8000, "host": "127.0.0.1", "questions_per_minute": 20 }
```

- `provider`: `gemini`, `grok` or `groq`; `auto` reads it from the key.
- `model_fast` / `model_strong`: `auto` picks the newest stable Flash-Lite / Flash from your key's model list (shown in the black window at start). Write a model name to fix one, e.g. `"gemini-2.5-flash-lite"`. `"model": "<name>"` uses one model for everything.
- `host`: `"0.0.0.0"` lets other PCs on the office network open `http://<this PC>:8000`. Anyone who can open it can ask questions on this key.

## Before showing it to users

Run **`run_checks.bat`**. Every line should say `ok`. For a `FAIL`, read the SQL it printed, add or correct one line in `table_note.md`, and run again.

## After a new data download

Replace the parquet files in `data\`, rebuild the dashboard (`build_data.py`, `build_site.py`) and restart this program. Both then read the same download.
