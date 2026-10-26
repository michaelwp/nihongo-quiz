import type { QuizMode, TypingQuizSettings } from "./typingQuizSettings";
import { coerceQuizMode, coerceSettings } from "./typingQuizSettings";
import type { ThemePreference } from "./theme";
import { coerceThemePreference } from "./theme";
import type { WordPrefs } from "./vocabulary";
import { notifyUnauthorized } from "./sessionEvents";

/** Everything that's personal to one signed-in account. */
export interface UserSettings extends WordPrefs {
  quiz: TypingQuizSettings;
  quizMode: QuizMode;
  theme: ThemePreference;
  /** How many words the Words page shows per page. */
  wordsPerPage: number;
}

/** The page sizes on offer on the Words page. */
export const WORDS_PER_PAGE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_WORDS_PER_PAGE = 25;

function coerceWordsPerPage(raw: unknown): number {
  return WORDS_PER_PAGE_OPTIONS.find((n) => n === Number(raw)) ?? DEFAULT_WORDS_PER_PAGE;
}

/** Far more than any real list; just bounds what one request can store. */
const MAX_WORD_IDS = 20000;

function coerceIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 100);
  return [...new Set(ids)].slice(0, MAX_WORD_IDS);
}

const SETTINGS_API = "/api/me/settings";

/** Shared with the server, which runs every saved body through it. */
export function coerceUserSettings(raw: unknown): UserSettings {
  const record = (raw ?? {}) as Record<string, unknown>;
  return {
    quiz: coerceSettings(record.quiz),
    quizMode: coerceQuizMode(record.quizMode),
    theme: coerceThemePreference(record.theme),
    disabledWordIds: coerceIdList(record.disabledWordIds),
    skippedWordIds: coerceIdList(record.skippedWordIds),
    wordsPerPage: coerceWordsPerPage(record.wordsPerPage),
  };
}

/** The signed-in account's settings, or null if it has never saved any. */
export async function fetchUserSettings(): Promise<UserSettings | null> {
  const res = await fetch(SETTINGS_API, { credentials: "include" });
  if (!res.ok) throw new Error(`Could not load your settings (HTTP ${res.status}).`);
  const body = (await res.json()) as { settings?: unknown };
  return body.settings ? coerceUserSettings(body.settings) : null;
}

let saveInFlight = false;
let pendingSave: { owner: string; settings: UserSettings } | null = null;
/** The signed-in account saves belong to; a save queued for anyone else is dropped. */
let owner: string | null = null;

/** Called when an account signs in (its id) or out (null). Drops queued saves. */
export function setSettingsOwner(id: string | null): void {
  owner = id;
  pendingSave = null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends a change still waiting to be saved right away — called before
 * signing out, so a last click isn't lost (or saved after the account is gone).
 */
export async function flushPendingSettings(): Promise<void> {
  const next = pendingSave;
  if (!next || next.owner !== owner) return;
  pendingSave = null;
  await fetch(SETTINGS_API, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next.settings),
  }).catch(() => {});
}

/**
 * Saves the signed-in account's settings: one request at a time, newest
 * last, after a short pause so a burst of clicks becomes one save (and stays
 * under the API's write limit). A failed save (offline, rate-limited, server
 * error) is retried with growing waits instead of being lost; a newer change
 * simply replaces it. A save the server rejects outright isn't retried.
 * Saves never cross from one account to another.
 */
export function saveUserSettings(settings: UserSettings): void {
  if (!owner) return;
  pendingSave = { owner, settings };
  if (saveInFlight) return;
  saveInFlight = true;
  void (async () => {
    let retryMs = 2000;
    while (pendingSave) {
      await sleep(300);
      const next: { owner: string; settings: UserSettings } | null = pendingSave;
      if (!next) break;
      pendingSave = null;
      if (next.owner !== owner) continue;
      let ok = false;
      let retryable = true; // offline, unless the server answers otherwise
      try {
        const res = await fetch(SETTINGS_API, {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next.settings),
        });
        if (res.status === 401 || res.status === 403) {
          notifyUnauthorized();
          continue;
        }
        ok = res.ok;
        retryable = res.status === 429 || res.status >= 500;
      } catch {
        // Offline — retried below.
      }
      if (ok) {
        retryMs = 2000;
      } else if (retryable && !pendingSave && next.owner === owner) {
        pendingSave = next;
        await sleep(retryMs);
        retryMs = Math.min(retryMs * 2, 30000);
      }
    }
    saveInFlight = false;
  })();
}
