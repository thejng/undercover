// The phone. It draws what the server sends and sends back taps.
// It never works anything out about other players, because it is never told.

const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- this phone's seat ----------

const SEAT = 'undercover.seat';
let memorySeat = null; // for private windows where storage is blocked
const seat = {
  get() { try { return JSON.parse(localStorage.getItem(SEAT)) ?? memorySeat; } catch { return memorySeat; } },
  set(v) { memorySeat = v; try { localStorage.setItem(SEAT, JSON.stringify(v)); } catch { /* memory only */ } },
  clear() { memorySeat = null; try { localStorage.removeItem(SEAT); } catch { /* memory only */ } },
};
const pathCode = () => location.pathname.match(/^\/([a-z]{4})$/i)?.[1].toUpperCase() ?? '';

let view = null;
let screen = pathCode() ? 'join' : 'home'; // home, create, join, pin, wait
let clockOffset = 0;
let holding = false;
let drawWaiting = false;
const dismissed = new Set();
const now = () => Date.now() + clockOffset;

// ---------- connection ----------

let ws = null;
let tries = 0;
let retryTimer = null;
let pongTimer = null;
let outbox = []; // a tap made while offline, sent once we are back

function connect() {
  clearTimeout(retryTimer);
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    tries = 0;
    $('net').hidden = true;
    const s = seat.get();
    if (s && (!pathCode() || pathCode() === s.code)) sock.send(JSON.stringify({ t: 'resume', ...s }));
    const queued = outbox;
    outbox = [];
    for (const m of queued) sock.send(JSON.stringify(m));
  };
  sock.onmessage = (e) => { if (ws === sock) receive(JSON.parse(e.data)); };
  sock.onclose = () => { if (ws === sock) retry(); };
}
function retry() {
  ws = null;
  clearTimeout(pongTimer);
  pongTimer = null;
  tries++;
  if (tries > 1 || view) $('net').hidden = false;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, Math.min(8000, 300 * 2 ** Math.min(tries, 5)));
}
// After a phone wakes up, its old connection often looks open but is dead.
function checkConnection(wait = 8000) {
  if (!ws) return connect();
  if (ws.readyState !== 1 || pongTimer) return;
  ws.send('{"t":"ping"}');
  const sock = ws;
  pongTimer = setTimeout(() => { pongTimer = null; if (ws === sock) { sock.onclose = null; sock.close(); retry(); connect(); } }, wait);
}
setInterval(() => { if (!document.hidden) checkConnection(); }, 20_000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return letGo();
  clearTimeout(pongTimer); pongTimer = null;
  checkConnection(2500);
});
addEventListener('online', () => checkConnection(2500));

function send(m) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(m));
  else if (['create', 'join', 'pin'].includes(m.t)) outbox = [m];
  else toast('No connection. Try again in a moment.');
}

function receive(m) {
  if (m.t === 'pong') { clearTimeout(pongTimer); pongTimer = null; return; }
  if (m.t === 'seat') {
    seat.set({ code: m.code, token: m.token });
    history.replaceState(null, '', `/${m.code}`);
    return;
  }
  if (m.t === 'state') {
    const before = view;
    view = m.view;
    clockOffset = view.now - Date.now();
    alertIfNeeded(before, view);
    const urgent = (v) => `${v?.phase}|${v?.incoming?.id}|${v?.trial?.id}`;
    if (sheet.open && urgent(before) !== urgent(view)) sheet.close(); // never hide a question behind a menu
    return draw();
  }
  if (m.t === 'gone') {
    const had = view;
    seat.clear();
    view = null;
    if ($('sheet').open) $('sheet').close();
    const why = { removed: 'You are no longer in the room.', moved: 'Your seat was moved to another phone.', closed: 'That room has closed.', expired: 'That room is over, or your seat has gone.' }[m.reason];
    if (had || m.reason !== 'expired') { history.replaceState(null, '', '/'); screen = 'home'; }
    else screen = pathCode() ? 'join' : 'home';
    draw();
    if (why) toast(why);
    return;
  }
  if (m.t === 'error') {
    const box = $('form-error');
    if (box) {
      box.textContent = m.message;
      box.hidden = false;
      if (m.suggestion && $('name')) $('name').value = m.suggestion;
      if (m.code === 'no_room') $('code')?.focus();
    } else toast(m.message);
  }
}

