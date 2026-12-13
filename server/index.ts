import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { coerceEntries, englishKey, extractLegacyPrefs, wordLabel } from "../src/lib/vocabulary.ts";
import type { VocabularyEntry, WordPrefs } from "../src/lib/vocabulary.ts";
import { coerceUserSettings } from "../src/lib/userSettings.ts";
import {
  CLIENT_IP_HEADER,
  PASSWORD_CHANGE_REQUIRED,
  auth,
  capSessionLifetimes,
  ensureResetRequestIndexes,
  ensureUserEmailIndex,
  isAdminEmail,
  promoteConfiguredAdmins,
  seedInitialAdmin,
} from "./auth.ts";
import {
  legacyWordLists,
  legacyWordPrefs,
  mongo,
  userSettings,
  wordListMeta,
  wordRecords,
} from "./db.ts";
import type { WordDoc } from "./db.ts";
import { env } from "./env.ts";
import { audit, flushAudit, queryAudit, startAuditFiles } from "./audit.ts";
import { apiLimiter, quizEventLimiter, writeLimiter } from "./rateLimits.ts";
import { clearLockout, ensureLockoutIndexes, listLockouts } from "./lockout.ts";
import { normalizeEmail, validateEmail } from "../src/lib/authRules.ts";
import { ObjectId } from "mongodb";
import { db, users } from "./db.ts";
import { RESET_PASSWORD_PATH } from "../src/lib/paths.ts";

type SessionUser = {
  id: string;
  email: string;
  role?: string | null;
  mustChangePassword?: boolean | null;
};

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", env.trustProxy);

// Always overwritten, so a client can't pick its own rate-limit bucket.
app.use((req, _res, next) => {
  req.headers[CLIENT_IP_HEADER] = req.ip ?? "";
  next();
});

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY"); // no clickjacking the sign-in or admin pages
  res.setHeader("Referrer-Policy", "same-origin");
  next();
});

/**
 * Writes must come from the app itself. Better Auth checks its own routes;
 * this covers ours (e.g. a cross-site form posting to /api/events/*).
 */
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/auth/") || ["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (origin && origin !== env.appUrl) {
    res.status(403).json({ error: "Cross-site request refused." });
    return;
  }
  next();
});

app.use("/api", apiLimiter, writeLimiter);

// Better Auth parses its own bodies, so it's mounted before express.json().
app.all("/api/auth/*splat", toNodeHandler(auth));
app.use(express.json({ limit: "2mb" }));

/** For container health checks: up, and able to reach MongoDB. */
app.get("/api/health", async (_req, res) => {
  try {
    await mongo.db().command({ ping: 1 });
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

async function sessionUser(req: Request): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  return (session?.user as SessionUser | undefined) ?? null;
}

async function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = await sessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Please sign in." });
    return;
  }
  if (user.mustChangePassword) {
    res.status(403).json({ error: "Change your password first.", code: PASSWORD_CHANGE_REQUIRED });
    return;
  }
  res.locals.user = user;
  next();
}

function actorOf(user: SessionUser | null) {
  return { id: user?.id ?? null, email: user?.email ?? null };
}

/** At most this many names per list in an audit row, to keep rows small. */
const AUDIT_NAME_LIMIT = 20;

/** What an admin's save changed, by word id. */
function diffWords(before: VocabularyEntry[], after: VocabularyEntry[]) {
  const oldById = new Map(before.map((w) => [w.id, w]));
  const newIds = new Set(after.map((w) => w.id));
  const added = after.filter((w) => !oldById.has(w.id)).map(wordLabel);
  const removed = before.filter((w) => !newIds.has(w.id)).map(wordLabel);
  const changed = after
    .filter((w) => {
      const old = oldById.get(w.id);
      return old && JSON.stringify(old) !== JSON.stringify(w);
    })
    .map(wordLabel);
  const summarize = (names: string[]) =>
    names.length ? { count: names.length, words: names.slice(0, AUDIT_NAME_LIMIT) } : undefined;
  return { added: summarize(added), removed: summarize(removed), changed: summarize(changed) };
}

function requireAdmin(_req: Request, res: Response, next: NextFunction) {
  if ((res.locals.user as SessionUser).role !== "admin") {
    res.status(403).json({ error: "Only admins can do that." });
    return;
  }
  next();
}

/** A word as stored: one record per word, `_id` being the word's id. */
function toWordDoc(word: VocabularyEntry, position: number, now: Date): WordDoc {
  return { _id: word.id, english: word.english, kana: word.kana, position, updatedAt: now };
}

