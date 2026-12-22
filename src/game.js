// Undercover: all the rules, and nothing else.
//
// No sockets, files or timers here. Every function takes the room and the
// current time, so the rules can be tested without waiting for a clock.
// A room is plain JSON, so it can be written to disk and read back as it is.
import { randomInt, randomBytes } from 'node:crypto';
import { MISSIONS, MODES } from './missions.js';

export const RULES = {
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 40,
  MIN_MINUTES: 20,
  MAX_MINUTES: 60,
  SWAPS: 2, // mission changes each player may use in a match
  CONFIRM_MS: 120_000, // target has this long to answer before the group decides
  VOTE_MS: 60_000,
  FINAL_CONFIRM_MS: 60_000, // the same, once time is up
  COOLDOWN_MS: 45_000, // wait after a claim that did not count
  HOST_AWAY_MS: 60_000, // then somebody else becomes host
  RESTART_GRACE_MS: 60_000,
  LIVES: [1, 3], // what the host can pick
  OWN_EACH: 3, // missions one player may write
  OWN_LENGTH: 60,
};

export class GameError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}
const fail = (code, message, extra) => { throw new GameError(code, message, extra); };

const MISSION_BY_ID = new Map(MISSIONS.map((m) => [m.id, m]));
const missionText = (room, id) => (MISSION_BY_ID.get(id) ?? room.own.find((m) => m.id === id))?.text ?? '';

// ---------- small helpers ----------

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U: easy to read aloud
export const makeCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
const token = () => randomBytes(18).toString('base64url');
const pin = () => String(randomInt(1000, 10000));

export const everyone = (room) => room.order.map((id) => room.players[id]);
const present = (room) => everyone(room).filter((p) => p.status !== 'left');
const alive = (room) => everyone(room).filter((p) => p.status === 'in');
const openClaims = (room) => room.claims; // finished claims are removed at once
const hunterOf = (room, id) => alive(room).find((p) => p.targetId === id);

