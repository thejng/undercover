// A whole match in real Chrome: seven separate phones, one server.
// Covers a refresh, a leaver, the host leaving, a dispute, two claims at once and a server restart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { MISSIONS } from '../src/missions.js';
import { launch } from './chrome.mjs';

const shots = fileURLToPath(new URL('./shots/', import.meta.url));
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'undercover-e2e-'));
const dataFile = path.join(tmp, 'rooms.json');

let app = createApp({ dataFile, tickMs: 200 });
const port = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const { browser, close } = await launch();
const phones = [];
const problems = [];
let n = 0;
const ok = (what) => console.log(`  ok  ${what}`);

async function phone(name, size = { width: 390, height: 780 }) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ ...size, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = { name, page, frames: [] };
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ERR_CONNECTION/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  cdp.on('Network.webSocketFrameReceived', (f) => p.frames.push(f.response.payloadData));
  p.text = () => page.evaluate(() => document.getElementById('app').innerText);
  p.see = (t) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout: 8000, polling: 50 }, t)
    .catch(async () => { throw new Error(`${name} never saw "${t}". Screen says:\n${await p.text()}`); });
  p.tap = async (sel) => {
    if (/=(yes|no)\]$/.test(sel)) await new Promise((r) => setTimeout(r, 800)); // answers are ignored for a moment on purpose
    const el = await page.waitForSelector(sel, { timeout: 8000, visible: true });
    // A state update may redraw the button between finding it and tapping it.
    await el.tap().catch(async () => (await page.waitForSelector(sel, { timeout: 4000, visible: true })).tap());
  };
  p.sure = async () => { await p.tap('#sheet [data-yes]'); await page.waitForFunction(() => !document.getElementById('sheet').open); };
  p.menu = async (what) => { await p.tap('[data-do=menu]'); await p.tap(`#sheet [data-do=${what}]`); };
  p.shot = async (label, full = false) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) problems.push(`${label}: ${wide}px wider than the phone`);
    const small = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && (b.offsetHeight < 44 || b.offsetWidth < 44)).map((b) => b.innerText));
    const out = await page.evaluate(() => { const t = document.querySelector('.ticket'); return t && t.scrollWidth > t.clientWidth; });
    if (out) problems.push(`${label}: the PIN and QR do not fit`);
    if (small.length) problems.push(`${label}: small buttons ${small}`);
    await page.screenshot({ path: path.join(shots, `${two(++n)}-${label}.png`), fullPage: full });
  };
  p.secret = async () => { // press and hold, read, let go
    const hidden = await page.evaluate(() => document.body.innerHTML.includes('id="secret"'));
    assert.equal(hidden, false, 'the secret is not in the page before holding');
    const btn = await page.waitForSelector('#hold');
    await btn.scrollIntoView();
    const box = await btn.boundingBox();
    const touch = await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector('#secret', { timeout: 3000 });
    const s = await page.evaluate(() => ({ target: document.querySelector('#secret .who').innerText, all: document.getElementById('secret').innerText }));
    if (p.shootSecret) { await new Promise((r) => setTimeout(r, 250)); await p.shot(p.shootSecret); p.shootSecret = null; }
    await touch.end();
    await page.waitForFunction(() => !document.getElementById('secret'));
    return { target: s.target, mission: s.all.split('Your mission')[1].trim() };
  };
  p.shut = () => page.evaluate(() => document.getElementById('sheet').close());
  p.claim = async () => { await p.tap('[data-do=claim]'); await p.sure(); };
  phones.push(p);
  return p;
}
const until = async (f) => {
  for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('never happened');
};
const two = (x) => String(x).padStart(2, '0');
const by = (name) => phones.find((p) => p.name === name);

