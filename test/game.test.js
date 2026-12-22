import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/game.js';
import { MISSIONS, MODES } from '../src/missions.js';

const KNOWN = new Set(MISSIONS.map((m) => m.text));
const T0 = 1_800_000_000_000;
const MIN = 60_000;

function seeded(seed = 1) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}
function lobby(n) {
  const { room, player } = G.createRoom('ABCD', 'P1', T0);
  const ids = [player.id];
  for (let i = 2; i <= n; i++) ids.push(G.join(room, `P${i}`, T0).id);
  for (const id of ids) G.setOnline(room, id, true, T0);
  return { room, ids };
}
function match(n, seed = 1, setup = () => {}) {
  const { room, ids } = lobby(n);
  setup(room, ids);
  const rng = seeded(seed);
  G.start(room, ids[0], T0, rng);
  // Players in the order they hunt each other: loop[0] hunts loop[1], and so on.
  const loop = [ids[0]];
  while (loop.length < n) loop.push(room.players[loop.at(-1)].targetId);
  return { room, ids, loop, rng, p: (id) => room.players[id] };
}
const doClaim = (room, id, now = T0 + MIN) => {
  G.claim(room, id, room.players[id].assignment, now);
  return room.claims.find((c) => c.hunterId === id);
};
const get = (room, id, now = T0 + MIN) => { const c = doClaim(room, id, now); G.answer(room, c.targetId, c.id, true, now); };
const code = (c) => (e) => e instanceof G.GameError && e.code === c;

function checkLoop(room) {
  const alive = Object.values(room.players).filter((p) => p.status === 'in');
  if (room.phase !== 'playing') return;
  assert.ok(alive.length >= 2);
  let at = alive[0];
  const seen = new Set();
  while (!seen.has(at.id)) {
    seen.add(at.id);
    assert.ok(at.missionId);
    at = room.players[at.targetId];
    assert.equal(at.status, 'in');
  }
  assert.equal(seen.size, alive.length, 'everyone alive is in one single loop');
  assert.equal(new Set(alive.map((p) => p.missionId)).size, alive.length, 'no two people hold the same mission');
}

test('a match needs three players and only the host can start it', () => {
  const { room, ids } = lobby(2);
  assert.throws(() => G.start(room, ids[0], T0), code('few'));
  const third = G.join(room, 'P3', T0);
  assert.throws(() => G.start(room, third.id, T0), code('host'));
  G.start(room, ids[0], T0);
  checkLoop(room);
});

test('the start makes one loop for any group size', () => {
  for (let n = 3; n <= 40; n++) checkLoop(match(n, n).room);
});

test('duplicate nicknames are refused with a suggestion', () => {
  const { room } = lobby(1);
  G.join(room, 'Riya', T0);
  assert.throws(() => G.join(room, '  rIYa ', T0), (e) => e.code === 'name_taken' && e.extra.suggestion === 'rIYa 2');
  G.join(room, 'Riya 2', T0);
  assert.throws(() => G.join(room, 'riya', T0), (e) => e.extra.suggestion === 'riya 3');
  assert.throws(() => G.join(room, ' \u200b ', T0), code('name'));
  const long = G.join(room, 'A very very long nickname', T0);
  assert.ok(long.name.length <= 14);
  assert.throws(() => G.join(room, 'A very very long nickname', T0), (e) => e.extra.suggestion.length <= 14);
});

test('match length must be 20 to 60 minutes', () => {
  const { room, ids } = lobby(3);
  assert.throws(() => G.setMinutes(room, ids[0], 5), code('minutes'));
  assert.throws(() => G.setMinutes(room, ids[0], 'x'), code('minutes'));
  assert.throws(() => G.setMinutes(room, ids[1], 40), code('host'));
  G.setMinutes(room, ids[0], 40);
  G.start(room, ids[0], T0);
  assert.equal(room.endsAt, T0 + 40 * MIN);
});

test('nobody can join or change the time once it has started', () => {
  const { room, ids } = match(3);
  assert.throws(() => G.join(room, 'Late', T0), code('started'));
  assert.throws(() => G.setMinutes(room, ids[0], 40), code('phase'));
});

