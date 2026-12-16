"""Encode the Redshift snapshot into compact gzip+base64 columnar blobs for the
single-file dashboard. Usage: python -I build_data.py <data_dir> <out_dir>"""
import sys, os, json, gzip, base64, re
import numpy as np, pandas as pd

D, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
# project configuration (HP_CONFIG, else ../config/project_config.json): photo address and the exclusion-list switch
_cfg = os.environ.get('HP_CONFIG') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'config', 'project_config.json')
CFG = json.load(open(_cfg, encoding='utf-8')) if os.path.exists(_cfg) else {}
APPLY_EXCLUSION = bool(CFG.get('apply_exclusion_list', False))   # false: the excluded UPCs stay in the O&M scope
print('exclusion list', 'applied' if APPLY_EXCLUSION else 'NOT applied (apply_exclusion_list is false)')
EPOCH = pd.Timestamp('2020-01-01')
NULLDAY = 65535

def day(s):
    s = pd.to_datetime(s, errors='coerce')
    d = ((s - EPOCH).dt.days).astype('float')
    d = d.where(d.notna(), NULLDAY).clip(0, NULLDAY)
    return d.astype(np.uint16).values

def dictenc(s, dtype=np.uint16):
    s = s.astype(object).where(s.notna(), None)
    vals = sorted({v for v in s if v is not None and str(v).strip() != ''}, key=lambda x: str(x))
    idx = {v: i + 1 for i, v in enumerate(vals)}          # 0 = missing
    return np.array([idx.get(v, 0) if v is not None else 0 for v in s], dtype=dtype), [''] + [str(v) for v in vals]

def chain_m(km, m):
    k = pd.to_numeric(km.astype(str).str.extract(r'(-?\d+)')[0], errors='coerce')
    mm = pd.to_numeric(m.astype(str).str.extract(r'(\d+)')[0], errors='coerce').fillna(0)
    v = (k * 1000 + mm)
    return v.where(k.notna(), -1).astype(np.int32).values

class Blob:
    def __init__(self): self.parts, self.meta, self.off = [], {}, 0
    def add(self, name, arr=None, strings=None):
        if strings is not None:
            b = '\n'.join('' if x is None or (isinstance(x, float) and np.isnan(x)) else str(x).replace('\n', ' ') for x in strings).encode('utf-8')
            kind = 'str'
        else:
            b = np.ascontiguousarray(arr).tobytes(); kind = arr.dtype.str.lstrip('<|=')
        pad = (-self.off) % 8
        if pad: self.parts.append(b'\0' * pad); self.off += pad
        self.meta[name] = dict(t=kind, o=self.off, l=len(b), n=(len(strings) if strings is not None else len(arr)))
        self.parts.append(b); self.off += len(b)
    def write(self, path):
        raw = b''.join(self.parts)
        gz = gzip.compress(raw, 9)
        open(path, 'w').write(base64.b64encode(gz).decode())
        return len(raw), len(gz)

p = pd.read_parquet(os.path.join(D, 'projects_000.parquet'))
d = pd.read_parquet(os.path.join(D, 'defects_000.parquet'))
ins = pd.read_parquet(os.path.join(D, 'inspections_000.parquet'))

# ---------------- projects (UCC grain) ----------------
p = p.sort_values(['upc', 'ucc']).reset_index(drop=True)
upc_scope = p.groupby('upc').agg(r=('upc_rule_in', 'max'), rp=('upc_rule_in_if_pcc', 'max'), ex=('is_on_exclusion_list', 'max'))
p = p.join(upc_scope, on='upc')
kept = (p.ex == 0) | (not APPLY_EXCLUSION)                        # the exclusion list removes a UPC only when switched on
p['scope'] = np.where((p.r == 1) & kept, 1, 0)                   # 1 = O&M (current rule)
p['scope_pcc'] = np.where((p.rp == 1) & kept, 1, 0)              # O&M if 'PCC Issued, CC Pending' counted
ucc_ix = {u: i for i, u in enumerate(p.ucc_id)}
P = {}
for col in ['tenant_name', 'ro_name', 'piu_name', 'state_name', 'corridor_name', 'nh_number', 'agency_name',
            'implementation_mode', 'project_status', 'work_type', 'eligibility_reason']:
    codes, vals = dictenc(p[col]); P[col] = dict(c=codes.tolist(), v=vals)
