/** Admin-only API calls for managing other users. */

/** Sign-in lockout state of one email address (admin view). */
export interface Lockout {
  email: string;
  /** Wrong passwords since the last lock. */
  failures: number;
  /** How many times it has been locked since its last successful sign-in. */
  lockCount: number;
  /** ISO time the current lock ends, or null if not locked right now. */
  lockedUntil: string | null;
}

export async function fetchLockouts(): Promise<Lockout[]> {
  const res = await fetch("/api/admin/lockouts", { credentials: "include" });
  if (!res.ok) throw new Error(`Could not load sign-in lockouts (HTTP ${res.status}).`);
  return ((await res.json()) as { lockouts: Lockout[] }).lockouts;
}

export async function unlockAccount(email: string): Promise<void> {
  const res = await fetch("/api/admin/lockouts/unlock", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`Could not unlock ${email} (HTTP ${res.status}).`);
}

async function adminRequest(path: string, init: RequestInit): Promise<void> {
  const res = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (HTTP ${res.status}).`);
  }
}

/** Admin: change a user's name and/or email (a new email must be confirmed again). */
export function updateUser(id: string, changes: { name: string; email: string }): Promise<void> {
  return adminRequest(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

/** Admin: email a user a password reset link. */
export function sendPasswordReset(id: string): Promise<void> {
  return adminRequest(`/api/admin/users/${encodeURIComponent(id)}/send-password-reset`, {
    method: "POST",
  });
}
