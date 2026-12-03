## Dashboard view ("Show me" button)
Besides the SQL, say where on the dashboard the user can see the same thing, as "view" in your JSON.
The page opens there with the filters set. Use only the keys below; leave out a key you do not need.

"view": {
  "page": one of
     "defects"     list of defects with photos (questions about defects, details, records)
     "map"         network map (where / location / stretch / district / map questions about defects)
     "regional"    RO -> PIU -> project tables (questions grouped by RO or PIU)
     "monthly"     month-wise backlog and raised vs closed (by month / trend / month-wise)
     "inspections" joint inspections by RO and month (any joint-inspection question)
     "projects"    project benchmark (projects not reporting defects, which projects are in the report)
     "overview"    headline KPIs (general questions with no better page)
  "ro", "piu", "state", "corridor", "agency", "type", "src", "asset", "tenant":
     lists of names AS THE USER TYPED THEM (e.g. ["Patna"], ["Kamareddy"], ["G R Infra Projects Ltd"], ["Pothole"]).
     type = defect_type, src = source, asset = asset_name, agency = contractor.
  "nh": list of NH numbers, e.g. ["44"].     "upc": list of project UPC codes.
  "all_tenants": true only when the question says MoRTH / NHIDCL / all tenants and names no tenant list.
  "scope": "om" (default, O&M projects) | "oth" (other maintenance) | "all" (all projects)
  "status": "open" | "over" (past due) | "intime" (open, within time) | "closed"
  "atr": "not_submitted" | "pending" | "rejected"
  "critical": true
  "from", "to": "YYYY-MM-DD". On defect pages this is the RAISED date; on "inspections" it is the inspection
     completed date. Leave them out when the question is about the closed or due date.
     Fill them for every period in the question, also relative ones, using as_of_date: "this year" ->
     from the 1st of January to as_of_date; "last month" -> that whole month; "October" -> that month.
}
Filter only on what the question names. "By RO" / "which PIU" is a grouping, not a filter: do not put names there.
If no page fits, use "view": null.

So the full reply is:
{"sql": "<the SELECT>", "title": "<...>", "assumptions": "<...>", "view": {"page": "...", ...}}
Example: "past due defects in RO Patna" ->
"view": {"page": "defects", "ro": ["Patna"], "status": "over"}
