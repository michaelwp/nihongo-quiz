import { useEffect, useRef, useState } from "react";
import { WORDS_PER_PAGE_OPTIONS } from "../lib/userSettings";
import { toKanaFinal } from "../lib/kana";
import KanaInput from "./KanaInput";
import type { VocabularyEntry, WordPrefs } from "../lib/vocabulary";
import {
  createVocabularyId,
  englishKey,
  exportVocabularyFile,
  formatReadings,
  isPlayable,
  matchesSearch,
  parseReadingsInput,
  parseVocabularyFile,
  wordLabel,
} from "../lib/vocabulary";

interface Props {
  words: VocabularyEntry[];
  /** This user's own quiz choices — nothing here changes anyone else's quiz. */
  prefs: WordPrefs;
  onPrefsChange: (prefs: WordPrefs) => void;
  /** Admins also add, edit, delete, import and export the shared words. */
  isAdmin: boolean;
  onWordsChange: (words: VocabularyEntry[]) => void;
  /** Words per page — saved to the account like other settings. */
  pageSize: number;
  onPageSizeChange: (size: number) => void;
}

type Filter = "all" | "quiz" | "disabled" | "skipped";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "quiz", label: "In my quiz" },
  { value: "disabled", label: "Disabled" },
  { value: "skipped", label: "Skipped" },
];

const plural = (n: number) => `${n} word${n === 1 ? "" : "s"}`;

/**
 * The shared word list. Everyone chooses which words are in *their* quiz
 * (Quiz / Skip); admins also edit the words themselves. The list scrolls
 * inside its own box, so scrolling it never moves the page.
 */
