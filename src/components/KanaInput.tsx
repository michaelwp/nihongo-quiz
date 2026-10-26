import { useCallback, useLayoutEffect, useRef } from "react";
import type { InputHTMLAttributes, Ref } from "react";
import { toKanaFinal, toKanaWhileTyping } from "../lib/kana";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
};

/**
 * A text box for hiragana/katakana that turns romaji into kana as you type
 * (see lib/kana), keeping the cursor where you were typing — so it works
 * with an English keyboard as well as a Japanese one.
 */
function KanaInput({ value, onValueChange, onBlur, ref, ...rest }: Props) {
  const ownRef = useRef<HTMLInputElement | null>(null);
  // Where the cursor belongs after a conversion shortened the text before it.
  const caretRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ownRef.current;
    const caret = caretRef.current;
    caretRef.current = null;
    if (el && caret !== null && document.activeElement === el) el.setSelectionRange(caret, caret);
  }, [value]);

  // Stable (only changes with `ref`), so React doesn't detach and re-attach
  // the input on every keystroke.
  const setRefs = useCallback(
    (el: HTMLInputElement | null) => {
      ownRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as { current: HTMLInputElement | null }).current = el;
    },
    [ref],
  );

  return (
    <input
      {...rest}
      ref={setRefs}
      lang="ja"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        // A Japanese keyboard is mid-word: leave its text alone.
        if ((e.nativeEvent as InputEvent).isComposing) {
          onValueChange(raw);
          return;
        }
        // Convert only up to the cursor, so editing in the middle works.
        const caret = e.currentTarget.selectionStart ?? raw.length;
        const before = toKanaWhileTyping(raw.slice(0, caret));
        const next = before + raw.slice(caret);
        if (next !== raw) caretRef.current = before.length;
        onValueChange(next);
      }}
      onBlur={(e) => {
        const finished = toKanaFinal(value);
        if (finished !== value) onValueChange(finished);
        onBlur?.(e);
      }}
    />
  );
}

export default KanaInput;
