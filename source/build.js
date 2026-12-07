// Builds both versions from one source:
//   index.html  - the claude.ai prototype (test clock, sample family, test bar)
//   dist/       - the real app for GitHub Pages (phone clock, starts empty, works offline)
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const src = fs.readFileSync('app.src.html', 'utf8');
const eng = fs.readFileSync('engine.js', 'utf8'), imp = fs.readFileSync('importer.js', 'utf8');
const inline = s => s.replace('/*ENGINE*/', () => eng).replace('/*IMPORTER*/', () => imp);

// Prototype
fs.writeFileSync('index.html', inline(src).replace('<!--PRODHEAD-->\n', ''));
console.log('prototype index.html', fs.statSync('index.html').size, 'bytes');

// Real app
const head = [
  '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; connect-src \'self\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">',
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="apple-touch-icon" href="icon-180.png">',
  '<link rel="icon" href="icon-192.png">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="theme-color" content="#a7dbf5">'
].join('\n');
let prod = inline(src)
  .replace(/<!--TEST-->[\s\S]*?<!--\/TEST-->/g, '')
  .replace('<!--PRODHEAD-->', head)
  .replace('const PROD = /*PROD*/false;', 'const PROD = true;');
if (/<!--\/?TEST-->|\/\*PROD\*\/|fonts\.googleapis/.test(prod)) throw new Error('prod build still has test-only parts');
const appVer = (prod.match(/const VERSION = PROD \? '([^']+)'/) || [])[1];
if (!appVer) throw new Error('no VERSION found');
const out = 'dist';
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), prod);
const hash = crypto.createHash('sha256').update(prod).digest('hex').slice(0, 10);
const files = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
fs.writeFileSync(path.join(out, 'sw.js'), `// Pepper's Med Tracker: keeps the app on the phone so it opens with no signal.
// A new build changes BUILD below, which is how the phone notices an update.
const BUILD = '${appVer}-${hash}';
const CACHE = 'ppt-' + BUILD;
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', e => {
  // Fetch fresh copies (not the browser's HTTP cache), so a new build never caches old files.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
  // No skipWaiting here: the new version waits until someone taps Update in the app.
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.indexOf('ppt-') === 0 && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // other sites (the family Sheet, later) are never cached
  if (req.mode === 'navigate') { e.respondWith(caches.match('./index.html').then(r => r || fetch(req))); return; }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});
`);
fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  id: './', name: "Pepper's Med Tracker", short_name: "Pepper's Med Tracker", start_url: './', scope: './', display: 'standalone',
  background_color: '#a7dbf5', theme_color: '#a7dbf5',
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }]
}, null, 2) + '\n');
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('real app dist/index.html', fs.statSync(path.join(out, 'index.html')).size, 'bytes, build', appVer + '-' + hash);
