import type { Plugin } from "vite";
import { jsonFileStorePlugin } from "./jsonFileStore.ts";

/**
 * Dev-server-only middleware that persists the unified vocabulary list
 * (used by both the Kanji Quiz and the Typing Quiz) to data/vocabulary.json
 * on disk, so it survives dev-server restarts.
 */
export function vocabularyStorePlugin(): Plugin {
  return jsonFileStorePlugin("vocabulary-store", "/api/vocabulary", "data/vocabulary.json");
}
