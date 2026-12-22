import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp, lanAddress } from '../src/app.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'undercover-')), 'rooms.json');

function phone(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const p = { ws, view: null, seat: null, errors: [], gone: null, raw: [] };
  ws.on('message', (d) => {
    p.raw.push(String(d));
    const m = JSON.parse(d);
    if (m.t === 'state') p.view = m.view;
    if (m.t === 'seat') p.seat = m;
    if (m.t === 'error') p.errors.push(m);
    if (m.t === 'gone') p.gone = m.reason;
    if (m.t === 'version') p.version = m.v;
    if (m.t === 'found') p.found = m.code;
  });
  p.send = (m) => ws.send(JSON.stringify(m));
  p.open = new Promise((ok) => ws.on('open', ok));
  return p;
}
async function until(fn, what = 'condition') {
  for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 15)); }
  throw new Error(`Timed out: ${what}`);
}
async function table(port, names) {
  const phones = [];
  for (const name of names) {
    const p = phone(port);
    await p.open;
    p.send(phones.length ? { t: 'join', code: phones[0].seat.code, name } : { t: 'create', name });
    await until(() => p.view, `${name} joined`);
    phones.push(p);
  }
  return phones;
}

test('a match over real sockets: restart in the middle, same seats, no leaks', async (t) => {
  const dataFile = tmp();
  let app = createApp({ dataFile, tickMs: 50 });
  t.after(() => app.close());
  let port = await app.listen(0, '127.0.0.1');
  const names = ['Aman', 'Riya', 'Kabir', 'Zoya'];
  let phones = await table(port, names);
  phones[1].send({ t: 'start' });
  await until(() => phones[1].errors.length);
  assert.equal(phones[1].errors[0].code, 'host');
  phones[0].send({ t: 'start' });
  await until(() => phones.every((p) => p.view.secret));
  const before = phones.map((p) => p.view.secret);
  const hunter = phones[0];
  hunter.send({ t: 'claim', assignment: hunter.view.secret.assignment });
  const target = phones[names.indexOf(hunter.view.secret.target)];
  await until(() => target.view.incoming);

  await app.close();
  app = createApp({ dataFile, tickMs: 50 });
  port = await app.listen(0, '127.0.0.1');
  const seats = phones.map((p) => p.seat);
  phones = [];
  for (const s of seats) { const p = phone(port); await p.open; p.send({ t: 'resume', code: s.code, token: s.token }); phones.push(p); }
  await until(() => phones.every((p) => p.view));
  assert.deepEqual(phones.map((p) => p.view.secret), before);
  const t2 = phones[names.indexOf(before[0].target)];
  t2.send({ t: 'answer', id: t2.view.incoming.id, yes: true });
  await until(() => t2.view.me.status === 'out' && phones[0].view.me.kills === 1);
  assert.equal(t2.view.gotBy.name, 'Aman');

  // Everything each phone was ever sent, checked against everybody's starting mission.
  phones.forEach((p, i) => before.forEach((s, j) => {
    if (i === j || p === t2) return;
    assert.ok(!p.raw.some((r) => r.includes(JSON.stringify(s.mission).slice(1, -1))), `${names[i]} was sent ${names[j]}'s mission`);
  }));
  for (const p of phones) p.ws.close();
});

test('moving a seat with the PIN signs the old phone out', async (t) => {
  const app = createApp({ dataFile: tmp(), tickMs: 50 });
  t.after(() => app.close());
  const port = await app.listen(0, '127.0.0.1');
  const [a, b] = await table(port, ['Aman', 'Riya']);
  const fresh = phone(port);
  await fresh.open;
  fresh.send({ t: 'pin', code: a.seat.code.toLowerCase(), name: 'riya', pin: b.view.me.pin });
  await until(() => fresh.view && b.gone);
  assert.equal(b.gone, 'moved');
  assert.equal(fresh.view.me.id, b.view.me.id);
  await until(() => a.view.players[1].online);
  fresh.send({ t: 'leave' });
  await until(() => fresh.gone && a.view.players.length === 1);
});

test('a game PIN can be checked before joining, and every phone learns the page version', async (t) => {
  const app = createApp({ dataFile: tmp(), tickMs: 50 });
  t.after(() => app.close());
  const port = await app.listen(0, '127.0.0.1');
  const [host] = await table(port, ['Aman']);
  assert.match(host.seat.code, /^[1-9]\d{4}$/);
  const p = phone(port);
  await p.open;
  p.send({ t: 'find', code: '00000' });
  await until(() => p.errors.length);
  assert.equal(p.errors[0].code, 'no_room');
  p.send({ t: 'find', code: ` ${host.seat.code} ` });
  await until(() => p.found);
  assert.equal(p.found, host.seat.code);
  assert.equal(p.view, null, 'checking does not join');
  assert.ok(p.version && p.version === host.version);
});