// ---------- getting attention ----------

let audio = null;
addEventListener('pointerdown', () => {
  try { audio ??= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch { /* no sound */ }
}, { passive: true });
function buzz(pattern, notes) {
  try { navigator.vibrate?.(pattern); } catch { /* not allowed yet */ }
  if (audio?.state !== 'running') return;
  notes.forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.14;
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.14);
  });
}
function alertIfNeeded(a, b) {
  const isNew = (key) => b[key] && a?.[key]?.id !== b[key].id;
  if (isNew('incoming')) buzz([200, 80, 200, 80, 300], [660, 520, 660]);
  else if (isNew('trial')) buzz([120, 60, 120], [520, 660]);
  else if (a && a.phase !== b.phase) buzz([80, 50, 160], [440, 550, 660]);
  else if (b.me.notice && a?.me.notice?.text !== b.me.notice.text) buzz([80], [600]);
}

// ---------- drawing ----------

const mascot = `<svg class="mascot" viewBox="84 90 344 316" aria-hidden="true"><g transform="rotate(-5 256 256)">
  <path d="M112 150h288v112H112z" fill="#10186b"/>
  <ellipse cx="204" cy="218" rx="38" ry="46" fill="#fff"/><ellipse cx="308" cy="218" rx="38" ry="46" fill="#fff"/>
  <g class="pupil"><circle cx="218" cy="224" r="19" fill="#0d1240"/><circle cx="322" cy="224" r="19" fill="#0d1240"/></g>
  <path d="M112 150l144-46 144 46v18H112z" fill="#ffe83d"/><path d="M96 246h320v146H96z" fill="#fff"/><path d="M96 246h320v20H96z" fill="#d5dbf5"/>
  <path d="M136 312h240M136 348h170" stroke="#1c2bb5" stroke-width="14" stroke-linecap="round"/></g></svg>`;

const steps = `<ol class="steps">
  <li>You get one target and one small mission, like “get them to say exam”.</li>
  <li>Do it in real life, without giving it away. If it is a word mission, you can’t tell them the word.</li>
  <li>Tap Mission done. Your target confirms on their own phone.</li>
  <li>They are out, and you take over their target. Last one in wins.</li>
</ol>`;

const nameField = `<div><label for="name">Your nickname</label><input type="text" id="name" maxlength="14" autocomplete="nickname" autocapitalize="words" enterkeyhint="go" required></div>`;
const formError = '<p class="form-error" id="form-error" role="alert" hidden></p>';
const codeField = `<div><label for="code">Room code</label><input type="text" id="code" class="code" maxlength="4" value="${esc(pathCode())}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" required></div>`;

const screens = {
  home: () => ['flood-pen', `${mascot}<h1 class="wordmark">Undercover</h1>
    <p class="pitch">You have a secret target.<br>Someone in this room has you.</p>
    <div class="stack push"><button class="btn marker tall" data-go="create">Start a room</button>
    <button class="btn white tall" data-go="join">Join a room</button>
    <button class="text-btn mid" data-do="rules">How to play</button></div>`],
  create: () => ['flood-pen', `<h1>Start a room</h1><p class="sub">You will get a code to share. You play too.</p>
    <form class="stack" data-form="create">${nameField}${formError}<button class="btn marker tall">Start a room</button></form>
    <button class="text-btn mid push" data-go="home">Back</button>`],
  join: () => ['flood-pen', `<h1>Join a room</h1>
    <form class="stack" data-form="join">${codeField}${nameField}${formError}<button class="btn marker tall">Join</button></form>
    <button class="text-btn mid" data-go="pin">I was already in this room</button>
    <button class="text-btn mid push" data-go="home">Back</button>`],
  pin: () => ['flood-pen', `<h1>Get your seat back</h1><p class="sub">Use the nickname and PIN you had. Your PIN was shown in the lobby and in the menu.</p>
    <form class="stack" data-form="pin">${codeField}${nameField}
    <div><label for="pin">Your PIN</label><input type="text" id="pin" class="code" inputmode="numeric" maxlength="4" autocomplete="off" required></div>
    ${formError}<button class="btn marker tall">Get my seat back</button></form>
    <button class="text-btn mid push" data-go="join">Back</button>`],
  wait: () => ['flood-pen', `${mascot}<p class="pitch" role="status">Finding your seat…</p><button class="text-btn mid push" data-do="forget">Start over</button>`],
};

