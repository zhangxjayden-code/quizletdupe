// engine.js — the adaptive Learn engine.
// Pure logic: no DOM, no storage. Every function that needs randomness takes
// an `rng` (a function returning [0, 1)) so tests can be deterministic.
//
// Flow, as driven by the UI:
//   const s = createSession({ termIds, track })
//   startRound(s)                    → picks up to 7 terms for this round
//   loop:
//     q = nextQuestion(s, cards)     → null when the round is over
//     r = answer(s, cards, response) → { correct, roundOver, sessionComplete, ... }
//   when r.roundOver → show summary, then startRound(s) again
//
// Sessions are plain JSON objects, so the UI can save them to localStorage
// after every answer and resume after a reload.

// ---------------------------------------------------------------------------
// Tunables — change these to adjust how the engine behaves.
// ---------------------------------------------------------------------------

/** How many distinct terms are studied per round. */
export const ROUND_SIZE = 7;

/** A missed term comes back after this many OTHER questions (min, max). */
export const RETRY_GAP = [2, 3];

/** Memorize It All: correct answers in a row needed for "Mastered". */
export const MASTERY_STREAK = 2;

/** Leitner box intervals in days. Box 1 → 1 day, box 2 → 3 days, ... */
export const LEITNER_INTERVALS = [1, 3, 7, 14];

/** Options shown for a new term's "easy" multiple choice vs. a normal one. */
export const EASY_MC_OPTIONS = 3;
export const MC_OPTIONS = 4;

export const STATE = { NEW: 'new', LEARNING: 'learning', MASTERED: 'mastered' };
export const TRACK = { QUICK: 'quick', MEMORIZE: 'memorize' };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Return a shuffled copy (Fisher–Yates). */
export function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pick(arr, rng) {
  return arr[Math.floor(rng() * arr.length)];
}

function unique(arr) {
  return [...new Set(arr)];
}

/** Local date as YYYY-MM-DD (string comparison works for ordering). */
export function todayString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return todayString(new Date(y, m - 1, d + n));
}

// ---------------------------------------------------------------------------
// Spaced review (Leitner boxes) — used by Memorize It All across sessions.
//
// Each card may have an entry { box: 1..4, due: 'YYYY-MM-DD' }.
// No entry means "never reviewed", which counts as due.
// When a term is Mastered in a session:
//   - clean run (never missed this session) → move up one box (max 4)
//   - missed at least once this session     → back to box 1
// The next due date is today + LEITNER_INTERVALS[box - 1] days.
// ---------------------------------------------------------------------------

export function isDue(entry, today = todayString()) {
  return !entry || !entry.due || entry.due <= today;
}

/** Ids of cards due today. `leitner` maps card id → entry. */
export function dueIds(cardCount, leitner = {}, today = todayString()) {
  const ids = [];
  for (let id = 0; id < cardCount; id++) if (isDue(leitner[id], today)) ids.push(id);
  return ids;
}

export function countDue(cardCount, leitner = {}, today = todayString()) {
  return dueIds(cardCount, leitner, today).length;
}

/** New Leitner entry for a term that was just Mastered. */
export function promote(entry, missedThisSession, today = todayString()) {
  const box = missedThisSession
    ? 1
    : Math.min((entry?.box ?? 0) + 1, LEITNER_INTERVALS.length);
  return { box, due: addDays(today, LEITNER_INTERVALS[box - 1]) };
}

// ---------------------------------------------------------------------------
// Question generation
// ---------------------------------------------------------------------------

/** The side the learner must pick: definitions normally, terms if swapped. */
function answerSide(card, swap) {
  return swap ? card.term : card.definition;
}

/** Can this set support multiple choice? (needs 2+ distinct answers) */
export function canAskMC(cards, swap = false) {
  return cards.length > 1 && unique(cards.map((c) => answerSide(c, swap))).length > 1;
}

/**
 * Build a question for card `id`.
 * MC: correct answer + up to (optionCount - 1) distractors from OTHER cards,
 *     de-duplicated and never equal to the correct answer, then shuffled.
 *     Fewer cards → fewer options. No possible distractor → falls back to T/F.
 * T/F: 50% shows the correct answer, otherwise a random wrong one.
 */