test('a confirmed claim takes the target out and passes their target on', () => {
  const { room, loop, p } = match(5);
  const [a, b, c] = loop;
  const before = p(a).missionId;
  get(room, a);
  assert.equal(p(b).status, 'out');
  assert.equal(p(a).targetId, c);
  assert.notEqual(p(a).missionId, before);
  assert.equal(p(a).kills, 1);
  checkLoop(room);
});

test('last one in wins', () => {
  const { room, loop } = match(4);
  for (let i = 0; i < 3; i++) get(room, loop[0], T0 + (i + 1) * MIN);
  assert.equal(room.phase, 'ended');
  assert.deepEqual(room.result, { reason: 'last', winnerIds: [loop[0]] });
  const { recap } = G.viewFor(room, loop[1], T0);
  assert.equal(recap.story.length, 3);
  assert.ok(recap.story.every((s) => s.hunter && s.mission));
});

test('a double tap makes one claim, and a tap for an old target is ignored', () => {
  const { room, loop, p } = match(4);
  const old = p(loop[0]).assignment;
  doClaim(room, loop[0]);
  doClaim(room, loop[0]);
  assert.equal(room.claims.length, 1);
  const { room: r2, loop: l2, p: p2 } = match(4);
  G.leave(r2, l2[1], T0);
  assert.notEqual(p2(l2[0]).assignment, old);
  assert.throws(() => G.claim(r2, l2[0], old, T0), code('stale'));
});

test('only the target can answer a claim', () => {
  const { room, loop } = match(4);
  const c = doClaim(room, loop[0]);
  assert.throws(() => G.answer(room, loop[0], c.id, true, T0), code('claim'));
  assert.throws(() => G.answer(room, loop[2], c.id, true, T0), code('claim'));
});

test('two players finishing at once: both count, in either order', () => {
  for (const first of ['front', 'back']) {
    const { room, loop, p } = match(5);
    const [a, b, c, d] = loop;
    const ab = doClaim(room, a);
    const bc = doClaim(room, b);
    if (first === 'front') { G.answer(room, b, ab.id, true, T0 + MIN); G.answer(room, c, bc.id, true, T0 + MIN); }
    else { G.answer(room, c, bc.id, true, T0 + MIN); G.answer(room, b, ab.id, true, T0 + MIN); }
    assert.equal(p(a).kills, 1);
    assert.equal(p(b).kills, 1, 'the caught hunter still gets credit');
    assert.equal(p(a).targetId, d);
    checkLoop(room);
  }
});

test('final two claiming each other: the first tap is settled first', () => {
  const { room, loop, p } = match(3);
  get(room, loop[0]);
  const [a, , c] = loop;
  const first = doClaim(room, c, T0 + 2 * MIN);
  const second = doClaim(room, a, T0 + 2 * MIN);
  assert.equal(G.viewFor(room, c, T0).incoming, undefined);
  assert.equal(G.viewFor(room, a, T0).myClaim.status, 'held');
  assert.throws(() => G.answer(room, c, second.id, true, T0), code('claim'));
  G.answer(room, a, first.id, true, T0 + 2 * MIN);
  assert.deepEqual(room.result.winnerIds, [c]);
  assert.equal(p(a).status, 'out');
});

test('everyone claiming at once never removes the last player', () => {
  const { room, loop } = match(3);
  const claims = loop.map((id) => doClaim(room, id));
  for (const c of claims) if (room.phase === 'playing') G.answer(room, c.targetId, c.id, true, T0 + MIN);
  assert.equal(room.phase, 'ended');
  assert.equal(room.result.winnerIds.length, 1);
});

