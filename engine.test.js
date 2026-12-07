import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACK, STATE, ROUND_SIZE, createSession, startRound, nextQuestion, answer,
  makeQuestion, promote, countDue, addDays,
} from '../engine.js';

// Deterministic RNG (mulberry32) so tests are repeatable.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCards(n) {
  return Array.from({ length: n }, (_, i) => ({ term: `term ${i}`, definition: `definition ${i}` }));
}

const right = (q) => (q.type === 'mc' ? q.correctIndex : q.isTrue);
const wrong = (q) => (q.type === 'mc' ? (q.correctIndex + 1) % q.options.length : !q.isTrue);

/** Run a whole session. `decide(q, i)` returns true to answer correctly. */
function runSession(cards, track, decide, rng, maxQuestions = 5000) {
  const session = createSession({ termIds: cards.map((_, i) => i), track });
  const asked = [];
  startRound(session, rng);
  while (!session.complete) {
    if (asked.length > maxQuestions) throw new Error('session did not finish');
    let q = nextQuestion(session, cards, rng);
    if (!q) { startRound(session, rng); continue; }
    asked.push(q);
    answer(session, cards, decide(q, asked.length - 1) ? right(q) : wrong(q), rng);
  }
  return { session, asked };
}

test('a missed term reappears 2–3 questions later in the same round', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const rng = seeded(seed);
    const cards = makeCards(10);
    const session = createSession({ termIds: cards.map((_, i) => i), track: TRACK.QUICK });
    startRound(session, rng);
    const first = nextQuestion(session, cards, rng);
    answer(session, cards, wrong(first), rng);

    const following = [];
    for (let i = 0; i < 4; i++) {
      const q = nextQuestion(session, cards, rng);
      following.push(q.id);
      answer(session, cards, right(q), rng);
    }
    const gap = following.indexOf(first.id); // number of other questions before it
    assert.ok(gap === 2 || gap === 3, `seed ${seed}: gap was ${gap}`);
  }
});

test('a missed term appears again in the next round', () => {
  const rng = seeded(7);
  const cards = makeCards(10);
  const session = createSession({ termIds: cards.map((_, i) => i), track: TRACK.QUICK });
  startRound(session, rng);
  let missedId = null;
  let q;
  while ((q = nextQuestion(session, cards, rng))) {
    if (missedId === null) {
      missedId = q.id;
      answer(session, cards, wrong(q), rng);
    } else {
      answer(session, cards, right(q), rng);
    }
  }
  startRound(session, rng);
  assert.ok(session.round.termIds.includes(missedId));
});

test('a wrong answer resets the streak to 0 and counts a miss', () => {
  const rng = seeded(3);
  const cards = makeCards(5);
  const session = createSession({ termIds: [0, 1, 2, 3, 4], track: TRACK.MEMORIZE });
  startRound(session, rng);
  session.current = makeQuestion(cards, 0, { type: 'mc' }, false, rng);
  answer(session, cards, right(session.current), rng);
  assert.equal(session.terms[0].streak, 1);
  session.current = makeQuestion(cards, 0, { type: 'tf' }, false, rng);
  answer(session, cards, wrong(session.current), rng);
  assert.equal(session.terms[0].streak, 0);
  assert.equal(session.terms[0].misses, 1);
  assert.equal(session.terms[0].state, STATE.LEARNING);
});

test('Quick Review ends after one correct answer per term', () => {
  const cards = makeCards(10);
  const { session, asked } = runSession(cards, TRACK.QUICK, () => true, seeded(11));
  assert.equal(asked.length, 10);
  assert.equal(new Set(asked.map((q) => q.id)).size, 10);
  assert.ok(session.complete);
  assert.ok(Object.values(session.terms).every((t) => t.state === STATE.MASTERED));
});

test('Memorize It All: 2 true/false correct in a row is not enough', () => {
  const rng = seeded(5);
  const cards = makeCards(5);
  const session = createSession({ termIds: [0, 1, 2, 3, 4], track: TRACK.MEMORIZE });
  startRound(session, rng);
  for (let i = 0; i < 2; i++) {
    session.current = makeQuestion(cards, 0, { type: 'tf' }, false, rng);
    answer(session, cards, right(session.current), rng);
  }
  assert.equal(session.terms[0].streak, 2);
  assert.notEqual(session.terms[0].state, STATE.MASTERED);

  // A multiple-choice correct answer completes "2 in a row incl. one MC".
  session.current = makeQuestion(cards, 0, { type: 'mc' }, false, rng);
  const r = answer(session, cards, right(session.current), rng);
  assert.equal(session.terms[0].state, STATE.MASTERED);
  assert.ok(r.newlyMastered);
});

test('Memorize It All: MC then T/F correct masters; a miss in between does not', () => {
  const rng = seeded(9);
  const cards = makeCards(5);
  const session = createSession({ termIds: [0, 1, 2, 3, 4], track: TRACK.MEMORIZE });
  startRound(session, rng);
  const ask = (type, ok) => {
    session.current = makeQuestion(cards, 1, { type }, false, rng);
    return answer(session, cards, ok ? right(session.current) : wrong(session.current), rng);
  };
  ask('mc', true);
  ask('tf', false);
  ask('tf', true);
  assert.equal(session.terms[1].state, STATE.LEARNING);
  ask('mc', true);
  assert.equal(session.terms[1].state, STATE.MASTERED);
});

