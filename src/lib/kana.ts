import { toKana } from "wanakana";

// Romaji → kana for the kana text boxes, so nobody has to switch keyboards:
// "neko" → ねこ, capitals give katakana ("NEKO" → ネコ), and kana typed with
// a Japanese keyboard passes through unchanged. Semicolons stay semicolons,
// because the boxes take semicolon-separated lists.
const KEEP_SEPARATOR = { ";": ";" };

/**
 * While typing: leaves a trailing "n" alone (it might be the start of な, に…),
 * like a Japanese keyboard. Type "nn" for ん before a vowel: "minnna" → みんな.
 */
export function toKanaWhileTyping(text: string): string {
  return toKana(text, { IMEMode: true, customKanaMapping: KEEP_SEPARATOR });
}

/** When done (leaving the box, submitting): a trailing "n" becomes ん too. */
export function toKanaFinal(text: string): string {
  return toKana(text, { customKanaMapping: KEEP_SEPARATOR });
}
