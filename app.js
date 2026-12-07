// app.js — UI: screens, storage, keyboard shortcuts.
// All study logic lives in engine.js; all import parsing lives in parser.js.

import { parseCards, SEPARATORS } from './parser.js';
import {
  TRACK, createSession, startRound, nextQuestion, answer, countStates,
  dueIds, countDue, promote, todayString,
} from './engine.js';
import { initThemeToggle } from './theme.js';

const STORAGE_KEY = 'learnApp.v1';
const AUTO_ADVANCE_MS = 1000;

const app = document.getElementById('app');

// ---------------------------------------------------------------------------
// Storage (every read and write wrapped in try/catch)
// ---------------------------------------------------------------------------

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (data && Array.isArray(data.sets)) return data;
  } catch (err) {
    console.warn('Could not read saved sets:', err);
  }
  return { sets: [] };
}

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (err) {
    console.warn('Could not save:', err);
    return false;
  }
}

const data = loadData();

// ---------------------------------------------------------------------------
// UI state
// ---------------------------------------------------------------------------

const ui = {
  screen: 'home',
  setId: null,
  pending: null,     // { question, result, response } while feedback is shown
  timer: null,       // auto-advance timer after a correct answer
  importStatus: null,
  finished: null,    // the completed session, for the complete screen
};

const currentSet = () => data.sets.find((s) => s.id === ui.setId);

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function clearTimer() {
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = null;
}

function go(screen) {
  clearTimer();
  ui.screen = screen;
  ui.pending = null;
  render();
  window.scrollTo(0, 0);
}

function render() {
  const screens = { home: renderHome, picker: renderPicker, study: renderStudy, summary: renderSummary, complete: renderComplete };
  (screens[ui.screen] || renderHome)();
}

// ---------------------------------------------------------------------------
// Home: import + set list
// ---------------------------------------------------------------------------

