import { useRef, useState } from "react";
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

type QuizFilter = "all" | "kanji" | "typing" | "both" | "disabled";

const QUIZ_FILTERS: { value: QuizFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "kanji", label: "Kanji Quiz" },
  { value: "typing", label: "Typing Quiz" },
  { value: "both", label: "All Quizzes" },
  { value: "disabled", label: "Disabled" },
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
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [quizFilter, setQuizFilter] = useState<QuizFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const romajiInputRef = useRef<HTMLInputElement | null>(null);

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
    setInKanjiQuiz(true);
    setInTypingQuiz(true);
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
    if (inKanjiQuiz && (!trimmedRomaji || !trimmedKanji)) {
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
      inKanjiQuiz,
      inTypingQuiz,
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
    setError(null);
    romajiInputRef.current?.focus();
  };

  const handleDelete = (id: string) => {
    onChange(words.filter((w) => w.id !== id));
    if (editingId === id) resetForm();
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
              checked={inKanjiQuiz}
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
              <label className="word-bulk-select-all">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAll}
                />
                Select all ({filteredWords.length})
              </label>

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
            <div className="word-item-main">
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
              </span>
            </div>
            <div className="word-item-actions">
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