const isHost = () => view.hostId === view.me.id;
const until = (t, extra = '') => `<span class="num" data-until="${t}" ${extra}></span>`;

function register(rows) { return `<ul class="register">${rows.join('')}</ul>`; }

function lobby(v) {
  const need = v.limits.min - v.players.length;
  const rows = v.players.map((p) => `<li><span>${esc(p.name)}</span>${
    p.id === v.me.id ? `<span class="tag">you${p.id === v.hostId ? ', host' : ''}</span>`
      : isHost() ? `<button class="text-btn kick" data-do="remove" data-id="${p.id}" data-name="${esc(p.name)}">Remove</button>`
        : `<span class="tag">${p.id === v.hostId ? 'host' : p.online ? '' : 'phone away'}</span>`}</li>`);
  const times = [20, 30, 40, 60].map((m) => `<button type="button" data-do="minutes" data-m="${m}" aria-pressed="${v.minutes === m}">${m}</button>`).join('');
  return ['', `<div class="ticket"><div><p>Room code</p><p class="big-code">${v.code}</p></div><img src="/qr/${v.code}.svg" alt="QR code to join this room">
      <p class="url">${esc(v.joinUrl.replace(/^https?:\/\//, ''))}</p></div>
    <button class="btn line" data-do="invite">Share the link</button>
    <section class="panel"><h2>${isHost() ? 'How many minutes?' : `The match is ${v.minutes} minutes`}</h2>${isHost() ? `<div class="times">${times}</div>` : ''}</section>
    ${isHost()
    ? `<button class="btn tall" data-do="start" ${need > 0 ? 'disabled' : ''}>${need > 0 ? `Waiting for ${need} more` : `Start with ${v.players.length} players`}</button>`
    : '<p class="pitch" role="status">Waiting for the host to start</p>'}
    <section class="panel"><h2>${v.players.length} ${v.players.length === 1 ? 'player' : 'players'}</h2>${register(rows)}</section>
    <p>Your PIN is <b class="num">${v.me.pin}</b>. You need it only if you change phones.</p>
    <div class="stack"><button class="text-btn mid" data-do="rules">How to play</button><button class="text-btn mid" data-do="leave">Leave the room</button></div>`];
}

function roll(v) {
  const order = { in: 0, out: 1, left: 2 };
  const people = v.players.filter((p) => p.status !== 'waiting').sort((a, b) => order[a.status] - order[b.status]);
  return `<section class="panel"><h2>Who is still in</h2>${register(people.map((p) => (p.status === 'in'
    ? `<li><span>${esc(p.name)}</span>${p.id === v.me.id ? '<span class="tag">you</span>' : ''}</li>`
    : `<li class="gone"><s>${esc(p.name)}</s><span class="tag">${p.status === 'out' ? 'caught' : 'left'}</span></li>`)))}</section>`;
}

function topBar(v) {
  const n = v.players.filter((p) => p.status === 'in').length;
  return `<header class="bar"><div>${v.final ? '<span class="clock low">Time up</span>' : `<span class="clock num" data-until="${v.endsAt}" data-clock role="timer"></span>`}</div>
    <span class="left">${n} still in</span>
    <button class="menu-btn" data-do="menu" aria-label="Menu"><svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 6h20M3 13h20M3 20h20" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/></svg></button></header>`;
}

