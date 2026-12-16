"""Rebuild the page code of dashboard\\site — app.js, app.css and index.html — from build\\app (same order, fonts
and page frame as build_site.py). Use after changing the page code when the data and libraries are unchanged
(no build\\enc or libs needed).
Usage: python build_app_js.py [site_dir]      default: ..\\dashboard\\site"""
import glob, json, os, sys, time
B = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(B, '..', 'dashboard', 'site')
rd = lambda p: open(p, encoding='utf-8').read()
FILES = ['core.js', 'ui.js', 'pulse.js', 'map.js', 'monthly.js', 'regional.js', 'defects.js', 'inspections.js', 'ask.js', 'guide.js', 'chat.js', 'pbi.js', 'projects.js']
js = '\n'.join(rd(os.path.join(B, 'app', f)) for f in FILES)
with open(os.path.join(out, 'app.js'), 'w', encoding='utf-8') as f:
    f.write(js)
# app.css = the @font-face lines build_site.py wrote (kept from the current file) + build\app\app.css
css_path = os.path.join(out, 'app.css')
faces = [l for l in rd(css_path).split('\n') if l.startswith('@font-face')] if os.path.exists(css_path) else []
with open(css_path, 'w', encoding='utf-8') as f:
    f.write('\n'.join(faces + [rd(os.path.join(B, 'app', 'app.css')) + '\n' + rd(os.path.join(B, 'app', 'pbi.css'))]))
# index.html from the page frame, exactly as build_site.py makes it (photo order, logo, road art), new version stamp
VER = time.strftime('%Y%m%d%H%M')
photos = sorted(glob.glob(os.path.join(B, 'assets', 'photos', '*.jpg')))
ORDER = [9, 7, 3, 4, 2, 5, 8, 6, 1]
names = [os.path.basename(p) for p in photos]
if len(names) == 9: names = [names[i - 1] for i in ORDER]
shell = rd(os.path.join(B, 'app', 'shell.html')).replace('__NHAI_MARK__', 'assets/nhai_mark.png').replace('__ROAD_ART__', rd(os.path.join(B, 'assets', 'road.svg')))
shell = shell.replace('__PHOTOS__', json.dumps(['assets/photos/' + n for n in names])).replace('__VER__', VER)
with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as f:
    f.write(shell)
print('app.js', round(len(js) / 1e3), 'KB, app.css and index.html written to', os.path.abspath(out))
