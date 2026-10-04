import { useEffect, useRef, useState } from "react";
import type { VocabularyEntry } from "../lib/vocabulary";
import {
  createVocabularyId,
  exportVocabularyFile,
  formatReadings,
  parseReadingsInput,
  parseVocabularyFile,
} from "../lib/vocabulary";

interface Props {
  words: VocabularyEntry[];
  onChange: (words: VocabularyEntry[]) => void;
}

const PAGE_SIZE = 8;

type QuizFilter = "all" | "kanji" | "typing" | "both" | "disabled" | "skipped";

const QUIZ_FILTERS: { value: QuizFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "kanji", label: "Kanji Quiz" },
  { value: "typing", label: "Typing Quiz" },
  { value: "both", label: "All Quizzes" },
  { value: "disabled", label: "Disabled" },
  { value: "skipped", label: "Skipped" },
];

function matchesQuizFilter(word: VocabularyEntry, filter: QuizFilter): boolean {
  switch (filter) {
    case "kanji":
      return word.inKanjiQuiz;
    case "typing":
      return word.inTypingQuiz;
    case "both":
      return word.inKanjiQuiz && word.inTypingQuiz;
    case "disabled":
      return !word.inKanjiQuiz && !word.inTypingQuiz;
    case "skipped":
      return word.skip;
    default:
      return true;
  }
}

// Same completeness rules the single-word form enforces — a bulk action can
// only turn a quiz flag ON for a word that already has that quiz's required
// fields, so it can never create an unplayable entry (e.g. tagged for the
// Typing Quiz with no reading at all).
function canJoinKanjiQuiz(word: VocabularyEntry): boolean {
  return Boolean(word.romaji) && Boolean(word.kanji);
}

function canJoinTypingQuiz(word: VocabularyEntry): boolean {
  return Boolean(word.english) && (word.hiragana.length > 0 || word.katakana.length > 0);
}