test('dispute: the group can say it counted', () => {
  const { room, loop, p } = match(5);
  const c = doClaim(room, loop[0]);
  G.answer(room, loop[1], c.id, false, T0 + MIN);
  assert.equal(p(loop[1]).status, 'in');
  assert.throws(() => G.vote(room, loop[0], c.id, 'yes', T0 + MIN), code('vote'));
  assert.throws(() => G.vote(room, loop[1], c.id, 'no', T0 + MIN), code('vote'));
  G.vote(room, loop[2], c.id, 'yes', T0 + MIN);
  assert.equal(p(loop[1]).status, 'in', 'one vote of three is not enough yet');
  G.vote(room, loop[3], c.id, 'yes', T0 + MIN);
  assert.equal(p(loop[1]).status, 'out');
  assert.equal(room.log[0].byVote, true);
});

test('dispute: the group can say it did not count', () => {
  const { room, loop, p } = match(5);
  const c = doClaim(room, loop[0]);
  const mission = p(loop[0]).missionId;
  G.answer(room, loop[1], c.id, false, T0 + MIN);
  for (const id of loop.slice(2, 4)) G.vote(room, id, c.id, 'no', T0 + MIN);
  assert.equal(p(loop[1]).status, 'in');
  assert.equal(p(loop[0]).targetId, loop[1]);
  assert.notEqual(p(loop[0]).missionId, mission);
  assert.throws(() => doClaim(room, loop[0], T0 + MIN + 1000), code('cooldown'));
  doClaim(room, loop[0], T0 + MIN + G.RULES.COOLDOWN_MS);
});

test('dispute: a tie goes to the host, otherwise the target stays', () => {
  for (const [hostVote, status] of [['yes', 'out'], ['no', 'in']]) {
    const { room, loop, p } = match(4);
    room.hostId = loop[2];
    const c = doClaim(room, loop[0]);
    G.answer(room, loop[1], c.id, false, T0 + MIN);
    G.vote(room, loop[2], c.id, hostVote, T0 + MIN);
    G.vote(room, loop[3], c.id, hostVote === 'yes' ? 'no' : 'yes', T0 + MIN);
    assert.equal(p(loop[1]).status, status);
  }
  const { room, loop, p } = match(4);
  room.hostId = loop[0];
  const c = doClaim(room, loop[0]);
  G.answer(room, loop[1], c.id, false, T0 + MIN);
  G.vote(room, loop[2], c.id, 'yes', T0 + MIN);
  G.vote(room, loop[3], c.id, 'no', T0 + MIN);
  assert.equal(p(loop[1]).status, 'in');
});

test('no answer from the target sends it to a vote, and no votes means no', () => {
  const { room, loop, p } = match(4);
  const c = doClaim(room, loop[0], T0 + MIN);
  assert.equal(G.tick(room, T0 + MIN + 1000), false);
  assert.equal(G.tick(room, T0 + MIN + G.RULES.CONFIRM_MS), true);
  assert.equal(c.status, 'voting');
  assert.equal(p(loop[1]).disputes, 0, 'silence is not an argument');
  G.tick(room, T0 + MIN + G.RULES.CONFIRM_MS + G.RULES.VOTE_MS);
  assert.equal(room.claims.length, 0);
  assert.equal(p(loop[1]).status, 'in');
});

test('the target can still own up during the vote', () => {
  const { room, loop, p } = match(4);
  const c = doClaim(room, loop[0]);
  G.answer(room, loop[1], c.id, false, T0 + MIN);
  G.answer(room, loop[1], c.id, true, T0 + MIN);
  assert.equal(p(loop[1]).status, 'out');
});

test('with nobody left to judge, a dispute goes to the target', () => {
  const { room, loop, p } = match(3);
  G.leave(room, loop[2], T0);
  const c = doClaim(room, loop[0]);
  G.answer(room, loop[1], c.id, false, T0 + MIN);
  assert.equal(room.claims.length, 0);
  assert.equal(p(loop[1]).status, 'in');
});

test('a hunter can take a claim back', () => {
  const { room, loop, p } = match(4);
  const c = doClaim(room, loop[0]);
  G.withdraw(room, loop[0], c.id, T0 + MIN);
  assert.equal(room.claims.length, 0);
  assert.ok(p(loop[0]).cooldownUntil > T0 + MIN);
});