P['ucc_id'] = p.ucc_id.astype(int).tolist()
P['ucc'] = p.ucc.fillna('').tolist()
P['upc'] = p.upc.fillna('').tolist()
P['name'] = p.project_name.fillna('').tolist()
P['ct'] = p.contract_type.fillna(-1).astype(int).tolist()
P['len'] = pd.to_numeric(p.contract_length.astype(float), errors='coerce').round(1).fillna(-1).tolist()
P['launch'] = [int(x) if x != NULLDAY else -1 for x in day(p.launch_date)]
P['scope'] = p.scope.astype(int).tolist(); P['scope_pcc'] = p.scope_pcc.astype(int).tolist()
P['ex'] = p.is_on_exclusion_list.astype(int).tolist(); P['rule_in'] = p.ucc_rule_in.astype(int).tolist()

# ---------------- defects ----------------
d = d.sort_values('defect_id').reset_index(drop=True)
d['pix'] = d.ucc_id.map(lambda x: ucc_ix.get(int(x), 65535) if pd.notna(x) else 65535)
B = Blob()
ids = d.defect_id.astype(np.int64).values
dl = np.diff(ids, prepend=0)
B.add('id', dl.astype(np.uint32) if dl.max() >= 65535 else dl.astype(np.uint16))   # delta-encoded, sorted
B.add('code', strings=d.defect_code.tolist())
B.add('p', d.pix.astype(np.uint16).values)
B.add('st', (d.defect_status.str.lower() == 'close').astype(np.uint8).values)   # 0 open, 1 closed
B.add('rd', day(d.defect_raised_date)); B.add('cd', day(d.defect_closed_date)); B.add('dd', day(d.due_date))
B.add('ud', day(d.last_updated_at))
DICTS = {}
for k, col, dt in [('ty', 'defect_type_name', np.uint16), ('t1', 'defect_type_1', np.uint16), ('as', 'asset_name', np.uint16),
                   ('so', 'source', np.uint8), ('cs', 'contractor_stage_name', np.uint8), ('ae', 'ae_stage_name', np.uint8),
                   ('sn', 'status_name', np.uint8), ('sd', 'side_name', np.uint8), ('ast', 'atr_status', np.uint8)]:
    codes, vals = dictenc(d[col], dt); B.add(k, codes); DICTS[k] = vals
B.add('cr', d.critical.map(lambda x: 1 if x is True or str(x).lower() in ('true', '1') else 0).astype(np.uint8).values)
la = pd.to_numeric(d.latitude.astype(str), errors='coerce'); lo = pd.to_numeric(d.longitude.astype(str), errors='coerce')
bad = ~(la.between(6, 37.6) & lo.between(68, 97.6))
la[bad] = np.nan; lo[bad] = np.nan
def q16(v, a, b):
    q = np.round((v - a) / (b - a) * 65534) + 1
    return q.where(v.notna(), 0).astype(np.uint16).values
B.add('la', q16(la, 6.0, 37.6)); B.add('lo', q16(lo, 68.0, 97.6))   # 0 = missing; ~50 m precision
B.add('sc', chain_m(d.start_chainage_km, d.start_chainage_m)); B.add('ec', chain_m(d.end_chainage_km, d.end_chainage_m))
B.add('sf', d.source_flag.astype(np.uint8).values)
B.add('ins', d.inspection_id.fillna(-1).astype(np.int32).values)
B.add('hasatr', (d.atr_id.fillna(-1) >= 0).astype(np.uint8).values)
B.add('ats', day(d.atr_submission_date)); B.add('atv', day(d.atr_review_date))
raw, gz = B.write(os.path.join(OUT, 'defects.b64'))
print('defects rows', len(d), 'raw MB', raw / 1e6, 'gz MB', gz / 1e6)

