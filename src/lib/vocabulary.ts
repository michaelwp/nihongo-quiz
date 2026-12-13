export interface VocabularyEntry {
  id: string;
  /** The English meaning(s) — shown together as the quiz prompt. At least one. */
  english: string[];
  /** Quiz's accepted hiragana/katakana readings — correct if the answer matches any of them. */
  kana: string[];
}

/** Separates multiple meanings/readings in form fields and labels. Commas are left alone — meanings can contain them. */
export const LIST_SEPARATOR = ";";

/** How a word is shown and named: its English meanings, semicolon-separated. */
export function wordLabel(word: Pick<VocabularyEntry, "english">): string {
  return formatReadings(word.english);
}

/** Case-insensitive key for comparing English meanings. */
export function englishKey(meaning: string): string {
  return meaning.trim().toLowerCase();
}

/**
 * Folds text for searching: lower-case, full-width (NFKC turns half-width
 * ｶﾀｶﾅ into カタカナ), and katakana turned into hiragana — so searching
 * "ねこ" also finds "ネコ" and the other way round.
 */
function searchKey(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** Whether a word matches a search by any English meaning, hiragana or katakana reading. */
export function matchesSearch(word: VocabularyEntry, query: string): boolean {
  const needle = searchKey(query.trim());
  if (!needle) return true;
  return [...word.english, ...word.kana].some((field) => searchKey(field).includes(needle));
}

/**
 * Each user's own choice of which shared words they're quizzed on. Words
 * start in everyone's quiz; these lists only record the exceptions.
 */
export interface WordPrefs {
  /** Left out of this user's quiz until turned back on. */
  disabledWordIds: string[];
  /** Temporarily hidden from this user's quiz, without disabling them. */
  skippedWordIds: string[];
}

/** A word can only be quizzed if it has at least one reading to answer with. */
export function isPlayable(word: VocabularyEntry): boolean {
  return word.kana.length > 0;
}

/** The words a user is quizzed on: playable, and neither disabled nor skipped. */
export function quizWordsFor(words: VocabularyEntry[], prefs: WordPrefs | null): VocabularyEntry[] {
  const disabled = new Set(prefs?.disabledWordIds);
  const skipped = new Set(prefs?.skippedWordIds);
  return words.filter((w) => isPlayable(w) && !disabled.has(w.id) && !skipped.has(w.id));
}

/**
 * Before quiz choices were personal, each word carried shared
 * `inTypingQuiz` / `skip` flags. Reads them back out of raw stored words so
 * they can become one user's personal choices.
 */
export function extractLegacyPrefs(parsed: unknown[]): WordPrefs | null {
  const records = parsed.map((item) => (item ?? {}) as Record<string, unknown>);
  if (!records.some((r) => "inTypingQuiz" in r || "skip" in r)) return null;
  const idsWhere = (test: (r: Record<string, unknown>) => boolean) =>
    records.filter((r) => typeof r.id === "string" && test(r)).map((r) => r.id as string);
  return {
    disabledWordIds: idsWhere((r) => !r.inTypingQuiz),
    skippedWordIds: idsWhere((r) => Boolean(r.skip)),
  };
}

import { notifyUnauthorized } from "./sessionEvents";

const WORDS_API = "/api/words";

export function createVocabularyId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `voc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Splits a semicolon-separated form field (English or Hiragana / Katakana)
 * into individual values. A full-width "；" (from a Japanese keyboard) counts too.
 */
export function parseReadingsInput(text: string): string[] {
  return text
    .split(/[;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Joins a list of values back into the semicolon-separated form a text input shows. */
export function formatReadings(readings: string[]): string {
  return readings.join(`${LIST_SEPARATOR} `);
}

/** A list of non-empty, trimmed, de-duplicated strings from a value or an array of values. */
function coerceStringList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(raw.map((v) => String(v).trim()).filter(Boolean))];
}

/**
 * Coerces raw parsed JSON (an imported file, a request body, or the
 * database) into valid VocabularyEntry objects, discarding entries with
 * no English meaning. IDs are trusted only if present,
 * well-formed, and not already used elsewhere in the same list — a
 * duplicated/missing id is replaced so edit/delete and React's `key` never
 * collide across two different entries. Old per-word quiz flags are dropped
 * (see extractLegacyPrefs).
 */
export function coerceEntries(parsed: unknown[]): VocabularyEntry[] {
  const seenIds = new Set<string>();
  return parsed
    .map((item): VocabularyEntry => {
      const record = (item ?? {}) as Record<string, unknown>;
      let id =
        typeof record.id === "string" && record.id ? record.id : createVocabularyId();
      if (seenIds.has(id)) id = createVocabularyId();
      seenIds.add(id);
      // A single English string (words saved before meanings became a list)
      // becomes a one-item list — it isn't split on commas, which some
      // meanings legitimately contain.
      const english = coerceStringList(record.english);
      // Import files call the readings "japanese"; older files kept hiragana
      // and katakana in separate lists — all fold into the one kana list.
      const kana = [
        ...new Set([
          ...coerceStringList(record.kana),
          ...coerceStringList(record.japanese),
          ...coerceStringList(record.hiragana),
          ...coerceStringList(record.katakana),
        ]),
      ];
      return { id, english, kana };
    })
    .filter((w) => w.english.length > 0);
}

/**
 * One word in an import/export file. `disabled` / `skipped` are the
 * exporting admin's own quiz choices (1 = yes, 0 = no).
 */
export interface VocabularyFileEntry {
  english: string[];
  japanese: string[];
  disabled: 0 | 1;
  skipped: 0 | 1;
}

export function toVocabularyFile(entries: VocabularyEntry[], prefs: WordPrefs): VocabularyFileEntry[] {
  const disabled = new Set(prefs.disabledWordIds);
  const skipped = new Set(prefs.skippedWordIds);
  return entries.map((w) => ({
    english: w.english,
    japanese: w.kana,
    disabled: disabled.has(w.id) ? 1 : 0,
    skipped: skipped.has(w.id) ? 1 : 0,
  }));
}

/** Triggers a browser download of the word list as a standalone .json file. */
export function exportVocabularyFile(entries: VocabularyEntry[], prefs: WordPrefs): void {
  const json = JSON.stringify(toVocabularyFile(entries, prefs), null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "vocabulary.json";
  a.click();
  URL.revokeObjectURL(url);
}

/** 1/0, true/false or "1"/"0"/"true"/"false" — anything else counts as 0. */
function isOn(value: unknown): boolean {
  return value === 1 || value === true || value === "1" || value === "true";
}

/**
 * Parses an imported file: the words, plus the importing admin's own My
 * Words choices from its `disabled` / `skipped` columns. Also accepts the
 * older export formats (single-string `english`, `kana` / `hiragana` /
 * `katakana`, and the old shared `inTypingQuiz` / `skip` flags).
 *
 * The file has no ids, so each word keeps the id of the existing word that
 * shares one of its English meanings (case-insensitive) — everyone's My
 * Words choices are stored by id, and this keeps them attached across an
 * export → edit → import round trip. Only genuinely new words get new ids.
 */
export function parseVocabularyFile(
  text: string,
  existing: VocabularyEntry[],
): { words: VocabularyEntry[]; prefs: WordPrefs } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      'Expected a JSON list of words like [{ "english": ["cat"], "japanese": ["ねこ"], "disabled": 0, "skipped": 0 }].',
    );
  }

  const idByEnglish = new Map<string, string>();
  for (const w of existing) {
    for (const meaning of w.english) idByEnglish.set(englishKey(meaning), w.id);
  }

  // Rows without an English meaning are dropped up front, so each coerced
  // entry below lines up with its own row (for the disabled/skipped columns).
  const records = parsed
    .map((item) => (item ?? {}) as Record<string, unknown>)
    .filter((r) => coerceStringList(r.english).length > 0);
  const words: VocabularyEntry[] = [];
  const prefs: WordPrefs = { disabledWordIds: [], skippedWordIds: [] };
  const usedIds = new Set<string>();
  const seenEnglish = new Set<string>();

  coerceEntries(records).forEach((entry, i) => {
    const record = records[i];
    const keys = entry.english.map(englishKey);
    // A meaning already used by an earlier word in the file: keep the first.
    if (keys.some((k) => seenEnglish.has(k))) return;
    keys.forEach((k) => seenEnglish.add(k));

    const matchedId = keys.map((k) => idByEnglish.get(k)).find((id) => id && !usedIds.has(id));
    const id = matchedId ?? entry.id;
    usedIds.add(id);
    words.push({ ...entry, id });

    const disabled = "disabled" in record ? isOn(record.disabled) : record.inTypingQuiz === false;
    const skipped = "skipped" in record ? isOn(record.skipped) : isOn(record.skip);
    if (disabled) prefs.disabledWordIds.push(id);
    if (skipped) prefs.skippedWordIds.push(id);
  });
  return { words, prefs };
}

/** The shared word list plus its version, bumped by every successful save. */
export interface WordList {
  words: VocabularyEntry[];
  version: number;
}

export type SaveWordListResult =
  | { status: "saved"; version: number }
  /** Someone else saved first — `latest` is what's on the server now. */
  | { status: "conflict"; latest: WordList }
  /** `retryable`: offline, rate-limited or a server error — trying again may work. */
  | { status: "error"; message: string; retryable: boolean };

function coerceWordList(raw: unknown): WordList {
  const record = (raw ?? {}) as Record<string, unknown>;
  return {
    words: Array.isArray(record.words) ? coerceEntries(record.words) : [],
    version: typeof record.version === "number" ? record.version : 0,
  };
}

/** Reads the shared word list (works signed out too). Throws if the server can't be reached. */
export async function fetchWordList(): Promise<WordList> {
  const res = await fetch(WORDS_API, { credentials: "include" });
  if (!res.ok) throw new Error(`Could not load the word list (HTTP ${res.status}).`);
  return coerceWordList(await res.json());
}

/**
 * Replaces the shared word list (admins only). `baseVersion` is the version
 * this edit was made on top of; if anyone saved since, the server refuses
 * with the newer list instead of silently overwriting it.
 */
export async function saveWordList(
  words: VocabularyEntry[],
  baseVersion: number,
): Promise<SaveWordListResult> {
  try {
    const res = await fetch(WORDS_API, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words, baseVersion }),
    });
    const body: unknown = await res.json().catch(() => ({}));
    if (res.status === 409) {
      return { status: "conflict", latest: coerceWordList((body as { latest?: unknown }).latest) };
    }
    if (res.status === 401) notifyUnauthorized();
    if (!res.ok) {
      const message = (body as { error?: unknown }).error;
      return {
        status: "error",
        message: typeof message === "string" ? message : `HTTP ${res.status}`,
        retryable: res.status === 429 || res.status >= 500,
      };
    }
    return { status: "saved", version: coerceWordList(body).version };
  } catch {
    return { status: "error", message: "Could not reach the server.", retryable: true };
  }
}
