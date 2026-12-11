// ══════════════════════════════════════════════════════════════════════════════
// ⚡ POS — CENTRAL BACKEND HTTP API SERVER
// ══════════════════════════════════════════════════════════════════════════════
// Provides a REST API and static file web server on port 4850 for the
// Electron app (silent printing, local SQLite) and, in LAN mode, other devices.
//
// Security (Phase 2):
//  * Every /api route needs a valid Supabase access token
//    (Authorization: Bearer <jwt>), verified locally against the project's
//    public signing keys (jwt-verify.js).
//  * CORS only for the app's own origins (CRAVE_ALLOWED_ORIGINS adds more).
//  * Listens on 127.0.0.1 only, unless LAN mode is switched on with
//    CRAVE_LAN_MODE=1 (then 0.0.0.0, so phones on the Wi-Fi can reach it).
//  * /api/save-all (overwrite the whole database) and /api/app-users
//    (plain-text passwords) were removed.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const database = require('./database');
const { createVerifier } = require('./jwt-verify');

const DEFAULT_PORT = 4850;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

// Supabase URL: environment first, else the app's generated env-config.js.
function resolveSupabaseUrl() {
  if (process.env.CRAVE_SUPABASE_URL) return process.env.CRAVE_SUPABASE_URL;
  try {
    const text = fs.readFileSync(path.join(__dirname, 'renderer', 'env-config.js'), 'utf8');
    const m = text.match(/window\.CRAVE_ENV\s*=\s*(\{[\s\S]*?\});/);
    if (m) return JSON.parse(m[1]).SUPABASE_URL || '';
  } catch (e) { /* not generated yet */ }
  return '';
}

function isLanMode() {
  return process.env.CRAVE_LAN_MODE === '1' || process.env.CRAVE_LAN_MODE === 'true';
}

// Origins allowed to call the API from a browser. Electron pages loaded from
// file:// send "Origin: null". Without a valid token every call fails anyway.
function defaultAllowedOrigins(port) {
  const list = [`http://localhost:${port}`, `http://127.0.0.1:${port}`, 'null'];
  const extra = String(process.env.CRAVE_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return list.concat(extra);
}

let serverConfig = {
  allowedOrigins: defaultAllowedOrigins(DEFAULT_PORT),
  verifyToken: null,
};

function getWindowsSpoolerPrinters() {
  return new Promise((resolve) => {
    const psCmd = 'Get-CimInstance Win32_Printer | Select-Object Name, Default, PortName, DriverName | ConvertTo-Json -Compress';
    exec(`powershell -NoProfile -Command "${psCmd}"`, { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err || !stdout || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout.trim());
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(list.map(p => ({
          name: p.Name,
          displayName: p.PortName ? `${p.Name} (${p.PortName})` : p.Name,
          isDefault: !!p.Default,
          port: p.PortName || '',
          driver: p.DriverName || '',
          isThermal: /pos|thermal|receipt|80|58|xprinter|epson|citizen|star|bixolon/i.test(p.Name)
        })));
      } catch (e) {
        resolve([]);
      }
    });
  });
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin && serverConfig.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// Returns the token payload, or sends 401 and returns null.
async function authenticate(req, res) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) { sendJson(res, 401, { error: 'Sign in required' }); return null; }
  try {
    return await serverConfig.verifyToken(token);
  } catch (err) {
    sendJson(res, 401, { error: 'Invalid or expired session' });
    return null;
  }
}

