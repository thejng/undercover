import test from 'node:test';
import assert from 'node:assert/strict';
import { MISSIONS, MODES } from '../src/missions.js';

test('there are more than 80 different missions', () => {
  assert.ok(MISSIONS.length >= 80, `only ${MISSIONS.length}`);
  assert.equal(new Set(MISSIONS.map((m) => m.text.toLowerCase())).size, MISSIONS.length);
  assert.equal(new Set(MISSIONS.map((m) => m.id)).size, MISSIONS.length);
});

test('missions fit on a phone and use the right wording', () => {
  for (const { text } of MISSIONS) {
    assert.ok(text.length <= 95, text);
    assert.match(text, /^[A-Z].*\.$/, text);
    assert.match(text, /\b(them|they)\b/, text);
  }
});

test('every mode has enough missions of its own', () => {
  for (const { id, name, about } of MODES) {
    assert.ok(name && about);
    assert.ok(MISSIONS.filter((m) => m.mode === id).length >= 40, id);
  }
  assert.ok(MISSIONS.every((m) => MODES.some((x) => x.id === m.mode)));
});

test('no mission breaks the house rules', () => {
  const never = /\b(kiss|hug|touch|hold hands|high.?five|beer|drunk|alcohol|daaru|smoke|steal|borrow|lend|money|pay|rupee|undress|shirt|sexy?|body|fat|ugly|religion|caste|slap|push|jump off|run|stairs|roof|balcony|marks|cgpa)\b/i;
  const spicyOnly = /\b(crush|girlfriend|boyfriend|date|ex|flirting|love life)\b/i;
  for (const { text, mode } of MISSIONS) {
    assert.doesNotMatch(text, never, text);
    if (mode !== 'spicy') assert.doesNotMatch(text, spicyOnly, text);
  }
});