function WordsPage({
  words,
  prefs,
  onPrefsChange,
  isAdmin,
  onWordsChange,
  pageSize,
  onPageSizeChange,
}: Props) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(1);
  /** What's typed in the page box — only applied on Enter / leaving the box. */
  const [pageInput, setPageInput] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  // Admin form — one row: English, readings, Add/Save.
  const [english, setEnglish] = useState("");
  const [kana, setKana] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const englishInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  // A just-added word to scroll to, once the list has re-rendered with it.
  const revealIdRef = useRef<string | null>(null);

  useEffect(() => {
    const id = revealIdRef.current;
    const list = listRef.current;
    const row = id ? list?.querySelector<HTMLElement>(`[data-word-id="${id}"]`) : null;
    if (!list || !row) return;
    revealIdRef.current = null;
    // Scroll only the list (not the page) so the new row is in view.
    list.scrollTo({ top: row.offsetTop - list.clientHeight / 2, behavior: "smooth" });
  }, [words]);

  const disabled = new Set(prefs.disabledWordIds);
  const skipped = new Set(prefs.skippedWordIds);
  const inQuiz = (w: VocabularyEntry) => isPlayable(w) && !disabled.has(w.id) && !skipped.has(w.id);
  const matchesFilter = (w: VocabularyEntry) => {
    switch (filter) {
      case "quiz":
        return inQuiz(w);
      case "disabled":
        return disabled.has(w.id);
      case "skipped":
        return skipped.has(w.id);
      default:
        return true;
    }
  };
  const filteredWords = words.filter((w) => matchesFilter(w) && matchesSearch(w, search));
  const quizCount = words.filter(inQuiz).length;
  const totalPages = Math.max(1, Math.ceil(filteredWords.length / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const pagedWords = filteredWords.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  /** New page size, staying on the page that holds the first word now shown. */
  const changePageSize = (size: number) => {
    const firstShown = (currentPage - 1) * pageSize;
    onPageSizeChange(size);
    setPage(Math.floor(firstShown / size) + 1);
    setPageInput(null);
    listRef.current?.scrollTo({ top: 0 });
  };

  const goToPage = (target: number) => {
    const next = Math.min(Math.max(Math.round(target) || 1, 1), totalPages);
    setPage(next);
    setPageInput(null);
    listRef.current?.scrollTo({ top: 0 });
  };

  // A selection made under another search/filter must not linger unseen.
  const resetView = () => {
    setPage(1);
    setPageInput(null);
    setSelectedIds(new Set());
    setMessage(null);
    listRef.current?.scrollTo({ top: 0 });
  };

  // ---- Personal choices (everyone) ----

  const updatePrefs = (ids: Iterable<string>, change: { disabled?: boolean; skipped?: boolean }) => {
    const nextDisabled = new Set(disabled);
    const nextSkipped = new Set(skipped);
    for (const id of ids) {
      if (change.disabled !== undefined) {
        if (change.disabled) nextDisabled.add(id);
        else nextDisabled.delete(id);
      }
      if (change.skipped !== undefined) {
        if (change.skipped) nextSkipped.add(id);
        else nextSkipped.delete(id);
      }
    }
    onPrefsChange({ disabledWordIds: [...nextDisabled], skippedWordIds: [...nextSkipped] });
  };

  // Only ids that still exist — a word deleted while selected doesn't count.
  const selected = words.filter((w) => selectedIds.has(w.id));
  const allFilteredSelected =
    filteredWords.length > 0 && filteredWords.every((w) => selectedIds.has(w.id));
  // Counted over the whole list (ids of deleted words left in the settings don't count).
  const skippedCount = words.filter((w) => skipped.has(w.id)).length;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allPageSelected = pagedWords.length > 0 && pagedWords.every((w) => selectedIds.has(w.id));

  /** Ticks every word in `list`, or unticks them all if they already are. */
  const toggleSelectMany = (list: VocabularyEntry[], allSelected: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      list.forEach((w) => (allSelected ? next.delete(w.id) : next.add(w.id)));
      return next;
    });
  };

  const bulkPrefs = (label: string, change: { disabled?: boolean; skipped?: boolean }) => {
    updatePrefs(
      selected.map((w) => w.id),
      change,
    );
    setMessage(`${label} ${plural(selected.length)}.`);
  };

  // ---- Shared words (admins) ----

  const resetForm = () => {
    setEnglish("");
    setKana("");
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const englishList = [...new Set(parseReadingsInput(english))];
    // A trailing romaji "n" still in the box becomes ん here.
    const kanaList = parseReadingsInput(toKanaFinal(kana));
    if (englishList.length === 0) {
      setFormError("Add an English word.");
      return;
    }
    if (kanaList.length === 0) {
      setFormError("Add at least one hiragana or katakana reading — it's the quiz answer.");
      return;
    }
    // Each English meaning can belong to only one word.
    const takenBy = new Map<string, VocabularyEntry>();
    for (const w of words) {
      if (w.id !== editingId) for (const m of w.english) takenBy.set(englishKey(m), w);
    }
    const clash = englishList.find((m) => takenBy.has(englishKey(m)));
    if (clash) {
      setFormError(`"${clash}" is already used by "${wordLabel(takenBy.get(englishKey(clash))!)}".`);
      return;
    }

    const fields = { english: englishList, kana: kanaList };
    // The word may have been deleted (e.g. by another admin) while it was
    // being edited. Keep what was typed and offer to add it back instead
    // of quietly saving nothing.
    if (editingId && !words.some((w) => w.id === editingId)) {
      setEditingId(null);
      setFormError("That word was deleted while you were editing it. Press Add word to add it back.");
      return;
    }
    if (editingId) {
      onWordsChange(words.map((w) => (w.id === editingId ? { ...w, ...fields } : w)));
    } else {
      const id = createVocabularyId();
      onWordsChange([...words, { id, ...fields }]);
      // Show the new word: clear anything that could hide it, go to the last
      // page (where it lands), then — after the re-render — scroll to it.
      setSearch("");
      setFilter("all");
      setSelectedIds(new Set());
      setPage(Math.ceil((words.length + 1) / pageSize));
      setPageInput(null);
      revealIdRef.current = id;
    }
    resetForm();
  };

  const startEdit = (word: VocabularyEntry) => {
    setEditingId(word.id);
    setEnglish(formatReadings(word.english));
    setKana(formatReadings(word.kana));
    setFormError(null);
    englishInputRef.current?.focus();
  };

  const deleteWords = (ids: Set<string>, description: string) => {
    if (!window.confirm(`Delete ${description} for everyone? This can't be undone.`)) return;
    onWordsChange(words.filter((w) => !ids.has(w.id)));
    if (editingId && ids.has(editingId)) resetForm();
    setSelectedIds((prev) => new Set([...prev].filter((id) => !ids.has(id))));
    setMessage(null);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    file
      .text()
      .then((text) => {
        const { words: imported, prefs: importedPrefs } = parseVocabularyFile(text, words);
        if (imported.length === 0) {
          setFormError("That file has no words with an English word — nothing was imported.");
          return;
        }
        // Importing replaces the whole shared list, so spell out what will
        // change before anything already saved is lost.
        const oldById = new Map(words.map((w) => [w.id, w]));
        const newIds = new Set(imported.map((w) => w.id));
        const added = imported.filter((w) => !oldById.has(w.id)).length;
        const changed = imported.filter((w) => {
          const old = oldById.get(w.id);
          return old && JSON.stringify([old.english, old.kana]) !== JSON.stringify([w.english, w.kana]);
        }).length;
        const removed = words.filter((w) => !newIds.has(w.id)).length;
        if (
          words.length > 0 &&
          !window.confirm(
            `Import ${plural(imported.length)} from this file?\n\n` +
              `• ${added} new\n• ${changed} changed\n• ${removed} not in the file — deleted for everyone\n\n` +
              `Your own quiz choices are set from the file (${importedPrefs.disabledWordIds.length} disabled, ${importedPrefs.skippedWordIds.length} skipped). Other users' choices stay as they are.`,
          )
        ) {
          return;
        }
        onWordsChange(imported);
        onPrefsChange(importedPrefs);
        resetForm();
        setSearch("");
        setFilter("all");
        resetView();
      })
      .catch((err: unknown) => {
        setFormError(err instanceof Error ? err.message : "Could not read that file.");
      });
  };

  return (
    <div className={`words-page${isAdmin ? " words-page-admin" : ""}`}>
      {isAdmin && (
        // Admin's add/edit form, side by side with the list (stacked on narrow screens).
        <aside className="words-editor">
          <form className="word-form" onSubmit={handleSubmit}>
            <label>
              English <span className="word-form-hint">(separate multiple with ;)</span>
              <input
                ref={englishInputRef}
                value={english}
                onChange={(e) => setEnglish(e.target.value)}
                placeholder="cat; kitty"
                lang="en"
                autoCapitalize="none"
              />
            </label>
            <label>
              Hiragana / Katakana <span className="word-form-hint">(separate multiple with ;)</span>
              <KanaInput value={kana} onValueChange={setKana} placeholder="ねこ; ネコ" />
            </label>
            <p className="word-form-hint">
              Type romaji for kana: neko → ねこ, NEKO → ネコ (nn for ん before a vowel, e.g.
              minnna → みんな). New words are in everyone's quiz. Each person can turn words off for themselves with
              the Quiz checkbox.
            </p>

            {formError && <p className="message message-error">{formError}</p>}

            <div className="word-form-actions">
              <button type="submit" className="btn btn-primary">
                {editingId ? "Save changes" : "Add word"}
              </button>
              {editingId && (
                <button type="button" className="btn btn-secondary" onClick={resetForm}>
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="word-file-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => exportVocabularyFile(words, prefs)}
              disabled={words.length === 0}
              title="Every word, with your own quiz choices as disabled/skipped"
            >
              Export JSON
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
              Import JSON
            </button>
            <input ref={fileInputRef} type="file" accept="application/json" hidden onChange={handleImport} />
          </div>
        </aside>
      )}

      <section className="words-main" aria-labelledby="words-heading">
        <header className="words-header">
          <h2 id="words-heading">Words</h2>
          <p className="word-form-hint">
            {quizCount} of {plural(words.length)} in your quiz — your choices don't change anyone
            else's.
          </p>
        </header>

        <div className="word-search">
          <input
            type="search"
            className="word-search-input"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetView();
            }}
            placeholder="Search English, hiragana or katakana…"
          />
        </div>

        <div className="word-quiz-filter" role="tablist" aria-label="Filter words">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={`word-quiz-filter-btn${filter === value ? " word-quiz-filter-btn-active" : ""}`}
              onClick={() => {
                setFilter(value);
                resetView();
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredWords.length > 0 && (
          <div className="word-bulk-bar">
            <div className="word-bulk-master-row">
              <label className="word-bulk-select-all">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={() => toggleSelectMany(filteredWords, allFilteredSelected)}
                />
                Select all ({filteredWords.length})
              </label>
              {totalPages > 1 && (
                <label className="word-bulk-select-all">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={() => toggleSelectMany(pagedWords, allPageSelected)}
                  />
                  Select this page ({pagedWords.length})
                </label>
              )}
              <span className="word-bulk-skip-all" aria-live="polite">
                {skippedCount} skipped
              </span>
            </div>
            {selected.length > 0 && (
              <div className="word-bulk-actions">
                <span className="word-bulk-count">{selected.length} selected</span>
                <button
                  type="button"
                  className="word-bulk-btn"
                  onClick={() => bulkPrefs("Added to your quiz:", { disabled: false, skipped: false })}
                >
                  + My quiz
                </button>
                <button type="button" className="word-bulk-btn" onClick={() => bulkPrefs("Disabled", { disabled: true })}>
                  Disable
                </button>
                <button type="button" className="word-bulk-btn" onClick={() => bulkPrefs("Skipped", { skipped: true })}>
                  Skip
                </button>
                <button type="button" className="word-bulk-btn" onClick={() => bulkPrefs("Un-skipped", { skipped: false })}>
                  Un-skip
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="word-bulk-btn word-bulk-btn-danger"
                    onClick={() => deleteWords(new Set(selectedIds), plural(selected.length))}
                  >
                    Delete
                  </button>
                )}
              </div>
            )}
            {message && <p className="word-bulk-message">{message}</p>}
          </div>
        )}

        <ul className="word-list words-scroll" ref={listRef} aria-label="Words">
          {words.length === 0 && <li className="word-list-empty">No words yet.</li>}
          {words.length > 0 && filteredWords.length === 0 && (
            <li className="word-list-empty">
              {search.trim() ? `No words match "${search.trim()}".` : "No words match this filter."}
            </li>
          )}
          {pagedWords.map((w) => {
            const playable = isPlayable(w);
            return (
              <li
                key={w.id}
                data-word-id={w.id}
                className={`word-item${w.id === editingId ? " word-item-editing" : ""}`}
              >
                <input
                  type="checkbox"
                  className="word-item-select"
                  checked={selectedIds.has(w.id)}
                  onChange={() => toggleSelect(w.id)}
                  aria-label={`Select ${wordLabel(w)}`}
                />
                <div className="word-item-body">
                  <span className="word-english">{wordLabel(w)}</span>
                  <span className="word-scripts">{w.kana.join(" · ") || "—"}</span>
                  <span className="word-quiz-tags">
                    {!playable && <span className="word-quiz-tag word-quiz-tag-disabled">No reading yet</span>}
                    {inQuiz(w) && <span className="word-quiz-tag word-quiz-tag-typing">In my quiz</span>}
                    {disabled.has(w.id) && <span className="word-quiz-tag word-quiz-tag-disabled">Disabled</span>}
                    {skipped.has(w.id) && <span className="word-quiz-tag word-quiz-tag-skip">Skipped</span>}
                  </span>
                </div>
                <div className="word-item-controls">
                  <div className="word-item-actions">
                    <label className="word-item-skip">
                      <input
                        type="checkbox"
                        checked={!disabled.has(w.id)}
                        disabled={!playable}
                        onChange={(e) => updatePrefs([w.id], { disabled: !e.target.checked })}
                      />
                      Quiz
                    </label>
                    <label className="word-item-skip">
                      <input
                        type="checkbox"
                        checked={skipped.has(w.id)}
                        disabled={!playable}
                        onChange={(e) => updatePrefs([w.id], { skipped: e.target.checked })}
                      />
                      Skip
                    </label>
                  </div>
                  {isAdmin && (
                    <div className="word-item-actions">
                      <button type="button" className="link-btn" onClick={() => startEdit(w)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="link-btn link-btn-danger"
                        onClick={() => deleteWords(new Set([w.id]), `"${wordLabel(w)}"`)}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="word-list-footer">
          {totalPages > 1 && (
            <nav className="word-pager" aria-label="Word list pages">
              <button
                type="button"
                className="word-pager-btn"
                onClick={() => goToPage(1)}
                disabled={currentPage <= 1}
                aria-label="First page"
                title="First page"
              >
                «
              </button>
              <button
                type="button"
                className="word-pager-btn"
                onClick={() => goToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                aria-label="Previous page"
                title="Previous page"
              >
                ‹
              </button>
              <label className="word-pager-jump">
                Page
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={totalPages}
                  value={pageInput ?? String(currentPage)}
                  onChange={(e) => setPageInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      goToPage(Number(pageInput ?? currentPage));
                    } else if (e.key === "Escape") {
                      setPageInput(null);
                    }
                  }}
                  onBlur={() => pageInput !== null && goToPage(Number(pageInput))}
                  aria-label={`Page number, 1 to ${totalPages}`}
                />
                of {totalPages}
              </label>
              <button
                type="button"
                className="word-pager-btn"
                onClick={() => goToPage(currentPage + 1)}
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                title="Next page"
              >
                ›
              </button>
              <button
                type="button"
                className="word-pager-btn"
                onClick={() => goToPage(totalPages)}
                disabled={currentPage >= totalPages}
                aria-label="Last page"
                title="Last page"
              >
                »
              </button>
            </nav>
          )}
          <label className="word-page-size">
            Show
            <select value={pageSize} onChange={(e) => changePageSize(Number(e.target.value))}>
              {WORDS_PER_PAGE_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            per page
          </label>
        </div>
      </section>
    </div>
  );
}

export default WordsPage;