function shuffled(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cleanName(raw) {
  const name = String(raw ?? '').normalize('NFKC').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim();
  const short = [...name].slice(0, 14).join('').trim();
  if (!short) fail('name', 'Type a nickname first.');
  return short;
}
const nameKey = (name) => name.toLocaleLowerCase('en').replace(/[\s._-]/g, '');

function freeName(room, raw) {
  const name = cleanName(raw);
  const taken = new Set(present(room).map((p) => nameKey(p.name)));
  if (!taken.has(nameKey(name))) return name;
  for (let n = 2; ; n++) {
    const base = [...name].slice(0, 14 - String(n).length - 1).join('').trim();
    const suggestion = `${base} ${n}`;
    if (!taken.has(nameKey(suggestion))) {
      fail('name_taken', `Someone here is already called ${name}. Try “${suggestion}”.`, { suggestion });
    }
  }
}

// Three digits: colour, face, disguise. The phone draws the picture.
const cleanAvatar = (raw) => (/^[0-7]{3}$/.test(raw) ? String(raw) : Array.from({ length: 3 }, () => randomInt(8)).join(''));

function notice(player, text, kind = 'info') {
  player.notice = { n: (player.notice?.n ?? 0) + 1, text, kind };
}

// ---------- room and lobby ----------

export function createRoom(code, hostName, now, avatar) {
  const room = {
    code, phase: 'lobby', round: 1, minutes: 30, mode: 'normal', lives: 1, hostId: null,
    createdAt: now, touchedAt: now, startedAt: null, endsAt: null, endedAt: null,
    final: false, nextId: 1, order: [], players: {},
    claims: [], log: [], usedMissions: [], result: null,
    own: [], night: {},
  };
  const player = addPlayer(room, hostName, now, avatar);
  room.hostId = player.id;
  return { room, player };
}

function addPlayer(room, rawName, now, avatar) {
  const name = freeName(room, rawName);
  const id = `p${room.nextId++}`;
  const player = {
    id, name, avatar: cleanAvatar(avatar), token: token(), pin: pin(), joinedAt: now,
    online: false, awaySince: now, status: 'waiting', notice: null, pinFails: 0,
    ...freshMatchFields(),
  };
  room.players[id] = player;
  room.order.push(id);
  return player;
}

const freshMatchFields = () => ({
  targetId: null, missionId: null, assignment: 0, swaps: RULES.SWAPS, cooldownUntil: 0,
  kills: 0, lastKillAt: null, outAt: null, seenMissions: [], disputes: 0, lives: 1,
});

export function join(room, name, now, avatar) {
  room.touchedAt = now;
  if (room.phase === 'playing') fail('started', 'This match has already started. Ask the host to add you in the next round.');
  if (present(room).length >= RULES.MAX_PLAYERS) fail('full', `This room is full (${RULES.MAX_PLAYERS} players).`);
  const player = addPlayer(room, name, now, avatar);
  if (room.phase === 'ended') player.status = 'waiting';
  return player;
}

export const findByToken = (room, t) => {
  if (typeof t !== 'string' || !t) return undefined;
  return present(room).find((p) => p.token === t);
};

// For someone whose phone or browser forgot them: nickname + the PIN they were shown.
export function rejoinWithPin(room, rawName, rawPin, now) {
  const key = nameKey(cleanName(rawName));
  const player = present(room).find((p) => nameKey(p.name) === key);
  if (!player) fail('pin', 'That nickname and PIN do not match.');
  if (player.pinLockedUntil > now) fail('pin', 'Too many wrong PINs. Wait two minutes and try again.');
  if (String(rawPin ?? '').trim() !== player.pin) {
    player.pinFails++;
    if (player.pinFails >= 5) { player.pinFails = 0; player.pinLockedUntil = now + 120_000; }
    fail('pin', 'That nickname and PIN do not match.');
  }
  player.pinFails = 0;
  player.token = token(); // the old phone stops controlling this seat
  return player;
}

export function setOnline(room, id, online, now) {
  const p = room.players[id];
  if (!p || p.online === online) return;
  p.online = online;
  p.awaySince = online ? null : now;
  room.touchedAt = now;
}

function needHost(room, id) {
  if (room.hostId !== id) fail('host', 'Only the host can do that.');
}

export function setMinutes(room, id, minutes) {
  needHost(room, id);
  if (room.phase !== 'lobby') fail('phase', 'The match has already started.');
  const m = Math.round(Number(minutes));
  if (!(m >= RULES.MIN_MINUTES && m <= RULES.MAX_MINUTES)) fail('minutes', 'Pick between 20 and 60 minutes.');
  room.minutes = m;
}

export function setMode(room, id, mode) {
  needHost(room, id);
  if (room.phase !== 'lobby') fail('phase', 'The match has already started.');
  if (!MODES.some((m) => m.id === mode)) fail('mode', 'Pick one of the modes.');
  room.mode = mode;
}

export function setLives(room, id, lives) {
  needHost(room, id);
  if (room.phase !== 'lobby') fail('phase', 'The match has already started.');
  if (!RULES.LIVES.includes(lives)) fail('lives', 'Pick 1 or 3 lives.');
  room.lives = lives;
}

export function setAvatar(room, id, avatar) {
  if (room.phase === 'playing') fail('phase', 'Change your face after the match.');
  room.players[id].avatar = cleanAvatar(avatar);
}

// ---------- missions written by the players ----------

export function addOwn(room, id, raw) {
  if (room.phase !== 'lobby') fail('phase', 'You can add missions before a match starts.');
  const text = String(raw ?? '').normalize('NFKC').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^get them to\s*/i, '').replace(/[.\s]+$/, '');
  if ([...text].length < 4) fail('own', 'Write a little more.');
  if ([...text].length > RULES.OWN_LENGTH) fail('own', `Keep it under ${RULES.OWN_LENGTH} letters.`);
  if (room.own.filter((m) => m.by === id).length >= RULES.OWN_EACH) fail('own', `You can add ${RULES.OWN_EACH} missions. Delete one first.`);
  const full = `Get them to ${text}.`;
  if (room.own.some((m) => m.text.toLowerCase() === full.toLowerCase())) fail('own', 'Someone already added that one.');
  room.own.push({ id: `own-${room.nextId++}`, by: id, byName: room.players[id].name, text: full, ok: id === room.hostId });
}