export function makeQuestion(cards, id, { type, optionCount = MC_OPTIONS }, swap = false, rng = Math.random) {
  const card = cards[id];
  const prompt = swap ? card.definition : card.term;
  const answer = answerSide(card, swap);
  const wrongPool = unique(
    cards.filter((_, i) => i !== id).map((c) => answerSide(c, swap)).filter((t) => t !== answer),
  );

  if (type === 'mc' && wrongPool.length > 0) {
    const distractors = shuffle(wrongPool, rng).slice(0, Math.max(1, optionCount - 1));
    const options = shuffle([answer, ...distractors], rng);
    return { id, type: 'mc', prompt, answer, options, correctIndex: options.indexOf(answer) };
  }

  const showTrue = wrongPool.length === 0 || rng() < 0.5;
  const shown = showTrue ? answer : pick(wrongPool, rng);
  return { id, type: 'tf', prompt, answer, shown, isTrue: showTrue };
}

/**
 * Decide the question type for a term:
 *   - 1-card sets (or no possible distractors): true/false only
 *   - Not studied: true/false or easy multiple choice (3 options), 50/50
 *   - Learning / Mastered: multiple choice (4 options)
 */
function chooseType(session, cards, id, rng) {
  if (!canAskMC(cards, session.swap)) return { type: 'tf' };
  if (session.terms[id].state === STATE.NEW) {
    return rng() < 0.5 ? { type: 'tf' } : { type: 'mc', optionCount: EASY_MC_OPTIONS };
  }
  return { type: 'mc', optionCount: MC_OPTIONS };
}

// ---------------------------------------------------------------------------
// Sessions and rounds
// ---------------------------------------------------------------------------

export function createSession({ termIds, track = TRACK.QUICK, swap = false }) {
  const terms = {};
  for (const id of termIds) {
    terms[id] = {
      state: STATE.NEW,
      streak: 0,          // correct answers in a row; a miss resets it to 0
      streakTypes: [],    // question types of the last (up to 2) correct answers in the streak
      misses: 0,          // total misses this session
      correct: 0,         // total correct answers this session
      missedThisSession: false,
    };
  }
  return {
    track,
    swap,
    termIds: termIds.slice(),
    terms,
    roundNumber: 0,
    round: null,
    carryOver: [],   // terms missed last round — they must appear in the next round
    lastId: null,    // last term asked, so we never ask the same term twice in a row
    current: null,   // the question on screen (saved so a reload shows the same one)
    stats: { answered: 0, correct: 0 },
    complete: false,
  };
}

/** Quick Review: done after one correct answer. Memorize: done when Mastered. */
export function isTermDone(session, id) {
  const t = session.terms[id];
  return session.track === TRACK.QUICK ? t.correct >= 1 : t.state === STATE.MASTERED;
}

export function isSessionComplete(session) {
  return session.termIds.every((id) => isTermDone(session, id));
}

/** Counts for the progress bar. */
export function countStates(session) {
  const counts = { notStudied: 0, learning: 0, mastered: 0 };
  for (const id of session.termIds) {
    const s = session.terms[id].state;
    if (s === STATE.NEW) counts.notStudied++;
    else if (s === STATE.LEARNING) counts.learning++;
    else counts.mastered++;
  }
  return counts;
}

/**
 * Priority order for picking a round's terms:
 *   1. more misses first (the learner struggles with these)
 *   2. lower streak first (less evidence the learner knows it)
 * Ties keep their (pre-shuffled) order, so equal terms come out in random order.
 */
function byPriority(session) {
  return (a, b) => {
    const ta = session.terms[a];
    const tb = session.terms[b];
    return (tb.misses - ta.misses) || (ta.streak - tb.streak);
  };
}

/**
 * Start the next round:
 *   1. terms missed last round go in first (the "again in the next round" rule)
 *   2. fill up to ROUND_SIZE with unfinished terms in priority order
 * Each chosen term is asked once; misses add extra copies later in the queue.
 */
export function startRound(session, rng = Math.random) {
  const chosen = [];
  for (const id of session.carryOver) {
    if (chosen.length < ROUND_SIZE && !chosen.includes(id)) chosen.push(id);
  }
  const candidates = shuffle(
    session.termIds.filter((id) => !isTermDone(session, id) && !chosen.includes(id)),
    rng,
  ).sort(byPriority(session));
  for (const id of candidates) {
    if (chosen.length >= ROUND_SIZE) break;
    chosen.push(id);
  }

  session.roundNumber += 1;
  session.carryOver = [];
  session.current = null;
  session.round = {
    number: session.roundNumber,
    termIds: chosen,
    queue: chosen.slice(),   // upcoming questions (term ids), front = next
    correct: 0,
    wrong: 0,
    missed: [],              // term ids missed at least once this round
  };
  return session.round;
}

