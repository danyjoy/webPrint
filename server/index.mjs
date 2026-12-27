// Self-hosted mode: serves the built app (dist/) and forwards finished printer
// data to a CUPS print queue, so the app can print over the network instead of
// over a USB cable. No dependencies beyond Node itself and the CUPS command-line
// tools (lp, lpstat), which talk to the CUPS server in CUPS_SERVER.
//
// Environment:
//   PORT            port to listen on (default 8080)
//   CUPS_SERVER     CUPS server, e.g. "cups:631" or "host.docker.internal:631"
//                   (read by lp/lpstat themselves; default: the local CUPS)
//   CUPS_PRINTER    CUPS queue name (default: the server's default printer).
//                   Not PRINTER: the CUPS tools read that one themselves.
//   MAX_UPLOAD_MB   largest print job accepted (default 300)
//   STATIC_DIR      built app to serve (default: ../dist next to this file)
//
// API (used by the app when it finds it; see src/printer/network.ts):
//   GET  /api/printer       -> { name, description, state, connected, accepting, queued, message }
//   GET  /api/health        -> 200 when the printer can print now, 503 otherwise
//   POST /api/jobs?title=…  body = raw printer data (PCL) -> { id }
import { spawn } from 'node:child_process';
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 8080;
const MAX_UPLOAD_BYTES = (Number(process.env.MAX_UPLOAD_MB) || 300) * 1024 * 1024;
const STATIC_DIR = resolve(process.env.STATIC_DIR || fileURLToPath(new URL('../dist', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

// The CUPS tools treat PRINTER/LPDEST as the default queue; an empty value
// (e.g. an unset compose variable) makes them fail, so drop empty ones.
const TOOL_ENV = { ...process.env };
for (const k of ['PRINTER', 'LPDEST']) if (!TOOL_ENV[k]) delete TOOL_ENV[k];

/** Runs a CUPS tool, optionally feeding it a request body, and returns its output. */
function run(cmd, args, input) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: TOOL_ENV });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done(out) : fail(new Error((err || out).trim() || `${cmd} exited with ${code}`))));
    if (input) input.pipe(child.stdin);
    else child.stdin.end();
    child.stdin.on('error', () => undefined);
  });
}

async function printerName() {
  if (process.env.CUPS_PRINTER) return process.env.CUPS_PRINTER;
  const out = await run('lpstat', ['-d']).catch(() => '');
  const m = /destination:\s*(\S+)/.exec(out);
  if (!m) throw new Error('No printer is set up in CUPS yet.');
  return m[1];
}

// CUPS keeps a USB queue "idle" even when the printer is switched off (a
// DeskJet drops off the USB bus when it powers down), so the status would
// still say "ready". For usb:// queues we check the USB bus directly: the
// device URI carries the printer's serial number, and the kernel lists every
// connected USB device's serial under /sys/bus/usb/devices. This only works
// when this container runs on the machine the printer is plugged into (the
// default compose setup); set USB_CHECK=off otherwise.
const USB_SYSFS = '/sys/bus/usb/devices';

/** true / false for a USB printer we could check, null when we can't tell. */
function usbPrinterConnected(deviceUri) {
  if (process.env.USB_CHECK === 'off' || !deviceUri.startsWith('usb://')) return null;
  let serial;
  try {
    serial = new URL(deviceUri).searchParams.get('serial');
  } catch {
    return null;
  }
  if (!serial) return null;
  let entries;
  try {
    entries = readdirSync(USB_SYSFS);
  } catch {
    return null; // no access to the USB bus from here
  }
  return entries.some((d) => {
    try {
      return readFileSync(join(USB_SYSFS, d, 'serial'), 'utf8').trim() === serial;
    } catch {
      return false;
    }
  });
}

