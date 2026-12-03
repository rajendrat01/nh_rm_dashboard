"""Rebuild only dashboard\\site\\app.js and app.css from build\\app (same order and fonts as build_site.py).
Use after changing the page code when the data and libraries are unchanged (no build\\enc or libs needed).
Usage: python build_app_js.py [site_dir]      default: ..\\dashboard\\site"""
import os, sys
B = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(B, '..', 'dashboard', 'site')
FILES = ['core.js', 'ui.js', 'pulse.js', 'map.js', 'monthly.js', 'regional.js', 'defects.js', 'inspections.js', 'ask.js', 'guide.js', 'projects.js']
js = '\n'.join(open(os.path.join(B, 'app', f), encoding='utf-8').read() for f in FILES)
with open(os.path.join(out, 'app.js'), 'w', encoding='utf-8') as f:
    f.write(js)
# app.css = the @font-face lines build_site.py wrote (kept from the current file) + build\app\app.css
css_path = os.path.join(out, 'app.css')
faces = [l for l in open(css_path, encoding='utf-8').read().split('\n') if l.startswith('@font-face')] if os.path.exists(css_path) else []
with open(css_path, 'w', encoding='utf-8') as f:
    f.write('\n'.join(faces + [open(os.path.join(B, 'app', 'app.css'), encoding='utf-8').read()]))
print('app.js', round(len(js) / 1e3), 'KB and app.css written to', os.path.abspath(out))