async function currentWordList(): Promise<{ words: VocabularyEntry[]; version: number }> {
  const [meta, docs] = await Promise.all([
    wordListMeta.findOne({ _id: "words" }),
    wordRecords.find({}).sort({ position: 1, _id: 1 }).toArray(),
  ]);
  // Read through the coercer so any older-shaped words still come out right.
  const words = coerceEntries(docs.map(({ _id, english, kana }) => ({ id: _id, english, kana })));
  return { words, version: meta?.version ?? 0 };
}

/**
 * Makes the stored records match `list`: upserts every word (with its new
 * position) and deletes the ones no longer in it. Unchanged words are
 * still rewritten, which is cheap at this list's size and keeps it simple.
 */
async function writeWordRecords(list: VocabularyEntry[]): Promise<void> {
  const now = new Date();
  const ids = list.map((w) => w.id);
  if (list.length) {
    await wordRecords.bulkWrite(
      list.map((w, i) => ({
        replaceOne: { filter: { _id: w.id }, replacement: toWordDoc(w, i, now), upsert: true },
      })),
      { ordered: false },
    );
  }
  await wordRecords.deleteMany({ _id: { $nin: ids } });
}

/**
 * Open to everyone, so guests can play. Which words each person is quizzed
 * on is their own choice (their settings), so everyone gets the whole list.
 */
app.get("/api/words", async (_req, res) => {
  res.json(await currentWordList());
});

/**
 * Replaces the shared list, but only if nobody saved since `baseVersion` —
 * the check and the write are one atomic update, so two admins can't
 * silently overwrite each other.
 */
