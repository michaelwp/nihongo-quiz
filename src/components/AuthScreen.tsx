import { useState } from "react";
import { authClient, authErrorMessage } from "../lib/authClient";
import { normalizeEmail, validateEmail, validatePassword } from "../lib/authRules";
import PasswordRules from "./PasswordRules";
import { RESET_PASSWORD_PATH } from "../lib/paths";

interface Props {
  /** Re-reads the session once sign-in succeeds. */
  onSignedIn: () => void;
}

type Mode = "signin" | "signup" | "forgot";

// Where the confirmation link lands once it has signed the user in.
const AFTER_CONFIRM_URL = "/";

/**
 * A confirmation link that failed (expired or already used) comes back as
 * /?error=... — read it once, then tidy the address bar.
 */
function takeLinkError(): string | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("error");
  if (!code) return null;
  params.delete("error");
  const query = params.toString();
  window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  return code === "token_expired" || code === "TOKEN_EXPIRED"
    ? "That confirmation link has expired. Sign in to get a new one."
    : "That confirmation link isn't valid any more. Sign in to get a new one.";
}

function AuthScreen({ onSignedIn }: Props) {
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(takeLinkError);
  const [busy, setBusy] = useState(false);
  /** Set once a confirmation email has gone out — shows the "check your inbox" step. */
  const [awaitingConfirmation, setAwaitingConfirmation] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  /** Set once a reset link has been requested — shows the same reply for every address. */
  const [resetRequestedFor, setResetRequestedFor] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setPassword("");
    setConfirmPassword("");
    setResetRequestedFor(null);
  };

  const requestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const emailError = validateEmail(email);
    if (emailError) {
      setError(emailError);
      return;
    }
    setBusy(true);
    const normalized = normalizeEmail(email);
    const { error: resetError } = await authClient.requestPasswordReset({
      email: normalized,
      redirectTo: RESET_PASSWORD_PATH,
    });
    setBusy(false);
    // Only "slow down" is worth showing. Anything else gets the same reply
    // as success, so this screen never reveals whether an account exists.
    if (resetError?.status === 429) {
      setError(authErrorMessage(resetError));
      return;
    }
    setResetRequestedFor(normalized);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const emailError = validateEmail(email);
    if (emailError) {
      setError(emailError);
      return;
    }
    if (mode === "signup") {
      if (!name.trim()) {
        setError("Enter your name.");
        return;
      }
      const passwordError = validatePassword(password, email);
      if (passwordError) {
        setError(passwordError);
        return;
      }
      if (password !== confirmPassword) {
        setError("The two passwords don't match.");
        return;
      }
    } else if (!password) {
      setError("Enter your password.");
      return;
    }

    setBusy(true);
    const normalized = normalizeEmail(email);
    if (mode === "signup") {
      const { error: authError } = await authClient.signUp.email({
        name: name.trim(),
        email: normalized,
        password,
        callbackURL: AFTER_CONFIRM_URL,
      });
      setBusy(false);
      if (authError) {
        setError(authErrorMessage(authError));
        return;
      }
      setAwaitingConfirmation(normalized);
      return;
    }

    const { error: authError } = await authClient.signIn.email({
      email: normalized,
      password,
      callbackURL: AFTER_CONFIRM_URL,
    });
    setBusy(false);
    if (authError) {
      // The server has just emailed a fresh link (sendOnSignIn).
      if (authError.code === "EMAIL_NOT_VERIFIED") {
        setAwaitingConfirmation(normalized);
        return;
      }
      setError(authErrorMessage(authError));
      return;
    }
    onSignedIn();
  };

  const resendConfirmation = async () => {
    if (!awaitingConfirmation) return;
    setResendMessage(null);
    setBusy(true);
    const { error: resendError } = await authClient.sendVerificationEmail({
      email: awaitingConfirmation,
      callbackURL: AFTER_CONFIRM_URL,
    });
    setBusy(false);
    setResendMessage(
      resendError ? authErrorMessage(resendError) : "Sent again. Check your inbox (and spam folder).",
    );
  };

  if (awaitingConfirmation) {
    return (
      <div className="auth-screen">
        <header className="auth-header">
          <h1>Check your email</h1>
          <p>
            We sent a confirmation link to <strong>{awaitingConfirmation}</strong>. Open it to finish
            signing in — it expires in 1 hour.
          </p>
        </header>
        {resendMessage && (
          <p className="message" role="status">
            {resendMessage}
          </p>
        )}
        <div className="word-form-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={resendConfirmation}
            disabled={busy}
          >
            Resend the link
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setAwaitingConfirmation(null);
              setResendMessage(null);
              switchMode("signin");
            }}
          >
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  if (mode === "forgot") {
    return (
      <div className="auth-screen">
        <header className="auth-header">
          <h1>{resetRequestedFor ? "Check your email" : "Forgot your password?"}</h1>
          <p>
            {resetRequestedFor ? (
              <>
                If an account exists for <strong>{resetRequestedFor}</strong>, we've sent it a link
                to choose a new password. The link expires in 1 hour.
              </>
            ) : (
              "Enter your email and we'll send you a link to choose a new password."
            )}
          </p>
        </header>
        {!resetRequestedFor && (
          <form className="word-form" onSubmit={requestReset} noValidate>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="name@example.com"
                autoFocus
              />
            </label>
            {error && (
              <p className="message message-error" role="alert">
                {error}
              </p>
            )}
            <div className="word-form-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Send reset link
              </button>
            </div>
          </form>
        )}
        <button type="button" className="btn btn-secondary" onClick={() => switchMode("signin")}>
          Back to sign in
        </button>
      </div>
    );
  }

  const handlePasskeySignIn = async () => {
    setError(null);
    setBusy(true);
    const result = await authClient.signIn.passkey();
    setBusy(false);
    if (result?.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    onSignedIn();
  };

  return (
    <div className="auth-screen">
      <header className="auth-header">
        <h1>Japanese Study App</h1>
        <p>{mode === "signin" ? "Sign in to continue." : "Create your account."}</p>
      </header>

      <div className="quiz-difficulty-select" role="tablist" aria-label="Sign in or create account">
        {(
          [
            ["signin", "Sign in"],
            ["signup", "Create account"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            className={`quiz-difficulty-btn${mode === value ? " quiz-difficulty-btn-active" : ""}`}
            onClick={() => switchMode(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <form className="word-form" onSubmit={handleSubmit} noValidate>
        {mode === "signup" && (
          <label>
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              maxLength={100}
            />
          </label>
        )}
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            // "webauthn" lets the browser offer saved passkeys right here.
            autoComplete={mode === "signin" ? "username webauthn" : "email"}
            placeholder="name@example.com"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
          />
        </label>
        {mode === "signin" && (
          <button
            type="button"
            className="link-btn auth-forgot-link"
            onClick={() => switchMode("forgot")}
          >
            Forgot your password?
          </button>
        )}
        {mode === "signup" && (
          <>
            <PasswordRules password={password} email={email} />
            <label>
              Confirm password
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          </>
        )}

        {error && (
          <p className="message message-error" role="alert">
            {error}
          </p>
        )}

        <div className="word-form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {mode === "signin" ? "Sign in" : "Create account"}
          </button>
        </div>
      </form>

      {mode === "signin" && (
        <>
          <div className="auth-divider">
            <span>or</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary auth-passkey-btn"
            onClick={handlePasskeySignIn}
            disabled={busy}
          >
            Sign in with a passkey
          </button>
          <p className="word-form-hint auth-footnote">
            No passkey yet? Sign in with your password, then add one in Settings.
          </p>
        </>
      )}
    </div>
  );
}

export default AuthScreen;
