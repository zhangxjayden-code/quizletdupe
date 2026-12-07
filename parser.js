// parser.js — turns pasted text (Quizlet export or CSV) into cards.
// Pure logic: no DOM, no storage.

/** Named separators offered in the import dropdown. */
export const SEPARATORS = { tab: '\t', comma: ',' };

/**
 * Parse one card per line: `term<sep>definition`.
 * Splits on the FIRST separator, so definitions may contain the separator.
 * Blank lines are skipped. Lines with no separator, or an empty term or
 * definition, are reported in `badLines` (1-based line numbers).
 *
 * @param {string} text
 * @param {string} separator  e.g. '\t', ',', ' - '
 * @returns {{ cards: {term: string, definition: string}[], badLines: number[] }}
 */
export function parseCards(text, separator = SEPARATORS.tab) {
  const cards = [];
  const badLines = [];
  const lines = String(text ?? '').split(/\r\n|\n|\r/);

  lines.forEach((raw, i) => {
    if (raw.trim() === '') return; // skip blank lines
    const parts = separator ? splitLine(raw, separator) : null;
    if (!parts) {
      badLines.push(i + 1);
      return;
    }
    const term = parts[0].trim();
    const definition = parts[1].trim();
    if (!term || !definition) {
      badLines.push(i + 1);
      return;
    }
    cards.push({ term, definition });
  });

  return { cards, badLines };
}

/** Split a line into [term, definition], or null if it can't be split. */
function splitLine(line, sep) {
  const s = line.trim();

  // CSV nicety: a quoted first field may contain commas, e.g. "a, b",definition
  if (sep === ',' && s.startsWith('"')) {
    let i = 1;
    let field = '';
    while (i < s.length) {
      if (s[i] === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; } // escaped quote
        break;
      }
      field += s[i++];
    }
    if (i >= s.length) return null; // unterminated quote
    const rest = s.slice(i + 1).trimStart();
    if (!rest.startsWith(',')) return null;
    return [field, unquote(rest.slice(1))];
  }

  const at = s.indexOf(sep);
  if (at === -1) return null;
  const definition = s.slice(at + sep.length);
  return [s.slice(0, at), sep === ',' ? unquote(definition) : definition];
}

/** Remove surrounding CSV quotes and unescape doubled quotes. */
function unquote(value) {
  const t = value.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/""/g, '"');
  }
  return t;
}
