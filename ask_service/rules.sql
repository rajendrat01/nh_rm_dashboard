-- Report rules, applied once when the program starts. {DATA} = folder with the parquet exports.
-- {DISTRICT_COLS} / {DISTRICT_JOIN}: the district of each defect from its map location (defect_districts_000.parquet,
-- written by build_data.py); empty columns when that file is not there.
-- {APPLY_EXCLUSION} = TRUE / FALSE from apply_exclusion_list in the project configuration (FALSE: excluded UPCs stay in scope).
-- The AI model only ever sees the six tables/views created at the end of this file.

CREATE TABLE snapshot AS
SELECT CAST(GREATEST((SELECT MAX(created_at) FROM read_parquet('{DATA}/defects_000.parquet')),
                     (SELECT MAX(close_date) FROM read_parquet('{DATA}/inspections_000.parquet'))) AS DATE) AS as_of_date;

-- ---------- projects: one row per contract (UCC); a project is a UPC ----------
CREATE TABLE all_projects AS
WITH p AS (SELECT * FROM read_parquet('{DATA}/projects_000.parquet')),
     u AS (SELECT upc, MAX(upc_rule_in) AS r, MAX(upc_rule_in_if_pcc) AS rp, MAX(is_on_exclusion_list) AS ex FROM p GROUP BY upc),
     s AS (SELECT DISTINCT upc FROM read_parquet('{DATA}/defects_000.parquet') WHERE source_flag = 1)
SELECT p.ucc_id, p.ucc, p.upc, p.project_name, p.contract_type,
       p.tenant_name, p.ro_name, p.piu_name, p.state_name, p.corridor_name, p.nh_number, p.agency_name,
       p.implementation_mode, p.project_status, p.work_type,
       CASE WHEN p.ucc_rule_in = 1 AND p.contract_length > 0 THEN ROUND(CAST(p.contract_length AS DOUBLE), 1) END AS length_km,
       p.launch_date AS ro_launch_date,
       (u.r = 1 AND (u.ex = 0 OR NOT {APPLY_EXCLUSION})) AS is_om_scope,
       (u.rp = 1 AND (u.ex = 0 OR NOT {APPLY_EXCLUSION})) AS is_om_scope_old_pcc_rule,
       (s.upc IS NOT NULL) AS has_started_reporting_defects,
       p.eligibility_reason
FROM p JOIN u USING (upc) LEFT JOIN s ON s.upc = p.upc;

-- ---------- defects: one row per defect, valid source only ----------
CREATE TABLE all_defects AS
SELECT d.defect_id, d.defect_code, d.ucc_id, p.upc, p.project_name,
       p.tenant_name, p.ro_name, p.piu_name, p.state_name, p.nh_number, p.agency_name, p.is_om_scope,
       CASE WHEN lower(d.defect_status) = 'close' THEN 'Closed' ELSE 'Open' END AS status,
       CAST(d.defect_raised_date AS DATE) AS raised_date,
       CAST(d.due_date AS DATE) AS due_date,
       CASE WHEN lower(d.defect_status) = 'close' THEN CAST(COALESCE(d.defect_closed_date, d.last_updated_at) AS DATE) END AS closed_date,
       (lower(d.defect_status) <> 'close' AND d.due_date IS NOT NULL AND CAST(d.due_date AS DATE) < (SELECT as_of_date FROM snapshot)) AS is_past_due,
       CASE WHEN lower(d.defect_status) <> 'close' AND CAST(d.due_date AS DATE) < (SELECT as_of_date FROM snapshot)
            THEN date_diff('day', CAST(d.due_date AS DATE), (SELECT as_of_date FROM snapshot)) END AS days_past_due,
       CASE WHEN lower(d.defect_status) = 'close' THEN NULL
            WHEN d.contractor_stage_name = 'ATR Submitted' AND d.ae_stage_name = 'Pending Approval' THEN 'ATR pending verification by AE/IE'
            WHEN d.contractor_stage_name = 'ATR Submitted' THEN 'ATR rejected by AE/IE'
            ELSE 'ATR not submitted by contractor' END AS atr_stage,
       d.atr_submission_date AS atr_submitted_date,
       CAST(d.atr_review_date AS DATE) AS atr_review_date,
       COALESCE(d.critical, FALSE) AS is_critical,
       trim(d.defect_type_1) AS defect_type,
       trim(d.defect_type_name) AS defect_type_detail,
       trim(d.asset_name) AS asset_name,
       trim(d.source) AS source,
       trim(d.side_name) AS side,
       CASE WHEN lower(d.defect_status) = 'close' AND d.defect_closed_date IS NOT NULL
            THEN GREATEST(0, date_diff('day', CAST(d.defect_raised_date AS DATE), CAST(d.defect_closed_date AS DATE))) END AS days_to_close,
       CASE WHEN lower(d.defect_status) <> 'close'
            THEN date_diff('day', CAST(d.defect_raised_date AS DATE), (SELECT as_of_date FROM snapshot)) END AS age_days,
       d.inspection_id,
       CAST(d.latitude AS DOUBLE) AS latitude, CAST(d.longitude AS DOUBLE) AS longitude,
       d.start_chainage_km || '+' || COALESCE(d.start_chainage_m, '000') AS start_chainage,
       {DISTRICT_COLS}