/** Other term ids we can use as a "buffer" between repeats of `id`. */
function othersFor(session, id) {
  const inRound = session.round.termIds.filter((x) => x !== id);
  return inRound.length ? inRound : session.termIds.filter((x) => x !== id);
}

/**
 * Re-queue a missed term so it comes back after 2–3 other questions.
 * If the round doesn't have enough questions left, pad the queue with other
 * terms from the round (never placing the same term twice in a row).
 */
function scheduleRetry(session, id, rng) {
  const queue = session.round.queue;
  const gap = RETRY_GAP[0] + Math.floor(rng() * (RETRY_GAP[1] - RETRY_GAP[0] + 1));
  const others = othersFor(session, id);
  while (queue.length < gap) {
    const prev = queue.length ? queue[queue.length - 1] : id;
    const choices = others.filter((x) => x !== prev);
    if (!choices.length) break; // e.g. a 1–2 card set: use whatever gap we can
    queue.push(pick(choices, rng));
  }
  queue.splice(Math.min(gap, queue.length), 0, id);
}

/** Make sure the next queued term isn't the one just asked. */
function avoidRepeat(session, rng) {
  const queue = session.round.queue;
  const last = session.lastId;
  if (!queue.length || queue[0] !== last) return;
  const j = queue.findIndex((x) => x !== last);
  if (j > 0) {
    queue.unshift(queue.splice(j, 1)[0]);
    return;
  }
  const others = othersFor(session, last);
  if (others.length) queue.unshift(pick(others, rng));
  // Otherwise only one term exists (1-card set): a repeat is unavoidable.
}

/** The question to show now, or null if the round's queue is empty. */
export function nextQuestion(session, cards, rng = Math.random) {
  if (session.complete) return null;
  if (session.current) return session.current;
  if (!session.round || session.round.queue.length === 0) return null;

  avoidRepeat(session, rng);
  const id = session.round.queue.shift();
  session.current = makeQuestion(cards, id, chooseType(session, cards, id, rng), session.swap, rng);
  return session.current;
}

/**
 * Record an answer to the current question.
 * @param response  MC: chosen option index. T/F: true or false.
 * @returns {{ correct, answer, newlyMastered, missedThisSession, roundOver, sessionComplete }}
 */
export function answer(session, cards, response, rng = Math.random) {
  const q = session.current;
  if (!q) throw new Error('No current question');
  const t = session.terms[q.id];
  const round = session.round;
  const correct = q.type === 'mc' ? response === q.correctIndex : response === q.isTrue;

  session.stats.answered += 1;
  if (correct) {
    session.stats.correct += 1;
    round.correct += 1;
    t.correct += 1;
    t.streak += 1;
    t.streakTypes = [...t.streakTypes, q.type].slice(-MASTERY_STREAK);
  } else {
    round.wrong += 1;
    t.misses += 1;
    t.streak = 0;            // a wrong answer resets the streak
    t.streakTypes = [];
    t.missedThisSession = true;
    if (!round.missed.includes(q.id)) round.missed.push(q.id);
    scheduleRetry(session, q.id, rng);
  }

  // Update Not studied → Learning → Mastered.
  const wasMastered = t.state === STATE.MASTERED;
  if (session.track === TRACK.QUICK) {
    // Quick Review: one correct answer is enough.
    t.state = t.correct >= 1 ? STATE.MASTERED : STATE.LEARNING;
  } else {
    // Memorize It All: MASTERY_STREAK correct in a row, at least one of them
    // multiple choice. (1-card sets can't ask MC, so the MC rule is waived.)
    const mcOk = t.streakTypes.includes('mc') || !canAskMC(cards, session.swap);
    t.state = t.streak >= MASTERY_STREAK && mcOk ? STATE.MASTERED : STATE.LEARNING;
  }
  const newlyMastered = !wasMastered && t.state === STATE.MASTERED;

  session.lastId = q.id;
  session.current = null;
  session.complete = isSessionComplete(session);
  const roundOver = !session.complete && round.queue.length === 0;
  if (roundOver) session.carryOver = round.missed.slice();

  return {
    correct,
    answer: q.answer,
    newlyMastered,
    missedThisSession: t.missedThisSession,
    roundOver,
    sessionComplete: session.complete,
  };
}