export function allowOwn(room, id, ownId) {
  needHost(room, id);
  const m = room.own.find((o) => o.id === ownId);
  if (m) m.ok = true;
}

export function dropOwn(room, id, ownId) {
  if (room.phase !== 'lobby') fail('phase', 'You can change missions before a match starts.');
  const m = room.own.find((o) => o.id === ownId);
  if (!m) return;
  if (m.by !== id) needHost(room, id);
  room.own = room.own.filter((o) => o !== m);
}

function handOverHost(room) {
  const people = present(room).filter((p) => p.id !== room.hostId);
  const next = people.find((p) => p.online) ?? people[0];
  if (!next) return false;
  room.hostId = next.id;
  notice(next, 'You are the host now.');
  return true;
}

// ---------- starting ----------

export function start(room, id, now, rng = randomInt) {
  needHost(room, id);
  if (room.phase !== 'lobby') fail('phase', 'The match has already started.');
  const people = present(room);
  if (people.length < RULES.MIN_PLAYERS) fail('few', `You need at least ${RULES.MIN_PLAYERS} players.`);

  room.phase = 'playing';
  room.startedAt = now;
  room.endsAt = now + room.minutes * 60_000;
  room.endedAt = null;
  room.final = false;
  room.claims = [];
  room.log = [];
  room.result = null;

  // One shuffled circle: each person hunts the next one along.
  const loop = shuffled(people, rng);
  for (const p of loop) Object.assign(p, freshMatchFields(), { status: 'in', notice: null, lives: room.lives });
  loop.forEach((p, i) => assign(room, p, loop[(i + 1) % loop.length].id, rng));
}

function assign(room, player, targetId, rng) {
  player.targetId = targetId;
  giveMission(room, player, rng);
}

function giveMission(room, player, rng) {
  const heldNow = new Set(alive(room).map((p) => p.missionId));
  const all = [...MISSIONS.filter((m) => m.mode === room.mode), ...room.own.filter((m) => m.ok)];
  const free = (m) => !heldNow.has(m.id);
  const fresh = (m) => free(m) && !player.seenMissions.includes(m.id);
  let pool = all.filter((m) => fresh(m) && !room.usedMissions.includes(m.id));
  if (!pool.length) { room.usedMissions = []; pool = all.filter(fresh); }
  if (!pool.length) { player.seenMissions = []; pool = all.filter(free); }
  if (!pool.length) pool = MISSIONS.filter(free);
  // Missions the group wrote are the best part, so half the time use one that is left.
  const ours = pool.filter((m) => m.by);
  if (ours.length && ours.length < pool.length && rng(2) === 0) pool = ours;
  const mission = pool[rng(pool.length)];
  room.usedMissions.push(mission.id);
  player.seenMissions.push(mission.id);
  player.missionId = mission.id;
  player.assignment++; // lets the server ignore a tap meant for an older target
}

function needPlaying(room) {
  if (room.phase !== 'playing') fail('phase', 'There is no match running.');
}

function needAlive(room, id) {
  needPlaying(room);
  const p = room.players[id];
  if (p?.status !== 'in') fail('out', 'You are out of this match.');
  return p;
}

export function swapMission(room, id, assignment, rng = randomInt) {
  const p = needAlive(room, id);
  if (room.final) fail('time', 'Time is up.');
  if (assignment !== p.assignment) fail('stale', 'Your secret just changed. Look again.');
  if (room.claims.some((c) => c.hunterId === id)) fail('claim', 'Wait for your claim to be settled first.');
  if (p.swaps < 1) fail('swaps', 'You have no swaps left.');
  p.swaps--;
  giveMission(room, p, rng);
}

