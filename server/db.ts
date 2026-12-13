import { MongoClient } from "mongodb";
import type { WordPrefs } from "../src/lib/vocabulary.ts";
import type { UserSettings } from "../src/lib/userSettings.ts";
import { env } from "./env.ts";

export const mongo = new MongoClient(env.mongoUri);
/** The database named in MONGODB_URI. */
export const db = mongo.db();

/** One word of the shared list, keyed by the word's id. */
export interface WordDoc {
  _id: string;
  english: string[];
  kana: string[];
  /** Where the word sits in the list (0-based); the list is read in this order. */
  position: number;
  updatedAt: Date;
}

/** The shared list's save counter. `version` is bumped on every save. */
export interface WordListMetaDoc {
  _id: "words";
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
}

/** The old shape: the whole list as an array in one `_id: "shared"` document. Migrated away on start. */
export interface LegacyWordListDoc {
  _id: "shared";
  words: unknown[];
  version: number;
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

export const wordRecords = db.collection<WordDoc>("words");
export const wordListMeta = db.collection<WordListMetaDoc>("word_list_meta");
/** Only read to migrate the old single-document list. */
export const legacyWordLists = db.collection<LegacyWordListDoc>("word_lists");
export const legacyWordPrefs = db.collection<LegacyWordPrefsDoc>("legacy_word_prefs");
export const userSettings = db.collection<UserSettingsDoc>("user_settings");
/** Better Auth's own user collection. */
export const users = db.collection("user");
