"""Build the dashboard as a small site: index.html + app files + a separate data folder.
Usage: python build_site.py <enc_dir> <out_dir>
  enc_dir  output of build_data.py (meta.b64, defects.b64, ...)
  out_dir  folder to publish; open index.html (works from disk) or serve the folder over http."""
import sys, os, shutil, base64, gzip, glob, json, time
B = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.join(B, '..', 'libs', 'node_modules')
enc, out = sys.argv[1], sys.argv[2]
VER = time.strftime('%Y%m%d%H%M')
rd = lambda p: open(p, encoding='utf-8').read()
def wr(rel, data, mode='w'):
    p = os.path.join(out, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, mode, **({} if 'b' in mode else {'encoding': 'utf-8'})) as f: f.write(data)
# the folder is rebuilt from scratch; its hand-written README.txt is kept
keep = rd(os.path.join(out, 'README.txt')) if os.path.exists(os.path.join(out, 'README.txt')) else None
if os.path.exists(out): shutil.rmtree(out)
os.makedirs(out)
if keep is not None: wr('README.txt', keep)
# libraries
shutil.copy(os.path.join(LIB, 'maplibre-gl', 'dist', 'maplibre-gl.js'), os.path.join(out, 'lib') if os.makedirs(os.path.join(out, 'lib'), exist_ok=True) is None else '')
shutil.copy(os.path.join(LIB, 'maplibre-gl', 'dist', 'maplibre-gl.css'), os.path.join(out, 'lib'))
shutil.copy(os.path.join(LIB, 'deck.gl', 'dist.min.js'), os.path.join(out, 'lib', 'deck.min.js'))
# fonts
FS = os.path.join(LIB, '@fontsource'); faces = []
for fam, pkg, ws in [('Source Serif 4', 'source-serif-4', (500, 600, 700)), ('Inter', 'inter', (400, 500, 600, 700))]:
    for w in ws:
        fn = f'{pkg}-latin-{w}-normal.woff2'; os.makedirs(os.path.join(out, 'fonts'), exist_ok=True)
        shutil.copy(os.path.join(FS, pkg, 'files', fn), os.path.join(out, 'fonts', fn))
        faces.append("@font-face{font-family:'%s';font-style:normal;font-weight:%d;font-display:swap;src:url(fonts/%s) format('woff2')}" % (fam, w, fn))
wr('app.css', '\n'.join(faces) + '\n' + rd(os.path.join(B, 'app', 'app.css')) + '\n' + rd(os.path.join(B, 'app', 'pbi.css')))
# app code
js = '\n'.join(rd(os.path.join(B, 'app', f)) for f in ['core.js', 'ui.js', 'pulse.js', 'map.js', 'monthly.js', 'regional.js', 'defects.js', 'inspections.js', 'ask.js', 'guide.js', 'chat.js', 'pbi.js', 'projects.js'])
wr('app.js', js)
# assets
os.makedirs(os.path.join(out, 'assets', 'photos'), exist_ok=True)
shutil.copy(os.path.join(B, 'assets', 'nhai_mark.png'), os.path.join(out, 'assets'))
photos = sorted(glob.glob(os.path.join(B, 'assets', 'photos', '*.jpg')))
for p in photos: shutil.copy(p, os.path.join(out, 'assets', 'photos'))
ORDER = [9, 7, 3, 4, 2, 5, 8, 6, 1]
names = [os.path.basename(p) for p in photos]
if len(names) == 9: names = [names[i - 1] for i in ORDER]
# data: .bin (gzip binary, for http) + .js (same data for opening from disk)
sizes = {}
for n in ['meta', 'defects', 'images', 'align', 'geo', 'reg']:
    src = os.path.join(enc, n + '.b64')
    if not os.path.exists(src): continue
    b64 = rd(src).strip(); gz = base64.b64decode(b64)
    wr(f'data/{n}.bin', gz, 'wb')
    wr(f'data/{n}.js', 'window.HP_DATA=window.HP_DATA||{};window.HP_DATA[%s]="%s";' % (json.dumps(n), b64))
    sizes[n] = round(len(gz) / 1e6, 2)
wr('data/manifest.json', json.dumps({'built': VER, 'files_mb': sizes}, indent=1))
# config: where the data comes from (change dataUrl to point at a data server / API)
wr('config.js', "// Dashboard settings. dataUrl = folder or URL that holds meta/defects/... files. askUrl = address of the Ask program.\nwindow.HP_CONFIG = { dataUrl: 'data/', askUrl: 'api', version: '%s' };\n" % VER)
# page
shell = rd(os.path.join(B, 'app', 'shell.html')).replace('__NHAI_MARK__', 'assets/nhai_mark.png').replace('__ROAD_ART__', rd(os.path.join(B, 'assets', 'road.svg')))
shell = shell.replace('__PHOTOS__', json.dumps(['assets/photos/' + n for n in names])).replace('__VER__', VER)
wr('index.html', shell)
tot = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(out) for f in fs)
print('index.html', round(os.path.getsize(os.path.join(out, 'index.html')) / 1e3), 'KB | app.js', round(os.path.getsize(os.path.join(out, 'app.js')) / 1e3), 'KB | data .bin MB', sizes, '| folder total', round(tot / 1e6, 1), 'MB')