// ---------- claims ----------

export function claim(room, id, assignment, now) {
  const p = needAlive(room, id);
  if (room.final || now >= room.endsAt) fail('time', 'Time is up, so new claims do not count.');
  if (assignment !== p.assignment) fail('stale', 'Your secret just changed. Look again before you tap Done.');
  if (room.claims.some((c) => c.hunterId === id)) return; // a double tap
  if (p.cooldownUntil > now) fail('cooldown', `Wait ${Math.ceil((p.cooldownUntil - now) / 1000)} seconds before you claim again.`);
  room.claims.push({
    id: `c${room.nextId++}`, hunterId: id, targetId: p.targetId, missionId: p.missionId,
    at: now, status: 'waiting', deadline: now + RULES.CONFIRM_MS, votes: {},
  });
}

// Two people can only claim each other when they are the last pair. Whoever
// tapped first is settled first; the other claim waits.
function isHeld(room, c) {
  return room.claims.some((o) => o !== c && o.hunterId === c.targetId && o.targetId === c.hunterId
    && room.claims.indexOf(o) < room.claims.indexOf(c));
}

const incomingFor = (room, id) => room.claims.find((c) => c.targetId === id && c.status === 'waiting' && !isHeld(room, c));

const getClaim = (room, claimId) => {
  needPlaying(room);
  return room.claims.find((c) => c.id === claimId) ?? fail('settled', 'That is already settled.');
};

export function answer(room, id, claimId, yes, now, rng = randomInt) {
  const c = getClaim(room, claimId);
  if (c.targetId !== id) fail('claim', 'That is not yours to answer.');
  if (isHeld(room, c)) fail('claim', 'Another claim has to be settled first.');
  if (yes) return eliminate(room, c, now, rng); // also allowed during the vote: owning up ends it
  if (c.status === 'voting') return;
  room.players[id].disputes++;
  openVote(room, c, now, rng);
}

export function withdraw(room, id, claimId, now, rng = randomInt) {
  const c = getClaim(room, claimId);
  if (c.hunterId !== id) fail('claim', 'That is not your claim.');
  reject(room, c, now, rng, 'You took your claim back. Here is a new mission.');
}

const jurors = (room, c) => present(room).filter((p) => p.status !== 'waiting' && p.id !== c.hunterId && p.id !== c.targetId);

function openVote(room, c, now, rng, noAnswer = false) {
  c.status = 'voting';
  c.deadline = now + RULES.VOTE_MS;
  c.noAnswer = noAnswer;
  if (!jurors(room, c).length) {
    reject(room, c, now, rng, 'They said no, and nobody else is here to judge. It did not count. New mission.');
  }
}

export function vote(room, id, claimId, choice, now, rng = randomInt) {
  const c = getClaim(room, claimId);
  if (c.status !== 'voting') fail('vote', 'There is no vote on that.');
  if (!jurors(room, c).some((p) => p.id === id)) fail('vote', 'You cannot vote on this one.');
  if (!['yes', 'no', 'skip'].includes(choice)) fail('vote', 'Pick an answer.');
  c.votes[id] = choice;
  countVotes(room, c, now, rng, false);
}

function countVotes(room, c, now, rng, timeUp) {
  const jury = jurors(room, c);
  const votes = jury.map((p) => c.votes[p.id]).filter(Boolean);
  const yes = votes.filter((v) => v === 'yes').length;
  const no = votes.filter((v) => v === 'no').length;
  const left = jury.length - votes.length;
  if (!timeUp && left > 0 && Math.abs(yes - no) <= left) return; // could still change
  let counts = yes > no;
  if (yes === no) counts = jury.some((p) => p.id === room.hostId) && c.votes[room.hostId] === 'yes'; // host breaks a tie
  if (counts) eliminate(room, c, now, rng, true);
  else reject(room, c, now, rng, 'The group said it did not count. New mission, same target.', true);
}

