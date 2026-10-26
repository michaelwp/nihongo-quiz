import { useEffect, useMemo, useRef, useState } from "react";
import AdminPage from "./components/AdminPage";
import AuthScreen from "./components/AuthScreen";
import EnglishQuiz from "./components/EnglishQuiz";
import ForcePasswordChange from "./components/ForcePasswordChange";
import WordsPage from "./components/WordsPage";
import ResetPassword from "./components/ResetPassword";
import { RESET_PASSWORD_PATH } from "./lib/paths";
import Settings from "./components/Settings";
import type { SessionUser } from "./lib/authClient";
import { authClient, isAdmin } from "./lib/authClient";
import type { VocabularyEntry } from "./lib/vocabulary";
import { fetchWordList, quizWordsFor, saveWordList } from "./lib/vocabulary";
import type { QuizMode, TypingQuizSettings } from "./lib/typingQuizSettings";
import {
  DEFAULT_TYPING_QUIZ_SETTINGS,
  loadQuizMode,
  loadTypingQuizSettings,
} from "./lib/typingQuizSettings";
import { reportQuizFinished } from "./lib/audit";
import type { Theme, ThemePreference } from "./lib/theme";
import {
  applyThemePreference,
  loadThemePreference,
  saveThemePreference,
  subscribeToSystemTheme,
  systemTheme,
} from "./lib/theme";
import type { UserSettings } from "./lib/userSettings";
import {
  DEFAULT_WORDS_PER_PAGE,
  fetchUserSettings,
  flushPendingSettings,
  saveUserSettings,
  setSettingsOwner,
} from "./lib/userSettings";
import { UNAUTHORIZED_EVENT } from "./lib/sessionEvents";
import "./App.css";

type View = "quiz" | "words" | "settings" | "admin";

/**
 * Theme lives above the sign-in gate so the sign-in screen has it too. While
 * signed out it's this device's choice (localStorage); once signed in, the
 * account's saved choice takes over.
 */
function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => loadThemePreference());
  // Tracked so the toggle knows which way to flip while following the OS.
  const [osTheme, setOsTheme] = useState<Theme>(() => systemTheme());
  const theme: Theme = preference === "system" ? osTheme : preference;

  useEffect(() => subscribeToSystemTheme(setOsTheme), []);

  const update = (next: ThemePreference) => {
    setPreference(next);
    // Also kept locally so index.html can apply it before the next page load.
    saveThemePreference(next);
    applyThemePreference(next);
  };

  return { preference, theme, update };
}

function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button className="top-nav-btn top-nav-icon-btn" onClick={onToggle} aria-label={label} title={label}>
      {theme === "dark" ? "☀" : "☾"}
    </button>
  );
}

function App() {
  const { data: session, isPending, refetch } = authClient.useSession();
  const themeState = useTheme();
  // Only the very first session check shows the loading screen. Later
  // re-checks (e.g. right after sign-up) must not unmount the sign-in
  // screen, or it would lose its "check your email" step.
  const [checkedOnce, setCheckedOnce] = useState(false);
  if (!isPending && !checkedOnce) setCheckedOnce(true);

  // The server ended this session (revoked, disabled, expired): re-check it
  // so the app drops to the signed-out view instead of failing quietly.
  useEffect(() => {
    const onUnauthorized = () => void refetch();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [refetch]);

  // Sessions last a fixed day. When this one runs out, re-check it so the
  // app drops to the signed-out view on its own, not on the next click.
  const expiresAt = session?.session.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const msLeft = new Date(expiresAt).getTime() - Date.now();
    // setTimeout can't wait longer than ~24.8 days; a session never does.
    const timer = window.setTimeout(() => void refetch(), Math.max(0, msLeft) + 1000);
    return () => window.clearTimeout(timer);
  }, [expiresAt, refetch]);

  // Where the emailed reset link lands — works signed in or out.
  if (window.location.pathname === RESET_PASSWORD_PATH) {
    return (
      <div className="app">
        <nav className="top-nav top-nav-end" aria-label="Display">
          <ThemeToggle
            theme={themeState.theme}
            onToggle={() => themeState.update(themeState.theme === "dark" ? "light" : "dark")}
          />
        </nav>
        <ResetPassword />
      </div>
    );
  }

  if (!checkedOnce) {
    return (
      <div className="app">
        <p className="message">Loading…</p>
      </div>
    );
  }

  if (!session) {
    return <GuestApp themeState={themeState} onSignedIn={() => void refetch()} />;
  }

  if (session.user.mustChangePassword) {
    return (
      <div className="app">
        <nav className="top-nav top-nav-end" aria-label="Account">
          <button className="top-nav-btn top-nav-icon-btn" onClick={() => void authClient.signOut()}>
            Sign out
          </button>
        </nav>
        <ForcePasswordChange user={session.user} onChanged={() => void refetch()} />
      </div>
    );
  }

  // Keyed by user so switching accounts starts from a clean slate.
  return <SignedInApp key={session.user.id} user={session.user} themeState={themeState} />;
}