# ---------------- inspections ----------------
ins = ins.sort_values('inspection_id').reset_index(drop=True)
I = dict(id=ins.inspection_id.astype(int).tolist(), code=ins.inspection_code.fillna('').tolist(),
         p=ins.ucc_id.map(lambda x: ucc_ix.get(int(x), -1)).astype(int).tolist(),
         sd=[int(x) for x in day(ins.start_date)], cd=[int(x) for x in day(ins.close_date)],
         sch=[int(x) for x in day(ins.initial_scheduled_date)],
         cj=ins.contractor_has_joined.fillna(False).astype(int).tolist(), act=ins.is_active.fillna(False).astype(int).tolist(),
         nd=ins.defects_raised.astype(int).tolist())
c, v = dictenc(ins.inspection_status, np.uint8); I['st'] = dict(c=c.tolist(), v=v)
c, v = dictenc(ins.inspection_type_v2, np.uint8); I['ty'] = dict(c=c.tolist(), v=v)

# ---------------- alignments (optional) ----------------
AL = None
ap = os.path.join(D, 'alignments_000.parquet')
if os.path.exists(ap):
    a = pd.read_parquet(ap)
    a['ch'] = a.chainage_id.astype(str).str.replace(r'[^\d+\-]', '', regex=True)
    km = pd.to_numeric(a.ch.str.split('+').str[0], errors='coerce'); m = pd.to_numeric(a.ch.str.split('+').str[1], errors='coerce').fillna(0)
    a['pos'] = km * 1000 + m
    a = a[a.lat.between(6, 37.6) & a.lon.between(68, 97.6) & a.pos.notna()].sort_values(['ucc', 'pos'])
    ucc_code_ix = {}
    for i, u in enumerate(p.ucc):
        ucc_code_ix.setdefault(u, i)
    offs, coords, owners = [0], [], []
    for u, g in a.groupby('ucc', sort=False):
        if u not in ucc_code_ix: continue
        g = g.iloc[::5]                                  # ~every 500 m
        pts = g[['lon', 'lat']].values
        seg = [pts[0]]
        for q in pts[1:]:
            if abs(q[0] - seg[-1][0]) + abs(q[1] - seg[-1][1]) > 0.08:   # gap > ~8 km -> new path
                if len(seg) > 1: coords.extend(seg); offs.append(len(coords)); owners.append(ucc_code_ix[u])
                seg = [q]
            else:
                seg.append(q)
        if len(seg) > 1: coords.extend(seg); offs.append(len(coords)); owners.append(ucc_code_ix[u])
    AB = Blob()
    AB.add('xy', np.array(coords, dtype=np.float32).ravel())
    AB.add('off', np.array(offs, dtype=np.uint32))
    AB.add('own', np.array(owners, dtype=np.uint16))
    raw, gz = AB.write(os.path.join(OUT, 'align.b64'))
    AL = AB.meta
    print('alignments paths', len(owners), 'points', len(coords), 'gz MB', gz / 1e6)

# ---------------- images (optional) ----------------
IM = None
ip = os.path.join(D, 'images_000.parquet')
if os.path.exists(ip):
    im = pd.read_parquet(ip)
    def short(k):
        k = str(k)
        return k[len('documents_master/'):] if k.startswith('documents_master/') else ('@' + k if k.startswith('http') else k)
    dk = im[im.module_type == 'defect'].set_index('module_type_id').key_name
    ak = im[im.module_type == 'atr'].set_index('module_type_id').key_name
    IB = Blob()
    IB.add('d', strings=[short(x) if isinstance(x, str) else '' for x in d.defect_id.map(dk)])
    IB.add('a', strings=[short(x) if isinstance(x, str) and aid >= 0 else '' for x, aid in zip(d.atr_id.fillna(-1).map(lambda v: ak.get(int(v)) if v >= 0 else None), d.atr_id.fillna(-1))])
    raw, gz = IB.write(os.path.join(OUT, 'images.b64'))
    IM = IB.meta
    print('images raw MB', raw / 1e6, 'gz MB', gz / 1e6)

