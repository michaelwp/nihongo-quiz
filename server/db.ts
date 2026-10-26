import { MongoClient } from "mongodb";
import type { VocabularyEntry, WordPrefs } from "../src/lib/vocabulary.ts";
import type { UserSettings } from "../src/lib/userSettings.ts";
import { env } from "./env.ts";

export const mongo = new MongoClient(env.mongoUri);
/** The database named in MONGODB_URI. */
export const db = mongo.db();

/** The single shared word list. `version` is bumped on every save. */
export interface WordListDoc {
  _id: "shared";
  words: VocabularyEntry[];
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
}

/** One document per account, keyed by the Better Auth user id. */
export interface UserSettingsDoc {
  _id: string;
  settings: UserSettings;
  updatedAt: Date;
}

/**
 * The quiz choices from before they were personal (shared per-word flags),
 * waiting to become the admin's own settings. Deleted once handed over.
 */
export interface LegacyWordPrefsDoc extends WordPrefs {
  _id: "admin";
  savedAt: Date;
}

export const wordLists = db.collection<WordListDoc>("word_lists");
export const legacyWordPrefs = db.collection<LegacyWordPrefsDoc>("legacy_word_prefs");
export const userSettings = db.collection<UserSettingsDoc>("user_settings");
/** Better Auth's own user collection. */
export const users = db.collection("user");
