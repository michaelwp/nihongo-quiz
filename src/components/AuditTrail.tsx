import { useCallback, useEffect, useRef, useState } from "react";
import type { AuditEntry } from "../lib/audit";
import { fetchAuditPage } from "../lib/audit";

const ACTION_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All actions" },
  { value: "auth.", label: "Sign in / out" },
  { value: "account.", label: "Account" },
  { value: "passkey.", label: "Passkeys" },
  { value: "words.", label: "Word list" },
  { value: "settings.", label: "Settings" },
  { value: "quiz.", label: "Quiz" },
  { value: "admin.", label: "Admin" },
];

const ACTION_LABELS: Record<string, string> = {
  "account.sign_up": "Created an account",
  "account.email_confirmed": "Confirmed their email",
  "account.confirmation_resent": "Asked for a new confirmation link",
  "account.password_changed": "Changed their password",
  "auth.sign_in": "Signed in with password",
  "auth.sign_in_passkey": "Signed in with passkey",
  "auth.sign_out": "Signed out",
  "passkey.added": "Added a passkey",
  "passkey.removed": "Removed a passkey",
  "words.updated": "Edited the word list",
  "settings.updated": "Changed their settings",
  "quiz.finished": "Finished a quiz",
  "admin.role_changed": "Changed a user's role",
  "auth.account_locked": "Account locked after failed sign-ins",
  "account.password_reset_requested": "Asked for a password reset link",
  "account.password_reset": "Reset their password with an emailed link",
  "admin.account_unlocked": "Unlocked an account",
  "admin.user_updated": "Edited a user",
  "admin.password_reset_sent": "Sent a user a password reset link",
  "admin.ban-user": "Disabled a user",
  "admin.unban-user": "Enabled a user",
  "admin.remove-user": "Deleted a user",
};

function describe(entry: AuditEntry): string {
  const d = entry.details ?? {};
  const parts: string[] = [];
  if (typeof d.error === "string") parts.push(`Error: ${d.error}`);
  switch (entry.action) {
    case "words.updated": {
      for (const key of ["added", "removed", "changed"] as const) {
        const group = d[key] as { count: number; words: string[] } | undefined;
        if (group) {
          const more = group.count > group.words.length ? ` +${group.count - group.words.length} more` : "";
          parts.push(`${key} ${group.count}: ${group.words.join(", ")}${more}`);
        }
      }
      break;
    }
    case "settings.updated": {
      if (d.initial) parts.push("First settings saved");
      const legacy = d.importedLegacyChoices as { disabled: number; skipped: number } | undefined;
      if (legacy) {
        parts.push(`kept earlier quiz choices (${legacy.disabled} disabled, ${legacy.skipped} skipped)`);
      }
      const changes = d.changes as Record<string, { from: unknown; to: unknown }> | undefined;
      for (const [key, { from, to }] of Object.entries(changes ?? {})) {
        parts.push(`${key}: ${String(from)} → ${String(to)}`);
      }
      type Group = { count: number; words: string[] };
      const words = d.words as Record<string, { added?: Group; removed?: Group }> | undefined;
      const verbs: Record<string, [string, string]> = {
        disabled: ["disabled", "re-enabled"],
        skipped: ["skipped", "un-skipped"],
      };
      for (const [list, change] of Object.entries(words ?? {})) {
        const [onVerb, offVerb] = verbs[list] ?? [list, `un-${list}`];
        for (const [verb, group] of [
          [onVerb, change.added],
          [offVerb, change.removed],
        ] as const) {
          if (!group) continue;
          const more = group.count > group.words.length ? ` +${group.count - group.words.length} more` : "";
          parts.push(`${verb} ${group.count}: ${group.words.join(", ")}${more}`);
        }
      }
      break;
    }
    case "quiz.finished":
      parts.push(
        `${d.score}/${d.total} correct · ${d.difficulty} · ${d.mode === "flashcard" ? "flash cards" : "typing"}${d.ranOutOfTime ? " · ran out of time" : ""}`,
      );
      break;
    case "admin.role_changed":
      parts.push(`${entry.target ?? "a user"} → ${String(d.role)}`);
      break;
    case "auth.account_locked":
      parts.push(`locked for ${String(d.minutes)} min (lock #${String(d.lockCount)}) after ${String(d.afterFailures)} wrong passwords`);
      break;
    case "account.password_reset_requested":
      if (d.throttled) parts.push("repeat within a minute — no email sent");
      break;
    case "admin.user_updated": {
      parts.push(entry.target ?? "");
      for (const key of ["name", "email"] as const) {
        const change = d[key] as { from: string; to: string } | undefined;
        if (change) parts.push(`${key}: ${change.from} → ${change.to}`);
      }
      break;
    }
    case "admin.password_reset_sent":
    case "admin.ban-user":
    case "admin.unban-user":
    case "admin.remove-user":
    case "admin.account_unlocked":
      parts.push(entry.target ?? "");
      break;
    case "passkey.added":
      if (typeof d.name === "string") parts.push(`"${d.name}"`);
      break;
  }
  return parts.join(" · ");
}

