import { useEffect, useMemo, useRef, useState } from "react";
import HandwritingPractice from "./components/HandwritingPractice";
import VocabularyManager from "./components/VocabularyManager";
import Quiz from "./components/Quiz";
import EnglishQuiz from "./components/EnglishQuiz";
import Settings from "./components/Settings";
import type { VocabularyEntry } from "./lib/vocabulary";
import {
  fetchVocabularyFromServer,
  loadVocabulary,
  persistVocabularyToServer,
  saveVocabulary,
} from "./lib/vocabulary";
import { mergeEntriesById } from "./lib/mergeEntries";
import type { TypingQuizSettings } from "./lib/typingQuizSettings";
import { loadTypingQuizSettings, saveTypingQuizSettings } from "./lib/typingQuizSettings";
import "./App.css";

type View = "words" | "kanji" | "english" | "handwriting" | "settings";

function App() {
  const [view, setView] = useState<View>("words");
  // localStorage renders instantly on mount; the on-disk data/vocabulary.json
  // file (below) is the durable source of truth once it's been fetched.
  const [words, setWords] = useState<VocabularyEntry[]>(() => loadVocabulary());
  const hydratedFromServerRef = useRef(false);
  const [typingQuizSettings, setTypingQuizSettings] = useState<TypingQuizSettings>(() =>
    loadTypingQuizSettings(),
  );

  const updateTypingQuizSettings = (next: TypingQuizSettings) => {
    setTypingQuizSettings(next);
    saveTypingQuizSettings(next);
  };

  useEffect(() => {
    let cancelled = false;
    fetchVocabularyFromServer().then((serverWords) => {
      if (cancelled) return;
      if (serverWords === null) return; // route unreachable — stay on localStorage only
      // Only now — once we know the route is actually reachable — start
      // persisting local edits to it; otherwise every future edit would
      // keep retrying a route we already know is down.
      hydratedFromServerRef.current = true;
      // Union local and server rather than letting either side blindly
      // replace the other — if the two ever disagree (e.g. this tab has
      // real unsynced words while the server file is stale or empty), a
      // naive overwrite in either direction would silently delete data.
      // The resulting state change alone triggers the [words] effect below,
      // which persists it — no need to also persist here.
      setWords((current) => mergeEntriesById(current, serverWords, (w) => w.romaji || w.english));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    saveVocabulary(words);
    if (hydratedFromServerRef.current) {
      void persistVocabularyToServer(words);
    }
  }, [words]);

  const kanjiQuizWords = useMemo(
    () => words.filter((w) => w.inKanjiQuiz && !w.skip),
    [words],
  );
  const typingQuizWords = useMemo(
    () => words.filter((w) => w.inTypingQuiz && !w.skip),
    [words],
  );

  return (
    <div className="app">
      <nav className="top-nav" aria-label="App section">
        <button
          className={`top-nav-btn${view === "words" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("words")}
        >
          Word List
        </button>
        <button
          className={`top-nav-btn${view === "kanji" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("kanji")}
        >
          Kanji Quiz
        </button>
        <button
          className={`top-nav-btn${view === "english" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("english")}
        >
          Typing Quiz
        </button>
        <button
          className={`top-nav-btn${view === "handwriting" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("handwriting")}
        >
          Handwriting Practice
        </button>
        <button
          className={`top-nav-btn${view === "settings" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("settings")}
        >
          Settings
        </button>
      </nav>

      {view === "words" && <VocabularyManager words={words} onChange={setWords} />}
      {view === "kanji" && <Quiz words={kanjiQuizWords} />}
      {view === "english" && (
        <EnglishQuiz words={typingQuizWords} settings={typingQuizSettings} />
      )}
      {view === "handwriting" && <HandwritingPractice />}
      {view === "settings" && (
        <Settings settings={typingQuizSettings} onChange={updateTypingQuizSettings} />
      )}
    </div>
  );
}

export default App;
