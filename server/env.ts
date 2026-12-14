import { existsSync } from "node:fs";
import path from "node:path";
import { normalizeEmail } from "../src/lib/authRules.ts";

// Node's built-in .env loader — keeps secrets out of the code and the repo.
if (existsSync(".env")) process.loadEnvFile(".env");

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

const authSecret = required("BETTER_AUTH_SECRET");
if (authSecret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must be at least 32 characters (try: openssl rand -base64 32).");
}

const smtpUrl = process.env.SMTP_URL || null;

/** First admin account, created on first start if it doesn't exist yet. */
const initialAdminEmail = process.env.INITIAL_ADMIN_EMAIL ? normalizeEmail(process.env.INITIAL_ADMIN_EMAIL) : null;
const initialAdmin = initialAdminEmail
  ? {
      email: initialAdminEmail,
      password: required("INITIAL_ADMIN_PASSWORD"),
      name: process.env.INITIAL_ADMIN_NAME || "Admin",
    }
  : null;
if (process.env.NODE_ENV === "production" && !smtpUrl) {
  // Without it nobody could confirm their email, so nobody could sign up.
  throw new Error("SMTP_URL must be set in production so confirmation emails can be sent.");
}

/**
 * Express reads a *string* "trust proxy" value as IP addresses, so "1" or
 * "true" would be taken for an address. Turn those into the number of hops /
 * a boolean that Express expects; anything else (e.g. "loopback",
 * "10.0.0.5, 10.0.0.6") stays a list of addresses.
 */
function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const value = (raw ?? "loopback").trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

export const env = {
  production: process.env.NODE_ENV === "production",
  port: Number(process.env.PORT ?? 3001),
  mongoUri: process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/japanese-study-app",
  /** The URL people open in the browser — sessions and passkeys are tied to it. */
  appUrl: (process.env.APP_URL ?? "http://localhost:5173").replace(/\/+$/, ""),
  authSecret,
  /**
   * Express "trust proxy" setting: which hops' X-Forwarded-For to believe
   * when working out a client's IP for rate limiting. "loopback" covers the
   * Vite dev proxy; behind a reverse proxy, set it to that proxy's address.
   */
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  /** e.g. smtps://user:pass@smtp.example.com:465 — null logs emails instead. */
  smtpUrl,
  mailFrom: process.env.MAIL_FROM ?? "Japanese Study App <no-reply@localhost>",
  /** Accounts with these emails become admins once their email is confirmed. */
  adminEmails: new Set(
    [...(process.env.ADMIN_EMAILS ?? "").split(","), initialAdminEmail ?? ""]
      .map(normalizeEmail)
      .filter(Boolean),
  ),
  initialAdmin,
  /** Where earlier versions kept the audit trail; any files there are imported into MongoDB on start. */
  auditLogDir: path.resolve(process.env.AUDIT_LOG_DIR || "logs/audit"),
};
