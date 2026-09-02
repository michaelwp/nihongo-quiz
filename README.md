# Japanese Study App

A personal study tool built with React + Vite, combining handwriting recognition with vocabulary quizzes.

## Features

- **Word List** — a single form for entering vocabulary: romaji, English, kanji, and one or more hiragana/katakana readings (comma-separated). Two checkboxes control which quiz(zes) a word appears in — **Kanji Quiz**, **Typing Quiz**, both, or neither (unchecking both keeps the word saved but excludes it from every quiz). Supports pagination, duplicate prevention, and JSON export/import.
- **Kanji Quiz** — shows a romaji word, gives you 25 seconds to write its kanji on paper, then reveals the answer so you can self-check. No typing required.
- **Typing Quiz** — shows an English word; type its hiragana or katakana within 25 seconds and up to 3 attempts. Auto-submits on timeout, auto-advances 5 seconds after each reveal (or press Enter/click to advance immediately), and shows a "words to review" list of anything missed at the end.
- **Handwriting Practice** — draw a kanji/hiragana/katakana character and get it recognized via an OpenAI vision call, proxied through the dev server so the API key never reaches the browser.

## Getting started

```bash
npm install
npm run dev
```

Open the printed local URL (usually `http://localhost:5173`).

### OpenAI API key (Handwriting Practice only)

Handwriting recognition needs an OpenAI API key. Copy `.env.example` to `.env` and fill in `API_KEY`:

```bash
cp .env.example .env
```

The Word List and both quizzes work fully offline without this key — only the Handwriting Practice tab's "Recognize" button needs it.

## Data persistence

Vocabulary is stored as JSON in two layers:

- **Browser `localStorage`** — renders instantly on load, and is the fallback if the server route is unreachable (e.g. a static production build).
- **`data/vocabulary.json`** on disk — the durable source of truth, served by a small dev-server-only API (`/api/vocabulary`) in `vite-plugins/vocabularyStore.ts`. Survives dev-server restarts.

On load, the two are merged (never one blindly overwriting the other) so unsynced local data can never be silently lost.

`data/words.json` and `data/english-words.json` are earlier-format backups kept for reference; the app no longer reads or writes them.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server (with the vocabulary + OpenAI proxy API routes) |
| `npm run build` | Type-check and build for production |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run oxlint |

## Project structure

```
src/
  components/    React components (VocabularyManager, Quiz, EnglishQuiz, HandwritingPractice, DrawingCanvas)
  lib/            Data layer (vocabulary.ts, mergeEntries.ts, preprocess.ts, scripts.ts)
vite-plugins/     Dev-server middleware (vocabularyStore.ts, openaiProxy.ts, jsonFileStore.ts)
data/             JSON data files (vocabulary.json is the live one)
```
