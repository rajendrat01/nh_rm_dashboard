/* =====================================================================
   ONE-TIME EXPORT for the v1 dashboard build  (Redshift -> S3, Parquet)
   Database : {{REDSHIFT_DATABASE}}        Workgroup : {{REDSHIFT_WORKGROUP}}
   Target   : {{S3_EXPORT_PREFIX}}<date>/
   Role     : namespace default IAM role ({{UNLOAD_ROLE_NAME}})

   Three datasets, each with an explicit grain:
     projects/     one row per UCC (contract)  + eligibility reason + UPC flag
     defects/      one row per defect (all projects; scope as columns, not filters)
     inspections/  one row per joint inspection (independent of defects)

   Scope rules are exported as COLUMNS so the dashboard can apply them and
   the open decisions (CC Issued vs PCC Issued, CC Pending; exclusion list)
   can be switched without re-exporting.
   The SELECTs below are the readable versions; the UNLOAD wrappers quote them.
   ===================================================================== */

/* ---------------------------------------------------------------------
   1. PROJECTS (UCC grain)
   --------------------------------------------------------------------- */
-- SELECT used inside UNLOAD #1
WITH exclusion AS (
    SELECT upc FROM ( {{EXCLUDED_UPCS}}) x
),
nh AS (
    SELECT ucc_id, LISTAGG(DISTINCT nh_number, ', ') WITHIN GROUP (ORDER BY nh_number) AS nh_number
    FROM redshift_sync.ucc_nh_details GROUP BY ucc_id
),
u AS (
    SELECT
        u.ucc_id, u.ucc, u.upc, u.project_name, u.contract_type, u.tenant_id,
        CASE u.tenant_id WHEN 2 THEN 'MoRTH' WHEN 3 THEN 'NHIDCL' ELSE 'NHAI' END AS tenant_name,
        im.mode_name AS implementation_mode, st.status_name AS project_status,
        tw.name_of_work AS work_type, u.work_types_id,
        ro.office_name AS ro_name, piu.office_name AS piu_name,
        sc.state_name, pcm.corridor_name, nh.nh_number, jv.name AS agency_name,
        u.contract_length, rl.launch_date,
        CASE WHEN ex.upc IS NOT NULL THEN 1 ELSE 0 END AS is_on_exclusion_list
    FROM redshift_sync.ucc_master u
    LEFT JOIN exclusion ex                         ON ex.upc = u.upc
    LEFT JOIN tenant_nhai.ml_status_master st      ON st.id = u.status_id
    LEFT JOIN tenant_nhai.ucc_implementation_mode im ON im.id = u.implementation_mode_id
    LEFT JOIN tenant_nhai.type_of_work tw          ON tw."ID"::VARCHAR = SPLIT_PART(REGEXP_REPLACE(u.work_types_id, '[{}]', ''), ',', 1)
    LEFT JOIN tenant_nhai.or_office_master ro      ON ro.office_id::VARCHAR = u.ro_id::VARCHAR
    LEFT JOIN tenant_nhai.or_office_master piu     ON piu.office_id::VARCHAR = CAST(u.piu_id[0] AS VARCHAR)
    LEFT JOIN redshift_sync.state_code_master sc   ON sc.state_lgd::VARCHAR = CAST(u.ucc_other_state_id[0] AS VARCHAR)
    LEFT JOIN tenant_nhai.project_corridor_master pcm ON pcm.id = u.corridor_code_id
    LEFT JOIN tenant_nhai.joint_ventures jv        ON jv.id = u.jv_id
    LEFT JOIN redshift_sync.ro_launch rl           ON rl.ro_name = ro.office_name
    LEFT JOIN nh                                   ON nh.ucc_id = u.ucc_id
),
e AS (
    SELECT u.*,
        CASE
            WHEN contract_type IS NULL OR contract_type <> 3 THEN 'OUT: not an O&M contract'
            WHEN upc IS NULL                                 THEN 'OUT: UPC missing'
            WHEN tenant_id IN (2, 3)                         THEN 'IN: MoRTH/NHIDCL O&M contract'
            WHEN implementation_mode IS NULL                 THEN 'OUT: DATA - implementation mode missing'
            WHEN implementation_mode = 'TBD'                 THEN 'OUT: DATA - implementation mode TBD'
            WHEN project_status IS NULL                      THEN 'OUT: DATA - project status missing'
            WHEN work_type IS NULL                           THEN 'OUT: DATA - work type missing'
            WHEN implementation_mode = 'PBMC' AND project_status <> 'Bid to invited'
                 AND work_type = 'Routine/Regular Maintenance Works' THEN 'IN: PBMC routine maintenance'
            WHEN implementation_mode = 'PBMC'                THEN 'OUT: PBMC but bid invited / not routine maintenance'
            WHEN project_status IN ('Completed & Under DLP period', 'Under O&M', 'CC Issued')
                 AND work_type IN ('Regular Civil Works', 'Routine/Regular Maintenance Works')
                                                             THEN 'IN: non-PBMC in O&M / DLP'
            WHEN project_status = 'PCC Issued, CC Pending'
                 AND work_type IN ('Regular Civil Works', 'Routine/Regular Maintenance Works')
                                                             THEN 'OUT: PCC Issued, CC Pending (IN under older rule)'
            WHEN work_type NOT IN ('Regular Civil Works', 'Routine/Regular Maintenance Works')
                                                             THEN 'OUT: work type not maintenance'
            ELSE                                                  'OUT: status not in O&M'
        END AS eligibility_reason
    FROM u
)
SELECT e.*,
    CASE WHEN eligibility_reason LIKE 'IN:%' THEN 1 ELSE 0 END AS ucc_rule_in,
    CASE WHEN eligibility_reason LIKE 'OUT: PCC%' THEN 1 ELSE 0 END AS ucc_rule_in_if_pcc,
    MAX(CASE WHEN eligibility_reason LIKE 'IN:%' THEN 1 ELSE 0 END)
        OVER (PARTITION BY upc)                                   AS upc_rule_in,
    MAX(CASE WHEN eligibility_reason LIKE 'IN:%' OR eligibility_reason LIKE 'OUT: PCC%' THEN 1 ELSE 0 END)
        OVER (PARTITION BY upc)                                   AS upc_rule_in_if_pcc