function renderHome() {
  const today = todayString();
  const sets = data.sets.map((set) => {
    const due = countDue(set.cards.length, set.leitner, today);
    const resumable = set.session && !set.session.complete;
    return `
      <li class="set-item">
        <div>
          <h3>${esc(set.name)}</h3>
          <p class="muted small">${set.cards.length} card${set.cards.length === 1 ? '' : 's'} · ${due} due today</p>
        </div>
        <div class="actions">
          ${resumable ? `<button class="btn primary" data-action="resume" data-id="${set.id}">Resume</button>` : ''}
          <button class="btn ${resumable ? '' : 'primary'}" data-action="study" data-id="${set.id}">Study</button>
          <button class="btn danger" data-action="delete" data-id="${set.id}" aria-label="Delete ${esc(set.name)}">Delete</button>
        </div>
      </li>`;
  }).join('');

  const status = ui.importStatus;
  app.innerHTML = `
    <section class="card">
      <h2>Your sets</h2>
      ${data.sets.length ? `<ul class="set-list">${sets}</ul>` : '<p class="muted">No sets yet. Import one below.</p>'}
    </section>
    <section class="card">
      <h2>Import a set</h2>
      <label>Set name
        <input type="text" id="set-name" placeholder="e.g. Spanish verbs" autocomplete="off">
      </label>
      <label>Paste cards (one per line)
        <textarea id="import-text" rows="8" spellcheck="false" placeholder="term&#9;definition"></textarea>
      </label>
      <div class="row">
        <label>Between term and definition
          <select id="sep">
            <option value="tab">Tab (Quizlet export)</option>
            <option value="comma">Comma (CSV)</option>
            <option value="custom">Custom…</option>
          </select>
        </label>
        <label id="custom-wrap" hidden>Custom separator
          <input type="text" id="custom-sep" maxlength="10" placeholder="e.g. -" autocomplete="off">
        </label>
      </div>
      <p class="muted small" id="parse-preview" aria-live="polite"></p>
      <button class="btn primary" id="load-btn">Load set</button>
      ${status ? `<p class="status ${status.ok ? 'ok' : 'error'}" role="status">${esc(status.text)}</p>` : ''}
    </section>`;

  const sep = app.querySelector('#sep');
  const customWrap = app.querySelector('#custom-wrap');
  const text = app.querySelector('#import-text');
  const preview = app.querySelector('#parse-preview');

  const separator = () => (sep.value === 'custom' ? app.querySelector('#custom-sep').value : SEPARATORS[sep.value]);
  const updatePreview = () => {
    if (!text.value.trim()) { preview.textContent = ''; return; }
    if (!separator()) { preview.textContent = 'Enter a custom separator.'; return; }
    const { cards, badLines } = parseCards(text.value, separator());
    preview.textContent = `${cards.length} card${cards.length === 1 ? '' : 's'} parsed` +
      (badLines.length ? ` · couldn't parse line${badLines.length === 1 ? '' : 's'} ${badLines.join(', ')}` : '');
  };

  sep.addEventListener('change', () => { customWrap.hidden = sep.value !== 'custom'; updatePreview(); });
  app.querySelector('#custom-sep').addEventListener('input', updatePreview);
  text.addEventListener('input', updatePreview);

  app.querySelector('#load-btn').addEventListener('click', () => {
    if (!separator()) {
      ui.importStatus = { ok: false, text: 'Enter a custom separator first.' };
      return renderHome();
    }
    const { cards, badLines } = parseCards(text.value, separator());
    const bad = badLines.length ? ` Couldn't parse line${badLines.length === 1 ? '' : 's'} ${badLines.join(', ')}.` : '';
    if (!cards.length) {
      ui.importStatus = { ok: false, text: `No cards found.${bad}` };
      return renderHome();
    }
    const name = app.querySelector('#set-name').value.trim() || `Set ${data.sets.length + 1}`;
    data.sets.push({ id: `s${Date.now().toString(36)}`, name, cards, leitner: {}, session: null });
    const saved = saveData();
    ui.importStatus = {
      ok: true,
      text: `Loaded “${name}” with ${cards.length} card${cards.length === 1 ? '' : 's'}.${bad}` +
        (saved ? '' : ' (Warning: could not save to this browser’s storage.)'),
    };
    renderHome();
  });

  app.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.setId = btn.dataset.id;
      const set = currentSet();
      if (!set) return;
      if (btn.dataset.action === 'study') go('picker');
      else if (btn.dataset.action === 'resume') go(set.session.round && set.session.round.queue.length === 0 && !set.session.current ? 'summary' : 'study');
      else if (btn.dataset.action === 'delete' && confirm(`Delete “${set.name}”? This can't be undone.`)) {
        data.sets = data.sets.filter((s) => s !== set);
        saveData();
        ui.importStatus = null;
        renderHome();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Track picker
// ---------------------------------------------------------------------------

function renderPicker() {
  const set = currentSet();
  if (!set) return go('home');
  const due = countDue(set.cards.length, set.leitner);
  const memorizeNote = due > 0
    ? `${due} of ${set.cards.length} terms due today — this session covers those.`
    : 'Nothing due today — this session covers all terms.';

  app.innerHTML = `
    <section class="card">
      <h2>${esc(set.name)}</h2>
      <p class="muted">Choose how to study.</p>
      <fieldset class="tracks" aria-label="Study track">
        <label class="track">
          <input type="radio" name="track" value="${TRACK.QUICK}" checked>
          <strong>Quick Review</strong>
          <span class="muted small">Finish when every term has been answered correctly once.</span>
        </label>
        <label class="track">
          <input type="radio" name="track" value="${TRACK.MEMORIZE}">
          <strong>Memorize It All</strong>
          <span class="muted small">Master each term: 2 correct in a row, at least one multiple choice. Spaced review over days. ${esc(memorizeNote)}</span>
        </label>
      </fieldset>
      <label class="check"><input type="checkbox" id="swap"> Answer with terms (show the definition, pick the term)</label>
      ${set.session && !set.session.complete ? '<p class="muted small">Starting a new session replaces the one in progress.</p>' : ''}
      <div class="actions">
        <button class="btn primary" id="start-btn">Start</button>
        <button class="btn" id="back-btn">Back</button>
      </div>
    </section>`;

  app.querySelector('#back-btn').addEventListener('click', () => go('home'));
  app.querySelector('#start-btn').addEventListener('click', () => {
    const track = app.querySelector('input[name="track"]:checked').value;
    const swap = app.querySelector('#swap').checked;
    let termIds = set.cards.map((_, i) => i);
    if (track === TRACK.MEMORIZE) {
      const due = dueIds(set.cards.length, set.leitner);
      if (due.length) termIds = due;
    }
    set.session = createSession({ termIds, track, swap });
    startRound(set.session);
    saveData();
    go('study');
  });
}

// ---------------------------------------------------------------------------
// Study
// ---------------------------------------------------------------------------

function progressHtml(session) {
  const c = countStates(session);
  const total = session.termIds.length || 1;
  const pct = (n) => `${(n / total) * 100}%`;
  return `
    <div class="progress" role="img" aria-label="${c.mastered} mastered, ${c.learning} learning, ${c.notStudied} not studied">
      <div class="seg mastered" style="width:${pct(c.mastered)}"></div>
      <div class="seg learning" style="width:${pct(c.learning)}"></div>
    </div>
    <ul class="legend">
      <li><span class="dot new" aria-hidden="true"></span>Not studied <strong>${c.notStudied}</strong></li>
      <li><span class="dot learning" aria-hidden="true"></span>Learning <strong>${c.learning}</strong></li>
      <li><span class="dot mastered" aria-hidden="true"></span>Mastered <strong>${c.mastered}</strong></li>
    </ul>`;
}

function renderStudy() {
  const set = currentSet();
  const session = set?.session;
  const pending = ui.pending;
  if (!session || (session.complete && !pending)) return go('home');
  const q = pending ? pending.question : nextQuestion(session, set.cards);
  if (!q) return go('summary');
  if (!pending) saveData(); // persist the question on screen so a reload shows it

  const swap = session.swap;
  const trackName = session.track === TRACK.QUICK ? 'Quick Review' : 'Memorize It All';
  const optionClass = (i, value) => {
    if (!pending) return '';
    const isAnswer = q.type === 'mc' ? i === q.correctIndex : value === q.isTrue;
    const chosen = pending.response === (q.type === 'mc' ? i : value);
    if (isAnswer) return 'is-correct';
    if (chosen) return 'is-wrong';
    return '';
  };
  const dis = pending ? 'disabled' : '';

  let body;
  if (q.type === 'mc') {
    body = `
      <p class="muted small">Choose the matching ${swap ? 'term' : 'definition'}.</p>
      <div class="options mc">
        ${q.options.map((opt, i) => `
          <button class="option ${optionClass(i)}" data-i="${i}" ${dis}>
            <span class="key" aria-hidden="true">${i + 1}</span><span>${esc(opt)}</span>
          </button>`).join('')}
      </div>`;
  } else {
    body = `
      <p class="q-label">${swap ? 'Term' : 'Definition'}</p>
      <p class="tf-shown">${esc(q.shown)}</p>
      <p class="muted small">Is this the right match?</p>
      <div class="options tf">
        <button class="option ${optionClass(0, true)}" data-tf="true" ${dis}>True <kbd aria-hidden="true">T</kbd></button>
        <button class="option ${optionClass(1, false)}" data-tf="false" ${dis}>False <kbd aria-hidden="true">F</kbd></button>
      </div>`;
  }

  let feedback = '';
  if (pending) {
    feedback = pending.result.correct
      ? `<div class="feedback ok" role="status"><p class="verdict">Correct!</p></div>`
      : `<div class="feedback bad" role="status">
           <p class="verdict">Not quite.</p>
           <p>Correct answer: <strong>${esc(pending.result.answer)}</strong></p>
           <button class="btn primary" id="continue-btn">Continue <kbd aria-hidden="true">Enter</kbd></button>
         </div>`;
  }

  app.innerHTML = `
    <div class="study-top">
      <button class="btn link" id="exit-btn">← Sets</button>
      <span class="muted small">${trackName} · Round ${session.roundNumber}</span>
    </div>
    ${progressHtml(session)}
    <section class="card">
      <p class="q-label">${swap ? 'Definition' : 'Term'}</p>
      <p class="prompt">${esc(q.prompt)}</p>
      ${body}
      ${feedback}
    </section>`;

  app.querySelector('#exit-btn').addEventListener('click', () => go('home'));
  app.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => respond(Number(b.dataset.i))));
  app.querySelectorAll('[data-tf]').forEach((b) => b.addEventListener('click', () => respond(b.dataset.tf === 'true')));
  const cont = app.querySelector('#continue-btn');
  if (cont) {
    cont.addEventListener('click', advance);
    cont.focus();
  }
}