const noticeKey = (v) => `${v.round}|${v.me.notice.n}|${v.me.notice.text}`;
const note = (v) => (v.me.notice && !dismissed.has(noticeKey(v))
  ? `<div class="note ${v.me.notice.kind}" role="status"><p>${esc(v.me.notice.text)}</p><button data-do="dismiss" aria-label="Close">×</button></div>` : '');

function playing(v) {
  if (v.incoming) {
    return ['flood-red', `<h1 class="ask">Did someone just get you?</h1>
      <p class="slip"><small>They say they did this:</small>${esc(v.incoming.mission)}</p>
      <p>Be honest. If you say no, the group votes. ${until(v.incoming.deadline)} left to answer.</p>
      <div class="stack push"><button class="btn white tall" data-do="yes" data-id="${v.incoming.id}">Yes, they got me</button>
      <button class="btn line tall" data-do="no" data-id="${v.incoming.id}">No, that didn’t happen</button></div>`];
  }
  if (v.trial) {
    return ['flood-marker', `<h1 class="ask">Did ${esc(v.trial.target)} get caught?</h1>
      <p class="slip"><small>Someone says they did this to ${esc(v.trial.target)}:</small>${esc(v.trial.mission)}</p>
      <p>${v.trial.noAnswer ? `${esc(v.trial.target)} has not answered.` : `${esc(v.trial.target)} says it never happened.`} Ask around, then vote. ${until(v.trial.deadline)} left.</p>
      <div class="stack push"><button class="btn tall" data-do="vote" data-c="yes" data-id="${v.trial.id}">It counts</button>
      <button class="btn white tall" data-do="vote" data-c="no" data-id="${v.trial.id}">It doesn’t count</button>
      <button class="text-btn mid" data-do="vote" data-c="skip" data-id="${v.trial.id}">I don’t know</button></div>`];
  }
  if (v.me.status === 'waiting') return ['', `${topBar(v)}<h1>A match is on</h1><p>You will be in the next round.</p>${roll(v)}`];
  if (v.me.status === 'out') {
    return ['', `${topBar(v)}${note(v)}<h1>${esc(v.gotBy.name)} got you</h1>
      <p class="slip"><small>Their mission was:</small>${esc(v.gotBy.mission)}</p>
      <p>Don’t tell anyone who it was. Keep your phone near: you may be asked to judge a claim.</p>${roll(v)}`];
  }

  const trialCard = v.onTrial ? `<div class="claiming" role="status"><h2>The group is voting on you</h2>
    <p>${v.onTrial.noAnswer ? 'You did not answer in time.' : 'You said it never happened.'} ${until(v.onTrial.deadline)} left.</p>
    <button class="btn line" data-do="yes" data-id="${v.onTrial.id}">OK, they did get me</button></div>` : '';
  let action;
  if (v.myClaim) {
    const c = v.myClaim;
    action = `<div class="claiming" role="status">${{
      waiting: `<h2>Waiting for them to confirm</h2><p>Tell them to open the game on their phone. If they don’t answer, the group decides in ${until(c.deadline)}.</p>`,
      voting: `<h2>The group is voting</h2><p>${until(c.deadline)} left. Nobody is told it was you.</p>`,
      held: '<h2>They got to you first</h2><p>Their claim is settled before yours. Yours is saved.</p>',
    }[c.status]}<button class="text-btn mid" data-do="withdraw" data-id="${c.id}">Take it back</button></div>`;
  } else if (v.final) {
    action = '<div class="claiming"><h2>Time is up</h2><p>We are waiting for the last claims to be settled.</p></div>';
  } else {
    action = `<button class="btn marker tall" data-do="claim"><span data-cooldown="${v.me.cooldownUntil}">Mission done</span></button>
      <button class="text-btn mid" data-do="swap" ${v.me.swaps ? '' : 'disabled'}>${v.me.swaps ? `Change my mission (${v.me.swaps} left)` : 'No mission changes left'}</button>`;
  }
  // The secret itself is not in the page until the button is held down.
  return ['', `${topBar(v)}${note(v)}
    <div class="chit-space" id="chit">${shutChit(v)}</div>
    <button class="btn hold" id="hold">Hold to read</button>
    ${trialCard}${action}${roll(v)}`];
}
const shutChit = (v) => `<div class="chit shut"><b>Only for ${esc(v.me.name)}</b></div>`;
const openChit = (s) => `<div class="chit open" id="secret"><small>Your target</small><span class="who">${esc(s.target)}</span><small>Your mission</small>${esc(s.mission)}</div>`;

