import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCards, SEPARATORS } from '../parser.js';

test('parses tab-separated lines (Quizlet default)', () => {
  const { cards, badLines } = parseCards('perro\tdog\ngato\tcat', SEPARATORS.tab);
  assert.deepEqual(cards, [
    { term: 'perro', definition: 'dog' },
    { term: 'gato', definition: 'cat' },
  ]);
  assert.deepEqual(badLines, []);
});

test('trims whitespace, skips blank lines, handles CRLF', () => {
  const { cards, badLines } = parseCards('  a \t  one  \r\n\r\n   \r\nb\ttwo\r\n', '\t');
  assert.deepEqual(cards, [
    { term: 'a', definition: 'one' },
    { term: 'b', definition: 'two' },
  ]);
  assert.deepEqual(badLines, []);
});

test('splits on the first separator only', () => {
  const { cards } = parseCards('H2O\twater\tliquid', '\t');
  assert.deepEqual(cards, [{ term: 'H2O', definition: 'water\tliquid' }]);
});

test('parses comma-separated lines, including quoted CSV fields', () => {
  const { cards, badLines } = parseCards('cat,a small animal\n"Paris, France","capital, of ""France"""', SEPARATORS.comma);
  assert.deepEqual(cards, [
    { term: 'cat', definition: 'a small animal' },
    { term: 'Paris, France', definition: 'capital, of "France"' },
  ]);
  assert.deepEqual(badLines, []);
});

test('parses a custom multi-character separator', () => {
  const { cards } = parseCards('sun - star\nmoon - satellite', ' - ');
  assert.deepEqual(cards, [
    { term: 'sun', definition: 'star' },
    { term: 'moon', definition: 'satellite' },
  ]);
});

test('reports bad lines by 1-based line number', () => {
  const text = 'ok\tyes\nno separator here\n\n\tmissing term\nmissing def\t\nfine\tgood';
  const { cards, badLines } = parseCards(text, '\t');
  assert.equal(cards.length, 2);
  assert.deepEqual(badLines, [2, 4, 5]);
});

test('empty input yields no cards and no bad lines', () => {
  assert.deepEqual(parseCards('', '\t'), { cards: [], badLines: [] });
});
