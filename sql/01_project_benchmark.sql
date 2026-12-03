/* =====================================================================
   PROJECT BENCHMARK – Road Maintenance (O&M) report
   One row per UCC (contract) with an explicit eligibility reason, and a
   UPC-level roll-up (project = UPC). Independent of defects: a project is
   in the report universe because of its MASTER DATA, not because it has
   defects. If a project is missing from the report, the reason column
   points to the database field that caused it.

   Target: Redshift Serverless {{REDSHIFT_WORKGROUP}}, database {{REDSHIFT_DATABASE}}
   Status: rule logic validated on live data 06-Nov-2026 (read-only).

   Business rule (same as filter_upc in the current O&M query):
     contract_type = 3 (O&M contract) AND
       tenant 2/3 (MoRTH / NHIDCL)                                -> IN
       tenant 1 / NULL (NHAI):
         PBMC     : status <> 'Bid to invited'
                    AND work type = 'Routine/Regular Maintenance Works'   -> IN
         non-PBMC : mode <> 'TBD'
                    AND status IN ('Completed & Under DLP period','Under O&M','CC Issued')
                    AND work type IN ('Regular Civil Works','Routine/Regular Maintenance Works') -> IN
     minus the approved exclusion list (rm_project_exclusion, below)
   OPEN DECISION: older rule / DAX used 'PCC Issued, CC Pending' instead of
   'CC Issued' (126 NHAI UCCs affected). Confirm which is correct.
   ===================================================================== */

WITH
/* Approved exclusions. Today this list is hard-coded in the report SQL.
   Recommended: move to a table tenant_nhai.rm_project_exclusion
   (upc, reason, approved_by, approved_on) so it is governed and auditable. */
exclusion AS (
    SELECT upc FROM ( {{EXCLUDED_UPCS}} ) x
),
ucc AS (
    SELECT
        u.ucc_id, u.ucc, u.upc, u.project_name, u.contract_type, u.tenant_id,
        CASE u.tenant_id WHEN 2 THEN 'MoRTH' WHEN 3 THEN 'NHIDCL' ELSE 'NHAI' END AS tenant_name,
        i.mode_name     AS implementation_mode,
        s.status_name   AS project_status,
        t.name_of_work  AS work_type,          -- FIRST work type only (as in current SQL)
        u.work_types_id AS all_work_type_ids,
        CASE WHEN ex.upc IS NOT NULL THEN 1 ELSE 0 END AS is_excluded
    FROM redshift_sync.ucc_master u
    LEFT JOIN exclusion ex ON ex.upc = u.upc
    LEFT JOIN tenant_nhai.ml_status_master        s ON s.id = u.status_id
    LEFT JOIN tenant_nhai.ucc_implementation_mode i ON i.id = u.implementation_mode_id
    LEFT JOIN tenant_nhai.type_of_work            t
           ON t."ID"::VARCHAR = SPLIT_PART(REGEXP_REPLACE(u.work_types_id, '[{}]', ''), ',', 1)
),
ucc_eligibility AS (
    SELECT ucc.*,
        CASE
            WHEN contract_type IS NULL OR contract_type <> 3   THEN 'OUT: not an O&M contract (contract_type <> 3)'
            WHEN upc IS NULL                                   THEN 'OUT: UPC missing'
            WHEN is_excluded = 1                               THEN 'OUT: on approved exclusion list'
            WHEN tenant_id IN (2, 3)                           THEN 'IN: MoRTH/NHIDCL O&M contract'
            WHEN implementation_mode IS NULL                   THEN 'OUT: DATA - implementation mode missing'
            WHEN implementation_mode = 'TBD'                   THEN 'OUT: DATA - implementation mode TBD'
            WHEN project_status IS NULL                        THEN 'OUT: DATA - project status missing'
            WHEN work_type IS NULL                             THEN 'OUT: DATA - work type missing'
            WHEN implementation_mode = 'PBMC'
                 AND project_status <> 'Bid to invited'
                 AND work_type = 'Routine/Regular Maintenance Works' THEN 'IN: PBMC routine maintenance'
            WHEN implementation_mode = 'PBMC'                  THEN 'OUT: PBMC but bid invited / not routine maintenance'
            WHEN project_status IN ('Completed & Under DLP period', 'Under O&M', 'CC Issued')
                 AND work_type IN ('Regular Civil Works', 'Routine/Regular Maintenance Works')
                                                               THEN 'IN: non-PBMC in O&M / DLP'
            WHEN project_status NOT IN ('Completed & Under DLP period', 'Under O&M', 'CC Issued')
                                                               THEN 'OUT: status not in O&M (' || project_status || ')'
            ELSE                                                    'OUT: work type not maintenance (' || work_type || ')'
        END AS eligibility_reason
    FROM ucc
)
/* ---- UCC-level audit: one row per contract with the reason ---------- */
SELECT
    ucc_id, ucc, upc, project_name, tenant_name, contract_type,
    implementation_mode, project_status, work_type, all_work_type_ids,
    eligibility_reason,
    CASE WHEN eligibility_reason LIKE 'IN:%' THEN 'Y' ELSE 'N' END AS is_in_benchmark
FROM ucc_eligibility
ORDER BY upc, ucc;

/* ---- UPC-level benchmark (project universe of the report) -----------
   A UPC (project) is in the report if ANY of its UCCs is IN. All UCCs of
   that UPC (incl. the contract_type 1 main contract) then carry defects
   into the report – this is the current report behaviour.

SELECT upc,
       MAX(project_name)                                            AS project_name,
       MAX(CASE WHEN is_in_benchmark = 'Y' THEN tenant_name END)    AS tenant_name,
       LISTAGG(DISTINCT CASE WHEN is_in_benchmark = 'Y' THEN ucc END, ', ') AS qualifying_uccs
FROM ( <UCC-level audit above> ) a
GROUP BY upc
HAVING MAX(is_in_benchmark) = 'Y';
*/
