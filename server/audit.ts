import { readFile, readdir, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { MongoServerError, ObjectId } from "mongodb";
import type { AnyBulkWriteOperation } from "mongodb";
import { db } from "./db.ts";
import { env } from "./env.ts";

/**
 * One entry of the audit trail, as the admin page receives it. Written by the
 * server only — never by a client.
 */
export interface AuditEntry {
  /** Sortable and unique: ids grow with time, so newer entries have bigger ids. */
  id: string;
  /** ISO time. */
  at: string;
  /** Dotted name, e.g. "auth.sign_in", "words.updated". */
  action: string;
  outcome: "success" | "failure";
  /** Who did it. Both null for a guest (signed-out visitor). */
  actor: { id: string | null; email: string | null };
  /** What it was done to, when that isn't the actor (e.g. the user whose role changed). */
  target?: string | null;
  details?: Record<string, unknown>;
  ip: string | null;
}

/** How an entry is stored in the `audit_log` collection. */
type AuditDoc = Omit<AuditEntry, "id" | "at"> & { _id: ObjectId; at: Date };

/** About one month. MongoDB's TTL monitor deletes older entries by itself. */
export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60;

const auditLog = db.collection<AuditDoc>("audit_log");

/** Writes still in flight, so shutdown and queries can wait for them. */
const pending = new Set<Promise<unknown>>();

/**
 * Records an action, fire and forget: it returns at once and never throws,
 * so logging can't slow down or fail the user's actual request. A failed
 * write is only printed.
 */
export function audit(entry: Omit<AuditEntry, "id" | "at">): void {
  const doc: AuditDoc = { _id: new ObjectId(), at: new Date(), ...entry };
  const write = auditLog
    .insertOne(doc)
    .catch((err) => console.error("[audit] could not record", doc.action, err))
    .finally(() => pending.delete(write));
  pending.add(write);
}

/** Waits for audit writes still in progress — called before the server exits. */
export async function flushAudit(): Promise<void> {
  await Promise.allSettled([...pending]);
}

/**
 * Expires entries RETENTION_DAYS after `at`. If the index already exists with
 * another lifetime (e.g. after changing RETENTION_DAYS), it's updated in place.
 */
async function ensureRetentionIndex(): Promise<void> {
  try {
    await auditLog.createIndex({ at: 1 }, { name: "at_ttl", expireAfterSeconds: RETENTION_SECONDS });
  } catch (err) {
    if (!(err instanceof MongoServerError) || err.codeName !== "IndexOptionsConflict") throw err;
    await db.command({
      collMod: "audit_log",
      index: { name: "at_ttl", expireAfterSeconds: RETENTION_SECONDS },
    });
  }
}

const FILE_PATTERN = /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/;
const ID_PATTERN = /^[0-9a-f]{24}$/;

/**
 * Earlier versions kept the trail in day files (`logs/audit/audit-*.jsonl`).
 * Imports the entries still within the retention period (skipping any
 * already imported), then deletes the files.
 */
async function importLegacyFiles(): Promise<void> {
  const dir = env.auditLogDir;
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => FILE_PATTERN.test(name));
  if (names.length === 0) return;
  const oldestKept = Date.now() - RETENTION_DAYS * DAY_MS;
  let imported = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    const ops: AnyBulkWriteOperation<AuditDoc>[] = [];
    for (const line of (await readFile(file, "utf8")).split("\n")) {
      if (!line) continue;
      try {
        const { id, at, ...rest } = JSON.parse(line) as AuditEntry;
        const when = new Date(at);
        if (!ID_PATTERN.test(id) || typeof rest.action !== "string" || !(when.getTime() >= oldestKept)) continue;
        const doc: AuditDoc = { _id: new ObjectId(id), at: when, ...rest };
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $setOnInsert: doc }, upsert: true } });
      } catch {
        // A line cut short (e.g. the disk filled up) — skip it.
      }
    }
    if (ops.length > 0) imported += (await auditLog.bulkWrite(ops, { ordered: false })).upsertedCount;
    await unlink(file);
  }
  await rmdir(dir).catch(() => {}); // only if now empty
  console.log(`[audit] Imported ${imported} audit entries from ${dir} into the database`);
}

/** Sets up the collection's expiry and imports old log files. Needs the database connected. */
export async function startAudit(): Promise<void> {
  await ensureRetentionIndex();
  await importLegacyFiles();
}

export interface AuditQuery {
  /** Only entries older than this entry id (for "Load more"). */
  before?: string;
  /** Action prefix, e.g. "auth." */
  action?: string;
  /** Case-insensitive part of the actor's or target's email. */
  email?: string;
  limit: number;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Newest first, one page at a time. */
export async function queryAudit(query: AuditQuery) {
  await flushAudit(); // include entries still being written
  const filter: Record<string, unknown> = {
    // The TTL monitor runs about once a minute; hide anything already due.
    at: { $gte: new Date(Date.now() - RETENTION_DAYS * DAY_MS) },
  };
  if (query.before && ID_PATTERN.test(query.before)) filter._id = { $lt: new ObjectId(query.before) };
  if (query.action) filter.action = { $regex: `^${escapeRegex(query.action)}` };
  if (query.email) {
    const pattern = { $regex: escapeRegex(query.email), $options: "i" };
    filter.$or = [{ "actor.email": pattern }, { target: pattern }];
  }
  const found = await auditLog
    .find(filter)
    .sort({ _id: -1 })
    .limit(query.limit + 1)
    .toArray();
  const entries: AuditEntry[] = found
    .slice(0, query.limit)
    .map(({ _id, at, ...rest }) => ({ id: _id.toHexString(), at: at.toISOString(), ...rest }));
  return { entries, nextBefore: found.length > query.limit ? entries[entries.length - 1].id : null };
}
