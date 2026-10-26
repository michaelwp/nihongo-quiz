import { useState } from "react";
import type { Difficulty, TypingQuizSettings } from "../lib/typingQuizSettings";
import {
  DEFAULT_TYPING_QUIZ_SETTINGS,
  MAX_SECONDS,
  MIN_SECONDS,
  clampSeconds,
} from "../lib/typingQuizSettings";
import type { ThemePreference } from "../lib/theme";
import type { SessionUser } from "../lib/authClient";
import AccountSettings from "./AccountSettings";

interface Props {
  settings: TypingQuizSettings;
  onChange: (settings: TypingQuizSettings) => void;
  themePreference: ThemePreference;
  onThemePreferenceChange: (preference: ThemePreference) => void;
  user: SessionUser;
}

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const WORD_TIMER_FIELDS: { difficulty: Difficulty; label: string }[] = [
  { difficulty: "easy", label: "Easy" },
  { difficulty: "intermediate", label: "Intermediate" },
  { difficulty: "hard", label: "Hard" },
];

// The form edits raw strings so a field can be briefly empty while typing;
// they're only validated and clamped into numbers on save.
interface Draft {
  wordSeconds: Record<Difficulty, string>;
  autoAdvanceSeconds: string;
  overallSecondsPerWord: string;
}

function toDraft(settings: TypingQuizSettings): Draft {
  return {
    wordSeconds: {
      easy: String(settings.wordSeconds.easy),
      intermediate: String(settings.wordSeconds.intermediate),
      hard: String(settings.wordSeconds.hard),
    },
    autoAdvanceSeconds: String(settings.autoAdvanceSeconds),
    overallSecondsPerWord: String(settings.overallSecondsPerWord),
  };
}

function fromDraft(draft: Draft, current: TypingQuizSettings): TypingQuizSettings {
  return {
    wordSeconds: {
      easy: clampSeconds(draft.wordSeconds.easy, current.wordSeconds.easy),
      intermediate: clampSeconds(draft.wordSeconds.intermediate, current.wordSeconds.intermediate),
      hard: clampSeconds(draft.wordSeconds.hard, current.wordSeconds.hard),
    },
    autoAdvanceSeconds: clampSeconds(draft.autoAdvanceSeconds, current.autoAdvanceSeconds),
    overallSecondsPerWord: clampSeconds(draft.overallSecondsPerWord, current.overallSecondsPerWord),
  };
}

function Settings({ settings, onChange, themePreference, onThemePreferenceChange, user }: Props) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings));
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = fromDraft(draft, settings);
    onChange(next);
    setDraft(toDraft(next));
    setMessage("Settings saved.");
  };

  const resetToDefaults = () => {
    onChange(DEFAULT_TYPING_QUIZ_SETTINGS);
    setDraft(toDraft(DEFAULT_TYPING_QUIZ_SETTINGS));
    setMessage("Settings reset to defaults.");
  };

  const numberInputProps = {
    type: "number",
    min: MIN_SECONDS,
    max: MAX_SECONDS,
    step: 1,
    inputMode: "numeric" as const,
  };

  return (
    <div className="settings">
      <section className="word-form" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">Appearance</h2>
        <div className="quiz-difficulty-select" role="radiogroup" aria-label="Theme">
          {THEME_OPTIONS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={themePreference === value}
              className={`quiz-difficulty-btn${themePreference === value ? " quiz-difficulty-btn-active" : ""}`}
              onClick={() => onThemePreferenceChange(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="word-form-hint">
          System follows your device's light/dark setting. Saved to your account.
        </p>
      </section>

      <form className="word-form" onSubmit={handleSubmit}>
        <h2>Quiz timers</h2>

        <p className="word-form-hint">Seconds to answer each word</p>
        <div className="word-form-grid settings-grid">
          {WORD_TIMER_FIELDS.map(({ difficulty, label }) => (
            <label key={difficulty}>
              {label}
              <input
                {...numberInputProps}
                value={draft.wordSeconds[difficulty]}
                onChange={(e) => {
                  setMessage(null);
                  setDraft((d) => ({
                    ...d,
                    wordSeconds: { ...d.wordSeconds, [difficulty]: e.target.value },
                  }));
                }}
              />
            </label>
          ))}
        </div>

        <label>
          Overall time per word{" "}
          <span className="word-form-hint">
            (whole-quiz budget = this × number of words)
          </span>
          <input
            {...numberInputProps}
            value={draft.overallSecondsPerWord}
            onChange={(e) => {
              setMessage(null);
              setDraft((d) => ({ ...d, overallSecondsPerWord: e.target.value }));
            }}
          />
        </label>

        <label>
          Auto-advance after reveal{" "}
          <span className="word-form-hint">(seconds the answer stays on screen)</span>
          <input
            {...numberInputProps}
            value={draft.autoAdvanceSeconds}
            onChange={(e) => {
              setMessage(null);
              setDraft((d) => ({ ...d, autoAdvanceSeconds: e.target.value }));
            }}
          />
        </label>

        {message && <p className="message">{message}</p>}

        <div className="word-form-actions">
          <button type="submit" className="btn btn-primary">
            Save settings
          </button>
          <button type="button" className="btn btn-secondary" onClick={resetToDefaults}>
            Reset to defaults
          </button>
        </div>
      </form>

      <AccountSettings user={user} />
    </div>
  );
}

export default Settings;
