export type Difficulty = "easy" | "intermediate" | "hard";

export interface TypingQuizSettings {
  /** Seconds to answer each word, per difficulty. */
  wordSeconds: Record<Difficulty, number>;
  /** How long the revealed answer stays up before moving on by itself. */
  autoAdvanceSeconds: number;
  /** Overall session budget: this many seconds per word in the quiz,
   * ticking down continuously across the whole session. */
  overallSecondsPerWord: number;
}

export const DEFAULT_TYPING_QUIZ_SETTINGS: TypingQuizSettings = {
  wordSeconds: { easy: 25, intermediate: 20, hard: 20 },
  autoAdvanceSeconds: 5,
  overallSecondsPerWord: 5,
};

export const MIN_SECONDS = 1;
export const MAX_SECONDS = 600;

const STORAGE_KEY = "japanese-word-quiz:typing-quiz-settings";

/** Rounds to a whole number within [MIN_SECONDS, MAX_SECONDS], falling back
 * to `fallback` for anything that isn't a usable number. */
export function clampSeconds(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(n)));
}

export function coerceSettings(raw: unknown): TypingQuizSettings {
  const record = (raw ?? {}) as Record<string, unknown>;
  const wordSeconds = (record.wordSeconds ?? {}) as Record<string, unknown>;
  const d = DEFAULT_TYPING_QUIZ_SETTINGS;
  return {
    wordSeconds: {
      easy: clampSeconds(wordSeconds.easy, d.wordSeconds.easy),
      intermediate: clampSeconds(wordSeconds.intermediate, d.wordSeconds.intermediate),
      hard: clampSeconds(wordSeconds.hard, d.wordSeconds.hard),
    },
    autoAdvanceSeconds: clampSeconds(record.autoAdvanceSeconds, d.autoAdvanceSeconds),
    overallSecondsPerWord: clampSeconds(record.overallSecondsPerWord, d.overallSecondsPerWord),
  };
}

// The two loaders below read what this browser saved before accounts
// existed; they only seed an account's settings on its first sign-in.
export function loadTypingQuizSettings(): TypingQuizSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? coerceSettings(JSON.parse(raw)) : DEFAULT_TYPING_QUIZ_SETTINGS;
  } catch {
    return DEFAULT_TYPING_QUIZ_SETTINGS;
  }
}


/** "typing": type the reading. "flashcard": reveal it and mark yourself. */
export type QuizMode = "typing" | "flashcard";

const MODE_STORAGE_KEY = "japanese-word-quiz:quiz-mode";

export function coerceQuizMode(raw: unknown): QuizMode {
  return raw === "flashcard" ? "flashcard" : "typing";
}

export function loadQuizMode(): QuizMode {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === "flashcard" ? "flashcard" : "typing";
  } catch {
    return "typing";
  }
}
