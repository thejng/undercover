// Practice players for a real room:  node test/bots.mjs https://host/ABCD 4
// Each bot is an ordinary phone: it only knows what the server tells that seat.
import { WebSocket } from 'ws';

const url = new URL(process.argv[2]);
const code = url.pathname.slice(1).toUpperCase();
const names = ['Bot Chintu', 'Bot Pinky', 'Bot Golu', 'Bot Simran', 'Bot Raju', 'Bot Tina'].slice(0, Number(process.argv[3]) || 4);
const stopAt = Date.now() + 90 * 60_000;
const between = (a, b) => (a + Math.random() * (b - a)) * 1000;
let left = names.length;

function bot(name) {
  let seat = null, view = null, ws, over = false;
  const planned = new Set();
  const log = (s) => console.log(new Date().toTimeString().slice(0, 8), name, s);
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const finish = (why) => { if (over) return; over = true; log(why); clearInterval(beat); ws.close(); if (!--left) process.exit(0); };
  // Do a thing once, after a human-like pause, if it still makes sense then.
  const later = (key, wait, still, act) => {
    if (planned.has(key)) return;
    planned.add(key);
    setTimeout(() => { if (!over && still()) act(); else planned.delete(key); }, wait);
  };

  function think() {
    const v = view, r = v.round;
    if (v.incoming) {
      const id = v.incoming.id, yes = Math.random() < 0.85;
      later(`answer${id}`, between(5, 12), () => view.incoming?.id === id, () => { log(yes ? 'says: yes, got me' : 'says: no, disputes it'); send({ t: 'answer', id, yes }); });
    }
    if (v.trial) {
      const id = v.trial.id;
      later(`vote${id}`, between(6, 15), () => view.trial?.id === id, () => send({ t: 'vote', id, choice: Math.random() < 0.6 ? 'yes' : 'no' }));
    }
    if (v.secret && !v.myClaim) {
      const a = v.secret.assignment, key = `claim${r}-${a}-${v.me.cooldownUntil}`;
      later(key, Math.max(0, v.me.cooldownUntil - v.now) + between(60, 180), () => view.secret?.assignment === a && !view.myClaim, () => { log('taps Done'); send({ t: 'claim', assignment: a }); });
    }
  }

  function connect() {
    ws = new WebSocket(`${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}/ws`);
    ws.on('open', () => send(seat ? { t: 'resume', ...seat } : { t: 'join', code, name }));
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.t === 'seat') { if (!seat) log(`joined ${code}`); seat = { code: m.code, token: m.token }; }
      if (m.t === 'state') {
        if (view?.phase !== m.view.phase) log(`sees: ${m.view.phase}, ${m.view.players.length} players`);
        view = m.view;
        think();
      }
      if (m.t === 'gone') finish(`gone: ${m.reason}`);
      if (m.t === 'error') { log(`error: ${m.message}`); if (!seat) finish('could not join'); }
    });
    ws.on('error', () => {});
    ws.on('close', () => { if (!over) setTimeout(connect, 3000); });
  }
  const beat = setInterval(() => { if (Date.now() > stopAt) { send({ t: 'leave' }); return finish('time to go'); } send({ t: 'ping' }); }, 20_000);
  connect();
}
names.forEach((n, i) => setTimeout(() => bot(n), i * 1500));
