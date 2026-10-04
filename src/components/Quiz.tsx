import { useEffect, useRef, useState } from "react";
import type { VocabularyEntry } from "../lib/vocabulary";

interface Props {
  words: VocabularyEntry[];
}

const COUNTDOWN_SECONDS = 20;
// How long the revealed answer stays up before moving on by itself.
const AUTO_ADVANCE_SECONDS = 5;

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

type Phase = "setup" | "countdown" | "revealed" | "done";

const BASE_ANSWER_REM = 22.5;
const SHRUNK_ANSWER_REM = BASE_ANSWER_REM / 2;
// Total width (in vw) budgeted across all characters so a long word still
// fits the screen on one line instead of wrapping or overflowing.
const ANSWER_WIDTH_BUDGET_VW = 84;

function answerFontSize(value: string): string {
  const charCount = Array.from(value).length || 1;
  const capRem = charCount > 2 ? SHRUNK_ANSWER_REM : BASE_ANSWER_REM;
  const fitVw = ANSWER_WIDTH_BUDGET_VW / charCount;
  return `min(${capRem}rem, ${fitVw}vw)`;
}

function Quiz({ words }: Props) {
  const [queue, setQueue] = useState<VocabularyEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("setup");
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [advanceSecondsLeft, setAdvanceSecondsLeft] = useState(AUTO_ADVANCE_SECONDS);
  const intervalRef = useRef<number | null>(null);
  const nextButtonRef = useRef<HTMLButtonElement | null>(null);

  const clearTimer = () => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const startQuiz = () => {
    setQueue(shuffle(words));
    setIndex(0);
    setSecondsLeft(COUNTDOWN_SECONDS);
    setPhase("countdown");
  };

  useEffect(() => {
    if (phase !== "countdown") return;
    clearTimer();
    intervalRef.current = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearTimer();
          setPhase("revealed");
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index, queue]);

  // Move the current word to the end of the queue and restart the countdown
  // on whatever word slides into its place. The new queue restarts the timer.
  const skipWord = () => {
    setQueue((q) => [...q.slice(0, index), ...q.slice(index + 1), q[index]]);
    setSecondsLeft(COUNTDOWN_SECONDS);
  };

  const revealNow = () => {
    clearTimer();
    setPhase("revealed");
  };

  // Focus the Next word/Finish button as soon as the answer is revealed, so
  // pressing Enter immediately advances without needing to click.
  useEffect(() => {
    if (phase !== "revealed") return;
    nextButtonRef.current?.focus();
  }, [phase, index]);

  const nextWord = () => {
    clearTimer();
    if (index + 1 >= queue.length) {
      setPhase("done");
      return;
    }
    setIndex((i) => i + 1);
    setSecondsLeft(COUNTDOWN_SECONDS);
    setPhase("countdown");
  };

  // Once the answer is revealed, move on by itself after
  // AUTO_ADVANCE_SECONDS. Clicking Next word/Finish first still works: the
  // phase change cancels this timer.
  useEffect(() => {
    if (phase !== "revealed") return;
    setAdvanceSecondsLeft(AUTO_ADVANCE_SECONDS);
    let remaining = AUTO_ADVANCE_SECONDS;
    const id = window.setInterval(() => {
      remaining -= 1;
      setAdvanceSecondsLeft(remaining);
      if (remaining <= 0) {
        window.clearInterval(id);
        nextWord();
      }
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  const backToSetup = () => {
    clearTimer();
    setPhase("setup");
  };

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
          {words.length} word{words.length === 1 ? "" : "s"} loaded. Grab a pen and paper.
        </p>
        <p className="quiz-instructions">
          Each round shows a romaji word for {COUNTDOWN_SECONDS} seconds — write its kanji on
          paper before time runs out. The answer reveals automatically so you can check yourself, then the next word
          starts after {AUTO_ADVANCE_SECONDS} seconds.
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
        <h2>Quiz complete</h2>
        <p>
          You went through {queue.length} word{queue.length === 1 ? "" : "s"}. Check your paper,
          then go again.
        </p>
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
  const progressPct = ((COUNTDOWN_SECONDS - secondsLeft) / COUNTDOWN_SECONDS) * 100;

  if (phase === "revealed") {
    return (
      <div className="quiz-reveal-overlay">
        <div className="quiz-reveal-content">
          <div className="quiz-progress-label">
            Word {index + 1} of {queue.length}
          </div>
          <div className="quiz-romaji quiz-romaji-lg">{current.romaji}</div>

          <div className="quiz-answer">
            {current.kanji && (
              <div className="quiz-answer-row">
                <span className="quiz-answer-label">Kanji</span>
                <span
                  className="quiz-answer-value"
                  style={{ fontSize: answerFontSize(current.kanji) }}
                >
                  {current.kanji}
                </span>
              </div>
            )}
          </div>

          <button
            ref={nextButtonRef}
            className="btn btn-primary quiz-reveal-next"
            onClick={nextWord}
          >
            {index + 1 >= queue.length ? "Finish" : "Next word"} ({advanceSecondsLeft})
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="quiz-active">
      <div className="quiz-progress-label">
        Word {index + 1} of {queue.length}
      </div>

      <div className="quiz-card">
        <div className="quiz-romaji">{current.romaji}</div>

        <div className="quiz-timer-ring" style={{ ["--pct" as string]: `${progressPct}%` }}>
          <span>{secondsLeft}</span>
        </div>
        <p className="quiz-hint">Write the kanji on paper…</p>
      </div>

      <div className="controls">
        <button
          className="btn btn-secondary"
          onClick={skipWord}
          disabled={index + 1 >= queue.length}
          title="Move this word to the end of the quiz"
        >
          Skip for later
        </button>
        <button className="btn btn-secondary" onClick={revealNow}>
          Reveal now
        </button>
      </div>
    </div>
  );
}

export default Quiz;