FROM e;

/* ---------------------------------------------------------------------
   2. DEFECTS (defect grain; all projects, non-archived)
   --------------------------------------------------------------------- */
-- SELECT used inside UNLOAD #2
WITH la AS (
    SELECT defect_id, action_id, atr_code, submission_date, review_date, atr_status
    FROM (SELECT defect_id, action_id, atr_code, submission_date, review_date, atr_status,
                 ROW_NUMBER() OVER (PARTITION BY defect_id ORDER BY created_at DESC, action_id DESC) AS rn
          FROM tenant_nhai.rm_atr_management) a
    WHERE rn = 1
),
dm AS (
    SELECT defect_id, source, critical, status_id, side_master_id, ae_stage_master_id,
           contractor_stage_master_id, date_closed, defect_segment,
           start_chainage_km, start_chainage_m, end_chainage_km, end_chainage_m, latitude, longitude
    FROM (SELECT defect_id, source, critical, status_id, side_master_id, ae_stage_master_id,
                 contractor_stage_master_id, date_closed, defect_segment,
                 start_chainage_km, start_chainage_m, end_chainage_km, end_chainage_m, latitude, longitude,
                 ROW_NUMBER() OVER (PARTITION BY defect_id ORDER BY created_at DESC, id DESC) AS rn
          FROM redshift_sync.rm_defect_management) m
    WHERE rn = 1
)
SELECT
    d.id AS defect_id, d.defect_code, d.ucc_id, u.upc, u.tenant_id,
    LOWER(d.defect_status) AS defect_status,
    d.defect_raised_date, d.defect_closed_date, d.due_date, d.created_at, d.last_updated_at,
    d.inspection_id,
    dt.defect_type AS defect_type_name,
    CASE WHEN dm.source = 'DAMS' AND dt.defect_type = 'Other' THEN 'Illegal Median Opening' ELSE dt.defect_type END AS defect_type_1,
    am.asset_name,
    dm.source, dm.critical, dm.defect_segment, dm.date_closed AS dm_date_closed,
    dm.latitude, dm.longitude,
    dm.start_chainage_km, dm.start_chainage_m, dm.end_chainage_km, dm.end_chainage_m,
    smt.status_name, sm.side_name,
    cst.stage_name AS contractor_stage_name, aes.stage_name AS ae_stage_name,
    la.action_id AS atr_id, la.atr_code, la.submission_date AS atr_submission_date,
    la.review_date AS atr_review_date, la.atr_status,
    CASE
        WHEN (u.tenant_id IN (1, 3) OR u.tenant_id IS NULL) AND dm.source IS NOT NULL THEN 1
        WHEN u.tenant_id = 2 AND (dm.source IS NULL OR dm.source <> 'DAMS')           THEN 1
        ELSE 0
    END AS source_flag
FROM tenant_nhai.rm_defect_master d
LEFT JOIN redshift_sync.ucc_master u        ON u.ucc_id = d.ucc_id
LEFT JOIN dm                                ON dm.defect_id = d.id
LEFT JOIN la                                ON la.defect_id = d.id
LEFT JOIN tenant_nhai.rm_defect_type dt     ON dt.id = d.defect_type_id
LEFT JOIN tenant_nhai.rm_asset_master am    ON am.id = d.asset_id
LEFT JOIN tenant_nhai.ml_status_master smt  ON smt.id = dm.status_id
LEFT JOIN tenant_nhai.ml_stage_master aes   ON aes.id = dm.ae_stage_master_id
LEFT JOIN tenant_nhai.ml_stage_master cst   ON cst.id = dm.contractor_stage_master_id
LEFT JOIN tenant_nhai.ml_side_master sm     ON sm.id = dm.side_master_id
WHERE d.id > 0 AND LOWER(d.defect_status) <> 'archived';

/* ---------------------------------------------------------------------
   3. JOINT INSPECTIONS (inspection grain, independent of defects)
   --------------------------------------------------------------------- */
-- SELECT used inside UNLOAD #3
SELECT
    i.id AS inspection_id, i.inspection_code, i.ucc_id, u.upc, u.tenant_id,
    i.start_date, i.close_date, i.initial_scheduled_date, i.rescheduled_date,
    i.status_id, s.status_name AS inspection_status, i.inspection_type_v2,
    i.contractor_has_joined, i.is_active,
    COALESCE(dc.defects_raised, 0) AS defects_raised
FROM tenant_nhai.rm_inspection i
LEFT JOIN redshift_sync.ucc_master u       ON u.ucc_id = i.ucc_id
LEFT JOIN tenant_nhai.ml_status_master s   ON s.id = i.status_id
LEFT JOIN (SELECT inspection_id, COUNT(*) AS defects_raised
           FROM tenant_nhai.rm_defect_master WHERE inspection_id IS NOT NULL
           GROUP BY inspection_id) dc     ON dc.inspection_id = i.id
WHERE i.inspection_type_v2 IS NULL OR i.inspection_type_v2 = 'Joint Inspection';
