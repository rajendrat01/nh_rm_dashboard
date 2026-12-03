"""Fill the placeholders in the SQL files with the values from the project configuration.

Usage:  python render_sql.py <snapshot date YYYY-MM-DD>
Reads:  the file named in the HP_CONFIG environment variable, else ../config/project_config.json
Writes: rendered/01_project_benchmark.sql, rendered/02_export_dashboard_data.sql, rendered/03_unload_commands.sql
        (rendered/ is not committed: it contains the real names and the exclusion list)

Placeholders:
  {{EXCLUDED_UPCS}}          the excluded UPCs as  SELECT '<upc>' AS upc UNION ALL SELECT '<upc>' ...
  {{EXCLUDED_UPCS_QUOTED}}   the same, with doubled quotes, for use inside UNLOAD ('...')
  {{S3_EXPORT_PREFIX}}       S3 folder the UNLOAD commands write to (ends with /)
  {{SNAPSHOT_DATE}}          the date given on the command line (sub-folder of the export)
  {{REDSHIFT_DATABASE}}      source database name (comments only)
  {{REDSHIFT_WORKGROUP}}     workgroup name (comments only)
  {{UNLOAD_ROLE_NAME}}       IAM role name (comments only)
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if len(sys.argv) != 2 or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', sys.argv[1]):
    sys.exit('Usage: python render_sql.py <snapshot date YYYY-MM-DD>')
cfg_path = os.environ.get('HP_CONFIG') or os.path.join(HERE, '..', 'config', 'project_config.json')
if not os.path.exists(cfg_path):
    sys.exit(f'Configuration not found: {cfg_path}\nCopy config/project_config.example.json to config/project_config.json and fill it in, '
             'or set HP_CONFIG to the path of your configuration file.')
cfg = json.load(open(cfg_path, encoding='utf-8'))
upcs = cfg['excluded_upcs']
if not upcs or any(not re.fullmatch(r'[A-Z0-9/]+', u) for u in upcs):
    sys.exit('excluded_upcs must be a non-empty list of UPC codes (letters, digits and /).')
union = lambda q: ' UNION ALL '.join(f"SELECT {q}{u}{q}" + (' AS upc' if i == 0 else '') for i, u in enumerate(upcs))
values = {
    '{{EXCLUDED_UPCS}}': union("'"),
    '{{EXCLUDED_UPCS_QUOTED}}': union("''"),
    '{{S3_EXPORT_PREFIX}}': cfg['s3_export_prefix'],
    '{{SNAPSHOT_DATE}}': sys.argv[1],
    '{{REDSHIFT_DATABASE}}': cfg['redshift_database'],
    '{{REDSHIFT_WORKGROUP}}': cfg['redshift_workgroup'],
    '{{UNLOAD_ROLE_NAME}}': cfg['unload_role_name'],
}
out_dir = os.path.join(HERE, 'rendered')
os.makedirs(out_dir, exist_ok=True)
for name in ['01_project_benchmark.sql', '02_export_dashboard_data.sql', '03_unload_commands.sql']:
    sql = open(os.path.join(HERE, name), encoding='utf-8').read()
    for k, v in values.items():
        sql = sql.replace(k, v)
    left = re.findall(r'\{\{[A-Z_]+\}\}', sql)
    if left:
        sys.exit(f'{name}: placeholder(s) without a value: {sorted(set(left))}')
    open(os.path.join(out_dir, name), 'w', encoding='utf-8').write(sql)
    print('written', os.path.join('rendered', name))