const mins = (ms) => { const m = Math.floor(ms / 60000); return m < 1 ? 'first minute' : `${m} min in`; };
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

function ended(v) {
  const r = v.recap;
  const title = r.winners.length ? `${andList(r.winners)} ${r.winners.length > 1 ? 'win' : 'wins'}` : 'Nobody wins';
  const top = Math.max(0, ...r.scores.map((s) => s.kills));
  const why = !r.winners.length ? 'The match ended and nobody was caught.'
    : r.reason === 'last' ? 'Last one still undercover.'
      : `Caught the most people: ${top}${r.winners.length > 1 ? ' each' : ''}.`;
  const story = r.story.map((e) => {
    const when = `<span class="when">${mins(e.after)}</span>`;
    if (e.type === 'left') return `<li class="plain">${when}${esc(e.target)} left the game.</li>`;
    if (e.type === 'saved') return `<li>${when}<strong>${esc(e.target)} got away</strong><p class="how">${esc(e.mission)}</p><p class="sub">${esc(e.hunter)} claimed it. The group said no.</p></li>`;
    return `<li>${when}<strong>${esc(e.hunter)} got ${esc(e.target)}</strong><p class="how">${esc(e.mission)}</p>${e.byVote ? '<p class="sub">Settled by a group vote.</p>' : ''}</li>`;
  }).join('');
  return ['', `<header><p><b>The secrets are out</b></p><h1 class="winner">${esc(title)}</h1><p>${why}</p></header>
    ${r.awards.length ? `<section class="block awards">${r.awards.map((a) => `<div><h3>${esc(a.title)}</h3><strong>${esc(a.who)}</strong><p>${esc(a.why)}</p></div>`).join('')}</section>` : ''}
    ${story ? `<section class="block"><h2>Who got whom</h2><ol class="story">${story}</ol></section>` : ''}
    ${r.unfinished.length ? `<section class="block"><h2>Still hunting at the end</h2><ul class="story">${r.unfinished.map((u) => `<li><strong>${esc(u.hunter)} was after ${esc(u.target)}</strong><p class="how">${esc(u.mission)}</p></li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h2>Scores</h2>${register(r.scores.map((s) => `<li><span>${esc(s.name)}</span><span class="tag">${s.kills} caught</span></li>`))}</section>
    <div class="stack">${isHost() ? '<button class="btn tall" data-do="again">Play again</button>' : '<p class="pitch">The host can start another round</p>'}
    <button class="btn line" data-do="share-story">Share the story</button>
    <button class="text-btn mid" data-do="leave">Leave the room</button></div>`];
}

let lastHtml = '';
let lastPlace = '';
let question = '';
let questionAt = 0;
function draw() {
  if (holding) { drawWaiting = true; return; }
  const s = view ? { lobby, playing, ended }[view.phase](view) : screens[screen]();
  const [flood, html] = s;
  document.body.className = flood;
  document.querySelector('meta[name=theme-color]').content = { 'flood-red': '#c4152f', 'flood-marker': '#ffe83d', '': '#e6eaf8' }[flood] ?? '#1c2bb5';
  if (html !== lastHtml) {
    const focus = document.activeElement?.id;
    app.innerHTML = html;
    lastHtml = html;
    if (focus && $(focus)) $(focus).focus({ preventScroll: true });
  }
  const q = view?.incoming?.id ?? view?.trial?.id ?? '';
  if (q !== question) { question = q; questionAt = Date.now(); }
  const place = view ? `${view.phase}${flood}${view.me.status}` : screen;
  if (place !== lastPlace) scrollTo(0, 0);
  lastPlace = place;
  document.title = view?.incoming ? 'Did someone get you?' : view?.trial ? 'Vote now' : 'Undercover';
  runClocks();
}

const two = (n) => String(n).padStart(2, '0');
function runClocks() {
  for (const el of document.querySelectorAll('[data-until]')) {
    const s = Math.max(0, Math.ceil((Number(el.dataset.until) - now()) / 1000));
    const text = `${Math.floor(s / 60)}:${two(s % 60)}`;
    if (el.textContent !== text) el.textContent = text;
    if ('clock' in el.dataset) el.classList.toggle('low', s < 180);
  }
  const c = document.querySelector('[data-cooldown]');
  if (c) {
    const s = Math.ceil((Number(c.dataset.cooldown) - now()) / 1000);
    c.textContent = s > 0 ? `Mission done (wait ${s} sec)` : 'Mission done';
    c.parentElement.disabled = s > 0;
  }
}
setInterval(runClocks, 250);

// ---------- hold to read ----------

function hold() {
  if (holding || !view?.secret) return;
  holding = true;
  $('chit').innerHTML = openChit(view.secret);
  $('hold').dataset.on = '';
  $('hold').textContent = 'Let go to hide';
}
function letGo() {
  if (!holding) return;
  holding = false;
  if ($('chit')) $('chit').innerHTML = shutChit(view ?? { me: { name: '' } });
  if ($('hold')) { delete $('hold').dataset.on; $('hold').textContent = 'Hold to read'; }
  if (drawWaiting) { drawWaiting = false; draw(); }
}
app.addEventListener('pointerdown', (e) => { if (e.target.closest('#hold') && e.button === 0) { e.preventDefault(); hold(); } });
app.addEventListener('contextmenu', (e) => { if (e.target.closest('#hold, #chit')) e.preventDefault(); });
app.addEventListener('keydown', (e) => { if (e.target.id === 'hold' && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); hold(); } });
for (const type of ['pointerup', 'pointercancel', 'keyup', 'blur', 'pagehide']) addEventListener(type, letGo);

// ---------- sheets and toasts ----------

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

const sheet = $('sheet');
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) return sheet.close();
  const b = e.target.closest('button');
  if (!b) return;
  sheet.close();
  sheetAction?.(b);
});
let sheetAction = null;
function openSheet(html, onPick) {
  sheetAction = onPick;
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
}
function ask(title, body, yes, onYes, style = '') {
  openSheet(`<h2>${esc(title)}</h2><p>${esc(body)}</p><div class="stack"><button class="btn tall ${style}" data-yes>${esc(yes)}</button><button class="btn line">Go back</button></div>`,
    (b) => { if ('yes' in b.dataset) onYes(); });
}

