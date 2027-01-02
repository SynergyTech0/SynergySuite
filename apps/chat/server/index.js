const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const db = require('./db');
const api = require('./api');
const hub = require('./ws');
const compliance = require('./compliance');
const teams = require('./teams');
const planner = require('./planner');
const plannerBot = require('./planner-bot');
const suiteApps = require('./apps');
const hooks = require('./hooks');
const files = require('./files');
const people = require('./people');
const later = require('./later');
const ai = require('./ai');
const huddles = require('./huddles');
const canvas = require('./canvas');
const templates = require('./templates');
const guests = require('./guests');

const { identify, optionsFromEnv } = require('@synergy/identity');
const { baseApp, errorHandler, serveSpa } = require('@synergy/server');
const { portFor } = require('@synergy/config');

const PORT = portFor('chat');
const identityOptions = optionsFromEnv();

// Identity comes from oauth2-proxy, which owns these headers end-to-end.
// In dev (DEV_USER_EMAIL set), an x-dev-user header or ?as= query simulates users per tab.
// Shared by the HTTP API and the WebSocket upgrade, which Express middleware doesn't see.
function identifyRequest(req) {
  const as = new URL(req.url, 'http://x').searchParams.get('as');
  return identify(req.headers, { ...identityOptions, devOverride: as });
}

async function main() {
  await db.migrate();

  const app = express();
  app.use('/hooks/github', suiteApps.github);
  baseApp(app, express);

  // Admin center over the internal network: COMPLIANCE_TOKEN instead of the gateway identity.
  app.use('/api/compliance', compliance.router);
  // Groups app over the internal network: PROXY_SHARED_SECRET, never forwarded by the gateway.
  app.use('/api/svc/huddles', huddles.service);
  app.use('/api/svc/canvas', canvas.service);
  app.use('/api/svc/guests', guests.service);
  app.use('/api/svc', teams.router);

  app.use('/hooks', hooks.incoming);

  app.use('/guest/api', guests.guestRouter, files.router, people.router, later.router, huddles.router, canvas.router, api);
  app.use('/guest/api', (req, res) => res.status(404).json({ error: 'not found' }));

  app.use('/api', async (req, res, next) => {
    try {
      const ident = identifyRequest(req);
      if (!ident) return res.status(401).json({ error: 'unauthenticated' });
      req.identity = ident;
      req.user = await db.upsertUser(ident.email, ident.name);
      next();
    } catch (e) { next(e); }
  });
  app.use('/api/planner', plannerBot.router);
  app.use('/api/planner', planner.router);
  app.use('/api/apps', suiteApps.router);
  app.use('/api/hooks', hooks.router);
  app.use('/api', files.router);
  app.use('/api', people.router);
  app.use('/api', later.router);
  app.use('/api', ai.router);
  app.use('/api', huddles.router);
  app.use('/api', canvas.router);
  app.use('/api', templates.router);
  app.use('/api', guests.router);
  app.use('/api', api);

  app.use(errorHandler('chat'));

  const dist = path.join(__dirname, '..', 'web', 'dist');
  app.get(['/guest', '/guest/*'], (req, res) => {
    res.set({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "frame-ancestors 'none'" });
    res.sendFile(path.join(dist, 'index.html'), { cacheControl: false });
  });
  serveSpa(app, express, dist, { appId: 'chat' });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (req, socket, head) => {
    try {
      if (/^\/guest\/ws(\?|$)/.test(req.url)) {
        const guest = guests.sameSite(req) && await guests.sessionOf(req);
        if (guest) return wss.handleUpgrade(req, socket, head, ws => hub.addClient(ws, guest));
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return socket.destroy();
      }
      if (!req.url.startsWith('/ws')) return socket.destroy();
      const ident = identifyRequest(req);
      if (!ident) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return socket.destroy();
      }
      const user = await db.upsertUser(ident.email, ident.name);
      wss.handleUpgrade(req, socket, head, ws => hub.addClient(ws, user));
    } catch (e) {
      console.error('upgrade error', e);
      socket.destroy();
    }
  });

  server.listen(PORT, () => console.log(`SynergyChat listening on :${PORT}`));
  compliance.startRetentionSweep();
  planner.start();
  plannerBot.start();
  suiteApps.start();
  files.start();
  canvas.start();
  guests.start();
  await later.start();
}

main().catch(e => { console.error(e); process.exit(1); });
