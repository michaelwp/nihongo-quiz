import { appendFile, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ObjectId } from "mongodb";
import { db } from "./db.ts";
import { env } from "./env.ts";

/**
 * One entry of the audit trail. Written by the server only — never by a
 * client. Stored as one JSON line in the log file of the (UTC) day it happened.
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

/** About three months; older day files are deleted. */
export const RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const FILE_PATTERN = /^audit-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const ID_PATTERN = /^[0-9a-f]{24}$/;

const dayOf = (at: Date) => at.toISOString().slice(0, 10);
const fileForDay = (day: string) => path.join(env.auditLogDir, `audit-${day}.jsonl`);

/** Appends run one after another, so lines stay in order. */
let fileQueue: Promise<void> = Promise.resolve();

function appendLine(file: string, line: string): void {
  fileQueue = fileQueue
    .then(() => appendFile(file, line))
    .catch(async (err: NodeJS.ErrnoException) => {
      // The folder was removed while running: make it again and retry once.
      if (err.code !== "ENOENT") throw err;
      await mkdir(env.auditLogDir, { recursive: true });
      await appendFile(file, line);
    })
    .catch((err) => console.error("[audit] could not write to", file, err));
}

/**
 * Records an action, fire and forget: it returns at once and never throws,
 * so logging can't slow down or fail the user's actual request. A failed
 * write is only printed.
 */
export function audit(entry: Omit<AuditEntry, "id" | "at">): void {
  const now = new Date();
  const row: AuditEntry = { id: new ObjectId().toHexString(), at: now.toISOString(), ...entry };
  appendLine(fileForDay(dayOf(now)), JSON.stringify(row) + "\n");
}

/** Waits for audit writes still in progress — called before the server exits. */
export async function flushAudit(): Promise<void> {
  await fileQueue;
}

/** One day file's entries, oldest first. Unreadable lines are skipped. */
async function readDay(day: string): Promise<AuditEntry[]> {
  let text: string;
  try {
    text = await readFile(fileForDay(day), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const rows: AuditEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const row = JSON.parse(line) as AuditEntry;
      if (typeof row.id === "string" && typeof row.action === "string") rows.push(row);
    } catch {
      // A line cut short (e.g. the disk filled up) — skip it.
    }
  }
  return rows;
}

/** The days that have a log file, newest first. */
async function listDays(): Promise<string[]> {
  const names = await readdir(env.auditLogDir).catch(() => [] as string[]);
  return names
    .map((name) => FILE_PATTERN.exec(name)?.[1])
    .filter((day): day is string => Boolean(day))
    .sort()
    .reverse();
}

/** Deletes day files older than the retention period. */
async function pruneAuditFiles(): Promise<void> {
  const oldestKept = dayOf(new Date(Date.now() - RETENTION_DAYS * DAY_MS));
  for (const day of await listDays()) {
    if (day < oldestKept) {
      await unlink(fileForDay(day)).catch((err) => console.error("[audit] could not delete", day, err));
    }
  }
}

/**
 * The audit trail used to be kept in MongoDB (`audit_log`). Moves any rows
 * still there into the day files (merged with what the files already have,
 * without duplicates), then drops the collection.
 */
async function moveDatabaseRowsToFiles(): Promise<void> {
  if (!(await db.listCollections({ name: "audit_log" }).hasNext())) return;
  const collection = db.collection<Omit<AuditEntry, "id" | "at"> & { _id: ObjectId; at: Date }>("audit_log");
  const oldestKept = dayOf(new Date(Date.now() - RETENTION_DAYS * DAY_MS));
  const byDay = new Map<string, AuditEntry[]>();
  let moved = 0;
  for await (const { _id, at, ...rest } of collection.find().sort({ _id: 1 })) {
    const day = dayOf(at);
    if (day < oldestKept) continue;
    const rows = byDay.get(day) ?? [];
    rows.push({ id: _id.toHexString(), at: at.toISOString(), ...rest });
    byDay.set(day, rows);
    moved++;
  }
  for (const [day, rows] of byDay) {
    const merged = new Map((await readDay(day)).map((row) => [row.id, row]));
    for (const row of rows) merged.set(row.id, row);
    const lines = [...merged.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((row) => JSON.stringify(row) + "\n");
    // Written aside and swapped in, so a crash can't leave half a file.
    const temp = `${fileForDay(day)}.tmp`;
    await writeFile(temp, lines.join(""));
    await rename(temp, fileForDay(day));
  }
  await collection.drop();
  console.log(`[audit] Moved ${moved} audit entries from the database to ${env.auditLogDir}`);
}

/**
 * Creates the log folder, moves any old database rows into it, and deletes
 * expired files now and then every few hours. Needs the database connected.
 */
export async function startAuditFiles(): Promise<void> {
  await mkdir(env.auditLogDir, { recursive: true });
  await moveDatabaseRowsToFiles();
  await pruneAuditFiles();
  setInterval(() => void pruneAuditFiles(), 6 * 60 * 60 * 1000).unref();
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

/** Newest first, reading day files back in time until a page is full. */
export async function queryAudit(query: AuditQuery) {
  await fileQueue; // include entries still being written
  const before = query.before && ID_PATTERN.test(query.before) ? query.before : null;
  const lastDay = before ? dayOf(new ObjectId(before).getTimestamp()) : null;
  const email = query.email?.toLowerCase();
  const matches = (row: AuditEntry) =>
    (!before || row.id < before) &&
    (!query.action || row.action.startsWith(query.action)) &&
    (!email ||
      Boolean(row.actor?.email?.toLowerCase().includes(email)) ||
      Boolean(row.target?.toLowerCase().includes(email)));

  const found: AuditEntry[] = [];
  for (const day of await listDays()) {
    if (lastDay && day > lastDay) continue;
    const rows = (await readDay(day)).filter(matches).sort((a, b) => (a.id < b.id ? 1 : -1));
    found.push(...rows.slice(0, query.limit + 1 - found.length));
    if (found.length > query.limit) break;
  }
  const entries = found.slice(0, query.limit);
  return { entries, nextBefore: found.length > query.limit ? entries[entries.length - 1].id : null };
}