test('Memorize It All sessions finish with every term mastered', () => {
  const cards = makeCards(10);
  const rng = seeded(21);
  const { session } = runSession(cards, TRACK.MEMORIZE, () => rng() > 0.25, rng);
  assert.ok(Object.values(session.terms).every((t) => t.state === STATE.MASTERED));
});

test('distractors never include the correct answer or duplicates', () => {
  const cards = [
    ...makeCards(8),
    { term: 'dup a', definition: 'same' },
    { term: 'dup b', definition: 'same' },
    { term: 'dup c', definition: 'definition 0' }, // same text as card 0's answer
  ];
  for (let seed = 1; seed <= 200; seed++) {
    const rng = seeded(seed);
    const id = seed % cards.length;
    const q = makeQuestion(cards, id, { type: 'mc', optionCount: 4 }, false, rng);
    assert.equal(q.type, 'mc');
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options).size, q.options.length, 'no duplicate options');
    assert.equal(q.options.filter((o) => o === q.answer).length, 1, 'answer appears once');
    assert.equal(q.options[q.correctIndex], cards[id].definition);
  }
});

test('true/false shows the correct answer about half the time', () => {
  const rng = seeded(4);
  const cards = makeCards(6);
  let trues = 0;
  for (let i = 0; i < 1000; i++) {
    const q = makeQuestion(cards, 0, { type: 'tf' }, false, rng);
    if (q.isTrue) { trues++; assert.equal(q.shown, q.answer); } else assert.notEqual(q.shown, q.answer);
  }
  assert.ok(trues > 400 && trues < 600, `trues = ${trues}`);
});

test('swap asks with definitions and answers with terms', () => {
  const cards = makeCards(4);
  const q = makeQuestion(cards, 2, { type: 'mc' }, true, seeded(1));
  assert.equal(q.prompt, 'definition 2');
  assert.equal(q.options[q.correctIndex], 'term 2');
  assert.ok(q.options.every((o) => o.startsWith('term ')));
});

test('1-card set: true/false only, sessions still finish', () => {
  const cards = makeCards(1);
  for (const track of [TRACK.QUICK, TRACK.MEMORIZE]) {
    const { session, asked } = runSession(cards, track, () => true, seeded(2));
    assert.ok(session.complete);
    assert.ok(asked.every((q) => q.type === 'tf'));
  }
});

test('2- and 3-card sets: options limited to the cards available', () => {
  for (const n of [2, 3]) {
    const cards = makeCards(n);
    const q = makeQuestion(cards, 0, { type: 'mc', optionCount: 4 }, false, seeded(n));
    assert.equal(q.options.length, n);
    for (const track of [TRACK.QUICK, TRACK.MEMORIZE]) {
      const rng = seeded(100 + n);
      const { session, asked } = runSession(cards, track, () => rng() > 0.3, rng);
      assert.ok(session.complete, `${n} cards, ${track}`);
      asked.forEach((q2) => {
        if (q2.type === 'mc') assert.ok(q2.options.length <= n);
      });
    }
  }
});

test('never asks the same term twice in a row (2+ cards)', () => {
  for (const n of [2, 3, 5, 12]) {
    const cards = makeCards(n);
    const rng = seeded(n * 13);
    const { asked } = runSession(cards, TRACK.MEMORIZE, () => rng() > 0.4, rng);
    for (let i = 1; i < asked.length; i++) {
      assert.notEqual(asked[i].id, asked[i - 1].id, `${n} cards, question ${i}`);
    }
  }
});

test('rounds hold at most 7 terms and prioritize missed terms', () => {
  const rng = seeded(8);
  const cards = makeCards(20);
  const session = createSession({ termIds: cards.map((_, i) => i), track: TRACK.MEMORIZE });
  session.terms[15].misses = 3;
  session.terms[16].misses = 1;
  startRound(session, rng);
  assert.equal(session.round.termIds.length, ROUND_SIZE);
  assert.deepEqual(session.round.termIds.slice(0, 2), [15, 16]);
});

test('Leitner boxes: 1, 3, 7, 14 days; a miss sends a term back to box 1', () => {
  const today = '2026-01-10';
  let e = promote(undefined, false, today);
  assert.deepEqual(e, { box: 1, due: '2026-01-11' });
  e = promote(e, false, today);
  assert.deepEqual(e, { box: 2, due: '2026-01-13' });
  e = promote(e, false, today);
  assert.deepEqual(e, { box: 3, due: '2026-01-17' });
  e = promote(e, false, today);
  assert.deepEqual(e, { box: 4, due: '2026-01-24' });
  e = promote(e, false, today);
  assert.equal(e.box, 4);
  assert.deepEqual(promote(e, true, today), { box: 1, due: '2026-01-11' });

  const leitner = { 0: { box: 1, due: '2026-01-10' }, 1: { box: 2, due: '2026-01-12' } };
  assert.equal(countDue(3, leitner, today), 2); // card 0 due today, card 2 never studied
  assert.equal(countDue(3, leitner, addDays(today, 2)), 3);
});