function dropClaim(room, c) {
  room.claims = room.claims.filter((o) => o !== c);
}

function reject(room, c, now, rng, text, byVote = false) {
  dropClaim(room, c);
  const hunter = room.players[c.hunterId];
  if (byVote) room.log.push({ type: 'saved', targetId: c.targetId, hunterId: c.hunterId, missionId: c.missionId, at: now });
  if (hunter.status === 'in') {
    hunter.cooldownUntil = now + RULES.COOLDOWN_MS;
    if (hunter.targetId === c.targetId) giveMission(room, hunter, rng); // the target has seen the old one
    notice(hunter, text, 'bad');
  }
  settle(room, now);
}

function eliminate(room, c, now, rng, byVote = false) {
  dropClaim(room, c);
  const hunter = room.players[c.hunterId];
  const target = room.players[c.targetId];
  if (target.status !== 'in') return settle(room, now);

  // Credit goes to whoever made the claim, even if they were caught themselves
  // a moment later: they finished the mission while they were still in.
  hunter.kills++;
  hunter.lastKillAt = now;
  target.lives--;
  if (target.lives > 0) {
    // Everyone may know that a life is gone. Only the recap says who took it.
    const left = `${target.lives} ${target.lives === 1 ? 'life' : 'lives'}`;
    room.log.push({ type: 'hit', hunterId: hunter.id, targetId: target.id, missionId: c.missionId, at: now, byVote, lives: target.lives });
    notice(target, `You lost a life. You have ${left} left, and someone is still after you.`, 'bad');
    if (hunter.status === 'in' && hunter.targetId === target.id) {
      giveMission(room, hunter, rng);
      hunter.cooldownUntil = now + RULES.COOLDOWN_MS;
      notice(hunter, `You got ${target.name}! They have ${left} left. New mission, same target.`, 'good');
    } else notice(hunter, `It counted: you got ${target.name}.`, 'good');
    return settle(room, now);
  }
  target.status = 'out';
  target.outAt = now;
  room.log.push({ type: 'out', hunterId: hunter.id, targetId: target.id, missionId: c.missionId, at: now, byVote });
  notice(hunter, hunter.status === 'in' ? `You got ${target.name}! Your new target is ready.` : `It counted: you got ${target.name}.`, 'good');
  target.notice = null;
  closeGap(room, target, rng, hunter.id);
  settle(room, now);
}

// Take someone out of the circle: whoever hunted them now hunts their target.
function closeGap(room, gone, rng, caughtBy = null) {
  for (const c of [...room.claims]) if (c.targetId === gone.id) dropClaim(room, c);
  const pursuer = hunterOf(room, gone.id);
  const nextTarget = gone.targetId;
  gone.targetId = null;
  gone.missionId = null;
  if (!pursuer) return;
  if (nextTarget === pursuer.id) { // nobody else is left
    pursuer.targetId = null;
    pursuer.missionId = null;
    return;
  }
  assign(room, pursuer, nextTarget, rng);
  if (pursuer.id !== caughtBy) notice(pursuer, `${gone.name} is gone. You have a new target.`);
}

// ---------- leaving ----------

export function leave(room, id, now, rng = randomInt) {
  const p = Object.hasOwn(room.players, id) && room.players[id];
  if (!p || p.status === 'left') return;
  room.touchedAt = now;
  const wasIn = p.status === 'in';
  const wasPlaying = room.phase === 'playing' && p.status !== 'waiting';
  p.status = 'left';
  p.online = false;
  if (room.hostId === id && !handOverHost(room)) room.hostId = null;

  if (room.phase === 'playing') {
    for (const c of [...room.claims]) if (c.hunterId === id) dropClaim(room, c);
    if (wasPlaying) room.log.push({ type: 'left', targetId: id, at: now, wasIn });
    if (wasIn) closeGap(room, p, rng);
    settle(room, now);
    // A missing juror can decide a vote.
    for (const c of [...room.claims]) if (room.phase === 'playing' && c.status === 'voting' && room.claims.includes(c)) countVotes(room, c, now, rng, !jurors(room, c).length);
    settle(room, now);
  } else if (room.phase === 'lobby') {
    delete room.players[id];
    room.order = room.order.filter((o) => o !== id);
  }
}