app.put("/api/words", requireUser, requireAdmin, async (req, res) => {
  const { words, baseVersion } = (req.body ?? {}) as { words?: unknown; baseVersion?: unknown };
  if (!Array.isArray(words) || typeof baseVersion !== "number") {
    res.status(400).json({ error: "Expected { words: [...], baseVersion: number }." });
    return;
  }
  const user = res.locals.user as SessionUser;
  const cleaned = coerceEntries(words);
  // Each English meaning may belong to one word only — the form checks this,
  // but a save is the place it must hold (imports match words by meaning).
  const owner = new Map<string, string>();
  for (const w of cleaned) {
    for (const meaning of w.english) {
      const key = englishKey(meaning);
      if (owner.has(key) && owner.get(key) !== w.id) {
        res.status(400).json({ error: `"${meaning}" is used by more than one word.` });
        return;
      }
      owner.set(key, w.id);
    }
  }
  const before = await currentWordList();
  // Claiming the next version is the atomic check: only one save can move
  // the counter on from `baseVersion`, and only that save writes the words.
  const updated = await wordListMeta.findOneAndUpdate(
    { _id: "words", version: baseVersion },
    {
      $set: { updatedAt: new Date(), updatedBy: user.id },
      $inc: { version: 1 },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    audit({
      action: "words.updated",
      outcome: "failure",
      actor: actorOf(user),
      details: { error: "VERSION_CONFLICT", baseVersion },
      ip: req.ip ?? null,
    });
    res.status(409).json({
      error: "The word list was changed by someone else.",
      latest: await currentWordList(),
    });
    return;
  }
  await writeWordRecords(cleaned);
  audit({
    action: "words.updated",
    outcome: "success",
    actor: actorOf(user),
    details: { version: updated.version, total: cleaned.length, ...diffWords(before.words, cleaned) },
    ip: req.ip ?? null,
  });
  res.json({ version: updated.version });
});

/**
 * An admin whose settings don't have word choices yet (new, or saved before
 * choices were personal) takes over the old shared quiz choices, so their
 * quiz looks exactly as it did. Taken atomically, so only one admin gets
 * them. Checked on both load and save, so an old browser tab saving first
 * can't lose them.
 */
async function takeLegacyPrefsFor(
  user: SessionUser,
  current: Partial<WordPrefs> | undefined,
  ip: string | null,
): Promise<WordPrefs | null> {
  if (Array.isArray(current?.disabledWordIds) || !isAdminEmail(user.email)) return null;
  const legacy = await legacyWordPrefs.findOneAndDelete({ _id: "admin" });
  if (!legacy) return null;
  audit({
    action: "settings.updated",
    outcome: "success",
    actor: actorOf(user),
    details: {
      importedLegacyChoices: {
        disabled: legacy.disabledWordIds.length,
        skipped: legacy.skippedWordIds.length,
      },
    },
    ip,
  });
  return { disabledWordIds: legacy.disabledWordIds, skippedWordIds: legacy.skippedWordIds };
}

app.get("/api/me/settings", requireUser, async (req, res) => {
  const user = res.locals.user as SessionUser;
  const doc = await userSettings.findOne({ _id: user.id });
  const legacy = await takeLegacyPrefsFor(user, doc?.settings, req.ip ?? null);
  if (legacy) {
    const settings = coerceUserSettings({ ...doc?.settings, ...legacy });
    await userSettings.updateOne(
      { _id: user.id },
      { $set: { settings, updatedAt: new Date() } },
      { upsert: true },
    );
    res.json({ settings });
    return;
  }
  res.json({ settings: doc ? coerceUserSettings(doc.settings) : null });
});

/** "added: cat, dog" style summary of a change to a personal word-id list. */
function describeIdChanges(before: string[], after: string[], names: Map<string, string>) {
  const oldIds = new Set(before);
  const newIds = new Set(after);
  const label = (ids: string[]) => ({
    count: ids.length,
    words: ids.slice(0, AUDIT_NAME_LIMIT).map((id) => names.get(id) ?? "(deleted word)"),
  });
  const added = after.filter((id) => !oldIds.has(id));
  const removed = before.filter((id) => !newIds.has(id));
  return {
    ...(added.length ? { added: label(added) } : {}),
    ...(removed.length ? { removed: label(removed) } : {}),
  };
}

app.put("/api/me/settings", requireUser, async (req, res) => {
  const user = res.locals.user as SessionUser;
  const existing = await userSettings.findOne({ _id: user.id });
  const legacy = await takeLegacyPrefsFor(user, existing?.settings, req.ip ?? null);
  // A body without the word lists (e.g. a tab still running older code)
  // keeps the stored ones rather than wiping them.
  const keep: Partial<WordPrefs> = {
    disabledWordIds: existing?.settings.disabledWordIds,
    skippedWordIds: existing?.settings.skippedWordIds,
  };
  const settings = coerceUserSettings({ ...keep, ...(req.body as object), ...legacy });
  const previous = await userSettings.findOneAndUpdate(
    { _id: user.id },
    { $set: { settings, updatedAt: new Date() } },
    { upsert: true },
  );
  // Only the fields that actually changed, as "from → to".
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  // Word id lists are compared separately below, by word name.
  const flatten = (value: unknown, prefix = ""): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value).reduce<Record<string, unknown>>(
          (acc, [k, v]) => ({ ...acc, ...flatten(v, prefix ? `${prefix}.${k}` : k) }),
          {},
        )
      : { [prefix]: value };
  if (!previous) {
    // First save just records the starting point; a full field-by-field
    // "null → value" list would only be noise.
    audit({
      action: "settings.updated",
      outcome: "success",
      actor: actorOf(user),
      details: { initial: true },
      ip: req.ip ?? null,
    });
    res.json({ settings });
    return;
  }
  const oldFlat = flatten(previous.settings);
  for (const [key, to] of Object.entries(flatten(settings))) {
    if (Array.isArray(to)) continue;
    if (oldFlat[key] !== to) changes[key] = { from: oldFlat[key] ?? null, to };
  }
  const names = new Map((await currentWordList()).words.map((w) => [w.id, wordLabel(w)]));
  const wordChanges: Record<string, unknown> = {};
  for (const key of ["disabledWordIds", "skippedWordIds"] as const) {
    const diff = describeIdChanges(previous.settings[key] ?? [], settings[key], names);
    if (Object.keys(diff).length) wordChanges[key === "disabledWordIds" ? "disabled" : "skipped"] = diff;
  }
  if (Object.keys(changes).length || Object.keys(wordChanges).length) {
    audit({
      action: "settings.updated",
      outcome: "success",
      actor: actorOf(user),
      details: {
        ...(Object.keys(changes).length ? { changes } : {}),
        ...(Object.keys(wordChanges).length ? { words: wordChanges } : {}),
      },
      ip: req.ip ?? null,
    });
  }
  res.json({ settings });
});

app.post("/api/events/quiz-finished", quizEventLimiter, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  const pick = (v: unknown, allowed: string[]) => (typeof v === "string" && allowed.includes(v) ? v : null);
  audit({
    action: "quiz.finished",
    outcome: "success",
    actor: actorOf(await sessionUser(req)),
    details: {
      mode: pick(body.mode, ["typing", "flashcard"]),
      difficulty: pick(body.difficulty, ["easy", "intermediate", "hard"]),
      score: count(body.score),
      total: count(body.total),
      missed: count(body.missed),
      ranOutOfTime: body.ranOutOfTime === true,
    },
    ip: req.ip ?? null,
  });
  res.status(204).end();
});