# ---------------- official boundaries + region of every defect (optional) ----------------
GEO = None
GD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'geo')
if os.path.exists(os.path.join(GD, 'states_s.json')):
    import shapely
    from shapely.geometry import shape
    def load(f): return json.load(open(os.path.join(GD, f), encoding='utf-8'))
    def title(x): return ' '.join(w if w in ('&',) else w.capitalize() for w in str(x).split())
    sg, dg, og = load('states_s.json'), load('dist_s.json'), load('india_outline.json')
    for fc in (sg, dg): fc['features'] = [f for f in fc['features'] if f.get('geometry')]
    # a few simplified outlines are not valid shapes (self-touching rings); newer GEOS versions refuse them in the
    # 'within' search below, so only those are repaired (make_valid keeps the same area)
    fix = lambda g: g if g.is_valid else shapely.make_valid(g)
    sgeom = [fix(shape(f['geometry'])) for f in sg['features']]; dgeom = [fix(shape(f['geometry'])) for f in dg['features']]
    sname = [title(f['properties'].get('STNAME_SH') or '') for f in sg['features']]
    dname = [title(f['properties'].get('district') or '') for f in dg['features']]
    dstate = [title(f['properties'].get('state') or '') for f in dg['features']]
    ok = la.notna().values
    pts = shapely.points(lo.values[ok], la.values[ok])
    def assign(geoms, nullv, dt):
        out = np.full(len(d), nullv, dtype=dt); sub = np.full(ok.sum(), nullv, dtype=dt)
        tree = shapely.STRtree(geoms); pi, gi = tree.query(pts, predicate='within')
        sub[pi] = gi; out[np.where(ok)[0]] = sub; return out
    rs, rd = assign(sgeom, 255, np.uint8), assign(dgeom, 65535, np.uint16)
    # the district (and its state) of every defect, from its map location, saved next to the Parquet exports: the
    # Ask program reads it, so district questions get the same numbers as the dashboard map
    dn, dsn = np.array(dname + [None], dtype=object), np.array(dstate + [None], dtype=object)
    di = np.where(rd == 65535, len(dname), rd)
    pd.DataFrame({'defect_id': d.defect_id.values, 'district_name': dn[di], 'district_state': dsn[di]}) \
        .to_parquet(os.path.join(D, 'defect_districts_000.parquet'), index=False)
    print('districts: saved for', int((rd != 65535).sum()), 'defects ->', os.path.join(D, 'defect_districts_000.parquet'))
    RB = Blob(); RB.add('s', rs); RB.add('d', rd)
    RB.write(os.path.join(OUT, 'reg.b64'))
    def lab(g): p = g.representative_point(); return [round(p.x, 3), round(p.y, 3)]
    def strip(fc, names, extra=None):
        for k, f in enumerate(fc['features']):
            f['properties'] = {'i': k, 'n': names[k]}
            if extra: f['properties']['s'] = extra[k]
        return fc
    G = dict(states=strip(sg, sname), districts=strip(dg, dname, dstate), outline=og,
             slab=[lab(g) for g in sgeom], dlab=[lab(g) for g in dgeom], reg=RB.meta)
    gj = json.dumps(G, separators=(',', ':')).encode()
    open(os.path.join(OUT, 'geo.b64'), 'w').write(base64.b64encode(gzip.compress(gj, 9)).decode())
    print('geo: located', int((rs != 255).sum()), 'of', int(ok.sum()), 'defects in a state;', int((rd != 65535).sum()), 'in a district; geo MB', os.path.getsize(os.path.join(OUT, 'geo.b64')) / 1e6)

# photo address: photo_url_prefix from the project configuration
IMG_PREFIX = CFG.get('photo_url_prefix', '')
if not IMG_PREFIX:
    print('note: no photo_url_prefix in the project configuration - defect / ATR photo links will not open')
meta = dict(asof=str(max(d.created_at.max(), ins.close_date.max())), epoch='2020-01-01',
            defects=B.meta, dicts=DICTS, projects=P, inspections=I, align=AL, images=IM,
            img_prefix=IMG_PREFIX, exclusion_applied=APPLY_EXCLUSION)
mj = json.dumps(meta, separators=(',', ':')).encode()
open(os.path.join(OUT, 'meta.b64'), 'w').write(base64.b64encode(gzip.compress(mj, 9)).decode())
print('meta raw MB', len(mj) / 1e6, 'b64 MB', os.path.getsize(os.path.join(OUT, 'meta.b64')) / 1e6)
