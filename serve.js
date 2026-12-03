// Serves QuickLog to phones on the same network as this computer, for use outside Claude.
// Start it with:  npm run dev        (another port: npm run dev -- 8081)
// Then open the address it prints on the phone, and keep this window open while you work.
// Outside Claude, the phone reads labels itself and records are not saved to your account:
// they stay on the phone. Over plain http the page can't keep an offline copy (sw.js needs https).
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.argv[2] || process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8', PNG = 'image/png';
// Only the app's own files are served, nothing else from this folder.
const FILES = {
  '/': ['index.html', HTML],
  '/index.html': ['index.html', HTML],
  '/i18n.js': ['i18n.js', JS],
  '/app.js': ['app.js', JS],
  '/scan.js': ['scan.js', JS],
  '/sw.js': ['sw.js', JS],
  '/manifest.json': ['manifest.json', 'application/manifest+json; charset=utf-8'],
  '/icons/icon.svg': ['icons/icon.svg', 'image/svg+xml; charset=utf-8'],
  '/icons/icon-180.png': ['icons/icon-180.png', PNG],
  '/icons/icon-192.png': ['icons/icon-192.png', PNG],
  '/icons/icon-512.png': ['icons/icon-512.png', PNG]
};

const server = http.createServer((req, res) => {
  let f = null;
  try { f = FILES[new URL(req.url, 'http://localhost').pathname]; } catch (e) { f = null; }
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  fs.readFile(path.join(__dirname, f[0]), (err, body) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Could not read ' + f[0]);
    }
    res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
});

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? 'Port ' + PORT + ' is already in use. Pick another one, for example: npm run dev -- 8081'
    : 'Could not start: ' + e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const urls = [];
  if (HOST === '0.0.0.0' || HOST === '::') {
    const nets = os.networkInterfaces(), all = [];
    for (const name of Object.keys(nets)) {
      for (const a of nets[name] || []) {
        if (!a.internal && (a.family === 'IPv4' || a.family === 4) && !a.address.startsWith('169.254.')) all.push({ name, ip: a.address });
      }
    }
    // Virtual adapters (Hyper-V, WSL, VirtualBox, VMware, Docker) can't be reached from a phone.
    const real = all.filter(x => !/vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|vboxnet/i.test(x.name));
    for (const x of (real.length ? real : all)) urls.push('  http://' + x.ip + ':' + PORT + '   (' + x.name + ')');
  } else {
    urls.push('  http://' + HOST + ':' + PORT);
  }
  console.log('\nQuickLog is running.');
  if (urls.length) {
    console.log('On the phone, connected to the same network, type this in Safari:');
    console.log(urls.join('\n'));
    if (urls.length > 1) console.log('Use the one for this computer\'s Wi-Fi or Ethernet connection.');
    console.log('If the phone can\'t open it, the Windows firewall or the network is blocking it.');
  } else {
    console.log('No network address found. Connect this computer to the network and start it again.');
  }
  console.log('Keep this window open and the computer awake. Ctrl+C stops it.\n');
});
