# data/ — the input files (not in the repository)

The build and the Ask program read five Parquet files from this folder. The files are not committed (see `.gitignore`); each person puts their own copy here.

| File | Grain | Columns | Produced by |
|---|---|---|---|
| `projects_000.parquet` | one row per contract (UCC) | ucc_id, ucc, upc, project_name, contract_type, tenant_id, tenant_name, implementation_mode, project_status, work_type, work_types_id, ro_name, piu_name, state_name, corridor_name, nh_number, agency_name, contract_length, launch_date, is_on_exclusion_list, eligibility_reason, ucc_rule_in, ucc_rule_in_if_pcc, upc_rule_in, upc_rule_in_if_pcc | `sql/03_unload_commands.sql`, UNLOAD 1 |
| `defects_000.parquet` | one row per non-archived defect | defect_id, defect_code, ucc_id, upc, tenant_id, defect_status, defect_raised_date, defect_closed_date, due_date, created_at, last_updated_at, inspection_id, defect_type_name, defect_type_1, asset_name, source, critical, defect_segment, dm_date_closed, latitude, longitude, start_chainage_km, start_chainage_m, end_chainage_km, end_chainage_m, status_name, side_name, contractor_stage_name, ae_stage_name, atr_id, atr_code, atr_submission_date, atr_review_date, atr_status, source_flag | `sql/03_unload_commands.sql`, UNLOAD 2 |
| `inspections_000.parquet` | one row per joint inspection | inspection_id, inspection_code, ucc_id, upc, tenant_id, start_date, close_date, initial_scheduled_date, rescheduled_date, status_id, inspection_status, inspection_type_v2, contractor_has_joined, is_active, defects_raised | `sql/03_unload_commands.sql`, UNLOAD 3 |
| `alignments_000.parquet` (optional) | one row per road alignment point | ucc, chainage_id, lat, lon | export SQL not included in this repository |
| `images_000.parquet` (optional) | one row per photo | module_type (`defect` / `atr`), module_type_id, key_name, created_at | export SQL not included in this repository |

The build reads exactly these file names. UNLOAD writes each dataset as several Parquet parts (the defects export of 06-Nov-2026 came as 128 parts); combine the parts of each dataset into one file with the name above before building.

## How to get the files

1. `python sql/render_sql.py <snapshot date>` writes `sql/rendered/03_unload_commands.sql` with the values from your project configuration.
2. Run the three UNLOAD commands in Redshift (Query Editor v2), read-only source, Parquet output to S3.
3. Download the Parquet files from S3 into this folder.