export function remove(room, hostId, id, now, rng = randomInt) {
  needHost(room, hostId);
  if (id === hostId) fail('host', 'Use Leave to go yourself.');
  if (!Object.hasOwn(room.players, id) || room.players[id].status === 'left') fail('gone', 'They have already gone.');
  leave(room, id, now, rng);
}

export const isEmpty = (room) => present(room).length === 0;

// ---------- time and endings ----------

export function endEarly(room, id, now) {
  needHost(room, id);
  needPlaying(room);
  if (!room.final) room.endsAt = Math.min(room.endsAt, now);
  timeUp(room, now);
}

function timeUp(room, now) {
  if (room.final) return;
  room.final = true;
  for (const c of room.claims) if (c.status === 'waiting') c.deadline = Math.min(c.deadline, now + RULES.FINAL_CONFIRM_MS);
  settle(room, now);
}

// Ends the match as soon as there is nothing left to decide.
function settle(room, now) {
  if (room.phase !== 'playing') return;
  const left = alive(room);
  if (left.length <= 1) return finish(room, left.length ? 'last' : 'empty', now);
  if (room.final && !openClaims(room).length) finish(room, 'time', now);
}

function finish(room, reason, now) {
  let winners = [];
  if (reason === 'last') winners = alive(room);
  else {
    const people = everyone(room).filter((p) => ['in', 'out'].includes(p.status));
    const best = Math.max(0, ...people.map((p) => p.kills));
    if (best > 0) {
      winners = people.filter((p) => p.kills === best);
      const stillIn = winners.filter((p) => p.status === 'in'); // a tie goes to whoever was never caught
      if (stillIn.length) winners = stillIn;
      const lives = Math.max(...winners.map((p) => p.lives)); // then to whoever has more lives left
      winners = winners.filter((p) => p.lives === lives);
    }
  }
  room.phase = 'ended';
  room.endedAt = now;
  room.claims = [];
  room.result = { reason, winnerIds: winners.map((p) => p.id) };
  for (const p of everyone(room)) {
    p.notice = null;
    if (p.status === 'waiting') continue;
    const sofar = room.night[p.id] ?? { wins: 0, kills: 0, rounds: 0 };
    room.night[p.id] = {
      name: p.name, avatar: p.avatar, rounds: sofar.rounds + 1,
      wins: sofar.wins + (winners.includes(p) ? 1 : 0), kills: sofar.kills + p.kills,
    };
  }
}

// Called about once a second. Returns true when something changed.
export function tick(room, now, rng = randomInt) {
  let changed = false;
  const host = room.players[room.hostId];
  if (host && !host.online && host.awaySince != null && now - host.awaySince >= RULES.HOST_AWAY_MS
    && present(room).some((p) => p.online)) {
    handOverHost(room);
    changed = true;
  }
  if (room.phase !== 'playing') return changed;
  if (!room.final && now >= room.endsAt) { timeUp(room, now); changed = true; }
  for (const c of [...room.claims]) {
    if (room.phase !== 'playing' || !room.claims.includes(c)) continue;
    if (isHeld(room, c)) { c.deadline = Math.max(c.deadline, now + 60_000); continue; } // its clock has not started
    if (now < c.deadline) continue;
    if (c.status === 'waiting') openVote(room, c, now, rng, true); else countVotes(room, c, now, rng, true);
    changed = true;
  }
  return changed;
}

// After the server comes back, give people time to answer what was open.
export function wake(room, now) {
  // Rooms saved by an older version of the game.
  room.mode ??= 'normal'; room.lives ??= 1; room.own ??= []; room.night ??= {};
  for (const p of everyone(room)) { p.avatar = cleanAvatar(p.avatar); p.lives ??= 1; }
  for (const p of everyone(room)) { p.online = false; p.awaySince = now; }
  for (const c of room.claims) c.deadline = Math.max(c.deadline, now + RULES.RESTART_GRACE_MS);
}

