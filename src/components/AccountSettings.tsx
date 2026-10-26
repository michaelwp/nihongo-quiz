import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "../lib/authClient";
import { authClient, authErrorMessage, isAdmin } from "../lib/authClient";
import { validatePassword } from "../lib/authRules";
import PasswordRules from "./PasswordRules";

interface Props {
  user: SessionUser;
}

interface PasskeySummary {
  id: string;
  name?: string | null;
  createdAt?: Date | string | null;
}

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function AccountSettings({ user }: Props) {
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [passkeyName, setPasskeyName] = useState("");
  const [passkeyMessage, setPasskeyMessage] = useState<string | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPasskeys = useCallback(async () => {
    const { data, error } = await authClient.passkey.listUserPasskeys();
    if (error) setPasskeyError(authErrorMessage(error));
    else setPasskeys(data ?? []);
  }, []);

  useEffect(() => {
    // Loading from the server is exactly what an effect is for here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPasskeys();
  }, [loadPasskeys]);

  const addPasskey = async () => {
    setPasskeyError(null);
    setPasskeyMessage(null);
    setBusy(true);
    const result = await authClient.passkey.addPasskey({
      name: passkeyName.trim() || undefined,
    });
    setBusy(false);
    if (result?.error) {
      setPasskeyError(authErrorMessage(result.error));
      return;
    }
    setPasskeyName("");
    setPasskeyMessage("Passkey added. You can now sign in with it.");
    await loadPasskeys();
  };

  const deletePasskey = async (passkey: PasskeySummary) => {
    if (!window.confirm(`Remove the passkey "${passkey.name || "Unnamed passkey"}"?`)) return;
    setPasskeyError(null);
    setPasskeyMessage(null);
    const { error } = await authClient.passkey.deletePasskey({ id: passkey.id });
    if (error) {
      setPasskeyError(authErrorMessage(error));
      return;
    }
    setPasskeyMessage("Passkey removed.");
    await loadPasskeys();
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordMessage(null);
    if (!currentPassword) {
      setPasswordError("Enter your current password.");
      return;
    }
    const ruleError = validatePassword(newPassword, user.email);
    if (ruleError) {
      setPasswordError(ruleError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("The two new passwords don't match.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.changePassword({
      currentPassword,
      newPassword,
      // Anyone signed in elsewhere with the old password gets signed out.
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (error) {
      setPasswordError(authErrorMessage(error));
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordMessage("Password changed. Other devices have been signed out.");
  };

  return (
    <>
      <section className="word-form" aria-labelledby="account-heading">
        <h2 id="account-heading">Account</h2>
        <dl className="account-details">
          <div>
            <dt>Name</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{isAdmin(user) ? "Admin" : "Member"}</dd>
          </div>
        </dl>
      </section>

      <section className="word-form" aria-labelledby="passkeys-heading">
        <h2 id="passkeys-heading">Passkeys</h2>
        <p className="word-form-hint">
          Sign in with your fingerprint, face, or device PIN instead of a password.
        </p>
        {passkeys.length > 0 ? (
          <ul className="account-list">
            {passkeys.map((p) => (
              <li key={p.id} className="account-list-item">
                <span className="account-list-main">
                  <strong>{p.name || "Unnamed passkey"}</strong>
                  {formatDate(p.createdAt) && (
                    <span className="word-form-hint"> · added {formatDate(p.createdAt)}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="link-btn link-btn-danger"
                  onClick={() => deletePasskey(p)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="word-form-hint">No passkeys yet.</p>
        )}
        <label>
          Name for the new passkey <span className="word-form-hint">(optional)</span>
          <input
            value={passkeyName}
            onChange={(e) => setPasskeyName(e.target.value)}
            placeholder="e.g. MacBook Touch ID"
            maxLength={100}
          />
        </label>
        {passkeyError && (
          <p className="message message-error" role="alert">
            {passkeyError}
          </p>
        )}
        {passkeyMessage && <p className="message">{passkeyMessage}</p>}
        <div className="word-form-actions">
          <button type="button" className="btn btn-secondary" onClick={addPasskey} disabled={busy}>
            Add a passkey
          </button>
        </div>
      </section>

      <form className="word-form" onSubmit={changePassword} aria-labelledby="password-heading">
        <h2 id="password-heading">Change password</h2>
        <label>
          Current password
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <label>
          New password
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <PasswordRules password={newPassword} email={user.email} />
        <label>
          Confirm new password
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        {passwordError && (
          <p className="message message-error" role="alert">
            {passwordError}
          </p>
        )}
        {passwordMessage && <p className="message">{passwordMessage}</p>}
        <div className="word-form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Change password
          </button>
        </div>
      </form>
    </>
  );
}

export default AccountSettings;
