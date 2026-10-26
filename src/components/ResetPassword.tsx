import { useState } from "react";
import { authClient, authErrorMessage } from "../lib/authClient";
import { validatePassword } from "../lib/authRules";
import PasswordRules from "./PasswordRules";

function readLink(): { token: string | null; invalid: boolean } {
  const params = new URLSearchParams(window.location.search);
  return { token: params.get("token"), invalid: params.has("error") };
}

function goToSignIn() {
  // A full load: the reset signed this browser out everywhere anyway.
  window.location.assign("/");
}

function ResetPassword() {
  const [{ token, invalid }] = useState(readLink);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (invalid || !token) {
    return (
      <div className="auth-screen">
        <header className="auth-header">
          <h1>Link expired</h1>
          <p>This password reset link is invalid, already used, or older than 1 hour.</p>
        </header>
        <button type="button" className="btn btn-primary" onClick={goToSignIn}>
          Request a new link
        </button>
      </div>
    );
  }

  if (done) {
    return (
      <div className="auth-screen">
        <header className="auth-header">
          <h1>Password changed</h1>
          <p>You've been signed out everywhere. Sign in with your new password.</p>
        </header>
        <button type="button" className="btn btn-primary" onClick={goToSignIn}>
          Go to sign in
        </button>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const ruleError = validatePassword(newPassword);
    if (ruleError) {
      setError(ruleError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    const { error: resetError } = await authClient.resetPassword({ newPassword, token });
    setBusy(false);
    if (resetError) {
      setError(
        resetError.code === "INVALID_TOKEN"
          ? "This reset link is no longer valid. Request a new one from the sign-in page."
          : authErrorMessage(resetError),
      );
      return;
    }
    setDone(true);
  };

  return (
    <div className="auth-screen">
      <header className="auth-header">
        <h1>Choose a new password</h1>
        <p>Pick a new password for your account.</p>
      </header>
      <form className="word-form" onSubmit={handleSubmit} noValidate>
        <label>
          New password
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
          />
        </label>
        <PasswordRules password={newPassword} email="" />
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

export default ResetPassword;