export function playAgain(room, id) {
  needHost(room, id);
  if (room.phase !== 'ended') fail('phase', 'The match is still running.');
  for (const p of everyone(room)) {
    if (p.status === 'left') delete room.players[p.id];
    else Object.assign(p, freshMatchFields(), { status: 'waiting', notice: null });
  }
  room.order = room.order.filter((o) => room.players[o]);
  Object.assign(room, { phase: 'lobby', round: room.round + 1, startedAt: null, endsAt: null, endedAt: null, final: false, claims: [], log: [], result: null });
}

// ---------- what one phone is allowed to know ----------
//
// Built up field by field from nothing. Never spread a player, claim or room
// into this: that is how a secret would leak.

export function viewFor(room, id, now) {
  const me = room.players[id];
  const view = {
    code: room.code, phase: room.phase, round: room.round, now,
    minutes: room.minutes, hostId: room.hostId,
    mode: room.mode, modeName: MODES.find((m) => m.id === room.mode).name, lives: room.lives,
    limits: { min: RULES.MIN_PLAYERS, own: RULES.OWN_LENGTH },
    me: { id, name: me.name, avatar: me.avatar, pin: me.pin, status: me.status, notice: me.notice && { ...me.notice } },
    players: everyone(room).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, status: p.status, online: p.online, lives: p.lives })),
  };
  if (room.phase === 'playing') Object.assign(view, playingView(room, me));
  if (room.phase === 'lobby') {
    view.modes = MODES;
    view.ownReady = room.own.filter((m) => m.ok).length;
    // The host checks every mission. Everyone else sees only their own, so the rest stay a surprise.
    view.own = room.own.filter((m) => m.by === id || room.hostId === id)
      .map((m) => ({ id: m.id, text: m.text, ok: m.ok, mine: m.by === id, by: m.byName }));
  }
  if (room.phase === 'ended') view.recap = recap(room);
  if (room.phase !== 'playing' && room.round > 1) {
    view.night = Object.values(room.night).map((n) => ({ name: n.name, avatar: n.avatar, wins: n.wins, kills: n.kills, rounds: n.rounds }))
      .sort((a, b) => b.wins - a.wins || b.kills - a.kills);
  }
  return view;
}

function playingView(room, me) {
  const name = (pid) => room.players[pid].name;
  const out = { endsAt: room.endsAt, final: room.final };
  out.me = {
    id: me.id, name: me.name, avatar: me.avatar, pin: me.pin, status: me.status, lives: me.lives,
    notice: me.notice && { ...me.notice }, kills: me.kills,
  };

  if (me.status === 'in') {
    out.secret = { target: name(me.targetId), avatar: room.players[me.targetId].avatar, mission: missionText(room, me.missionId), assignment: me.assignment };
    out.me.swaps = me.swaps;
    out.me.cooldownUntil = me.cooldownUntil;
  }
  const mine = room.claims.find((c) => c.hunterId === me.id);
  if (mine) {
    out.myClaim = { id: mine.id, status: isHeld(room, mine) ? 'held' : mine.status, deadline: mine.deadline };
  }

  const incoming = incomingFor(room, me.id);
  if (incoming) out.incoming = { id: incoming.id, mission: missionText(room, incoming.missionId), deadline: incoming.deadline };
  const onTrial = room.claims.find((c) => c.targetId === me.id && c.status === 'voting');
  if (onTrial) out.onTrial = { id: onTrial.id, mission: missionText(room, onTrial.missionId), deadline: onTrial.deadline, noAnswer: !!onTrial.noAnswer };

  // A dispute can only be judged if people know what is claimed, so the jury is
  // told the target and that one mission. Never who made the claim.
  const trial = room.claims.find((c) => c.status === 'voting' && !c.votes[me.id] && jurors(room, c).some((p) => p.id === me.id));
  if (trial) {
    out.trial = {
      id: trial.id, target: name(trial.targetId), mission: missionText(room, trial.missionId), deadline: trial.deadline,
      noAnswer: !!trial.noAnswer,
    };
  }

  if (me.status === 'out') {
    const hit = room.log.find((e) => e.type === 'out' && e.targetId === me.id);
    out.gotBy = { name: name(hit.hunterId), mission: missionText(room, hit.missionId), at: hit.at };
  }
  // Public news: who is gone, never who did it.
  out.feed = room.log.map((e) => ({ type: e.type, name: name(e.targetId), at: e.at }));
  return out;
}