function VocabularyManager({ words, onChange }: Props) {
  const [romaji, setRomaji] = useState("");
  const [english, setEnglish] = useState("");
  const [kanji, setKanji] = useState("");
  const [hiragana, setHiragana] = useState("");
  const [katakana, setKatakana] = useState("");
  const [inKanjiQuiz, setInKanjiQuiz] = useState(true);
  const [inTypingQuiz, setInTypingQuiz] = useState(true);
  const [skip, setSkip] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [quizFilter, setQuizFilter] = useState<QuizFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  // Tracked by id rather than a copy of the word, so the preview reflects
  // edits and closes itself if the word is deleted.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewDialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const romajiInputRef = useRef<HTMLInputElement | null>(null);

  // While adding a brand-new word (not editing an existing one), the Kanji
  // Quiz checkbox tracks whether BOTH romaji and kanji are filled in rather
  // than being an independent choice — it can't be turned on for a word
  // that doesn't yet qualify. Editing an existing word leaves it fully manual,
  // since a word can legitimately keep its romaji/kanji while deliberately
  // sitting out of the Kanji Quiz (e.g. a disabled word). Derived during
  // render rather than synced via an effect, since it's just a function of
  // state that's already there.
  const canAutoJoinKanjiQuiz = Boolean(romaji.trim() && kanji.trim());
  const kanjiQuizChecked = editingId === null ? canAutoJoinKanjiQuiz : inKanjiQuiz;

  const previewWord = previewId ? (words.find((w) => w.id === previewId) ?? null) : null;

  useEffect(() => {
    const dialog = previewDialogRef.current;
    if (!dialog) return;
    if (previewWord && !dialog.open) dialog.showModal();
    else if (!previewWord && dialog.open) dialog.close();
  }, [previewWord]);

  const normalizedSearch = search.trim().toLowerCase();
  const filteredWords = words.filter((w) => {
    if (!matchesQuizFilter(w, quizFilter)) return false;
    if (!normalizedSearch) return true;
    return [w.romaji, w.english, w.kanji, ...w.hiragana, ...w.katakana].some((field) =>
      field.toLowerCase().includes(normalizedSearch),
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredWords.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const pagedWords = filteredWords.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
    // A selection made under a different search would otherwise stay
    // selected-but-invisible, silently inflating the count a bulk action
    // (including Delete) applies to.
    setSelectedIds(new Set());
    setBulkMessage(null);
  };

  const handleQuizFilterChange = (value: QuizFilter) => {
    setQuizFilter(value);
    setPage(1);
    // Same reasoning as handleSearchChange above.
    setSelectedIds(new Set());
    setBulkMessage(null);
  };

  const selectedCount = selectedIds.size;
  const allFilteredSelected =
    filteredWords.length > 0 && filteredWords.every((w) => selectedIds.has(w.id));
  const allFilteredSkipped =
    filteredWords.length > 0 && filteredWords.every((w) => w.skip);
  const allPageSkipped = pagedWords.length > 0 && pagedWords.every((w) => w.skip);

  const toggleSkipAll = () => {
    const nextSkip = !allFilteredSkipped;
    const verb = nextSkip ? "Skip" : "Un-skip";
    if (
      !window.confirm(
        `${verb} all ${filteredWords.length} word${filteredWords.length === 1 ? "" : "s"} shown?`,
      )
    ) {
      return;
    }
    const filteredIds = new Set(filteredWords.map((w) => w.id));
    onChange(words.map((w) => (filteredIds.has(w.id) ? { ...w, skip: nextSkip } : w)));
  };

  const toggleSkipPage = () => {
    const nextSkip = !allPageSkipped;
    const verb = nextSkip ? "Skip" : "Un-skip";
    if (
      !window.confirm(
        `${verb} all ${pagedWords.length} word${pagedWords.length === 1 ? "" : "s"} on this page?`,
      )
    ) {
      return;
    }
    const pageIds = new Set(pagedWords.map((w) => w.id));
    onChange(words.map((w) => (pageIds.has(w.id) ? { ...w, skip: nextSkip } : w)));
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredWords.forEach((w) => next.delete(w.id));
      } else {
        filteredWords.forEach((w) => next.add(w.id));
      }
      return next;
    });
  };

  const applyToSelected = (
    updater: (word: VocabularyEntry) => VocabularyEntry,
  ) => {
    onChange(words.map((w) => (selectedIds.has(w.id) ? updater(w) : w)));
  };

  const handleBulkAddKanji = () => {
    if (!window.confirm(`Add ${selectedCount} word${selectedCount === 1 ? "" : "s"} to the Kanji Quiz?`)) {
      return;
    }
    const selected = words.filter((w) => selectedIds.has(w.id));
    const eligible = selected.filter(canJoinKanjiQuiz).length;
    const skipped = selected.length - eligible;
    applyToSelected((w) => (canJoinKanjiQuiz(w) ? { ...w, inKanjiQuiz: true } : w));
    setBulkMessage(
      skipped > 0
        ? `Added ${eligible} to Kanji Quiz. Skipped ${skipped} missing romaji/kanji.`
        : `Added ${eligible} to Kanji Quiz.`,
    );
  };

  const handleBulkAddTyping = () => {
    if (!window.confirm(`Add ${selectedCount} word${selectedCount === 1 ? "" : "s"} to the Typing Quiz?`)) {
      return;
    }
    const selected = words.filter((w) => selectedIds.has(w.id));
    const eligible = selected.filter(canJoinTypingQuiz).length;
    const skipped = selected.length - eligible;
    applyToSelected((w) => (canJoinTypingQuiz(w) ? { ...w, inTypingQuiz: true } : w));
    setBulkMessage(
      skipped > 0
        ? `Added ${eligible} to Typing Quiz. Skipped ${skipped} missing English/reading.`
        : `Added ${eligible} to Typing Quiz.`,
    );
  };

  const handleBulkDisable = () => {
    if (
      !window.confirm(
        `Disable ${selectedCount} word${selectedCount === 1 ? "" : "s"} from both quizzes?`,
      )
    ) {
      return;
    }
    applyToSelected((w) => ({ ...w, inKanjiQuiz: false, inTypingQuiz: false }));
    setBulkMessage(`Disabled ${selectedCount} word${selectedCount === 1 ? "" : "s"} from both quizzes.`);
  };

  const handleBulkDelete = () => {
    if (
      !window.confirm(
        `Delete ${selectedCount} word${selectedCount === 1 ? "" : "s"}? This can't be undone.`,
      )
    ) {
      return;
    }
    onChange(words.filter((w) => !selectedIds.has(w.id)));
    if (editingId && selectedIds.has(editingId)) resetForm();
    setSelectedIds(new Set());
    setBulkMessage(null);
  };

  const resetForm = () => {
    setRomaji("");
    setEnglish("");
    setKanji("");
    setHiragana("");
    setKatakana("");
    // Kanji Quiz is left for the sync effect above to set once romaji/kanji
    // are empty (i.e. false) — no need to set it here too.
    setInTypingQuiz(true);
    setSkip(false);
    setEditingId(null);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedRomaji = romaji.trim();
    const trimmedEnglish = english.trim();
    const trimmedKanji = kanji.trim();
    const hiraganaList = parseReadingsInput(hiragana);
    const katakanaList = parseReadingsInput(katakana);

    if (!trimmedRomaji && !trimmedEnglish) {
      setError("Add at least a romaji or an English word.");
      return;
    }
    if (kanjiQuizChecked && (!trimmedRomaji || !trimmedKanji)) {
      setError("Kanji Quiz words need both a romaji and a kanji.");
      return;
    }
    if (inTypingQuiz && (!trimmedEnglish || (hiraganaList.length === 0 && katakanaList.length === 0))) {
      setError("Typing Quiz words need an English word and at least one hiragana or katakana reading.");
      return;
    }
    const isDuplicate = words.some(
      (w) =>
        w.id !== editingId &&
        ((trimmedRomaji && w.romaji.toLowerCase() === trimmedRomaji.toLowerCase()) ||
          (trimmedEnglish && w.english.toLowerCase() === trimmedEnglish.toLowerCase())),
    );
    if (isDuplicate) {
      setError(`"${trimmedRomaji || trimmedEnglish}" is already in your list.`);
      return;
    }

    const fields = {
      romaji: trimmedRomaji,
      english: trimmedEnglish,
      kanji: trimmedKanji,
      hiragana: hiraganaList,
      katakana: katakanaList,
      inKanjiQuiz: kanjiQuizChecked,
      inTypingQuiz,
      skip,
    };

    if (editingId) {
      onChange(words.map((w) => (w.id === editingId ? { ...w, ...fields } : w)));
    } else {
      onChange([...words, { id: createVocabularyId(), ...fields }]);
      // Clear any active search/quiz filter and jump to the page that will
      // contain the newly added word — otherwise a stale filter could hide
      // it or make the page-jump math (based on the full list) land wrong.
      setSearch("");
      setQuizFilter("all");
      setPage(Math.ceil((words.length + 1) / PAGE_SIZE));
    }
    resetForm();
  };

  const handleEdit = (word: VocabularyEntry) => {
    setEditingId(word.id);
    setRomaji(word.romaji);
    setEnglish(word.english);
    setKanji(word.kanji);
    setHiragana(formatReadings(word.hiragana));
    setKatakana(formatReadings(word.katakana));
    setInKanjiQuiz(word.inKanjiQuiz);
    setInTypingQuiz(word.inTypingQuiz);
    setSkip(word.skip);
    setError(null);
    romajiInputRef.current?.focus();
  };

  const handleDelete = (id: string) => {
    onChange(words.filter((w) => w.id !== id));
    if (editingId === id) resetForm();
  };

  const handleToggleSkip = (id: string, nextSkip: boolean) => {
    onChange(words.map((w) => (w.id === id ? { ...w, skip: nextSkip } : w)));
    if (editingId === id) setSkip(nextSkip);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file
      .text()
      .then((text) => {
        const imported = parseVocabularyFile(text);
        onChange(imported);
        setPage(1);
        setSearch("");
        setQuizFilter("all");
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not read that file.");
      });
    e.target.value = "";
  };

  return (
    <div className="word-manager">
      <form className="word-form" onSubmit={handleSubmit}>
        <label>
          Romaji <span className="word-form-hint">(for Kanji Quiz)</span>
          <input
            ref={romajiInputRef}
            value={romaji}
            onChange={(e) => setRomaji(e.target.value)}
            placeholder="neko"
          />
        </label>
        <label>
          English <span className="word-form-hint">(for Typing Quiz)</span>
          <input
            value={english}
            onChange={(e) => setEnglish(e.target.value)}
            placeholder="cat"
          />
        </label>
        <label>
          Kanji
          <input value={kanji} onChange={(e) => setKanji(e.target.value)} placeholder="猫" />
        </label>
        <div className="word-form-grid">
          <label>
            Hiragana <span className="word-form-hint">(comma-separate multiple)</span>
            <input
              value={hiragana}
              onChange={(e) => setHiragana(e.target.value)}
              placeholder="ねこ, にゃんこ"
            />
          </label>
          <label>
            Katakana <span className="word-form-hint">(comma-separate multiple)</span>
            <input
              value={katakana}
              onChange={(e) => setKatakana(e.target.value)}
              placeholder="ネコ"
            />
          </label>
        </div>

        <div className="word-form-checkboxes">
          <label className="word-form-checkbox">
            <input
              type="checkbox"
              checked={kanjiQuizChecked}
              disabled={editingId === null && !canAutoJoinKanjiQuiz}
              onChange={(e) => setInKanjiQuiz(e.target.checked)}
            />
            Kanji Quiz
          </label>
          <label className="word-form-checkbox">
            <input
              type="checkbox"
              checked={inTypingQuiz}
              onChange={(e) => setInTypingQuiz(e.target.checked)}
            />
            Typing Quiz
          </label>
          <label className="word-form-checkbox">
            <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
            Skip <span className="word-form-hint">(hide from quizzes, keep membership)</span>
          </label>
        </div>

        {error && <p className="message message-error">{error}</p>}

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
          onClick={() => exportVocabularyFile(words)}
          disabled={words.length === 0}
        >
          Export JSON
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => fileInputRef.current?.click()}
        >
          Import JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          hidden
          onChange={handleImport}
        />
      </div>

      {words.length > 0 && (
        <>
          <div className="word-search">
            <input
              type="search"
              className="word-search-input"
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search romaji, English, kanji, or kana…"
            />
            {search && (
              <button
                type="button"
                className="link-btn word-search-clear"
                onClick={() => handleSearchChange("")}
              >
                Clear
              </button>
            )}
          </div>

          <div className="word-quiz-filter" role="tablist" aria-label="Filter by quiz">
            {QUIZ_FILTERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={quizFilter === value}
                className={`word-quiz-filter-btn${quizFilter === value ? " word-quiz-filter-btn-active" : ""}`}
                onClick={() => handleQuizFilterChange(value)}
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
                    onChange={toggleSelectAll}
                  />
                  Select all ({filteredWords.length})
                </label>
                <label className="word-bulk-select-all word-bulk-skip-all">
                  <input type="checkbox" checked={allFilteredSkipped} onChange={toggleSkipAll} />
                  Skip all
                </label>
                {totalPages > 1 && (
                  <label className="word-bulk-select-all word-bulk-skip-all">
                    <input type="checkbox" checked={allPageSkipped} onChange={toggleSkipPage} />
                    Skip this page ({pagedWords.length})
                  </label>
                )}
              </div>

              {selectedCount > 0 && (
                <div className="word-bulk-actions">
                  <span className="word-bulk-count">{selectedCount} selected</span>
                  <button type="button" className="word-bulk-btn" onClick={handleBulkAddKanji}>
                    + Kanji Quiz
                  </button>
                  <button type="button" className="word-bulk-btn" onClick={handleBulkAddTyping}>
                    + Typing Quiz
                  </button>
                  <button type="button" className="word-bulk-btn" onClick={handleBulkDisable}>
                    Disable
                  </button>
                  <button
                    type="button"
                    className="word-bulk-btn word-bulk-btn-danger"
                    onClick={handleBulkDelete}
                  >
                    Delete
                  </button>
                </div>
              )}

              {bulkMessage && <p className="word-bulk-message">{bulkMessage}</p>}
            </div>
          )}
        </>
      )}

      <ul className="word-list">
        {words.length === 0 && (
          <li className="word-list-empty">No words yet. Add your first one above.</li>
        )}
        {words.length > 0 && filteredWords.length === 0 && (
          <li className="word-list-empty">
            {search.trim()
              ? `No words match "${search.trim()}".`
              : "No words match this filter."}
          </li>
        )}
        {pagedWords.map((w) => (
          <li key={w.id} className="word-item">
            <input
              type="checkbox"
              className="word-item-select"
              checked={selectedIds.has(w.id)}
              onChange={() => toggleSelect(w.id)}
              aria-label={`Select ${w.romaji || w.english}`}
            />
            <button
              type="button"
              className="word-item-main"
              onClick={() => setPreviewId(w.id)}
              aria-label={`Preview ${w.romaji || w.english}`}
            >
              <span className="word-romaji">
                {[w.romaji, w.english].filter(Boolean).join(" · ") || "—"}
              </span>
              <span className="word-scripts">
                {[w.kanji, ...w.hiragana, ...w.katakana].filter(Boolean).join(" · ") || "—"}
              </span>
              <span className="word-quiz-tags">
                {w.inKanjiQuiz && (
                  <span className="word-quiz-tag word-quiz-tag-kanji">Kanji Quiz</span>
                )}
                {w.inTypingQuiz && (
                  <span className="word-quiz-tag word-quiz-tag-typing">Typing Quiz</span>
                )}
                {!w.inKanjiQuiz && !w.inTypingQuiz && (
                  <span className="word-quiz-tag word-quiz-tag-disabled">Disabled</span>
                )}
                {w.skip && <span className="word-quiz-tag word-quiz-tag-skip">Skipped</span>}
              </span>
            </button>
            <div className="word-item-actions">
              <label className="word-item-skip">
                <input
                  type="checkbox"
                  checked={w.skip}
                  onChange={(e) => handleToggleSkip(w.id, e.target.checked)}
                />
                Skip
              </label>
              <button type="button" className="link-btn" onClick={() => handleEdit(w)}>
                Edit
              </button>
              <button
                type="button"
                className="link-btn link-btn-danger"
                onClick={() => handleDelete(w.id)}
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>

      <dialog
        ref={previewDialogRef}
        className="word-preview"
        onClose={() => setPreviewId(null)}
        // The dialog itself has no padding, so a click whose target is the
        // dialog element can only have landed on the backdrop.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        {previewWord && (
          <div className="word-preview-body">
            {previewWord.kanji && <div className="word-preview-kanji">{previewWord.kanji}</div>}
            <dl className="word-preview-fields">
              {(
                [
                  ["English", [previewWord.english]],
                  ["Romaji", [previewWord.romaji]],
                  ["Kanji", [previewWord.kanji]],
                  ["Hiragana", previewWord.hiragana],
                  ["Katakana", previewWord.katakana],
                ] as const
              ).map(([label, values]) => {
                const present = values.filter(Boolean);
                return (
                  <div key={label} className="word-preview-field">
                    <dt>{label}</dt>
                    <dd>
                      {present.length > 0 ? (
                        present.map((v) => (
                          <span key={v} className="word-preview-value">
                            {v}
                          </span>
                        ))
                      ) : (
                        <span className="word-preview-empty">—</span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <span className="word-quiz-tags">
              {previewWord.inKanjiQuiz && (
                <span className="word-quiz-tag word-quiz-tag-kanji">Kanji Quiz</span>
              )}
              {previewWord.inTypingQuiz && (
                <span className="word-quiz-tag word-quiz-tag-typing">Typing Quiz</span>
              )}
              {!previewWord.inKanjiQuiz && !previewWord.inTypingQuiz && (
                <span className="word-quiz-tag word-quiz-tag-disabled">Disabled</span>
              )}
              {previewWord.skip && (
                <span className="word-quiz-tag word-quiz-tag-skip">Skipped</span>
              )}
            </span>
            <form method="dialog">
              <button className="btn btn-primary word-preview-close" autoFocus>
                Close
              </button>
            </form>
          </div>
        )}
      </dialog>

      {totalPages > 1 && (
        <div className="word-pagination">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={currentPage <= 1}
          >
            Previous
          </button>
          <span className="word-pagination-label">
            Page {currentPage} of {totalPages}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

export default VocabularyManager;
