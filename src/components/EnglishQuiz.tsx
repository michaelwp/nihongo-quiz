import { useEffect, useRef, useState } from "react";
import type { VocabularyEntry } from "../lib/vocabulary";

interface Props {
  words: VocabularyEntry[];
}

const COUNTDOWN_SECONDS = 25;
const MAX_ATTEMPTS = 3;
const AUTO_ADVANCE_SECONDS = 5;
/** Overall session budget: 5 seconds per word in the quiz, ticking down
 * continuously across the whole session (not reset per word). */
const OVERALL_SECONDS_PER_WORD = 5;

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function isAnswerCorrect(entry: VocabularyEntry, submitted: string): boolean {
  const normalized = submitted.trim();
  if (!normalized) return false;
  return [...entry.hiragana, ...entry.katakana].some((target) => target.trim() === normalized);
}

/** Zero-padded hh:mm:ss, e.g. 185 seconds -> "00:03:05". */
function formatOverallTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor((seconds % 3600) / 60);
  const ss = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
}

type Phase = "setup" | "countdown" | "revealed" | "done";

interface MissedWord {
  word: VocabularyEntry;
  submitted: string;
}

function EnglishQuiz({ words }: Props) {
  const [queue, setQueue] = useState<VocabularyEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("setup");
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [answerInput, setAnswerInput] = useState("");
  const [submittedAnswer, setSubmittedAnswer] = useState("");
  const [score, setScore] = useState(0);
  const [missedWords, setMissedWords] = useState<MissedWord[]>([]);
  const [attemptsLeft, setAttemptsLeft] = useState(MAX_ATTEMPTS);
  const [attemptMessage, setAttemptMessage] = useState<string | null>(null);
  const [autoAdvanceSecondsLeft, setAutoAdvanceSecondsLeft] = useState(AUTO_ADVANCE_SECONDS);
  const [overallSecondsLeft, setOverallSecondsLeft] = useState(0);
  const intervalRef = useRef<number | null>(null);
  const overallIntervalRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nextButtonRef = useRef<HTMLButtonElement | null>(null);
  // Kept in sync every render so the overall timer's interval — which only
  // (re)starts once per quiz session, not on every word — can read the live
  // phase/index/queue instead of the stale values from when it was set up.
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const indexRef = useRef(index);
  indexRef.current = index;
  const queueRef = useRef(queue);
  queueRef.current = queue;

  const clearTimer = () => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const clearOverallTimer = () => {
    if (overallIntervalRef.current !== null) {
      window.clearInterval(overallIntervalRef.current);
      overallIntervalRef.current = null;
    }
  };

  useEffect(() => {
    clearTimer();
    clearOverallTimer();
  }, []);

  const startQuiz = () => {
    setQueue(shuffle(words));
    setIndex(0);
    setScore(0);
    setMissedWords([]);
    setSecondsLeft(COUNTDOWN_SECONDS);
    setAnswerInput("");
    setAttemptsLeft(MAX_ATTEMPTS);
    setAttemptMessage(null);
    setPhase("countdown");
  };

  useEffect(() => {
    if (phase !== "countdown") return;
    inputRef.current?.focus();
  }, [phase, index]);

  /** Ends the round — either the answer was right, attempts ran out, or time ran out. */
  const finalize = (submitted: string) => {
    clearTimer();
    setSubmittedAnswer(submitted);
    if (isAnswerCorrect(queue[index], submitted)) {
      setScore((s) => s + 1);
    } else {
      setMissedWords((prev) => [...prev, { word: queue[index], submitted }]);
    }
    setPhase("revealed");
  };

  useEffect(() => {
    if (phase !== "countdown") return;
    clearTimer();
    // Track the remaining count in a plain local variable rather than a
    // setState functional updater. React StrictMode intentionally
    // double-invokes updater functions in dev to test purity — fine for a
    // pure `s => s - 1`, but our tick needs to call finalize() as a side
    // effect exactly once per real second, which a double-invoked updater
    // would call twice.
    let remaining = COUNTDOWN_SECONDS;
    intervalRef.current = window.setInterval(() => {
      remaining -= 1;
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        clearTimer();
        // Read the live input value directly — `answerInput` in this
        // closure is stale from when the interval was (re)created.
        finalize(inputRef.current?.value ?? "");
      }
    }, 1000);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  /** A submit during the countdown: right away on a correct guess, otherwise
   * spends one of the 3 attempts and lets the user try again until they're
   * either right or out of attempts — the timer keeps running throughout. */
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnswerCorrect(queue[index], answerInput)) {
      finalize(answerInput);
      return;
    }
    const remaining = attemptsLeft - 1;
    setAttemptsLeft(remaining);
    if (remaining <= 0) {
      finalize(answerInput);
      return;
    }
    setAttemptMessage(
      `Not quite — ${remaining} attempt${remaining === 1 ? "" : "s"} left`,
    );
    setAnswerInput("");
    inputRef.current?.focus();
  };

  const nextWord = () => {
    clearTimer();
    if (index + 1 >= queue.length) {
      setPhase("done");
      return;
    }
    setIndex((i) => i + 1);
    setSecondsLeft(COUNTDOWN_SECONDS);
    setAnswerInput("");
    setAttemptsLeft(MAX_ATTEMPTS);
    setAttemptMessage(null);
    setPhase("countdown");
  };

  // On the reveal screen, auto-advance after AUTO_ADVANCE_SECONDS if the user
  // doesn't click "Next word" themselves first. Same local-variable approach
  // as the countdown timer above, for the same StrictMode-safety reason.
  useEffect(() => {
    if (phase !== "revealed") return;
    clearTimer();
    let remaining = AUTO_ADVANCE_SECONDS;
    setAutoAdvanceSecondsLeft(remaining);
    intervalRef.current = window.setInterval(() => {
      remaining -= 1;
      setAutoAdvanceSecondsLeft(remaining);
      if (remaining <= 0) {
        clearTimer();
        nextWord();
      }
    }, 1000);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  /** Whichever word is in progress when the overall session clock runs out
   * gets graded on whatever's currently typed (same as a per-word timeout),
   * then the whole quiz ends immediately — there's no time left to reveal it. */
  const endQuizDueToOverallTimeout = () => {
    clearTimer();
    if (phaseRef.current === "countdown") {
      const submitted = inputRef.current?.value ?? "";
      const word = queueRef.current[indexRef.current];
      if (isAnswerCorrect(word, submitted)) {
        setScore((s) => s + 1);
      } else {
        setMissedWords((prev) => [...prev, { word, submitted }]);
      }
    }
    // If already "revealed", finalize() already scored it — nothing more to do.
    setPhase("done");
  };

  const isQuizActive = phase === "countdown" || phase === "revealed";

  // Overall session budget — ticks continuously from quiz start to quiz end,
  // independent of per-word phase changes (it does NOT reset between words).
  // Only (re)initialized when a quiz session actually begins/ends, via the
  // isQuizActive dependency rather than [phase, index] directly.
  useEffect(() => {
    if (!isQuizActive) return;
    clearOverallTimer();
    let remaining = OVERALL_SECONDS_PER_WORD * queueRef.current.length;
    setOverallSecondsLeft(remaining);
    overallIntervalRef.current = window.setInterval(() => {
      remaining -= 1;
      setOverallSecondsLeft(remaining);
      if (remaining <= 0) {
        clearOverallTimer();
        endQuizDueToOverallTimeout();
      }
    }, 1000);
    return clearOverallTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isQuizActive]);

  // Focus the Next word/Finish button as soon as the answer is revealed, so
  // pressing Enter immediately advances without needing to click.
  useEffect(() => {
    if (phase !== "revealed") return;
    nextButtonRef.current?.focus();
  }, [phase, index]);

  const backToSetup = () => {
    clearTimer();
    setPhase("setup");
  };

  // Kept visible (frozen at whatever it was) once the quiz ends too, rather
  // than disappearing, so you can see how much of the overall budget was
  // left — i.e. how long the quiz actually took.
  const overallTimerBadge = (
    <div
      className="quiz-overall-timer"
      title={phase === "done" ? "Time remaining when you finished" : "Time left for the whole quiz"}
    >
      {formatOverallTime(overallSecondsLeft)}
    </div>
  );

  if (words.length === 0) {
    return (
      <p className="message">
        Add some words in the Word list tab first, then come back here to quiz yourself.
      </p>
    );
  }

  if (phase === "setup") {
    return (
      <div className="quiz-setup">
        <p>
          {words.length} word{words.length === 1 ? "" : "s"} loaded.
        </p>
        <p className="quiz-instructions">
          You'll see an English word and have {COUNTDOWN_SECONDS} seconds to type its hiragana or
          katakana. Press Enter or Submit when you're done — it auto-submits when time runs out.
        </p>
        <button className="btn btn-primary" onClick={startQuiz}>
          Start quiz
        </button>
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div className="quiz-done">
        {overallTimerBadge}
        <h2>Quiz complete</h2>
        <p>
          You got {score} of {queue.length} correct.
        </p>

        {missedWords.length > 0 && (
          <div className="quiz-missed">
            <h3>Words to review</h3>
            <ul className="quiz-missed-list">
              {missedWords.map(({ word, submitted }) => (
                <li key={word.id} className="quiz-missed-item">
                  <span className="quiz-missed-english">{word.english}</span>
                  <span className="quiz-missed-detail">
                    {submitted.trim() ? `You wrote "${submitted.trim()}"` : "No answer"} — correct:{" "}
                    {[...word.hiragana, ...word.katakana].join(" / ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="quiz-done-actions">
          <button className="btn btn-primary" onClick={startQuiz}>
            Restart with new shuffle
          </button>
          <button className="btn btn-secondary" onClick={backToSetup}>
            Back to setup
          </button>
        </div>
      </div>
    );
  }

  const current = queue[index];

  if (phase === "revealed") {
    const correct = isAnswerCorrect(current, submittedAnswer);
    return (
      <div className="quiz-active">
        {overallTimerBadge}
        <div className="quiz-progress-label">
          Word {index + 1} of {queue.length} · Score {score}
        </div>

        <div className="quiz-card">
          <div className="quiz-romaji">{current.english}</div>

          <div className={`quiz-feedback ${correct ? "quiz-feedback-correct" : "quiz-feedback-incorrect"}`}>
            {correct ? "Correct!" : "Not quite"}
          </div>

          <div className="quiz-answer">
            <div className="quiz-answer-row">
              <span className="quiz-answer-label">Your answer</span>
              <span className="quiz-answer-value quiz-answer-value-sm">
                {submittedAnswer.trim() || "(blank)"}
              </span>
            </div>
            {current.hiragana.length > 0 && (
              <div className="quiz-answer-row">
                <span className="quiz-answer-label">Hiragana</span>
                <span className="quiz-answer-value quiz-answer-value-sm">
                  {current.hiragana.join(" / ")}
                </span>
              </div>
            )}
            {current.katakana.length > 0 && (
              <div className="quiz-answer-row">
                <span className="quiz-answer-label">Katakana</span>
                <span className="quiz-answer-value quiz-answer-value-sm">
                  {current.katakana.join(" / ")}
                </span>
              </div>
            )}
          </div>
        </div>

        <p className="quiz-hint">
          Auto-advancing in {autoAdvanceSecondsLeft}s…
        </p>

        <div className="controls">
          <button ref={nextButtonRef} className="btn btn-primary" onClick={nextWord}>
            {index + 1 >= queue.length ? "Finish" : "Next word"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="quiz-active">
      {overallTimerBadge}
      <div className="quiz-progress-label">
        Word {index + 1} of {queue.length} · Score {score}
      </div>

      <div className="quiz-card">
        <div className="quiz-romaji">{current.english}</div>

        <div className="quiz-timer-label">
          {secondsLeft}s left · {attemptsLeft} attempt{attemptsLeft === 1 ? "" : "s"} left
        </div>

        {attemptMessage && <p className="quiz-attempt-message">{attemptMessage}</p>}

        <form className="quiz-answer-form" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            className="quiz-answer-input"
            value={answerInput}
            onChange={(e) => setAnswerInput(e.target.value)}
            placeholder="Type hiragana or katakana…"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <button type="submit" className="btn btn-primary">
            Submit
          </button>
        </form>
      </div>
    </div>
  );
}

export default EnglishQuiz;