function respond(response) {
  const set = currentSet();
  const session = set?.session;
  if (!session || ui.pending || !session.current) return;
  const question = session.current;
  const result = answer(session, set.cards, response);

  // Memorize It All: schedule the next spaced review when a term is mastered.
  if (session.track === TRACK.MEMORIZE && result.newlyMastered) {
    set.leitner[question.id] = promote(set.leitner[question.id], result.missedThisSession, todayString());
  }
  if (result.sessionComplete) {
    ui.finished = session;
    set.session = null;
  }
  saveData();

  ui.pending = { question, result, response };
  renderStudyWith(set, session);
  if (result.correct) ui.timer = setTimeout(advance, AUTO_ADVANCE_MS);
}

// Feedback must render even after set.session is cleared on completion.
function renderStudyWith(set, session) {
  const saved = set.session;
  set.session = session;
  renderStudy();
  set.session = saved;
}

function advance() {
  const p = ui.pending;
  if (!p) return;
  clearTimer();
  ui.pending = null;
  if (p.result.sessionComplete) go('complete');
  else if (p.result.roundOver) go('summary');
  else render();
}

// ---------------------------------------------------------------------------
// Round summary
// ---------------------------------------------------------------------------

function renderSummary() {
  const set = currentSet();
  const session = set?.session;
  if (!session || !session.round) return go('home');
  const r = session.round;

  const missed = r.missed.map((id) => {
    const c = set.cards[id];
    return `<li><strong>${esc(c.term)}</strong> — ${esc(c.definition)}</li>`;
  }).join('');

  app.innerHTML = `
    ${progressHtml(session)}
    <section class="card">
      <h2>Round ${r.number} complete</h2>
      <ul class="stats">
        <li class="good"><strong>${r.correct}</strong>correct</li>
        <li class="bad"><strong>${r.wrong}</strong>missed</li>
      </ul>
      ${missed ? `<h3>Review these</h3><ul class="missed-list">${missed}</ul>` : '<p>No misses this round. Nice!</p>'}
      <div class="actions">
        <button class="btn primary" id="next-round">Continue <kbd aria-hidden="true">Enter</kbd></button>
        <button class="btn" id="exit-btn">Back to sets</button>
      </div>
    </section>`;

  app.querySelector('#next-round').addEventListener('click', nextRound);
  app.querySelector('#exit-btn').addEventListener('click', () => go('home'));
}

