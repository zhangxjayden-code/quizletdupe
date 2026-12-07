# Learn

A small study app modeled on Quizlet's Learn mode. Plain HTML, CSS and vanilla
JavaScript (ES modules): no framework, no build step, no dependencies.

- Import a set by pasting a Quizlet export (tab-separated), CSV, or lines with a custom separator.
- **Quick Review** ends when every term has been answered correctly once.
- **Memorize It All** needs 2 correct in a row (at least one multiple choice) per term,
  with spaced review across days (Leitner boxes: 1, 3, 7, 14 days).
- Multiple-choice and true/false questions, an adaptive engine that brings missed
  terms back, keyboard shortcuts, and a light/dark theme.
- Sets and progress are saved in your browser's localStorage.

## Run it

ES modules don't load from `file://`, so serve the folder with any static server:

```bash
python3 -m http.server 8800
# or, with the Ruby that ships with macOS:
ruby -run -e httpd . -p 8800
```

Then open http://localhost:8800.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1`–`4` | Pick a multiple-choice option |
| `T` / `F` | Answer true / false |
| `Enter` | Continue |

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page shell; sets the theme before paint |
| `styles.css` | Styles; all colors are CSS variables with light and dark values |
| `app.js` | Screens, storage, keyboard shortcuts |
| `engine.js` | The adaptive engine (pure logic, no DOM); tunables at the top |
| `parser.js` | Import parsing |
| `theme.js` | Light/dark toggle |
| `tests/` | Unit tests for the parser and engine |
| `flashcards/` | Example sets (AP Gov Unit III), in tab and CSV formats |

## Tests

```bash
node --test tests/
```

Requires Node 18+ (uses the built-in test runner, no packages).