app.get("/api/admin/audit", requireUser, requireAdmin, async (req, res) => {
  const param = (name: string) => (typeof req.query[name] === "string" ? (req.query[name] as string) : undefined);
  const limit = Math.min(200, Math.max(1, Number(param("limit")) || 50));
  res.json(
    await queryAudit({
      before: param("before"),
      action: param("action")?.slice(0, 50),
      email: param("email")?.trim().slice(0, 254) || undefined,
      limit,
    }),
  );
});

app.get("/api/admin/lockouts", requireUser, requireAdmin, async (_req, res) => {
  res.json({ lockouts: await listLockouts() });
});

/** A user's database record by the id the admin UI uses, or null. */
async function findUser(id: string) {
  if (!ObjectId.isValid(id)) return null;
  return users.findOne({ _id: new ObjectId(id) });
}

/**
 * Edit a user's name and/or email. A new email is treated like a new
 * sign-up address: it must pass the email rules and not belong to another
 * account, it has to be confirmed again (the next sign-in sends a link), and
 * the user is signed out everywhere.
 */
app.patch("/api/admin/users/:id", requireUser, requireAdmin, async (req, res) => {
  const admin = res.locals.user as SessionUser;
  const id = String(req.params.id);
  const user = await findUser(id);
  if (!user) {
    res.status(404).json({ error: "That user doesn't exist." });
    return;
  }
  const body = (req.body ?? {}) as { name?: unknown; email?: unknown };
  const oldName = String(user.name ?? "");
  const oldEmail = String(user.email ?? "");

  const name = typeof body.name === "string" ? body.name.trim() : oldName;
  if (!name || name.length > 100) {
    res.status(400).json({ error: "Enter a name (up to 100 characters)." });
    return;
  }

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : oldEmail;
  const emailChanged = email !== oldEmail;
  if (emailChanged) {
    const emailError = validateEmail(email);
    if (emailError) {
      res.status(400).json({ error: emailError });
      return;
    }
    if (id === admin.id) {
      res.status(400).json({ error: "You can't change your own email here — ask another admin." });
      return;
    }
    if (isAdminEmail(oldEmail)) {
      res.status(400).json({
        error: `${oldEmail} is listed in ADMIN_EMAILS / INITIAL_ADMIN_EMAIL. Change it there instead.`,
      });
      return;
    }
    // Confirming a configured admin address makes that account an admin, so
    // giving one to an existing account here would be a back door.
    if (isAdminEmail(email)) {
      res.status(400).json({
        error: `${email} is listed in ADMIN_EMAILS / INITIAL_ADMIN_EMAIL — it can only be used by signing up with it.`,
      });
      return;
    }
    if (await users.findOne({ email, _id: { $ne: user._id } })) {
      res.status(409).json({ error: "Another account already uses that email." });
      return;
    }
  }

  if (name === oldName && !emailChanged) {
    res.json({ ok: true });
    return;
  }
  await users.updateOne(
    { _id: user._id },
    {
      $set: {
        name,
        email,
        updatedAt: new Date(),
        ...(emailChanged ? { emailVerified: false } : {}),
      },
    },
  );
  if (emailChanged) {
    await db.collection("session").deleteMany({ userId: { $in: [id, user._id] } });
    await clearLockout(oldEmail);
  }
  audit({
    action: "admin.user_updated",
    outcome: "success",
    actor: actorOf(admin),
    target: oldEmail,
    details: {
      ...(name !== oldName ? { name: { from: oldName, to: name } } : {}),
      ...(emailChanged ? { email: { from: oldEmail, to: email } } : {}),
    },
    ip: req.ip ?? null,
  });
  res.json({ ok: true });
});

/** Emails the user a password reset link — the admin never sees or sets the password. */
app.post("/api/admin/users/:id/send-password-reset", requireUser, requireAdmin, async (req, res) => {
  const user = await findUser(String(req.params.id));
  if (!user) {
    res.status(404).json({ error: "That user doesn't exist." });
    return;
  }
  const email = String(user.email);
  await auth.api.requestPasswordReset({
    body: { email, redirectTo: RESET_PASSWORD_PATH },
    headers: fromNodeHeaders(req.headers),
  });
  audit({
    action: "admin.password_reset_sent",
    outcome: "success",
    actor: actorOf(res.locals.user as SessionUser),
    target: email,
    ip: req.ip ?? null,
  });
  res.json({ ok: true });
});