interface GuestAppProps {
  themeState: ReturnType<typeof useTheme>;
  onSignedIn: () => void;
}

/**
 * Signed out: the quiz is playable with the default timers, but settings
 * and the word list need an account. The answer mode can still be switched
 * for this visit; it just isn't saved anywhere.
 */
function GuestApp({ themeState, onSignedIn }: GuestAppProps) {
  const [view, setView] = useState<"quiz" | "signin">("quiz");
  const [words, setWords] = useState<VocabularyEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<QuizMode>(() => loadQuizMode());

  useEffect(() => {
    let cancelled = false;
    fetchWordList()
      // Guests are quizzed on every word (that has a reading to answer with).
      .then((list) => !cancelled && setWords(quizWordsFor(list.words, null)))
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="app">
      <nav className="top-nav" aria-label="App section">
        <button
          className={`top-nav-btn${view === "quiz" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("quiz")}
        >
          Quiz
        </button>
        <button
          className={`top-nav-btn${view === "signin" ? " top-nav-btn-active" : ""}`}
          onClick={() => setView("signin")}
        >
          Sign in
        </button>
        <ThemeToggle
          theme={themeState.theme}
          onToggle={() => themeState.update(themeState.theme === "dark" ? "light" : "dark")}
        />
      </nav>

      {view === "signin" ? (
        <AuthScreen onSignedIn={onSignedIn} />
      ) : loadError ? (
        <p className="message message-error" role="alert">
          {loadError}
        </p>
      ) : !words ? (
        <p className="message">Loading…</p>
      ) : (
        <>
          <p className="message guest-banner">
            Playing as a guest.{" "}
            <button type="button" className="link-btn" onClick={() => setView("signin")}>
              Sign in
            </button>{" "}
            to change settings.
          </p>
          <EnglishQuiz
            words={words}
            hasAnyWords={words.length > 0}
            settings={DEFAULT_TYPING_QUIZ_SETTINGS}
            mode={mode}
            onModeChange={setMode}
            onFinished={reportQuizFinished}
          />
        </>
      )}
    </div>
  );
}

interface SignedInAppProps {
  user: SessionUser;
  themeState: ReturnType<typeof useTheme>;
}

function SignedInApp({ user, themeState }: SignedInAppProps) {
  const admin = isAdmin(user);
  const [view, setView] = useState<View>("quiz");
  const [words, setWords] = useState<VocabularyEntry[]>([]);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The word list version our latest save was built on, and a one-at-a-time
  // save queue (newest list wins) so saves can't overtake each other.
  const versionRef = useRef(0);
  const pendingWordsRef = useRef<VocabularyEntry[] | null>(null);
  const savingWordsRef = useRef(false);

  const applyTheme = themeState.update;

  // Settings saves belong to this account only; signing out drops any queued.
  useEffect(() => {
    setSettingsOwner(user.id);
    return () => setSettingsOwner(null);
  }, [user.id]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchWordList(), fetchUserSettings()])
      .then(([wordList, saved]) => {
        if (cancelled) return;
        versionRef.current = wordList.version;
        setWords(wordList.words);
        // First sign-in on this account: start from whatever this device
        // was using, and save it so other devices get the same.
        // Every word starts in a new account's quiz.
        const initial: UserSettings = saved ?? {
          quiz: loadTypingQuizSettings(),
          quizMode: loadQuizMode(),
          theme: loadThemePreference(),
          disabledWordIds: [],
          skippedWordIds: [],
          wordsPerPage: DEFAULT_WORDS_PER_PAGE,
        };
        if (!saved) saveUserSettings(initial);
        setSettings(initial);
        applyTheme(initial.theme);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
    // Runs once per signed-in user (the component is keyed by user id).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateSettings = (patch: Partial<UserSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    saveUserSettings(next);
    if (patch.theme) applyTheme(patch.theme);
  };

  const flushWordSaves = async () => {
    savingWordsRef.current = true;
    let retryMs = 2000;
    while (pendingWordsRef.current) {
      const next = pendingWordsRef.current;
      pendingWordsRef.current = null;
      const result = await saveWordList(next, versionRef.current);
      if (result.status === "saved") {
        versionRef.current = result.version;
      } else if (result.status === "conflict") {
        // Another admin saved first. Show their list rather than overwrite
        // it; any edits queued on top of ours are dropped with it.
        pendingWordsRef.current = null;
        versionRef.current = result.latest.version;
        setWords(result.latest.words);
        setNotice(
          "Another admin changed the word list at the same time, so your last change wasn't saved. You're now seeing their latest version — please redo it.",
        );
      } else if (result.retryable) {
        // Offline or rate-limited: keep the change and try again (a newer
        // edit made meanwhile replaces it), instead of losing it.
        setNotice(`Couldn't save the word list yet (${result.message}) — retrying…`);
        if (!pendingWordsRef.current) pendingWordsRef.current = next;
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        retryMs = Math.min(retryMs * 2, 30000);
        continue;
      } else {
        setNotice(`Couldn't save the word list: ${result.message}`);
      }
      retryMs = 2000;
      setNotice((current) => (current?.startsWith("Couldn't save the word list yet") ? null : current));
    }
    savingWordsRef.current = false;
  };

  const handleWordsChange = (next: VocabularyEntry[]) => {
    setWords(next);
    setNotice(null);
    pendingWordsRef.current = next;
    if (!savingWordsRef.current) void flushWordSaves();
  };

  // Pick up changes other admins made, each time the quiz is opened.
  useEffect(() => {
    if (view !== "quiz" || savingWordsRef.current) return;
    let cancelled = false;
    fetchWordList()
      .then((wordList) => {
        if (cancelled || savingWordsRef.current) return;
        versionRef.current = wordList.version;
        setWords(wordList.words);
      })
      .catch(() => {
        // Keep what's on screen; the next visit will try again.
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  const quizWords = useMemo(() => quizWordsFor(words, settings), [words, settings]);

  const signOut = async () => {
    // Save a last change that's still waiting, while we're still signed in.
    await flushPendingSettings();
    await authClient.signOut();
    // The session hook re-renders the app as signed out.
  };

  const navButton = (value: View, label: string) => (
    <button
      className={`top-nav-btn${view === value ? " top-nav-btn-active" : ""}`}
      onClick={() => setView(value)}
    >
      {label}
    </button>
  );

  return (
    <div className={`app${view === "words" && admin ? " app-wide" : ""}`}>
      <nav className="top-nav" aria-label="App section">
        {navButton("quiz", "Quiz")}
        {navButton("words", "Words")}
        {navButton("settings", "Settings")}
        {admin && navButton("admin", "Admin")}
        <ThemeToggle
          theme={themeState.theme}
          onToggle={() => updateSettings({ theme: themeState.theme === "dark" ? "light" : "dark" })}
        />
        <button
          className="top-nav-btn top-nav-icon-btn"
          onClick={() => void signOut()}
          title={`Sign out (${user.email})`}
        >
          Sign out
        </button>
      </nav>

      {notice && (
        <p className="message message-error app-notice" role="alert">
          {notice}
        </p>
      )}

      {loadError ? (
        <p className="message message-error" role="alert">
          {loadError}
        </p>
      ) : !settings ? (
        <p className="message">Loading…</p>
      ) : (
        <>
          {view === "quiz" && (
            <EnglishQuiz
              words={quizWords}
              hasAnyWords={words.length > 0}
              settings={settings.quiz}
              mode={settings.quizMode}
              onModeChange={(quizMode: QuizMode) => updateSettings({ quizMode })}
              onFinished={reportQuizFinished}
            />
          )}
          {view === "words" && (
            <WordsPage
              words={words}
              prefs={settings}
              onPrefsChange={(prefs) => updateSettings(prefs)}
              isAdmin={admin}
              onWordsChange={handleWordsChange}
              pageSize={settings.wordsPerPage}
              onPageSizeChange={(wordsPerPage) => updateSettings({ wordsPerPage })}
            />
          )}
          {view === "settings" && (
            <Settings
              settings={settings.quiz}
              onChange={(quiz: TypingQuizSettings) => updateSettings({ quiz })}
              themePreference={settings.theme}
              onThemePreferenceChange={(theme) => updateSettings({ theme })}
              user={user}
            />
          )}
          {view === "admin" && admin && (
            <AdminPage user={user} />
          )}
        </>
      )}
    </div>
  );
}

export default App;