try {
  // ---- getting in ----
  const host = await phone('Aman');
  await host.page.goto(base);
  await host.see('Got a game PIN?');
  await host.shot('home');
  await host.tap('[data-do=rules]'); await host.see('How to play'); await host.shot('rules'); await host.page.evaluate(() => document.getElementById('sheet').close());
  await host.tap('[data-go=create]');
  await host.page.type('#name', 'Aman');
  await host.shot('create');
  await host.tap('form .btn.tall');
  await host.see('Game PIN');
  await host.page.waitForFunction(() => /^.\d{5}$/.test(location.pathname));
  const code = host.page.url().slice(-5);

  const small = { width: 320, height: 568 };
  for (const [name, size, how] of [['Riya'], ['Kabir', undefined, 'typed'], ['Venkatanarasim', small], ['Zoya'], ['Meera'], ['Dev']]) {
    const p = await phone(name, size);
    if (how === 'typed') {
      await p.page.goto(base);
      await p.page.type('#code', '00000');
      await p.tap('.join-now .btn');
      await p.see('No game with that PIN');
      await p.shot('wrong-pin');
      await p.page.$eval('#code', (e) => { e.value = ''; });
      await p.page.type('#code', code);
      await p.tap('.join-now .btn');
      await p.see('Join the game');
      assert.equal(await p.page.$eval('#code', (e) => e.value), code);
    } else {
      if (size) { await p.page.goto(base); await p.see('Start a new game'); await p.shot('home-small-phone'); }
      await p.page.goto(`${base}/${code}`);
    }
    if (name === 'Kabir') { // tries a name that is taken first
      await p.page.type('#name', 'riya');
      await p.tap('form .btn.tall');
      await p.see('already called');
      await p.shot('name-taken');
      assert.equal(await p.page.$eval('#name', (e) => e.value), 'riya 2');
      await p.page.$eval('#name', (e) => { e.value = ''; });
    }
    await p.page.type('#name', name);
    await p.tap('form .btn.tall');
    await p.see('Waiting for the host');
    if (name === 'Riya') {
      await host.see('Waiting for 1 more');
      assert.equal(await host.page.$eval('[data-do=start]', (b) => b.disabled), true);
    }
  }
  await host.see('7 players');
  await host.see('New here?');
  await host.tap('[data-do=other]'); await host.see('Mind games'); await host.shot('modes-other', true);
  await host.tap('[data-mode=chaos]');
  await by('Kabir').see('Chaos mode');
  await host.page.waitForFunction(() => document.querySelector('.other').innerText.includes('Chaos') && !document.querySelector('.drop'));
  await host.shot('modes-chaos');
  await host.tap('[data-mode=filmy]');
  await by('Kabir').see('Filmy mode');
  // A player writes a mission, the host allows it, the others only learn that there is one.
  const R = by('Riya');
  await R.tap('[data-do=own]');
  await R.page.type('#own', 'say secretword');
  await R.tap('.own-form .btn');
  await R.see('waiting for the host');
  assert.equal(await R.page.$eval('#own', (e) => e.value), '');
  await R.tap('.own-form .btn');
  await R.see('Write a little more');
  await R.shot('own-player');
  await R.shut();
  await host.tap('[data-do=own]');
  await host.see('say secretword');
  await host.shot('own-host');
  await host.tap('[data-own=own-ok]');
  await host.page.waitForFunction(() => !document.querySelector('[data-own=own-ok]'));
  await host.shut();
  await by('Zoya').see('(1 in)');
  assert.ok(!by('Zoya').frames.some((f) => f.includes('secretword')), 'own missions stay a surprise');
  const dev = by('Dev');
  const savedFace = () => dev.page.evaluate(() => JSON.parse(localStorage.getItem('undercover.face')));
  const faceWas = await savedFace();
  await dev.tap('[data-do=face]'); await dev.tap('#sheet [data-part="2"]'); await dev.shot('face');
  await dev.tap('#sheet .stack .btn');
  const faceNow = await savedFace();
  assert.notEqual(faceNow, faceWas);
  await until(() => Object.values(app.rooms.get(code).players).find((x) => x.name === 'Dev').avatar === faceNow);
  ok('mode picked, own mission checked by the host, face changed');
  await host.tap('[data-m="20"]');
  await by('Riya').see('20 minutes, 1 life each');
  await host.shot('lobby-host', true);
  await host.shot('lobby-host-screen');
  await by('Venkatanarasim').shot('lobby-small-phone', true);
  ok('seven phones joined, duplicate name refused, start blocked below three');

  // ---- the longest secrets fit on the paper ----
  const tight = await by('Venkatanarasim').page.evaluate(async (missions) => {
    const { faceSvg } = await import('/face.js');
    await document.fonts.ready;
    await document.fonts.load('700 20px Kalam');
    const box = document.createElement('div');
    box.className = 'chit-space';
    document.getElementById('app').append(box);
    const bad = missions.filter((m) => {
      box.innerHTML = `<div class="chit open">${faceSvg('013', 52)}<small>Your target</small><span class="who">WWVenkatanaras</span><small>Your mission</small></div>`;
      const c = box.firstChild;
      c.append(m);
      return c.scrollHeight > c.clientHeight || c.scrollWidth > c.clientWidth;
    });
    box.remove();
    return bad;
  }, [...MISSIONS.map((m) => m.text), `Get them to ${'wonderful day '.repeat(5).slice(0, 60)}.`]);
  assert.deepEqual(tight, [], 'these missions do not fit on a small phone');
  ok('every mission fits on a small phone');

  // ---- secrets ----
  await host.tap('[data-do=start]');
  await Promise.all(phones.map((p) => p.see('Hold to read')));
  await host.see('Hide your screen');
  await host.shot('match-closed');
  host.shootSecret = 'match-holding';
  by('Venkatanarasim').shootSecret = 'match-holding-small-phone';
  const first = new Map();
  for (const p of phones) first.set(p.name, await p.secret());
  const loop = ['Aman'];
  while (loop.length < 7) loop.push(first.get(loop.at(-1)).target);
  assert.equal(new Set(loop).size, 7);
  assert.equal(first.get(loop[6]).target, 'Aman');
  ok(`one loop of seven: ${loop.join(' > ')}`);
  for (const p of phones) for (const [name, s] of first) {
    if (name !== p.name) assert.ok(!p.frames.some((f) => f.includes('"phase":"playing"') && f.includes(JSON.stringify(s.mission).slice(1, -1))), `${p.name} received ${name}'s mission`);
  }
  ok('no phone was sent another player’s mission');

  const [A, B, C, D, E, F, G] = loop.map(by);
  await A.see('Now lock your phone');
  await A.shot('tip-after-reading');
  await A.tap('[data-do=tip]');
  await A.see('someone has you too');
  await A.tap('[data-do=tip]');
  assert.equal(await A.page.$('.tip'), null);
  ok('tips come one at a time and go away');

  // ---- a refresh keeps the seat ----
  await C.page.reload();
  await C.see('Hold to read');
  assert.deepEqual(await C.secret(), first.get(C.name));
  ok('refresh: same seat, same secret');

  // ---- a normal catch ----
  await A.tap('[data-do=claim]'); await A.shot('claim-sure'); await A.sure();
  await A.see('Waiting for them to confirm');
  await A.shot('claim-waiting');
  await B.see('Did someone just get you?');
  assert.ok(!(await B.text()).includes('Aman'), 'the hunter is not named before it is settled');
  await B.shot('confirm');
  await B.tap('[data-do=yes]'); await B.sure();
  await B.see('Aman got you');
  await B.shot('caught');
  await A.see(`You got ${B.name}`);
  await A.shot('new-target');
  assert.equal((await A.secret()).target, C.name);
  ok('catch confirmed, target passed on');

  // ---- a dispute, voted down, then one voted through ----
  const mission = (await C.secret()).mission;
  await C.claim();
  await D.see('Did someone just get you?');
  await D.tap('[data-do=no]');
  await D.see('The group is voting on you');
  await D.shot('on-trial');
  await C.see('The group is voting');
  await E.see(`Did ${D.name} get caught?`);
  assert.ok((await E.text()).includes(mission));
  assert.ok(!E.frames.at(-1).includes('"hunter'), 'jury is not told who claimed');
  await E.shot('vote');
  await B.see('Did'); // people who are out can judge too
  for (const j of [B, E, F]) await j.tap('[data-c=no]');
  await C.see('did not count');
  await C.shot('claim-refused');
  assert.notEqual((await C.secret()).mission, mission);
  await D.see('Hold to read');
  ok('dispute: the group voted no, target stays, hunter gets a new mission');

  await E.claim();
  await F.see('Did someone just get you?');
  await F.tap('[data-do=no]');
  for (const j of [A, B, D]) { await j.see(`Did ${F.name} get caught?`); await j.tap('[data-c=yes]'); }
  await F.see(`${E.name} got you`);
  ok('dispute: the group voted yes, target is out');

  // ---- server restart in the middle ----
  const before = await D.secret();
  await app.close();
  await D.see('Reconnecting');
  await D.shot('reconnecting');
  app = createApp({ dataFile, tickMs: 200 });
  await app.listen(port, '127.0.0.1');
  await Promise.all(phones.map((p) => p.page.waitForFunction(() => document.getElementById('net').hidden, { timeout: 15000 })));
  assert.deepEqual(await D.secret(), before);
  ok('server restarted, everyone came back to the same seat');

  // ---- someone leaves: C hunted D, D hunted E ----
  await D.menu('leave'); await D.sure();
  await D.see('Got a game PIN?');
  await C.see('You have a new target');
  assert.equal((await C.secret()).target, E.name);
  ok('leaver: loop repaired');

  // ---- two finish at the same time: E gets G while A gets C ----
  const roomNow = app.rooms.get(code);
  for (const p of Object.values(roomNow.players)) p.cooldownUntil = 0; // skip the waits
  assert.equal((await E.secret()).target, G.name);
  await Promise.all([A.claim(), E.claim()]);
  await Promise.all([C.see('Did someone just get you?'), G.see('Did someone just get you?')]);
  await Promise.all([C, G].map(async (p) => { await p.tap('[data-do=yes]'); await p.sure(); }));
  await Promise.all([C.see('Aman got you'), G.see(`${E.name} got you`)]);
  ok('two catches at once both counted');

  // ---- the host changes phones with the PIN ----
  const pin = roomNow.players[roomNow.hostId].pin;
  const spare = await phone('Aman');
  phones.pop();
  await spare.page.goto(`${base}/${code}`);
  await spare.tap('[data-go=pin]');
  await spare.page.type('#name', 'Aman');
  await spare.page.type('#pin', pin);
  await spare.shot('pin');
  await spare.tap('form .btn.tall');
  await spare.see('Hold to read');
  await A.see('moved to another phone');
  ok('seat moved to a new phone with the PIN');

  // ---- final two claim each other; then recap ----
  await spare.see('2 still in');
  await E.claim();
  await spare.see('Did someone just get you?');
  await spare.tap('[data-do=yes]'); await spare.sure();
  const winner = `${E.name} wins`;
  await Promise.all([spare, B, C, E, F, G].map((p) => p.see(winner)));
  await E.shot('recap', true);
  await spare.shot('recap-top');
  await E.tap('[data-do=card]');
  await E.page.waitForSelector('#sheet img.card', { timeout: 8000 });
  const card = await E.page.$eval('#sheet img.card', (i) => i.src);
  fs.writeFileSync(path.join(shots, 'card.png'), Buffer.from(card.split(',')[1], 'base64'));
  await E.shot('card-sheet');
  await E.shut();
  ok('result picture made');
  const small2 = by('Venkatanarasim');
  if (small2 !== D && small2 !== A) await small2.shot('recap-small-phone', true);
  ok(winner);

  // ---- the host leaves, someone else can start the next round ----
  await spare.tap('[data-do=leave]'); await spare.sure();
  const rest = [B, C, E, F, G];
  const nextHost = await Promise.any(rest.map(async (p) => { await p.page.waitForSelector('[data-do=again]', { timeout: 8000 }); return p; }));
  await nextHost.tap('[data-do=again]');
  await nextHost.see('5 players');
  await nextHost.see('Tonight so far');
  await nextHost.tap('[data-do=lives][data-n="3"]');
  await rest.find((p) => p !== nextHost).see('3 lives each');
  await nextHost.shot('lobby-round-two', true);
  await nextHost.tap('[data-do=start]');
  await Promise.all(rest.map((p) => p.see('Hold to read')));
  ok(`host left, ${nextHost.name} started round two`);

  // ---- three lives ----
  const hunted = by((await nextHost.secret()).target);
  await nextHost.claim();
  await hunted.see('Did someone just get you?');
  await hunted.tap('[data-do=yes]'); await hunted.see('You will lose a life'); await hunted.sure();
  await hunted.see('You lost a life');
  assert.ok(!(await hunted.page.$eval('.note', (e) => e.innerText)).includes(nextHost.name));
  await hunted.shot('life-lost');
  await nextHost.see('New mission, same target');
  await nextHost.shot('life-taken', true);
  assert.equal((await nextHost.secret()).target, hunted.name);
  ok('three lives: a life is lost, the hunt goes on');

  // ---- time runs out ----
  app.rooms.get(code).endsAt = Date.now();
  await Promise.all(rest.map((p) => p.see(`${nextHost.name} wins`)));
  await nextHost.shot('recap-two', true);
  await hunted.tap('[data-do=leave]'); await hunted.sure();
  await hunted.tap('[data-go=games]');
  await hunted.see('Saved only on this phone');
  assert.equal((await hunted.page.$$('.story li')).length, 2);
  await hunted.shot('past-games');
  ok('time up ends the match');

  assert.deepEqual(problems, []);
  console.log('\nBrowser run passed.');
} catch (e) {
  console.error('\nFAILED:', e.message, '\n', e.stack?.split('\n').slice(1, 6).join('\n'), problems);
  process.exitCode = 1;
} finally {
  await close();
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