test('swaps are limited and never change the target', () => {
  const { room, loop, p } = match(4);
  const a = p(loop[0]);
  for (let i = 0; i < G.RULES.SWAPS; i++) {
    const was = a.missionId;
    G.swapMission(room, a.id, a.assignment);
    assert.notEqual(a.missionId, was);
    assert.equal(a.targetId, loop[1]);
  }
  assert.throws(() => G.swapMission(room, a.id, a.assignment), code('swaps'));
});

test('someone leaving closes the gap and gives nobody a point', () => {
  const { room, loop, p } = match(5);
  const c = doClaim(room, loop[0]);
  G.leave(room, loop[1], T0 + MIN);
  assert.equal(room.claims.includes(c), false);
  assert.equal(p(loop[0]).targetId, loop[2]);
  assert.equal(p(loop[0]).kills, 0);
  assert.match(p(loop[0]).notice.text, /new target/);
  checkLoop(room);
});

test('a leaving hunter drops their claim, a leaving juror can decide a vote', () => {
  const { room, loop, p } = match(6);
  doClaim(room, loop[0]);
  G.leave(room, loop[0], T0 + MIN);
  assert.equal(room.claims.length, 0);
  checkLoop(room);
  const c = doClaim(room, loop[1]);
  G.answer(room, loop[2], c.id, false, T0 + MIN);
  G.vote(room, loop[3], c.id, 'yes', T0 + MIN);
  assert.equal(p(loop[2]).status, 'in');
  G.leave(room, loop[4], T0 + MIN);
  G.leave(room, loop[5], T0 + MIN);
  assert.equal(p(loop[2]).status, 'out');
  checkLoop(room);
});

test('when all but one leave, the last one wins', () => {
  const { room, loop } = match(3);
  G.leave(room, loop[1], T0);
  G.leave(room, loop[2], T0);
  assert.deepEqual(room.result, { reason: 'last', winnerIds: [loop[0]] });
});

test('the host leaving hands over to someone who is online', () => {
  const { room, ids } = match(4);
  G.setOnline(room, ids[1], false, T0);
  G.leave(room, ids[0], T0);
  assert.equal(room.hostId, ids[2]);
  checkLoop(room);
});

test('a host whose phone is gone for a minute is replaced, but stays in the game', () => {
  const { room, ids, p } = match(4);
  G.setOnline(room, ids[0], false, T0);
  assert.equal(G.tick(room, T0 + 59_000), false);
  assert.equal(G.tick(room, T0 + 60_000), true);
  assert.equal(room.hostId, ids[1]);
  assert.equal(p(ids[0]).status, 'in');
});

test('only the host can remove someone', () => {
  const { room, ids, p } = match(4);
  assert.throws(() => G.remove(room, ids[1], ids[2], T0), code('host'));
  G.remove(room, ids[0], ids[2], T0);
  assert.equal(p(ids[2]).status, 'left');
  checkLoop(room);
});

test('time up: most eliminations wins, and open claims are settled first', () => {
  const { room, loop } = match(6);
  get(room, loop[0]);
  const end = room.endsAt;
  const c = doClaim(room, loop[2], end - 1000);
  G.tick(room, end);
  assert.equal(room.phase, 'playing');
  assert.equal(room.final, true);
  assert.throws(() => doClaim(room, loop[3], end + 1), code('time'));
  G.answer(room, c.targetId, c.id, true, end + 5000);
  assert.equal(room.phase, 'ended');
  assert.deepEqual(room.result, { reason: 'time', winnerIds: [loop[0], loop[2]] });
});

test('time up: a tie goes to whoever was never caught', () => {
  const { room, loop } = match(6);
  get(room, loop[1]); // 1 gets 2
  get(room, loop[0]); // 0 gets 1
  G.tick(room, room.endsAt);
  assert.deepEqual(room.result.winnerIds, [loop[0]]);
});

test('time up with no eliminations has no winner', () => {
  const { room, ids } = match(4);
  G.endEarly(room, ids[0], T0 + MIN);
  assert.deepEqual(room.result, { reason: 'time', winnerIds: [] });
});