async function printerStatus() {
  const name = await printerName();
  const [info, details, accept, jobs, device] = await Promise.all([
    run('lpstat', ['-p', name]),
    run('lpstat', ['-l', '-p', name]).catch(() => ''),
    run('lpstat', ['-a', name]).catch(() => ''),
    run('lpstat', ['-o', name]).catch(() => ''),
    run('lpstat', ['-v', name]).catch(() => ''),
  ]);
  const [first = '', second = ''] = info.split('\n');
  let state = /\bis idle\b/.test(first) ? 'idle' : /\bnow printing\b/.test(first) ? 'printing' : /\bdisabled\b/.test(first) ? 'stopped' : 'unknown';
  const description = (/Description:\s*(.+)/.exec(details) || [])[1]?.trim() || name;
  const uri = (/device for [^:]+:\s*(\S+)/.exec(device) || [])[1] || '';
  const connected = usbPrinterConnected(uri);
  // The printer's status line in CUPS, e.g. "Waiting for printer to become available."
  let message = second.trim();
  if (connected === false && state !== 'stopped') {
    state = 'offline';
    message = 'The printer is switched off or unplugged. Jobs wait in the queue until it is back.';
  }
  return {
    name,
    description,
    state,
    connected,
    accepting: /accepting requests/.test(accept) && !/not accepting/.test(accept),
    queued: jobs.split('\n').filter((l) => l.trim()).length,
    message,
  };
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

async function submitJob(req, res, url) {
  const length = Number(req.headers['content-length'] || 0);
  if (length > MAX_UPLOAD_BYTES) return sendJson(res, 413, { error: 'This print job is too large.' });
  const title = (url.searchParams.get('title') || 'webPrint job').replace(/[^\p{L}\p{N} ._()+-]/gu, '').slice(0, 120) || 'webPrint job';
  const name = await printerName();
  let received = 0;
  req.on('data', (chunk) => {
    received += chunk.length;
    if (received > MAX_UPLOAD_BYTES) req.destroy(new Error('too large'));
  });
  // -o raw: the app already produced finished printer data, so CUPS passes it
  // straight to the printer instead of running it through a driver.
  const out = await run('lp', ['-d', name, '-o', 'raw', '-t', title], req);
  const id = (/request id is (\S+)/.exec(out) || [])[1] || null;
  sendJson(res, 201, { id, printer: name });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = normalize(join(STATIC_DIR, rel));
  if (file !== STATIC_DIR && !file.startsWith(STATIC_DIR + sep)) {
    res.writeHead(403).end();
    return;
  }
  let st;
  try {
    st = statSync(file);
    if (st.isDirectory()) {
      file = join(file, 'index.html');
      st = statSync(file);
    }
  } catch {
    file = join(STATIC_DIR, 'index.html'); // single-page app
    st = statSync(file);
  }
  const hashed = /[.-][A-Za-z0-9_-]{8,}\.(js|css|wasm|mjs)$/.test(file);
  res.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
    'content-length': st.size,
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/printer' && req.method === 'GET') return sendJson(res, 200, await printerStatus());
    // For uptime/status monitors (e.g. a Homepage siteMonitor): 200 when the
    // printer can print right now, 503 when it is off, paused or rejecting jobs.
    if (url.pathname === '/api/health' && req.method === 'GET') {
      const p = await printerStatus();
      const ok = p.accepting && (p.state === 'idle' || p.state === 'printing');
      return sendJson(res, ok ? 200 : 503, { ok, state: p.state, message: p.message });
    }
    if (url.pathname === '/api/jobs' && req.method === 'POST') return await submitJob(req, res, url);
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
    serveStatic(req, res, url);
  } catch (e) {
    console.error(`${req.method} ${url.pathname}: ${e.message}`);
    if (!res.headersSent) sendJson(res, 502, { error: e.message });
    else res.end();
  }
}).listen(PORT, () => {
  console.log(`webPrint listening on :${PORT}, CUPS server ${process.env.CUPS_SERVER || '(local)'}, printer ${process.env.CUPS_PRINTER || '(CUPS default)'}`);
});