async function share(text, url) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Undercover', text, ...(url && { url }) }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const all = url ? `${text} ${url}` : text;
  // Plain http on home Wi-Fi blocks the modern clipboard, so keep the old way too.
  try { await navigator.clipboard.writeText(all); } catch {
    const t = Object.assign(document.createElement('textarea'), { value: all });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) return toast(all);
  }
  toast('Copied. Paste it in your group chat.');
}

function storyText(r) {
  const lines = r.story.map((e) => (e.type === 'left' ? `${e.target} left` : e.type === 'saved' ? `${e.target} got away from ${e.hunter}` : `${e.hunter} got ${e.target}: ${e.mission}`));
  return [`Undercover: ${r.winners.length ? `${andList(r.winners)} won` : 'nobody won'}`, ...lines, ...r.awards.map((a) => `${a.title}: ${a.who}`)].join('\n');
}

const actions = {
  rules: () => openSheet(`<h2>How to play</h2><div class="stack">${steps}
    <p>If you say a claim never happened, the group votes. If the vote is tied, the host decides.</p>
    <p>If time runs out, whoever caught the most people wins.</p>
    <p><b>Play fair:</b> don’t touch anyone, don’t take their things, and stop if someone says stop.</p>
    <button class="btn">Got it</button></div>`),
  forget: () => { seat.clear(); screen = 'home'; history.replaceState(null, '', '/'); draw(); },
  invite: () => share(`Play Undercover with us. Room code ${view.code}.`, view.joinUrl),
  minutes: (b) => send({ t: 'minutes', minutes: Number(b.dataset.m) }),
  start: () => send({ t: 'start' }),
  dismiss: () => { dismissed.add(noticeKey(view)); draw(); },
  claim: () => {
    const { assignment } = view.secret;
    ask('Did you really do it?', 'Your target will be asked to confirm on their phone. They will see the mission, but not your name.', 'Yes, I did it', () => send({ t: 'claim', assignment }), 'marker');
  },
  swap: () => {
    const { assignment } = view.secret;
    ask('Change your mission?', `You keep the same target. You can do this ${view.me.swaps === 1 ? 'one more time' : `${view.me.swaps} more times`} in this match.`, 'Change it', () => send({ t: 'swap', assignment }));
  },
  withdraw: (b) => ask('Take your claim back?', 'You will get a new mission for the same target.', 'Take it back', () => send({ t: 'withdraw', id: b.dataset.id })),
  yes: (b) => ask('You will be out', 'Only say yes if it really happened.', 'Yes, I’m out', () => send({ t: 'answer', id: b.dataset.id, yes: true }), 'red'),
  no: (b) => send({ t: 'answer', id: b.dataset.id, yes: false }),
  vote: (b) => send({ t: 'vote', id: b.dataset.id, choice: b.dataset.c }),
  remove: (b) => ask(`Remove ${b.dataset.name}?`, view.phase === 'playing' ? 'They leave this match for good, and whoever was hunting them gets a new target.' : 'They can join again with the code.', 'Remove', () => send({ t: 'remove', id: b.dataset.id }), 'red'),
  leave: () => ask('Leave the room?', view.phase === 'playing' ? 'You can’t come back into this match. If you only want to lock your phone, that’s fine: your seat is kept.' : 'You can join again with the code.', 'Leave', () => send({ t: 'leave' }), 'red'),
  end: () => ask('End the match now?', 'It ends for everyone. Whoever has caught the most people wins.', 'End the match', () => send({ t: 'end' }), 'red'),
  again: () => send({ t: 'again' }),
  'share-story': () => share(storyText(view.recap)),
  menu: () => openSheet(`<h2>Menu</h2><div class="facts"><span>Room code<b>${view.code}</b></span><span>Your PIN<b>${view.me.pin}</b></span></div>
    <div class="stack"><button class="btn line" data-do="rules">How to play</button>
    ${isHost() ? '<button class="btn line" data-do="pick-remove">Remove a player</button><button class="btn line" data-do="end">End the match now</button>' : ''}
    <button class="btn line" data-do="leave">Leave the match</button><button class="btn">Back to the game</button></div>`, run),
  'pick-remove': () => openSheet(`<h2>Remove who?</h2><p>For someone who has gone home.</p><div class="stack">${view.players.filter((p) => p.id !== view.me.id && ['in', 'out'].includes(p.status))
    .map((p) => `<button class="btn line" data-do="remove" data-id="${p.id}" data-name="${esc(p.name)}">${esc(p.name)}</button>`).join('')}<button class="btn">Back to the game</button></div>`, run),
};
function run(b) { if (view || ['rules', 'forget'].includes(b.dataset.do)) actions[b.dataset.do]?.(b); }

app.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.go) { screen = b.dataset.go; draw(); app.querySelector('input')?.focus(); return; }
  // A question can appear under a thumb that was about to tap something else.
  if (['yes', 'no', 'vote'].includes(b.dataset.do) && Date.now() - questionAt < 700) return;
  if (b.dataset.do) run(b);
});
app.addEventListener('submit', (e) => {
  e.preventDefault();
  $('form-error').hidden = true;
  const val = (id) => $(id)?.value.trim();
  send({ t: e.target.dataset.form, name: val('name'), code: val('code')?.toUpperCase(), pin: val('pin') });
});

// ---------- begin ----------

const s0 = seat.get();
if (s0 && (!pathCode() || pathCode() === s0.code)) screen = 'wait';
draw();
connect();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