test('an ignored claim cannot hold the ending up for ever', () => {
  const { room, loop } = match(5);
  doClaim(room, loop[0], room.endsAt - 1);
  let t = room.endsAt;
  for (let i = 0; i < 130 && room.phase === 'playing'; i++) { G.tick(room, t); t += 1000; }
  assert.equal(room.phase, 'ended');
});

test('PIN gets a lost seat back and locks after five wrong tries', () => {
  const { room, ids, p } = match(4);
  const old = p(ids[1]).token;
  assert.throws(() => G.rejoinWithPin(room, 'P2', '0000', T0), code('pin'));
  assert.equal(G.rejoinWithPin(room, 'p2', p(ids[1]).pin, T0).id, ids[1]);
  assert.equal(G.findByToken(room, old), undefined);
  for (let i = 0; i < 5; i++) assert.throws(() => G.rejoinWithPin(room, 'P2', '0000', T0), code('pin'));
  assert.throws(() => G.rejoinWithPin(room, 'P2', p(ids[1]).pin, T0), code('pin'));
  G.rejoinWithPin(room, 'P2', p(ids[1]).pin, T0 + 121_000);
});

test('play again keeps the people and clears the secrets', () => {
  const { room, ids, loop } = match(4);
  G.leave(room, loop[3], T0);
  G.endEarly(room, room.hostId, T0 + MIN);
  const late = G.join(room, 'Late', T0);
  G.playAgain(room, room.hostId);
  assert.equal(room.order.length, 4);
  assert.ok(room.order.includes(late.id));
  G.start(room, room.hostId, T0);
  checkLoop(room);
  assert.ok(ids);
});

test('a saved room carries on after a restart', () => {
  const { room, loop } = match(5);
  const c = doClaim(room, loop[0]);
  const back = JSON.parse(JSON.stringify(room));
  G.wake(back, T0 + 10 * MIN);
  G.tick(back, T0 + 10 * MIN + 1000);
  assert.equal(back.claims[0].status, 'waiting', 'people get time to answer');
  G.answer(back, loop[1], c.id, true, T0 + 10 * MIN + 2000);
  assert.equal(back.players[loop[1]].status, 'out');
  checkLoop(back);
});

test('the mode decides the missions, and only the host picks it', () => {
  for (const { id } of MODES) {
    const { room, ids, p } = match(5, 3, (r, i) => G.setMode(r, i[0], id));
    for (const x of ids) assert.equal(MISSIONS.find((m) => m.id === p(x).missionId).mode, id);
  }
  const { room, ids } = lobby(3);
  assert.throws(() => G.setMode(room, ids[1], 'spicy'), code('host'));
  assert.throws(() => G.setMode(room, ids[0], 'constructor'), code('mode'));
  assert.throws(() => G.setLives(room, ids[0], 99), code('lives'));
  // The biggest group nearly uses a small mode up.
  const big = match(40, 5, (r) => { r.mode = 'spicy'; });
  for (const x of big.loop) for (let i = 0; i < 2; i++) G.swapMission(big.room, x, big.p(x).assignment, big.rng);
  checkLoop(big.room);
});

test('three lives: a catch costs one, the target stays the same, the hunter stays secret', () => {
  const { room, loop, p } = match(4, 1, (r, i) => G.setLives(r, i[0], 3));
  const [a, b, c] = loop;
  let now = T0 + MIN;
  for (const left of [2, 1]) {
    const was = p(a).missionId;
    get(room, a, now);
    assert.equal(p(b).status, 'in');
    assert.equal(p(b).lives, left);
    assert.equal(p(a).targetId, b);
    assert.notEqual(p(a).missionId, was);
    const json = JSON.stringify(G.viewFor(room, b, now));
    assert.ok(!json.includes('gotBy') && !json.includes('hunter'));
    assert.ok(!p(b).notice.text.includes(p(a).name));
    assert.throws(() => doClaim(room, a, now + 1000), code('cooldown'));
    now += MIN;
    checkLoop(room);
  }
  get(room, a, now);
  assert.equal(p(b).status, 'out');
  assert.equal(p(a).targetId, c);
  assert.equal(p(a).kills, 3);
  G.endEarly(room, room.hostId, now);
  const { recap } = G.viewFor(room, a, now);
  assert.deepEqual(recap.story.map((s) => s.type), ['hit', 'hit', 'out']);
  assert.equal(recap.scores[0].fastest, MIN);
});