app.post("/api/admin/lockouts/unlock", requireUser, requireAdmin, async (req, res) => {
  const { email } = (req.body ?? {}) as { email?: unknown };
  if (typeof email !== "string" || !email.trim()) {
    res.status(400).json({ error: "Expected { email }." });
    return;
  }
  const target = normalizeEmail(email);
  await clearLockout(target);
  audit({
    action: "admin.account_unlocked",
    outcome: "success",
    actor: actorOf(res.locals.user as SessionUser),
    target,
    ip: req.ip ?? null,
  });
  res.json({ ok: true });
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found." });
});

// In production this server also serves the built app (npm run build).
const distDir = path.resolve("dist");
if (env.production && existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("/*splat", (_req, res) => res.sendFile(path.join(distDir, "index.html")));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[api]", err);
  res.status(500).json({ error: "Something went wrong on the server." });
});

/** Keeps old shared quiz flags for the admin (unless some are already waiting). */
async function stashLegacyPrefs(prefs: WordPrefs | null): Promise<void> {
  if (!prefs) return;
  await legacyWordPrefs.updateOne(
    { _id: "admin" },
    { $setOnInsert: { ...prefs, savedAt: new Date() } },
    { upsert: true },
  );
  console.log(
    `[migrate] Kept the old quiz choices (${prefs.disabledWordIds.length} disabled, ${prefs.skippedWordIds.length} skipped) as the admin's personal settings.`,
  );
}

/**
 * The list used to be one `_id: "shared"` document holding every word in an
 * array. Moves those words into their own records (keeping the version
 * number), hands any old per-word quiz flags to the admin, then deletes the
 * old document.
 */
async function migrateLegacyWordList(): Promise<void> {
  const doc = await legacyWordLists.findOne({ _id: "shared" });
  if (!doc) return;
  const legacy = Array.isArray(doc.words) ? doc.words : [];
  // Quiz choices used to be flags on each shared word; they become the
  // admin's own choices. The coercer also brings single-string English
  // meanings up to the list shape and drops the old flags.
  await stashLegacyPrefs(extractLegacyPrefs(legacy));
  const list = coerceEntries(legacy);
  if (!(await wordListMeta.findOne({ _id: "words" }))) {
    await writeWordRecords(list);
    await wordListMeta.insertOne({
      _id: "words",
      version: (doc.version ?? 0) + 1,
      updatedAt: new Date(),
      updatedBy: null,
    });
    console.log(`[migrate] Moved ${list.length} words into their own records.`);
  }
  await legacyWordLists.deleteOne({ _id: "shared" });
}

/**
 * First run only: creates the shared list, importing the old single-user
 * data/vocabulary.json if it's there so no existing words are lost.
 */
async function seedWordList(): Promise<void> {
  if (await wordListMeta.findOne({ _id: "words" })) return;
  const legacyFile = path.resolve("data/vocabulary.json");
  let list: VocabularyEntry[] = [];
  if (existsSync(legacyFile)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(legacyFile, "utf-8"));
      if (Array.isArray(parsed)) {
        list = coerceEntries(parsed);
        await stashLegacyPrefs(extractLegacyPrefs(parsed));
      }
      console.log(`[seed] Imported ${list.length} words from data/vocabulary.json`);
    } catch (err) {
      // Start with an empty list rather than not at all; the file is left as is.
      console.error("[seed] Couldn't read data/vocabulary.json — starting with no words:", err);
    }
  }
  await writeWordRecords(list);
  await wordListMeta.insertOne({ _id: "words", version: 1, updatedAt: new Date(), updatedBy: null });
}

await mongo.connect();
await startAuditFiles();
await ensureLockoutIndexes();
await ensureResetRequestIndexes();
await ensureUserEmailIndex();
await capSessionLifetimes();
await migrateLegacyWordList();
await seedWordList();
await promoteConfiguredAdmins();
await seedInitialAdmin();
const server = app.listen(env.port, () => {
  console.log(`[api] listening on http://localhost:${env.port} (app: ${env.appUrl})`);
});

// On stop/restart, let audit writes still in flight finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close();
    void flushAudit()
      .finally(() => mongo.close())
      .finally(() => process.exit(0));
  });
}
