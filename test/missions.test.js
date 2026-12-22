import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSIONS } from '../src/missions.js';

test('there are more than 80 different missions', () => {
  assert.ok(MISSIONS.length >= 80, `only ${MISSIONS.length}`);
  assert.equal(new Set(MISSIONS.map((m) => m.text.toLowerCase())).size, MISSIONS.length);
  assert.equal(new Set(MISSIONS.map((m) => m.id)).size, MISSIONS.length);
});

test('missions fit on a phone and use the right wording', () => {
  for (const { text } of MISSIONS) {
    assert.ok(text.length <= 95, text);
    assert.match(text, /^Get .*\.$/, text);
    assert.match(text, /\bthem\b/, text);
  }
});

test('no mission breaks the house rules', () => {
  const banned = /\b(kiss|hug|touch|hold hands|high.?five|beer|drunk|alcohol|daaru|smoke|steal|borrow|lend|money|pay|rupee|undress|shirt|crush|girlfriend|boyfriend|date|fat|ugly|religion|caste|slap|push|jump off|run|stairs|roof|balcony|marks|cgpa)\b/i;
  for (const { text } of MISSIONS) assert.doesNotMatch(text, banned, text);
});