test('three lives: the last pair claiming each other goes on after the first is settled', () => {
  const { room, loop, p } = match(3, 1, (r) => { r.lives = 3; });
  const [a, b, c] = loop;
  G.leave(room, c, T0);
  const first = doClaim(room, a);
  const second = doClaim(room, b);
  G.answer(room, b, first.id, true, T0 + MIN);
  assert.equal(p(b).lives, 2);
  assert.equal(G.viewFor(room, a, T0).incoming.id, second.id);
  G.answer(room, a, second.id, true, T0 + MIN);
  assert.equal(p(a).lives, 2);
  G.tick(room, room.endsAt);
  assert.equal(room.result.winnerIds.length, 2);
});

test('missions written by players: the host checks them, then they are used', () => {
  const { room, ids } = lobby(4);
  G.addOwn(room, ids[1], '  Get them to say <b>“bhai”</b>. ');
  const mine = room.own[0];
  assert.match(mine.text, /^Get them to say .*”.*\.$/);
  assert.ok(!/[<>]/.test(mine.text));
  assert.equal(mine.ok, false);
  assert.equal(G.viewFor(room, ids[0], T0).own.length, 1);
  assert.equal(G.viewFor(room, ids[1], T0).own.length, 1);
  assert.equal(G.viewFor(room, ids[2], T0).own.length, 0, 'a surprise for the others');
  assert.throws(() => G.allowOwn(room, ids[1], mine.id), code('host'));
  assert.throws(() => G.dropOwn(room, ids[2], mine.id), code('host'));
  assert.throws(() => G.addOwn(room, ids[1], 'x'.repeat(61)), code('own'));
  assert.throws(() => G.addOwn(room, ids[1], ' . '), code('own'));
  G.allowOwn(room, ids[0], mine.id);
  G.addOwn(room, ids[1], 'sing the college song');
  G.addOwn(room, ids[1], 'say pakka');
  assert.throws(() => G.addOwn(room, ids[1], 'say one more'), code('own'));
  let used = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const copy = structuredClone(room);
    G.start(copy, ids[0], T0, seeded(seed));
    const held = Object.values(copy.players).map((p) => p.missionId);
    assert.ok(!held.includes(room.own[1].id), 'not allowed yet, so never used');
    if (held.includes(mine.id)) used++;
    for (const id of ids) assert.ok(G.viewFor(copy, id, T0).secret.mission);
  }
  assert.ok(used > 15);
});

test('scores add up over the rounds', () => {
  const { room, loop } = match(3);
  get(room, loop[0]);
  get(room, loop[0], T0 + 2 * MIN);
  G.playAgain(room, room.hostId);
  const { night } = G.viewFor(room, loop[1], T0);
  assert.deepEqual([night[0].wins, night[0].kills, night[0].rounds], [1, 2, 1]);
  G.start(room, room.hostId, T0);
  assert.equal(G.viewFor(room, loop[1], T0).night, undefined, 'no scores during a match');
});

test('a face is always valid, and a room from the old version still opens', () => {
  const { room, ids, p } = match(3);
  for (const x of ids) assert.match(p(x).avatar, /^[0-7]{3}$/);
  assert.match(G.join(lobby(1).room, 'X', T0, '"><script>').avatar, /^[0-7]{3}$/);
  assert.equal(G.join(lobby(1).room, 'X', T0, '123').avatar, '123');
  for (const k of ['mode', 'lives', 'own', 'night']) delete room[k];
  for (const x of ids) { delete p(x).avatar; delete p(x).lives; }
  G.wake(room, T0);
  assert.ok(G.viewFor(room, ids[0], T0).secret.mission);
  get(room, ids[0]);
});