function AuditTrail() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [action, setAction] = useState("");
  const [email, setEmail] = useState("");
  const [appliedEmail, setAppliedEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Each load gets a number; a reply that arrives after a newer load
  // started (e.g. the filter changed mid-"Load older") is thrown away, so
  // rows from two different filters never mix.
  const latestLoadRef = useRef(0);

  const load = useCallback(
    async (before: string | null) => {
      const loadId = ++latestLoadRef.current;
      setLoading(true);
      setError(null);
      try {
        const page = await fetchAuditPage({ before, action, email: appliedEmail });
        if (loadId !== latestLoadRef.current) return;
        setEntries((prev) => (before ? [...prev, ...page.entries] : page.entries));
        setNextBefore(page.nextBefore);
      } catch (err) {
        if (loadId === latestLoadRef.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (loadId === latestLoadRef.current) setLoading(false);
      }
    },
    [action, appliedEmail],
  );

  useEffect(() => {
    // Loading from the server is exactly what an effect is for here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(null);
  }, [load]);

  return (
    <section className="word-form" aria-labelledby="audit-heading">
      <h2 id="audit-heading">Audit trail</h2>
      <p className="word-form-hint">
        Every sign-in, account change, word list edit, settings change and finished quiz. Kept for
        one year.
      </p>

      <form
        className="audit-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setAppliedEmail(email);
        }}
      >
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
          {ACTION_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Filter by email…"
          aria-label="Filter by email"
        />
        <button type="submit" className="btn btn-secondary">
          Filter
        </button>
      </form>

      {error && (
        <p className="message message-error" role="alert">
          {error}
        </p>
      )}

      <ul className="account-list">
        {entries.map((e) => {
          const summary = describe(e);
          return (
            <li key={e.id} className="account-list-item audit-item">
              <span className="account-list-main">
                <strong>{ACTION_LABELS[e.action] ?? e.action}</strong>
                {e.outcome === "failure" && <span className="audit-failed"> Failed</span>}
                <span className="word-form-hint account-list-sub">
                  {e.actor.email ?? "Guest"} · {new Date(e.at).toLocaleString()}
                  {e.ip ? ` · ${e.ip}` : ""}
                </span>
                {summary && <span className="account-list-sub audit-details">{summary}</span>}
              </span>
            </li>
          );
        })}
      </ul>

      {!loading && entries.length === 0 && !error && (
        <p className="word-form-hint">Nothing recorded for this filter yet.</p>
      )}
      {loading && <p className="word-form-hint">Loading…</p>}
      {nextBefore && !loading && (
        <button type="button" className="btn btn-secondary" onClick={() => void load(nextBefore)}>
          Load older entries
        </button>
      )}
    </section>
  );
}

export default AuditTrail;
