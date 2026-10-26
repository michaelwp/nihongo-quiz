import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "../lib/authClient";
import { authClient, authErrorMessage } from "../lib/authClient";
import type { Lockout } from "../lib/adminUsers";
import { fetchLockouts, sendPasswordReset, unlockAccount, updateUser } from "../lib/adminUsers";

interface Props {
  currentUser: SessionUser;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  /** Disabled by an admin (Better Auth calls it "banned"). */
  banned?: boolean | null;
  emailVerified?: boolean;
  createdAt: Date | string;
}

function UsersManager({ currentUser }: Props) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [lockouts, setLockouts] = useState<Map<string, Lockout>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Inline edit of one row.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");

  const loadUsers = useCallback(async () => {
    const [{ data, error: listError }, locks] = await Promise.all([
      authClient.admin.listUsers({
        query: { limit: 500, sortBy: "createdAt", sortDirection: "asc" },
      }),
      fetchLockouts().catch(() => [] as Lockout[]),
    ]);
    setLoading(false);
    setLockouts(new Map(locks.map((l) => [l.email.toLowerCase(), l])));
    if (listError) setError(authErrorMessage(listError));
    else setUsers((data?.users ?? []) as UserRow[]);
  }, []);

  useEffect(() => {
    // Loading from the server is exactly what an effect is for here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadUsers();
  }, [loadUsers]);

  /**
   * Runs one admin action on a user: asks first (if `confirmText`), shows
   * the result, and reloads the list. Errors from the server (e.g. "you
   * can't do that to your own account") are shown as they come.
   */
  const run = async (
    user: UserRow,
    action: () => Promise<{ error?: { message?: string } | null } | void>,
    options: { confirmText?: string; done?: string } = {},
  ) => {
    if (options.confirmText && !window.confirm(options.confirmText)) return;
    setError(null);
    setNotice(null);
    setBusyId(user.id);
    try {
      const result = await action();
      if (result && result.error) {
        setError(authErrorMessage(result.error));
        return;
      }
      if (options.done) setNotice(options.done);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (user: UserRow) => {
    setEditingId(user.id);
    setEditName(user.name);
    setEditEmail(user.email);
    setError(null);
    setNotice(null);
  };

  const saveEdit = (user: UserRow) => {
    const emailChanged = editEmail.trim().toLowerCase() !== user.email.toLowerCase();
    void run(
      user,
      async () => {
        await updateUser(user.id, { name: editName, email: editEmail });
        setEditingId(null);
      },
      {
        confirmText: emailChanged
          ? `Change ${user.email} to ${editEmail.trim()}? They'll be signed out and must confirm the new address (a link is sent when they next sign in).`
          : undefined,
        done: `Saved ${editEmail.trim() || user.email}.`,
      },
    );
  };

  if (loading) return <p className="message">Loading users…</p>;

  return (
    <section className="word-form" aria-labelledby="users-heading">
      <h2 id="users-heading">Users ({users.length})</h2>
      <p className="word-form-hint">
        Admins can edit the word list and manage users. Members can take the quiz and change their
        own settings.
      </p>
      {error && (
        <p className="message message-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="message" role="status">
          {notice}
        </p>
      )}
      <ul className="account-list">
        {users.map((u) => {
          const admin = u.role === "admin";
          const isSelf = u.id === currentUser.id;
          const lock = lockouts.get(u.email.toLowerCase());
          const busy = busyId === u.id;
          const editing = editingId === u.id;
          return (
            <li key={u.id} className={`account-list-item user-row${u.banned ? " user-row-disabled" : ""}`}>
              {editing ? (
                <form
                  className="user-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveEdit(u);
                  }}
                >
                  <label>
                    Name
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={100} />
                  </label>
                  <label>
                    Email
                    <input
                      type="email"
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      disabled={isSelf}
                      title={isSelf ? "Ask another admin to change your email" : undefined}
                    />
                  </label>
                  <div className="user-actions">
                    <button type="submit" className="link-btn" disabled={busy}>
                      Save
                    </button>
                    <button type="button" className="link-btn" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <span className="account-list-main">
                    <strong>{u.name || u.email}</strong>
                    <span className="word-form-hint account-list-sub">{u.email}</span>
                    <span className="user-badges">
                      <span className={`word-quiz-tag ${admin ? "word-quiz-tag-typing" : "word-quiz-tag-disabled"}`}>
                        {admin ? "Admin" : "Member"}
                      </span>
                      {u.banned && <span className="word-quiz-tag user-tag-disabled">Disabled</span>}
                      {!u.emailVerified && (
                        <span className="word-quiz-tag word-quiz-tag-skip">Email not confirmed</span>
                      )}
                      {isSelf && <span className="word-quiz-tag word-quiz-tag-disabled">You</span>}
                    </span>
                    {lock?.lockedUntil && (
                      <span className="account-list-sub audit-failed">
                        Locked until {new Date(lock.lockedUntil).toLocaleTimeString()} (lock #
                        {lock.lockCount}){" "}
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() =>
                            void run(u, () => unlockAccount(u.email), {
                              confirmText: `Unlock ${u.email}? Its failed sign-in count and lock history are cleared.`,
                              done: `Unlocked ${u.email}.`,
                            })
                          }
                        >
                          Unlock
                        </button>
                      </span>
                    )}
                    {lock && !lock.lockedUntil && lock.failures > 0 && (
                      <span className="word-form-hint account-list-sub">
                        {lock.failures} failed sign-in{lock.failures === 1 ? "" : "s"} since the last
                        success
                      </span>
                    )}
                  </span>
                  <div className="user-actions">
                    <button type="button" className="link-btn" onClick={() => startEdit(u)} disabled={busy}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={busy}
                      onClick={() =>
                        void run(u, () => sendPasswordReset(u.id), {
                          confirmText: `Email ${u.email} a link to reset their password?`,
                          done: `Password reset link sent to ${u.email} (at most one per minute).`,
                        })
                      }
                    >
                      Reset password
                    </button>
                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          className="link-btn"
                          disabled={busy}
                          onClick={() =>
                            void run(u, () => authClient.admin.setRole({ userId: u.id, role: admin ? "user" : "admin" }), {
                              confirmText: `Make ${u.email} ${admin ? "a member" : "an admin"}?`,
                            })
                          }
                        >
                          {admin ? "Make member" : "Make admin"}
                        </button>
                        {u.banned ? (
                          <button
                            type="button"
                            className="link-btn"
                            disabled={busy}
                            onClick={() =>
                              void run(u, () => authClient.admin.unbanUser({ userId: u.id }), {
                                confirmText: `Enable ${u.email}? They'll be able to sign in again.`,
                                done: `Enabled ${u.email}.`,
                              })
                            }
                          >
                            Enable
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="link-btn"
                            disabled={busy}
                            onClick={() =>
                              void run(u, () => authClient.admin.banUser({ userId: u.id }), {
                                confirmText: `Disable ${u.email}? They're signed out now and can't sign in until enabled again.`,
                                done: `Disabled ${u.email}.`,
                              })
                            }
                          >
                            Disable
                          </button>
                        )}
                        <button
                          type="button"
                          className="link-btn link-btn-danger"
                          disabled={busy}
                          onClick={() =>
                            void run(u, () => authClient.admin.removeUser({ userId: u.id }), {
                              confirmText: `Delete ${u.email} permanently? Their account, passkeys and settings are removed. This can't be undone.`,
                              done: `Deleted ${u.email}.`,
                            })
                          }
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default UsersManager;
