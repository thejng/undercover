// The server: web pages, WebSockets and the clock. All rules live in game.js.
import http from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import qrcode from 'qrcode-generator';
import * as G from './game.js';
import { openStore } from './store.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
// Changes whenever a page file changes, so an open phone knows that it is out of date.
const VERSION = ['app.js', 'face.js', 'card.js', 'style.css', 'index.html']
  .reduce((h, f) => h.update(fs.readFileSync(path.join(PUBLIC, f))), createHash('sha1')).digest('hex').slice(0, 10);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const MAX_ROOMS = 2000;
const HOUR = 3_600_000;

export function lanAddress() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/virtual|vethernet|vmware|vbox|wsl|docker|tailscale|zerotier|loopback|vpn|tap|tun/i.test(name)) continue;
    for (const a of list) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) found.push({ name, ip: a.address });
  }
  const score = (a) => (/wi-?fi|wlan|en0/i.test(a.name) ? 2 : 0) + (/^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.ip) ? 1 : 0);
  found.sort((a, b) => score(b) - score(a));
  return found[0]?.ip ?? null;
}

const isLocalHost = (h) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h);

export function createApp({ dataFile, now = Date.now, rng, tickMs = 1000, publicUrl = null, awakeMs = 5 * 60_000 } = {}) {
  const store = openStore(dataFile);
  const rooms = store.load();
  const sockets = new Map(); // room code -> Map(player id -> Set of sockets)
  for (const room of rooms.values()) G.wake(room, now());

  // Host header that phones can really reach: "localhost" only works on this laptop.
  function baseUrl(req) {
    const host = String(req.headers.host ?? '');
    if (!/^[\w.\-[\]:]+$/.test(host)) return 'http://localhost';
    const ip = isLocalHost(host) && lanAddress();
    if (ip) return `http://${ip}:${host.split(':').pop()}`;
    const https = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
    return `${https ? 'https' : 'http'}://${host}`;
  }

  const server = http.createServer((req, res) => {
    const send = (status, type, body, headers = {}) => {
      res.writeHead(status, {
        'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        'cache-control': 'no-cache', ...headers,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'text/plain', 'Not allowed');
    let url;
    try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(400, 'text/plain', 'Bad address'); }

    if (url === '/healthz') return send(200, 'text/plain', 'ok');
    const qr = url.match(/^\/qr\/(\d{5})\.svg$/);
    if (qr) {
      const code = qrcode(0, 'M');
      code.addData(`${baseUrl(req)}/${qr[1]}`);
      code.make();
      return send(200, TYPES['.svg'], code.createSvgTag({ cellSize: 4, margin: 8, scalable: true }));
    }
    const wanted = url === '/' || /^\/\d{5}$/.test(url) ? 'index.html' : url.slice(1);
    const file = path.resolve(PUBLIC, wanted);
    if (!file.startsWith(path.resolve(PUBLIC) + path.sep)) return send(404, 'text/plain', 'Not found');
    fs.readFile(file, (err, body) => {
      if (err) return send(404, 'text/plain; charset=utf-8', 'Not found');
      const cache = wanted.startsWith('fonts/') ? { 'cache-control': 'public, max-age=31536000, immutable' } : {};
      // Phones ask "has this changed?" and usually get a tiny "no" instead of the whole file.
      const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
      if (String(req.headers['if-none-match'] ?? '').replace(/^W\//, '') === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache', ...cache }); return res.end(); }
      send(200, TYPES[path.extname(file)] ?? 'application/octet-stream', body, { etag, ...cache });
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });

  const say = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  function push(room) {
    store.save(rooms);
    const t = now();
    for (const [id, set] of sockets.get(room.code) ?? []) {
      const p = room.players[id];
      if (!p || p.status === 'left') {
        for (const ws of set) { ws.seat = null; say(ws, { t: 'gone', reason: 'removed' }); }
        sockets.get(room.code).delete(id);
        continue;
      }
      const base = G.viewFor(room, id, t);
      for (const ws of set) say(ws, { t: 'state', view: { ...base, joinUrl: `${ws.base}/${room.code}` } });
    }
  }

  function sit(ws, room, player) {
    unsit(ws);
    ws.seat = { code: room.code, id: player.id };
    if (!sockets.has(room.code)) sockets.set(room.code, new Map());
    const seats = sockets.get(room.code);
    if (!seats.has(player.id)) seats.set(player.id, new Set());
    seats.get(player.id).add(ws);
    G.setOnline(room, player.id, true, now());
    say(ws, { t: 'seat', code: room.code, token: player.token });
    push(room);
  }

  function unsit(ws) {
    if (!ws.seat) return;
    const { code, id } = ws.seat;
    ws.seat = null;
    const set = sockets.get(code)?.get(id);
    set?.delete(ws);
    if (set?.size) return; // the same seat is still open in another tab
    sockets.get(code)?.delete(id);
    const room = rooms.get(code);
    if (room?.players[id]) { G.setOnline(room, id, false, now()); push(room); }
  }

  function drop(code) {
    for (const set of sockets.get(code)?.values() ?? []) for (const ws of set) { ws.seat = null; say(ws, { t: 'gone', reason: 'closed' }); }
    sockets.delete(code);
    rooms.delete(code);
    store.save(rooms);
  }

  const findRoom = (raw) => {
    const room = rooms.get(String(raw ?? '').trim().toUpperCase());
    if (!room) throw new G.GameError('no_room', 'No game with that PIN. Check the five numbers.');
    return room;
  };

  function enter(ws, m) {
    const t = now();
    if (m.t === 'create') {
      if (rooms.size >= MAX_ROOMS) throw new G.GameError('busy', 'Too many games are running. Try again later.');
      let code;
      do code = G.makeCode(); while (rooms.has(code));
      const { room, player } = G.createRoom(code, m.name, t, m.avatar);
      rooms.set(code, room);
      return sit(ws, room, player);
    }
    if (m.t === 'find') return say(ws, { t: 'found', code: findRoom(m.code).code });
    if (m.t === 'join') { const room = findRoom(m.code); return sit(ws, room, G.join(room, m.name, t, m.avatar)); }
    if (m.t === 'pin') {
      const room = findRoom(m.code);
      const player = G.rejoinWithPin(room, m.name, m.pin, t);
      for (const old of [...(sockets.get(room.code)?.get(player.id) ?? [])]) {
        old.seat = null;
        say(old, { t: 'gone', reason: 'moved' });
      }
      sockets.get(room.code)?.delete(player.id);
      return sit(ws, room, player);
    }
    // resume: same phone, after a lock, refresh or restart
    const room = rooms.get(String(m.code ?? ''));
    const player = room && G.findByToken(room, m.token);
    if (!player) return say(ws, { t: 'gone', reason: 'expired' });
    sit(ws, room, player);
  }

  function act(room, id, m) {
    const t = now();
    switch (m.t) {
      case 'minutes': return G.setMinutes(room, id, m.minutes);
      case 'mode': return G.setMode(room, id, m.mode);
      case 'lives': return G.setLives(room, id, m.lives);
      case 'avatar': return G.setAvatar(room, id, m.avatar);
      case 'own': return G.addOwn(room, id, m.text);
      case 'own-ok': return G.allowOwn(room, id, m.id);
      case 'own-drop': return G.dropOwn(room, id, m.id);
      case 'start': return G.start(room, id, t, rng);
      case 'claim': return G.claim(room, id, m.assignment, t);
      case 'answer': return G.answer(room, id, m.id, m.yes === true, t, rng);
      case 'withdraw': return G.withdraw(room, id, m.id, t, rng);
      case 'vote': return G.vote(room, id, m.id, m.choice, t, rng);
      case 'swap': return G.swapMission(room, id, m.assignment, rng);
      case 'leave': return G.leave(room, id, t, rng);
      case 'remove': return G.remove(room, id, String(m.id), t, rng);
      case 'end': return G.endEarly(room, id, t);
      case 'again': return G.playAgain(room, id);
      default: throw new G.GameError('unknown', 'Your game is out of date. Refresh the page.');
    }
  }

  wss.on('connection', (ws, req) => {
    ws.base = baseUrl(req);
    ws.alive = true;
    ws.budget = 30;
    say(ws, { t: 'version', v: VERSION });
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => unsit(ws));
    ws.on('message', (data) => {
      if (--ws.budget < 0) return ws.budget < -100 ? ws.terminate() : undefined;
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'ping') return say(ws, { t: 'pong' });
      try {
        if (['create', 'join', 'find', 'pin', 'resume'].includes(m.t)) return enter(ws, m);
        const room = ws.seat && rooms.get(ws.seat.code);
        if (!room) return say(ws, { t: 'gone', reason: 'expired' });
        G.tick(room, now(), rng); // settle anything whose time ran out before this tap
        act(room, ws.seat.id, m);
        room.touchedAt = now();
        push(room);
        if (G.isEmpty(room)) drop(room.code);
      } catch (e) {
        if (!(e instanceof G.GameError)) { console.error(e); return say(ws, { t: 'error', code: 'server', message: 'Something went wrong. Try again.' }); }
        say(ws, { t: 'error', code: e.code, message: e.message, ...e.extra });
        const room = ws.seat && rooms.get(ws.seat.code);
        if (room) push(room); // the phone may have been looking at something old
      }
    });
  });

  const clock = setInterval(() => {
    const t = now();
    for (const room of rooms.values()) {
      if (G.tick(room, t, rng)) push(room);
      const quiet = t - Math.max(room.touchedAt, room.endsAt ?? 0);
      const busy = sockets.get(room.code)?.size;
      if (!busy && quiet > (room.phase === 'lobby' ? 2 * HOUR : 6 * HOUR)) drop(room.code);
    }
    for (const ws of wss.clients) ws.budget = Math.min(30, ws.budget + 10);
  }, tickMs);

  // A locked phone often vanishes without saying goodbye. Notice within 40 s.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 20_000);

  // Free hosts sleep after some quiet minutes and wipe their files. Phones are mostly locked
  // during a match, so while one is running the server visits its own public address.
  const awake = publicUrl && setInterval(() => {
    if (![...rooms.values()].some((r) => r.phase === 'playing')) return;
    fetch(`${publicUrl}/healthz`, { signal: AbortSignal.timeout(30_000) }).then((r) => r.text()).catch((e) => console.error('Keep-awake visit failed:', e.message));
  }, awakeMs);

  return {
    server, rooms,
    listen: (port, host = '0.0.0.0') => new Promise((ok, no) => {
      server.once('error', no);
      server.listen(port, host, () => ok(server.address().port));
    }),
    close: () => new Promise((ok) => {
      clearInterval(clock);
      clearInterval(heartbeat);
      if (awake) clearInterval(awake);
      store.save(rooms);
      store.flush();
      for (const ws of wss.clients) { ws.removeAllListeners('close'); ws.terminate(); }
      wss.close();
      server.close(ok);
      server.closeAllConnections?.();
    }),
  };
}
