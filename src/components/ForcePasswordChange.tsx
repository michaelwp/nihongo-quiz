import { useState } from "react";
import type { SessionUser } from "../lib/authClient";
import { authClient, authErrorMessage } from "../lib/authClient";
import { validatePassword } from "../lib/authRules";
import PasswordRules from "./PasswordRules";

interface Props {
  user: SessionUser;
  /** Re-reads the session once the new password is saved. */
  onChanged: () => void;
}

/**
 * Shown instead of the app while the account still has the password it was
 * created with (the seeded first admin). The server refuses everything else
 * until this is done, so it isn't just a screen to click past.
 */
function ForcePasswordChange({ user, onChanged }: Props) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError("Enter the password you just signed in with.");
      return;
    }
    const ruleError = validatePassword(newPassword, user.email);
    if (ruleError) {
      setError(ruleError);
      return;
    }
    if (newPassword === currentPassword) {
      setError("Choose a new password that's different from the current one.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two new passwords don't match.");
      return;
    }
    setBusy(true);
    const { error: changeError } = await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (changeError) {
      setError(authErrorMessage(changeError));
      return;
    }
    onChanged();
  };

  return (
    <div className="auth-screen">
      <header className="auth-header">
        <h1>Choose a new password</h1>
        <p>
          Welcome, {user.name}. Your account was set up with a temporary password — pick your own
          to continue.
        </p>
      </header>
      <form className="word-form" onSubmit={handleSubmit} noValidate>
        <label>
          Current (temporary) password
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
        {error && (
          <p className="message message-error" role="alert">
            {error}
          </p>
        )}
        <div className="word-form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Save new password
          </button>
        </div>
      </form>
    </div>
  );
}

export default ForcePasswordChange;
