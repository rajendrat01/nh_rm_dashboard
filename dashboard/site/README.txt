Highway Pulse - NHAI Road Maintenance dashboard (site version)

The page and the data are separate:
  index.html, app.js, app.css, lib/, fonts/, assets/   the dashboard itself (about 2.5 MB of code; no data)
  data/                                                the data snapshot, loaded when the page opens
  config.js                                            where the page looks for data (dataUrl)

How to open
  1. On a PC: double-click index.html. Keep the data folder next to it.
     (Opened from disk, the browser reads data/*.js.)
  2. On a server: copy the whole folder to any web server (IIS, nginx, Apache, or
     "python -m http.server" for testing) and open http://<server>/index.html.
     (Over http the page reads the smaller data/*.bin files; the *.js copies can be deleted there.)

Updating the data
  Replace the files in data/ with a new build. The page itself does not change.
  To load data from another place (a data server or API), change dataUrl in config.js,
  e.g.  window.HP_CONFIG = { dataUrl: 'https://<server>/rm-data/' };
