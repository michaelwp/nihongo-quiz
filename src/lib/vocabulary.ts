export interface VocabularyEntry {
  id: string;
  /** Prompt for the Kanji Quiz (paper-based recall). */
  romaji: string;
  /** Prompt for the Typing Quiz (English -> kana). */
  english: string;
  /** Kanji Quiz's expected answer. */
  kanji: string;
  /** Typing Quiz's accepted hiragana readings — correct if the answer matches any of them. */
  hiragana: string[];
  /** Typing Quiz's accepted katakana readings — correct if the answer matches any of them. */
  katakana: string[];
  /** Whether this word appears in the Kanji Quiz's word pool. */
  inKanjiQuiz: boolean;
  /** Whether this word appears in the Typing Quiz's word pool. */
  inTypingQuiz: boolean;
  /**
   * Temporarily excludes this word from every quiz session without
   * changing its quiz membership — unlike disabling (unchecking both quiz
   * boxes), a skipped word keeps its inKanjiQuiz/inTypingQuiz tags and
   * reappears immediately once un-skipped.
   */
  skip: boolean;
}

const STORAGE_KEY = "japanese-word-quiz:vocabulary";
const VOCABULARY_API = "/api/vocabulary";

export function createVocabularyId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `voc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Splits the comma-separated text of a Hiragana/Katakana form field into individual readings. */
export function parseReadingsInput(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Joins a list of readings back into the comma-separated form a text input shows. */
export function formatReadings(readings: string[]): string {
  return readings.join(", ");
}

function coerceReadingList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return raw.map((v) => String(v).trim()).filter(Boolean);
}

/**
 * Coerces raw parsed JSON (from localStorage, an imported file, or the
 * server) into valid VocabularyEntry objects, discarding entries with
 * neither a romaji nor an english prompt. IDs are trusted only if present,
 * well-formed, and not already used elsewhere in the same list — a
 * duplicated/missing id is replaced so edit/delete and React's `key` never
 * collide across two different entries. inKanjiQuiz/inTypingQuiz are only
 * honored when that quiz's required fields are actually present — this is
 * the same invariant VocabularyManager's form enforces, so a hand-edited or
 * partially-imported entry can never enter a quiz in an unplayable state
 * (e.g. tagged for the Typing Quiz with no hiragana/katakana reading at all).
 */
function coerceEntries(parsed: unknown[]): VocabularyEntry[] {
  const seenIds = new Set<string>();
  return parsed
    .map((item): VocabularyEntry => {
      const record = (item ?? {}) as Record<string, unknown>;
      let id =
        typeof record.id === "string" && record.id ? record.id : createVocabularyId();
      if (seenIds.has(id)) id = createVocabularyId();
      seenIds.add(id);
      const romaji = String(record.romaji ?? "").trim();
      const kanji = String(record.kanji ?? "").trim();
      const english = String(record.english ?? "").trim();
      const hiragana = coerceReadingList(record.hiragana);
      const katakana = coerceReadingList(record.katakana);
      return {
        id,
        romaji,
        english,
        kanji,
        hiragana,
        katakana,
        inKanjiQuiz: Boolean(record.inKanjiQuiz) && Boolean(romaji) && Boolean(kanji),
        inTypingQuiz:
          Boolean(record.inTypingQuiz) &&
          Boolean(english) &&
          (hiragana.length > 0 || katakana.length > 0),
        skip: Boolean(record.skip),
      };
    })
    .filter((w) => w.romaji || w.english);
}

export function loadVocabulary(): VocabularyEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? coerceEntries(parsed) : [];
  } catch {
    return [];
  }
}

export function saveVocabulary(entries: VocabularyEntry[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries, null, 2));
}

/** Triggers a browser download of the vocabulary list as a standalone .json file. */
export function exportVocabularyFile(entries: VocabularyEntry[]): void {
  const json = JSON.stringify(entries, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "vocabulary.json";
  a.click();
  URL.revokeObjectURL(url);
}

/** Parses an imported .json file's text into a validated vocabulary list. */
export function parseVocabularyFile(text: string): VocabularyEntry[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error("Invalid file: expected a JSON array of words.");
  }
  return coerceEntries(parsed);
}

/**
 * Reads the vocabulary from the on-disk data/vocabulary.json file via the
 * dev server's /api/vocabulary route. Returns null (rather than []) when the
 * route is unreachable — e.g. a production static build with no backend —
 * so the caller can fall back to the localStorage copy instead of wiping it out.
 */
export async function fetchVocabularyFromServer(): Promise<VocabularyEntry[] | null> {
  try {
    const res = await fetch(VOCABULARY_API);
    if (!res.ok) return null;
    const parsed: unknown = await res.json();
    return Array.isArray(parsed) ? coerceEntries(parsed) : [];
  } catch {
    return null;
  }
}

/** Writes the vocabulary to data/vocabulary.json via the dev server. Returns whether it succeeded. */
export async function persistVocabularyToServer(entries: VocabularyEntry[]): Promise<boolean> {
  try {
    const res = await fetch(VOCABULARY_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entries),
    });
    return res.ok;
  } catch {
    return false;
  }
}