test('junk messages do not break the server', async (t) => {
  const app = createApp({ dataFile: tmp(), tickMs: 50 });
  t.after(() => app.close());
  const port = await app.listen(0, '127.0.0.1');
  const p = phone(port);
  await p.open;
  for (const junk of ['{', '[]', 'null', '1', '{"t":"claim"}', '{"t":"join","code":{"a":1},"name":[]}', '{"t":"resume","code":"__proto__","token":null}', '{"t":"create","name":{}}']) p.ws.send(junk);
  p.send({ t: 'remove', id: '__proto__' });
  p.send({ t: 'answer', id: null });
  p.send({ t: 'ping' });
  await until(() => p.raw.some((r) => r.includes('pong')));
  assert.equal({}.status, undefined);
});

test('pages are served, and files outside the public folder are not', async (t) => {
  const app = createApp({ dataFile: tmp() });
  t.after(() => app.close());
  const port = await app.listen(0, '127.0.0.1');
  const get = (u) => fetch(`http://127.0.0.1:${port}${u}`);
  for (const u of ['/', '/12345', '/app.js', '/style.css', '/sw.js', '/manifest.webmanifest', '/healthz', '/qr/12345.svg', '/icons/icon-192.png']) assert.equal((await get(u)).status, 200, u);
  for (const u of ['/..%2fpackage.json', '/..%5cpackage.json', '/%2e%2e/server.js', '/nothing-here', '/ABCD', '/fonts', '/%']) assert.ok((await get(u)).status >= 400, u);
});

test('a damaged save file does not stop the server', async () => {
  const dataFile = tmp();
  fs.writeFileSync(dataFile, '{"rooms": [');
  const app = createApp({ dataFile });
  assert.equal(app.rooms.size, 0);
  assert.ok(fs.existsSync(`${dataFile}.bad`));
  await app.close();
});

test('keeps a free host awake during a match, and only then', async (t) => {
  let visits = 0;
  const outside = http.createServer((req, res) => { if (req.url === '/healthz') visits++; res.end('ok'); });
  await new Promise((ok) => outside.listen(0, '127.0.0.1', ok));
  const app = createApp({ dataFile: tmp(), publicUrl: `http://127.0.0.1:${outside.address().port}`, awakeMs: 30 });
  t.after(async () => { await app.close(); outside.closeAllConnections(); outside.close(); });
  const phones = await table(await app.listen(0, '127.0.0.1'), ['Aman', 'Riya', 'Kabir']);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(visits, 0, 'lobby: may sleep');
  phones[0].send({ t: 'start' });
  await until(() => visits > 1, 'visits during the match');
  phones[0].send({ t: 'end' });
  await until(() => phones[0].view.phase === 'ended', 'match ended');
  await new Promise((r) => setTimeout(r, 60));
  const before = visits;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(visits, before, 'after the match: may sleep');
});

test('the real server survives being killed without warning', async (t) => {
  const env = { ...process.env, PORT: '38471', DATA_FILE: tmp() };
  let child;
  const boot = () => new Promise((ok, no) => {
    child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    child.stdout.on('data', (d) => { if (String(d).includes('Press Ctrl+C')) ok(); });
    child.on('exit', () => no(new Error('server stopped')));
  });
  const kill = () => new Promise((ok) => { child.once('exit', ok); child.kill('SIGKILL'); });
  t.after(() => kill());
  await boot();
  const phones = await table(38471, ['Aman', 'Riya', 'Kabir']);
  phones[0].send({ t: 'start' });
  await until(() => phones[0].view.secret);
  await new Promise((r) => setTimeout(r, 600)); // saves happen within 0.3 s
  await kill();
  await boot();
  const back = phone(38471);
  await back.open;
  back.send({ t: 'resume', code: phones[0].seat.code, token: phones[0].seat.token });
  await until(() => back.view);
  assert.deepEqual(back.view.secret, phones[0].view.secret);
  back.ws.close();
  const ip = lanAddress();
  if (ip) assert.equal((await fetch(`http://${ip}:38471/healthz`)).status, 200, 'reachable on the Wi-Fi address');
});