FROM read_parquet('{DATA}/defects_000.parquet') d
JOIN all_projects p ON p.ucc_id = d.ucc_id
{DISTRICT_JOIN}
WHERE d.source_flag = 1;

-- ---------- inspections: one row per joint inspection ----------
-- completed_date is filled only when the inspection counts for the report
-- (closed, and not before the Regional Office went live).
CREATE TABLE all_inspections AS
SELECT i.inspection_id, i.inspection_code, i.ucc_id, p.upc, p.project_name,
       p.tenant_name, p.ro_name, p.piu_name, p.state_name, p.nh_number, p.is_om_scope,
       i.inspection_status AS status,
       CAST(i.start_date AS DATE) AS start_date,
       CASE WHEN i.close_date IS NOT NULL AND (p.ro_launch_date IS NULL OR CAST(i.close_date AS DATE) >= p.ro_launch_date)
            THEN CAST(i.close_date AS DATE) END AS completed_date,
       CAST(COALESCE(i.initial_scheduled_date, i.start_date) AS DATE) AS scheduled_date,
       COALESCE(i.contractor_has_joined, FALSE) AS contractor_joined,
       i.defects_raised
FROM read_parquet('{DATA}/inspections_000.parquet') i
JOIN all_projects p ON p.ucc_id = i.ucc_id;

-- ---------- one row per project (UPC); a UPC can have several contracts (the O&M contract, AE/IE, ...) ----------
CREATE TABLE all_upc_projects AS
SELECT upc,
       COALESCE(MAX(project_name) FILTER (WHERE contract_type = 3), MAX(project_name)) AS project_name,
       ANY_VALUE(tenant_name) AS tenant_name, ANY_VALUE(ro_name) AS ro_name, ANY_VALUE(piu_name) AS piu_name,
       ANY_VALUE(state_name) AS state_name, ANY_VALUE(corridor_name) AS corridor_name, ANY_VALUE(nh_number) AS nh_number,
       ROUND(SUM(length_km), 1) AS length_km, COUNT(*) AS contracts,
       BOOL_OR(is_om_scope) AS is_om_scope, BOOL_OR(has_started_reporting_defects) AS has_started_reporting_defects
FROM all_projects GROUP BY upc;

-- ---------- the report's default scope: NHAI + O&M projects ----------
CREATE VIEW upc_projects AS SELECT * FROM all_upc_projects WHERE is_om_scope AND tenant_name = 'NHAI';
CREATE VIEW projects    AS SELECT * FROM all_projects    WHERE is_om_scope AND tenant_name = 'NHAI';
CREATE VIEW defects     AS SELECT * FROM all_defects     WHERE is_om_scope AND tenant_name = 'NHAI';
CREATE VIEW inspections AS SELECT * FROM all_inspections WHERE is_om_scope AND tenant_name = 'NHAI';