function recap(room) {
  const name = (pid) => room.players[pid]?.name ?? 'Someone';
  const outs = room.log.filter((e) => e.type === 'out' || e.type === 'hit');
  const quickest = {}; // hunter -> their shortest wait between two catches
  const since = {};
  for (const e of outs) {
    const took = e.at - (since[e.hunterId] ?? room.startedAt);
    since[e.hunterId] = e.at;
    quickest[e.hunterId] = Math.min(took, quickest[e.hunterId] ?? Infinity);
  }
  const inMatch = everyone(room).filter((p) => p.status !== 'waiting');
  const line = (e) => ({
    type: e.type, target: name(e.targetId), hunter: e.hunterId ? name(e.hunterId) : null,
    mission: e.missionId ? missionText(room, e.missionId) : null, after: e.at - room.startedAt, byVote: !!e.byVote, lives: e.lives ?? 0,
  });
  return {
    key: `${room.code}-${room.startedAt}`,
    reason: room.result.reason,
    winners: room.result.winnerIds.map(name),
    winnerIds: [...room.result.winnerIds],
    length: room.endedAt - room.startedAt,
    story: room.log.map(line),
    scores: inMatch.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, kills: p.kills, status: p.status, fastest: quickest[p.id] ?? null }))
      .sort((a, b) => b.kills - a.kills || (b.status === 'in') - (a.status === 'in')),
    unfinished: inMatch.filter((p) => p.status === 'in' && p.targetId)
      .map((p) => ({ hunter: p.name, target: name(p.targetId), mission: missionText(room, p.missionId) })),
    awards: awards(room, outs, inMatch, name),
  };
}

function awards(room, outs, people, name) {
  const list = [];
  const add = (title, who, why) => list.push({ title, who, why });
  if (outs.length) {
    const top = Math.max(...people.map((p) => p.kills));
    const best = people.filter((p) => p.kills === top);
    if (top > 1 && best.length === 1) add('Smoothest talker', best[0].name, `Made ${top} catches and kept a straight face.`);

    let prev = {};
    let fastest = null;
    for (const e of outs) {
      const took = e.at - (prev[e.hunterId] ?? room.startedAt);
      if (!fastest || took < fastest.took) fastest = { took, e };
      prev = { ...prev, [e.hunterId]: e.at };
    }
    add('Fastest work', name(fastest.e.hunterId), `Got ${name(fastest.e.targetId)} in ${duration(fastest.took)}.`);
    add('Too trusting', name(outs[0].targetId), 'The first one to be caught.');
    const last = outs.findLast((e) => e.type === 'out');
    if (last && outs.length > 2 && last.targetId !== outs[0].targetId) add('So close', name(last.targetId), 'The last one to be caught.');
  }
  const arguer = [...people].sort((a, b) => b.disputes - a.disputes)[0];
  if (arguer?.disputes) add('Future lawyer', arguer.name, arguer.disputes > 1 ? `Said “that never happened” ${arguer.disputes} times.` : 'Took it to a group vote.');
  const quiet = people.filter((p) => p.status === 'in' && p.kills === 0);
  if (quiet.length === 1) add('Never suspected', quiet[0].name, 'Caught nobody, and nobody caught them.');
  return list;
}

function duration(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.round(s / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}
