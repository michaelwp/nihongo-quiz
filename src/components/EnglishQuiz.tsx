import { useEffect, useRef, useState } from "react";
import type { VocabularyEntry } from "../lib/vocabulary";
import { wordLabel } from "../lib/vocabulary";
import { toKanaFinal } from "../lib/kana";
import KanaInput from "./KanaInput";
import type { Difficulty, QuizMode, TypingQuizSettings } from "../lib/typingQuizSettings";

interface Props {
  /** Only the words this person is quizzed on (see quizWordsFor). */
  words: VocabularyEntry[];
  /** Whether the Word List has any words at all, quiz-eligible or not. */
  hasAnyWords: boolean;
  settings: TypingQuizSettings;
  /** Saved per account, like the timers. */
  mode: QuizMode;
  onModeChange: (mode: QuizMode) => void;
  /** Called once each time a quiz reaches its end screen (for the audit trail). */
  onFinished?: (summary: QuizSummary) => void;
}

export interface QuizSummary {
  mode: QuizMode;
  difficulty: Difficulty;
  score: number;
  total: number;
  missed: number;
  ranOutOfTime: boolean;
}

const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "intermediate", label: "Intermediate" },
  { value: "hard", label: "Hard" },
];

const MODES: { value: QuizMode; label: string }[] = [
  { value: "typing", label: "Type the answer" },
  { value: "flashcard", label: "Flash cards" },
];

const NEXT_DIFFICULTY: Record<Difficulty, Difficulty | null> = {
  easy: "intermediate",
  intermediate: "hard",
  hard: null,
};

/** 3 tries per word on Easy/Intermediate, 1 (no retries) on Hard. */
function maxAttemptsFor(difficulty: Difficulty): number {
  return difficulty === "hard" ? 1 : 3;
}

/** Whether exhausting attempts on a single word restarts the whole quiz
 * (Intermediate/Hard) instead of just revealing the answer and moving on
 * (Easy, unchanged from the original behavior). */
function restartsOnMistake(difficulty: Difficulty): boolean {
  return difficulty !== "easy";
}