function sendNotFound(res, message) {
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, error: message }));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      body += chunk.toString();
      if (body.length > MAX_BODY_BYTES) {
        tooLarge = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(reqPath, res) {
  let relativePath = reqPath === '/' ? '/renderer/index.html' : reqPath;
  if (relativePath.startsWith('/renderer')) {
    relativePath = relativePath.replace('/renderer', '');
  }
  const rendererDir = path.join(__dirname, 'renderer');
  let filePath = path.join(rendererDir, relativePath);

  // Never serve anything outside renderer/.
  if (!filePath.startsWith(rendererDir + path.sep) ||
      !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(rendererDir, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
  };

  const contentType = mimeTypes[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    res.end(data);
  });
}

async function handleApiRequest(req, res, urlPath) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const user = await authenticate(req, res);
  if (!user) return;

  try {
    // ── Health Check ──
    if (urlPath === '/api/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', app: require('./package.json').productName, empty: database.isDbEmpty() }));
      return;
    }

    // ── Get All Data ──
    if (urlPath === '/api/data' && req.method === 'GET') {
      const data = database.getAllData();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data }));
      return;
    }

    // ── Printers API ──
    if (urlPath === '/api/printers' && req.method === 'GET') {
      let printers = [];
      if (process.platform === 'win32') {
        printers = await getWindowsSpoolerPrinters();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(printers));
    }

    if (urlPath === '/api/print' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const html = body.html || '';
      const deviceName = body.deviceName || '';
      try {
        let electronApp;
        try { electronApp = require('electron'); } catch (e) {}
        if (electronApp && electronApp.BrowserWindow) {
          const { BrowserWindow } = electronApp;
          const printWin = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
          const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
          printWin.loadURL(dataUrl);
          printWin.webContents.on('did-finish-load', () => {
            const printOptions = { silent: true, printBackground: true, margins: { marginType: 'none' } };
            if (deviceName) printOptions.deviceName = deviceName;
            printWin.webContents.print(printOptions, (success) => {
              try { printWin.destroy(); } catch (e) {}
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success }));
            });
          });
          return;
        }
      } catch (err) {
        console.warn('Server silent print error:', err);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, message: 'Print command processed' }));
    }

    // ── Specific Entity Handlers ──
    if (urlPath === '/api/orders' || urlPath.startsWith('/api/orders/')) {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getOrders()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveOrders(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
      if (req.method === 'PUT') {
        const orderId = decodeURIComponent(urlPath.replace('/api/orders/', ''));
        const body = await parseJsonBody(req);
        const allOrders = database.getOrders();
        const index = allOrders.findIndex(o => String(o.id) === String(orderId));
        if (index === -1) return sendNotFound(res, `Order ${orderId} not found`);
        if (body.status === 'completed' || body.status === 'rejected') {
          allOrders.splice(index, 1);
        } else {
          Object.assign(allOrders[index], body, { id: allOrders[index].id });
        }
        database.saveOrders(allOrders);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
      if (req.method === 'DELETE') {
        const orderId = decodeURIComponent(urlPath.replace('/api/orders/', ''));
        const allOrders = database.getOrders();
        const remaining = allOrders.filter(o => String(o.id) !== String(orderId));
        if (remaining.length === allOrders.length) return sendNotFound(res, `Order ${orderId} not found`);
        database.saveOrders(remaining);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath.startsWith('/api/unpaid-bills/') && req.method === 'DELETE') {
      const billKey = urlPath.replace('/api/unpaid-bills/', '');
      const unpaid = database.getUnpaidBills();
      delete unpaid[billKey];
      database.saveUnpaidBills(unpaid);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true }));
    }

    // ── Update one table (status / persons / reservation) ──
    if (urlPath.startsWith('/api/tables/') && req.method === 'PUT') {
      const tableId = decodeURIComponent(urlPath.replace('/api/tables/', ''));
      const body = await parseJsonBody(req);
      const allTables = database.getTables();
      const target = allTables.find(t => String(t.id) === String(tableId));
      if (!target) return sendNotFound(res, `Table ${tableId} not found`);
      for (const field of ['status', 'persons', 'seats', 'reservedFor', 'reservedTime']) {
        if (body[field] !== undefined) target[field] = body[field];
      }
      database.saveTables(allTables);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, table: target }));
    }

    if (urlPath === '/api/tables') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getTables()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveTables(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/menu-items') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getMenuItems()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveMenuItems(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/menu-categories') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getMenuCategories()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveMenuCategories(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/deals') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getDeals()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveDeals(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/inventory') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getInventory()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveInventory(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/employees') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getEmployees()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveEmployees(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/petty-cash') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getPettyCash()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.savePettyCash(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/sales-ledger') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getSalesLedger()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveSalesLedger(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/expense-ledger') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getExpenseLedger()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveExpenseLedger(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/settings') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getSettings()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveSettings(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    if (urlPath === '/api/cancelled-orders') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(database.getCancelledOrders()));
      }
      if (req.method === 'POST') {
        const body = await parseJsonBody(req);
        database.saveCancelledOrders(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint not found' }));
  } catch (err) {
    if (err && err.statusCode === 413) return sendJson(res, 413, { error: 'Payload too large' });
    console.error('API Error:', err);
    sendJson(res, 500, { error: 'Server error' });
  }
}

// options (tests): host, allowedOrigins, verifyToken(token) → payload.
function startServer(port = DEFAULT_PORT, options = {}) {
  const host = options.host || (isLanMode() ? '0.0.0.0' : '127.0.0.1');
  serverConfig = {
    allowedOrigins: options.allowedOrigins || defaultAllowedOrigins(port),
    verifyToken: options.verifyToken || createVerifier({
      supabaseUrl: resolveSupabaseUrl(),
      cacheFile: path.join(os.tmpdir(), 'crave-station-jwks.json'),
    }),
  };
  return new Promise((resolve) => {
    database.initDatabase();

    const server = http.createServer((req, res) => {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const urlPath = parsedUrl.pathname;

      if (urlPath.startsWith('/api/')) {
        handleApiRequest(req, res, urlPath);
      } else {
        serveStaticFile(urlPath, res);
      }
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`ℹ️ Backend HTTP Server already running on port ${port}. Using existing server instance.`);
        resolve(false);
      } else {
        console.error('Server error:', err);
        resolve(false);
      }
    });

    server.listen(port, host, () => {
      activeServer = server;
      console.log(`🚀 Backend HTTP API Server listening on http://${host}:${port}${host === '0.0.0.0' ? ' (LAN mode)' : ''}`);
      resolve(true);
    });
  });
}

let activeServer = null;

// Stops the server started by startServer() (used by tests).
function stopServer() {
  return new Promise((resolve) => {
    if (!activeServer) return resolve();
    const server = activeServer;
    activeServer = null;
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close(() => resolve());
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer, stopServer, DEFAULT_PORT };