// The most important rule of all.
function assertNoLeak(room, now) {
  for (const me of Object.values(room.players).filter((p) => p.status !== 'left')) {
    const view = G.viewFor(room, me.id, now);
    const json = JSON.stringify(view);
    if (room.phase !== 'playing') continue;
    for (const other of Object.values(room.players)) {
      if (other.id === me.id) continue;
      assert.ok(!json.includes(other.token), 'token leaked');
      assert.equal(json.includes(`"pin":"${other.pin}"`) && other.pin !== me.pin, false, 'PIN leaked');
    }
    const allowed = new Set([view.secret?.mission, view.incoming?.mission, view.onTrial?.mission, view.trial?.mission, view.gotBy?.mission]);
    for (const s of json.match(/"(?:[^"\\]|\\.)*"/g)) {
      const text = JSON.parse(s);
      if (KNOWN.has(text) || text.startsWith('Get them')) assert.ok(allowed.has(text), `extra mission: ${text}`);
    }
    for (const other of Object.values(room.players).filter((p) => p.id !== me.id && p.missionId)) {
      const text = G.viewFor(room, other.id, now).secret?.mission;
      if (!text || !json.includes(JSON.stringify(text).slice(1, -1))) continue;
      // Another player's live mission may only show up while it is being claimed.
      const c = room.claims.find((x) => x.hunterId === other.id);
      assert.ok(c && (c.targetId === me.id || c.status === 'voting') && c.missionId === other.missionId, 'mission leaked');
    }
    assert.ok(!/hunterId|targetId|missionId|"votes"/.test(json), 'internal field leaked');
    if (view.trial) assert.deepEqual(Object.keys(view.trial).sort(), ['deadline', 'id', 'mission', 'noAnswer', 'target']);
    if (view.incoming) assert.deepEqual(Object.keys(view.incoming).sort(), ['deadline', 'id', 'mission']);
    for (const pl of view.players) assert.deepEqual(Object.keys(pl).sort(), ['avatar', 'id', 'lives', 'name', 'online', 'status']);
    for (const f of view.feed) assert.deepEqual(Object.keys(f).sort(), ['at', 'name', 'type']);
  }
}

test('300 random matches: the loop holds, secrets stay secret, every match ends', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = seeded(seed * 7919);
    const n = 3 + rng(10);
    const { room } = match(n, seed, (r, ids) => {
      r.mode = MODES[seed % MODES.length].id;
      r.lives = seed % 2 ? 1 : 3;
      if (seed % 3 === 0) for (const id of ids) G.addOwn(r, id, `say word number ${id}`);
      for (const m of r.own) m.ok = true;
    });
    let now = T0;
    for (let step = 0; step < 3000 && room.phase === 'playing'; step++) {
      now += rng(40_000);
      const people = Object.values(room.players).filter((p) => p.status !== 'left');
      const who = people[rng(people.length)];
      const c = room.claims[rng(room.claims.length || 1)];
      try {
        switch (rng(12)) {
          case 0: case 1: case 2: G.claim(room, who.id, who.assignment, now); break;
          case 3: case 4: if (c) G.answer(room, c.targetId, c.id, true, now, rng); break;
          case 5: if (c) G.answer(room, c.targetId, c.id, false, now, rng); break;
          case 6: case 7: if (c) G.vote(room, who.id, c.id, ['yes', 'no', 'skip'][rng(3)], now, rng); break;
          case 8: if (c) G.withdraw(room, c.hunterId, c.id, now, rng); break;
          case 9: G.swapMission(room, who.id, who.assignment, rng); break;
          case 10: if (rng(6) === 0) G.leave(room, who.id, now, rng); break;
          default: G.setOnline(room, who.id, !who.online, now);
        }
      } catch (e) { if (!(e instanceof G.GameError)) throw e; }
      G.tick(room, now, rng);
      checkLoop(room);
      assertNoLeak(room, now);
    }
    assert.equal(room.phase, 'ended', `seed ${seed} never ended`);
    if (room.result.reason === 'last') assert.equal(room.result.winnerIds.length, 1);
    for (const p of Object.values(room.players)) if (p.status !== 'left') G.viewFor(room, p.id, now);
  }
});