function difficultyInstructions(difficulty: Difficulty, seconds: number, mode: QuizMode): string {
  // Flash cards have no typed attempts — you mark each card once, so a miss
  // on Intermediate or Hard restarts the quiz straight away.
  if (mode === "flashcard") {
    if (difficulty === "easy") {
      return `You'll see an English word and have ${seconds} seconds to recall its hiragana or katakana. Press Show answer when you're ready, then mark whether you got it. Running out of time counts as a miss.`;
    }
    return `${seconds} seconds per card. Mark a card as missed (or run out of time on it) and the whole quiz restarts from the beginning.`;
  }
  if (difficulty === "easy") {
    return `You'll see an English word and have ${seconds} seconds to type its hiragana or katakana. Press Enter or Submit when you're done — it auto-submits when time runs out.`;
  }
  if (difficulty === "intermediate") {
    return `${seconds} seconds per word. Get a single word wrong 3 times (or run out of time on it) and the whole quiz restarts from the beginning.`;
  }
  return `${seconds} seconds per word, one try each — a single mistake (or running out of time) restarts the whole quiz from the beginning.`;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// NFC so visually identical kana typed in a different Unicode form (e.g. a
// decomposed が = か + combining dakuten) still counts as a match. Romaji
// still in the box (a trailing "n", or text pasted in) is converted to kana
// first — the box converts everything else as it's typed.
function normalizeKana(text: string): string {
  return toKanaFinal(text.trim()).normalize("NFC");
}

function isAnswerCorrect(entry: VocabularyEntry, submitted: string): boolean {
  const normalized = normalizeKana(submitted);
  if (!normalized) return false;
  return entry.kana.some((target) => normalizeKana(target) === normalized);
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

// "grading" is flash-card only: the answer is showing and you mark yourself.
type Phase = "setup" | "countdown" | "grading" | "revealed" | "done";

interface MissedWord {
  word: VocabularyEntry;
  submitted: string;
}

function EnglishQuiz({ words, hasAnyWords, settings, mode, onModeChange, onFinished }: Props) {
  // Per-word, auto-advance and overall timers all come from the Settings tab.
  const countdownSecondsFor = (d: Difficulty) => settings.wordSeconds[d];
  const autoAdvanceSeconds = settings.autoAdvanceSeconds;
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [queue, setQueue] = useState<VocabularyEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("setup");
  const [secondsLeft, setSecondsLeft] = useState(countdownSecondsFor("easy"));
  const [answerInput, setAnswerInput] = useState("");
  const [submittedAnswer, setSubmittedAnswer] = useState("");
  // Whether the round now being revealed was right — set when it's graded,
  // since a flash card has no typed answer to re-check.
  const [roundCorrect, setRoundCorrect] = useState(false);
  const [score, setScore] = useState(0);
  const [missedWords, setMissedWords] = useState<MissedWord[]>([]);
  const [unansweredWords, setUnansweredWords] = useState<VocabularyEntry[]>([]);
  const [attemptsLeft, setAttemptsLeft] = useState(maxAttemptsFor("easy"));
  const [attemptMessage, setAttemptMessage] = useState<string | null>(null);
  // True when the current "revealed" screen is showing because a mistake
  // tripped the Intermediate/Hard restart rule, rather than a normal
  // right-or-wrong-but-continuing round.
  const [pendingRestart, setPendingRestart] = useState(false);
  const [autoAdvanceSecondsLeft, setAutoAdvanceSecondsLeft] = useState(autoAdvanceSeconds);
  const [overallSecondsLeft, setOverallSecondsLeft] = useState(0);
  // Bumped by every startQuiz() call, including mid-quiz Intermediate/Hard
  // restarts (where phase only cycles "revealed" -> "countdown" and never
  // leaves the "active" state) — the overall timer effect keys off this so
  // it reliably restarts even when isQuizActive itself never changes.
  const [quizRunId, setQuizRunId] = useState(0);
  // Pausing freezes both the per-word countdown and the overall session
  // timer without changing phase, so isQuizActive stays true throughout.
  const [paused, setPaused] = useState(false);
  // Overall seconds left at the moment of pausing, so resuming continues
  // the session clock from there instead of resetting it to the full budget.
  const overallResumeRef = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const overallIntervalRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const showAnswerRef = useRef<HTMLButtonElement | null>(null);
  const gotItRef = useRef<HTMLButtonElement | null>(null);
  const nextButtonRef = useRef<HTMLButtonElement | null>(null);
  const doneActionsRef = useRef<HTMLDivElement | null>(null);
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

  /** Starts (or restarts) a quiz session. Takes the difficulty explicitly
   * rather than reading the `difficulty` state, so "proceed to next level"
   * can start the new level immediately without hitting a stale-closure
   * mismatch between the state update and this same call.
   *
   * `keepMissed` preserves the accumulated missed-words list instead of
   * clearing it — used for the automatic Intermediate/Hard mistake-restart,
   * so the eventual "done" screen still shows every word missed along the
   * way even though the run that finally succeeds had zero mistakes in it.
   * A deliberate fresh start (setup screen, "Restart this level", "Proceed
   * to next level") clears it as before. */
  const startQuiz = (
    targetDifficulty: Difficulty = difficulty,
    options?: { keepMissed?: boolean },
  ) => {
    setDifficulty(targetDifficulty);
    setQueue(shuffle(words));
    setIndex(0);
    setScore(0);
    if (!options?.keepMissed) setMissedWords([]);
    setUnansweredWords([]);
    setSecondsLeft(countdownSecondsFor(targetDifficulty));
    setAnswerInput("");
    setAttemptsLeft(maxAttemptsFor(targetDifficulty));
    setAttemptMessage(null);
    setPendingRestart(false);
    setPaused(false);
    overallResumeRef.current = null;
    setQuizRunId((id) => id + 1);
    setPhase("countdown");
  };

  useEffect(() => {
    if (phase !== "countdown") return;
    (mode === "flashcard" ? showAnswerRef : inputRef).current?.focus();
  }, [phase, index, queue, mode]);

  useEffect(() => {
    if (phase !== "grading") return;
    gotItRef.current?.focus();
  }, [phase, index]);

  /** Ends the round. On a correct answer, or a wrong one on Easy, this just
   * reveals and lets the quiz continue as usual. On Intermediate/Hard, a
   * wrong answer (whether from running out of attempts or running out of
   * time) instead flags the round to restart the whole quiz once revealed.
   * Any wrong answer — restart-triggering or not — is recorded to
   * missedWords, so the eventual "done" screen can list every word missed
   * across the whole session, including ones that caused a restart. */
  const finalize = (typed: string) => {
    clearTimer();
    // Shown and recorded as kana, even if a trailing romaji "n" was left.
    const submitted = toKanaFinal(typed);
    setSubmittedAnswer(submitted);
    const correct = isAnswerCorrect(queue[index], submitted);
    setRoundCorrect(correct);
    if (correct) {
      setScore((s) => s + 1);
      setPendingRestart(false);
    } else {
      setMissedWords((prev) => [...prev, { word: queue[index], submitted }]);
      setPendingRestart(restartsOnMistake(difficulty));
    }
    setPhase("revealed");
  };

  useEffect(() => {
    if (phase !== "countdown" || paused) return;
    clearTimer();
    // Track the remaining count in a plain local variable rather than a
    // setState functional updater. React StrictMode intentionally
    // double-invokes updater functions in dev to test purity — fine for a
    // pure `s => s - 1`, but our tick needs to call finalize() as a side
    // effect exactly once per real second, which a double-invoked updater
    // would call twice.
    let remaining = countdownSecondsFor(difficulty);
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
  }, [phase, index, queue, paused]);

  /** Flash cards: stop this card's timer and show the answer for grading. */
  const showAnswer = () => {
    clearTimer();
    setPhase("grading");
  };

  /** Flash cards: you've seen the answer, so a known card or an Easy miss
   * moves straight on. A miss on Intermediate/Hard shows the reveal screen
   * with the restart notice, same as a wrong typed answer. */
  const gradeCard = (gotIt: boolean) => {
    setSubmittedAnswer("");
    setRoundCorrect(gotIt);
    if (gotIt) {
      setScore((s) => s + 1);
    } else {
      setMissedWords((prev) => [...prev, { word: queue[index], submitted: "" }]);
      if (restartsOnMistake(difficulty)) {
        setPendingRestart(true);
        setPhase("revealed");
        return;
      }
    }
    setPendingRestart(false);
    nextWord();
  };

  /** A submit during the countdown: right away on a correct guess, otherwise
   * spends one of the allowed attempts and lets the user try again until
   * they're either right or out of attempts — the timer keeps running
   * throughout. Exhausting attempts always ends the round via finalize(),
   * which decides whether that means "reveal and continue" or "restart". */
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

  // Move the current word to the end of the queue and give whatever word
  // slides into its place a fresh round. The new queue restarts the countdown.
  const skipWord = () => {
    setQueue((q) => [...q.slice(0, index), ...q.slice(index + 1), q[index]]);
    setSecondsLeft(countdownSecondsFor(difficulty));
    setAnswerInput("");
    setAttemptsLeft(maxAttemptsFor(difficulty));
    setAttemptMessage(null);
  };

  const pauseQuiz = () => {
    clearTimer();
    overallResumeRef.current = overallSecondsLeft;
    setPaused(true);
  };

  // Resuming never returns to the word that was on screen when paused — it
  // goes to the back of the queue and the next word starts a fresh round.
  const resumeQuiz = () => {
    skipWord();
    setPaused(false);
  };

  const nextWord = () => {
    clearTimer();
    if (index + 1 >= queue.length) {
      setPhase("done");
      return;
    }
    setIndex((i) => i + 1);
    setSecondsLeft(countdownSecondsFor(difficulty));
    setAnswerInput("");
    setAttemptsLeft(maxAttemptsFor(difficulty));
    setAttemptMessage(null);
    setPhase("countdown");
  };

  // On the reveal screen, auto-advance after autoAdvanceSeconds if the user
  // doesn't act themselves first — to the next word normally, or restarting
  // the whole quiz if this round tripped the Intermediate/Hard mistake rule.
  // Same local-variable approach as the countdown timer above, for the same
  // StrictMode-safety reason.
  useEffect(() => {
    if (phase !== "revealed") return;
    clearTimer();
    let remaining = autoAdvanceSeconds;
    setAutoAdvanceSecondsLeft(remaining);
    intervalRef.current = window.setInterval(() => {
      remaining -= 1;
      setAutoAdvanceSecondsLeft(remaining);
      if (remaining <= 0) {
        clearTimer();
        if (pendingRestart) {
          startQuiz(difficulty, { keepMissed: true });
        } else {
          nextWord();
        }
      }
    }, 1000);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  /** Whichever word is in progress when the overall session clock runs out
   * gets graded on whatever's currently typed (same as a per-word timeout),
   * then the whole quiz ends immediately — there's no time left to reveal it.
   * This takes priority over any pending Intermediate/Hard restart, since
   * the overall budget running out ends the session outright either way. */
  const endQuizDueToOverallTimeout = () => {
    clearTimer();
    // A flash card still showing its answer when time runs out was never
    // marked, so it counts as a miss — same as an empty typed answer.
    if (phaseRef.current === "countdown" || phaseRef.current === "grading") {
      const submitted = toKanaFinal(inputRef.current?.value ?? "");
      const word = queueRef.current[indexRef.current];
      if (isAnswerCorrect(word, submitted)) {
        setScore((s) => s + 1);
      } else {
        setMissedWords((prev) => [...prev, { word, submitted }]);
      }
    }
    // If already "revealed", finalize() already scored/recorded the current
    // word — either way, everything after it was never reached.
    setUnansweredWords(queueRef.current.slice(indexRef.current + 1));
    setPhase("done");
  };

  const isQuizActive = phase === "countdown" || phase === "grading" || phase === "revealed";

  // Overall session budget — ticks continuously from quiz start to quiz end,
  // independent of per-word phase changes (it does NOT reset between words).
  // Keyed on quizRunId (bumped by every startQuiz() call) rather than just
  // isQuizActive, so a mid-quiz Intermediate/Hard restart — which cycles
  // "revealed" -> "countdown" without isQuizActive ever going false — still
  // restarts this timer instead of letting it keep counting down.
  // A correct answer earns a breather: the overall clock holds while its
  // reveal screen is up and picks up again from the same second once the
  // next word starts.
  const overallHeld = phase === "revealed" && roundCorrect;

  useEffect(() => {
    if (!isQuizActive || paused) return;
    if (overallHeld) {
      overallResumeRef.current = overallSecondsLeft;
      return;
    }
    clearOverallTimer();
    let remaining =
      overallResumeRef.current ?? settings.overallSecondsPerWord * queueRef.current.length;
    overallResumeRef.current = null;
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
  }, [isQuizActive, quizRunId, paused, overallHeld]);

  // Focus the Next word/Finish/Restart button as soon as the answer is
  // revealed, so pressing Enter immediately acts without needing to click.
  useEffect(() => {
    if (phase !== "revealed") return;
    nextButtonRef.current?.focus();
  }, [phase, index]);

  // Focus the first end-of-quiz action so the arrow keys can move between
  // them straight away, and report the result.
  useEffect(() => {
    if (phase !== "done") return;
    doneActionsRef.current?.querySelector("button")?.focus();
    onFinished?.({
      mode,
      difficulty,
      score,
      total: queue.length,
      missed: missedWords.length,
      ranOutOfTime: unansweredWords.length > 0,
    });
    // Only on entering "done" — the values are final by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Left/Up and Right/Down move focus between the end-of-quiz buttons,
  // wrapping around at either end.
  const handleDoneActionsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = (current + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
    e.preventDefault();
  };

  const backToSetup = () => {
    clearTimer();
    setPaused(false);
    overallResumeRef.current = null;
    setPhase("setup");
  };

  const nextDifficulty = NEXT_DIFFICULTY[difficulty];
  const proceedToNextLevel = () => {
    if (nextDifficulty) startQuiz(nextDifficulty);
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
        {hasAnyWords
          ? "None of the words are in your quiz right now. Turn some on (or un-skip them) on the Words page."
          : "There are no words yet. Once an admin adds some on the Admin page, you can quiz yourself here."}
      </p>
    );
  }

  if (phase === "setup") {
    return (
      <div className="quiz-setup">
        <p>
          {words.length} word{words.length === 1 ? "" : "s"} loaded.
        </p>

        <div className="quiz-difficulty-select" role="tablist" aria-label="Answer mode">
          {MODES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={`quiz-difficulty-btn${mode === value ? " quiz-difficulty-btn-active" : ""}`}
              onClick={() => onModeChange(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="quiz-difficulty-select" role="tablist" aria-label="Difficulty">
          {DIFFICULTIES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={difficulty === value}
              className={`quiz-difficulty-btn${difficulty === value ? " quiz-difficulty-btn-active" : ""}`}
              onClick={() => setDifficulty(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="quiz-instructions">{difficultyInstructions(difficulty, countdownSecondsFor(difficulty), mode)}</p>
        <button className="btn btn-primary" onClick={() => startQuiz()}>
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
              {missedWords.map(({ word, submitted }, i) => (
                <li key={`${word.id}-${i}`} className="quiz-missed-item">
                  <span className="quiz-missed-english">{wordLabel(word)}</span>
                  <span className="quiz-missed-detail">
                    {mode === "flashcard"
                      ? "Missed"
                      : submitted.trim()
                        ? `You wrote "${submitted.trim()}"`
                        : "No answer"}{" "}
                    — correct:{" "}
                    {word.kana.join(" / ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {unansweredWords.length > 0 && (
          <div className="quiz-missed">
            <h3>Not reached (ran out of overall time)</h3>
            <ul className="quiz-missed-list">
              {unansweredWords.map((word, i) => (
                <li key={`${word.id}-${i}`} className="quiz-missed-item">
                  <span className="quiz-missed-english">{wordLabel(word)}</span>
                  <span className="quiz-missed-detail">
                    {word.kana.join(" / ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div
          className="quiz-done-actions"
          ref={doneActionsRef}
          onKeyDown={handleDoneActionsKeyDown}
        >
          {nextDifficulty && (
            <button className="btn btn-primary" onClick={proceedToNextLevel}>
              Proceed to next level
            </button>
          )}
          <button className="btn btn-secondary" onClick={() => startQuiz()}>
            Restart this level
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
    const correct = roundCorrect;
    return (
      <div className="quiz-active">
        {overallTimerBadge}
        <div className="quiz-progress-label">
          Word {index + 1} of {queue.length} · Score {score}
        </div>

        <div className="quiz-card">
          <div className="quiz-prompt">{wordLabel(current)}</div>

          <div className={`quiz-feedback ${correct ? "quiz-feedback-correct" : "quiz-feedback-incorrect"}`}>
            {correct
              ? "Correct!"
              : pendingRestart
                ? "Not quite — restarting the quiz"
                : mode === "flashcard"
                  ? "Time's up"
                  : "Not quite"}
          </div>

          <div className="quiz-answer">
            {mode === "typing" && (
              <div className="quiz-answer-row">
                <span className="quiz-answer-label">Your answer</span>
                <span className="quiz-answer-value quiz-answer-value-sm">
                  {submittedAnswer.trim() || "(blank)"}
                </span>
              </div>
            )}
            {current.kana.length > 0 && (
              <div className="quiz-answer-row">
                <span className="quiz-answer-label">Hiragana / Katakana</span>
                <span className="quiz-answer-value quiz-answer-value-sm">
                  {current.kana.join(" / ")}
                </span>
              </div>
            )}
          </div>
        </div>

        <p className="quiz-hint">
          {pendingRestart ? "Restarting" : "Auto-advancing"} in {autoAdvanceSecondsLeft}s…
        </p>

        <div className="controls">
          <button
            ref={nextButtonRef}
            className="btn btn-primary"
            onClick={
              pendingRestart ? () => startQuiz(difficulty, { keepMissed: true }) : nextWord
            }
          >
            {pendingRestart ? "Restart quiz" : index + 1 >= queue.length ? "Finish" : "Next word"}
          </button>
        </div>
      </div>
    );
  }

  if (phase === "grading") {
    return (
      <div className="quiz-active">
        {overallTimerBadge}
        <div className="quiz-progress-label">
          Word {index + 1} of {queue.length} · Score {score}
        </div>

        <div className="quiz-card">
          <div className="quiz-prompt">{wordLabel(current)}</div>
          <div className="quiz-answer">
            <div className="quiz-answer-row">
              <span className="quiz-answer-label">Hiragana / Katakana</span>
              <span className="quiz-answer-value quiz-answer-value-sm">
                {current.kana.join(" / ")}
              </span>
            </div>
          </div>
        </div>

        <p className="quiz-hint">Did you get it right?</p>

        <div className="controls">
          <button
            ref={gotItRef}
            type="button"
            className="btn btn-primary"
            onClick={() => gradeCard(true)}
          >
            Got it
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => gradeCard(false)}>
            Missed it
          </button>
        </div>
      </div>
    );
  }

  if (paused) {
    return (
      <div className="quiz-active">
        {overallTimerBadge}
        <div className="quiz-progress-label">
          Word {index + 1} of {queue.length} · Score {score}
        </div>

        <div className="quiz-card">
          <div className="quiz-prompt">Paused</div>
          <p className="quiz-hint">Resuming will skip this word and move it to the end.</p>
        </div>

        <div className="controls">
          <button type="button" className="btn btn-primary" onClick={resumeQuiz} autoFocus>
            Resume
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={backToSetup}
            title="End this quiz and go back to setup"
          >
            Stop quiz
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
        <div className="quiz-prompt">{wordLabel(current)}</div>

        <div className="quiz-timer-label">
          {secondsLeft}s left
          {mode === "typing" && ` · ${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} left`}
        </div>

        {mode === "flashcard" ? (
          <button
            ref={showAnswerRef}
            type="button"
            className="btn btn-primary"
            onClick={showAnswer}
          >
            Show answer
          </button>
        ) : (
          <>
            {attemptMessage && <p className="quiz-attempt-message">{attemptMessage}</p>}

            <form className="quiz-answer-form" onSubmit={handleSubmit}>
              <KanaInput
                ref={inputRef}
                className="quiz-answer-input"
                value={answerInput}
                onValueChange={setAnswerInput}
                placeholder="Type kana or romaji (neko → ねこ, NEKO → ネコ)…"
                autoComplete="off"
              />
              <button type="submit" className="btn btn-primary">
                Submit
              </button>
            </form>
          </>
        )}
      </div>

      <div className="controls">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={skipWord}
          disabled={index + 1 >= queue.length}
          title="Move this word to the end of the quiz"
        >
          Skip for later
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => startQuiz()}
          title="Start this level over with a freshly shuffled word list"
        >
          Restart quiz
        </button>
      </div>

      <div className="controls">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={pauseQuiz}
          title="Freeze the timers — this word is skipped when you resume"
        >
          Pause
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={backToSetup}
          title="End this quiz and go back to setup"
        >
          Stop quiz
        </button>
      </div>
    </div>
  );
}

export default EnglishQuiz;