function nextRound() {
  const set = currentSet();
  if (!set?.session) return go('home');
  startRound(set.session);
  saveData();
  go('study');
}

// ---------------------------------------------------------------------------
// Session complete
// ---------------------------------------------------------------------------

function renderComplete() {
  const set = currentSet();
  const s = ui.finished;
  if (!set || !s) return go('home');
  const memorize = s.track === TRACK.MEMORIZE;
  const accuracy = s.stats.answered ? Math.round((s.stats.correct / s.stats.answered) * 100) : 0;

  app.innerHTML = `
    <section class="card">
      <h2>Session complete!</h2>
      <p>${memorize ? `You mastered all ${s.termIds.length} terms.` : `You answered all ${s.termIds.length} terms correctly.`}</p>
      <ul class="stats">
        <li><strong>${s.roundNumber}</strong>round${s.roundNumber === 1 ? '' : 's'}</li>
        <li><strong>${s.stats.answered}</strong>questions</li>
        <li class="good"><strong>${accuracy}%</strong>accuracy</li>
      </ul>
      ${memorize ? `<p class="muted">${countDue(set.cards.length, set.leitner)} terms due today. Reviews are spaced 1, 3, 7, then 14 days apart.</p>` : ''}
      <div class="actions">
        <button class="btn primary" id="home-btn">Back to sets</button>
        <button class="btn" id="again-btn">Study again</button>
      </div>
    </section>`;

  app.querySelector('#home-btn').addEventListener('click', () => go('home'));
  app.querySelector('#again-btn').addEventListener('click', () => go('picker'));
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts: 1–4 (multiple choice), T/F (true/false), Enter (continue)
// ---------------------------------------------------------------------------

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  // Enter on a focused button is the button's own click; don't double-handle it.
  if (e.key === 'Enter' && tag === 'BUTTON') return;

  if (ui.screen === 'summary' && e.key === 'Enter') {
    e.preventDefault();
    nextRound();
    return;
  }
  if (ui.screen !== 'study') return;

  if (ui.pending) {
    if (e.key === 'Enter') { e.preventDefault(); advance(); }
    return;
  }
  const q = currentSet()?.session?.current;
  if (!q) return;
  const key = e.key.toLowerCase();
  if (q.type === 'mc' && /^[1-4]$/.test(key)) {
    const i = Number(key) - 1;
    if (i < q.options.length) { e.preventDefault(); respond(i); }
  } else if (q.type === 'tf' && (key === 't' || key === 'f')) {
    e.preventDefault();
    respond(key === 't');
  }
});

document.getElementById('home-link').addEventListener('click', (e) => {
  e.preventDefault();
  go('home');
});

initThemeToggle(document.getElementById('theme-toggle'));
render();
