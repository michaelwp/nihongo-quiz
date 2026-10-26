import { db } from "./db.ts";

// Password sign-in lockout, per email address. Every LOCK_AFTER_FAILURES
// wrong passwords in a row lock the address, each lock longer than the last:
// 3 min, then 6, then 9, … A successful sign-in clears it all. Unknown emails
// are tracked exactly like real ones, so a lock never reveals whether an
// account exists.

export const LOCK_AFTER_FAILURES = 3;
const LOCK_STEP_MINUTES = 3;
const MINUTE_MS = 60 * 1000;
/** Forget an address that has had no failed attempts for this long. */
const FORGET_AFTER_DAYS = 30;

interface LockoutDoc {
  /** Normalized email address. */
  _id: string;
  /** Wrong passwords since the last lock (or since tracking began). */
  failures: number;
  /** How many times this address has been locked — sets the next lock's length. */
  lockCount: number;
  lockedUntil: Date | null;
  updatedAt: Date;
}

const lockouts = db.collection<LockoutDoc>("login_lockouts");

export async function ensureLockoutIndexes(): Promise<void> {
  await lockouts.createIndex(
    { updatedAt: 1 },
    { expireAfterSeconds: FORGET_AFTER_DAYS * 24 * 60 * 60 },
  );
}

/** When the address's current lock ends, or null if it isn't locked. */
export async function lockedUntil(email: string): Promise<Date | null> {
  const doc = await lockouts.findOne({ _id: email });
  return doc?.lockedUntil && doc.lockedUntil > new Date() ? doc.lockedUntil : null;
}

/** Counts a wrong password. Returns the new lock if this one triggered it. */
export async function recordFailedSignIn(
  email: string,
): Promise<{ until: Date; minutes: number; lockCount: number } | null> {
  const doc = await lockouts.findOneAndUpdate(
    { _id: email },
    {
      $inc: { failures: 1 },
      $set: { updatedAt: new Date() },
      $setOnInsert: { lockCount: 0, lockedUntil: null },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!doc || doc.failures < LOCK_AFTER_FAILURES) return null;

  const lockCount = doc.lockCount + 1;
  const minutes = lockCount * LOCK_STEP_MINUTES;
  const until = new Date(Date.now() + minutes * MINUTE_MS);
  // Matching on the count we just read means two simultaneous wrong
  // passwords can't both apply a lock (and skip a step).
  const locked = await lockouts.updateOne(
    { _id: email, failures: doc.failures },
    { $set: { failures: 0, lockCount, lockedUntil: until, updatedAt: new Date() } },
  );
  return locked.modifiedCount ? { until, minutes, lockCount } : null;
}

/** A successful sign-in (or an admin's unlock) starts the address afresh. */
export async function clearLockout(email: string): Promise<void> {
  await lockouts.deleteOne({ _id: email });
}

export function lockedMessage(until: Date): string {
  const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / MINUTE_MS));
  return `Too many failed sign-in attempts. This account is locked — try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** Addresses currently locked or with recent failures, for the admin Users page. */
export async function listLockouts() {
  const docs = await lockouts
    .find({ $or: [{ lockedUntil: { $gt: new Date() } }, { failures: { $gt: 0 } }] })
    .toArray();
  return docs.map((d) => ({
    email: d._id,
    failures: d.failures,
    lockCount: d.lockCount,
    lockedUntil: d.lockedUntil && d.lockedUntil > new Date() ? d.lockedUntil.toISOString() : null,
  }));
}
