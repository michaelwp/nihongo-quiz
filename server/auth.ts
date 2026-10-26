import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { ObjectId } from "mongodb";
import { admin } from "better-auth/plugins/admin";
import { passkey } from "@better-auth/passkey";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  normalizeEmail,
  validateEmail,
  validatePassword,
} from "../src/lib/authRules.ts";
import { db, userSettings, users } from "./db.ts";
import { env } from "./env.ts";
import { sendPasswordResetEmail, sendVerificationEmail } from "./mail.ts";
import { audit } from "./audit.ts";
import {
  LOCK_AFTER_FAILURES,
  clearLockout,
  lockedMessage,
  lockedUntil,
  recordFailedSignIn,
} from "./lockout.ts";

/** How long a sign-in lasts, from the moment of signing in. */
const SESSION_LIFETIME_SECONDS = 24 * 60 * 60;

/**
 * Sessions created before the 1-day limit (Better Auth's default was 7
 * days) are cut to 1 day from when they started, so the limit applies to
 * everyone straight away. Safe to run on every start.
 */
export async function capSessionLifetimes(): Promise<void> {
  const result = await db.collection("session").updateMany(
    {},
    [
      {
        $set: {
          expiresAt: {
            $min: ["$expiresAt", { $add: ["$createdAt", SESSION_LIFETIME_SECONDS * 1000] }],
          },
        },
      },
    ],
  );
  if (result.modifiedCount) {
    console.log(`[migrate] Shortened ${result.modifiedCount} older session(s) to the 1-day limit.`);
  }
}

/** Error code for a sign-in refused because the address is locked. */
export const ACCOUNT_LOCKED = "ACCOUNT_LOCKED";

/** Internal header carrying the resolved client IP (never trusted from clients). */
export const CLIENT_IP_HEADER = "x-app-client-ip";

/** Auth endpoints worth recording, and the audit action each one becomes. */
const AUDITED_AUTH_PATHS: Record<string, string> = {
  "/sign-up/email": "account.sign_up",
  "/sign-in/email": "auth.sign_in",
  "/passkey/verify-authentication": "auth.sign_in_passkey",
  "/verify-email": "account.email_confirmed",
  "/send-verification-email": "account.confirmation_resent",
  "/change-password": "account.password_changed",
  "/passkey/verify-registration": "passkey.added",
  "/passkey/delete-passkey": "passkey.removed",
  "/admin/set-role": "admin.role_changed",
  "/request-password-reset": "account.password_reset_requested",
};

/**
 * Reply to every reset request, whether or not the email has an account —
 * the same words Better Auth uses, so nothing reveals who is registered.
 */
const RESET_REQUESTED_MESSAGE = "If this email exists in our system, check your email for the reset link";

/** One reset email per address per minute, so nobody can flood someone's inbox. */
const RESET_COOLDOWN_MS = 60 * 1000;
const resetRequests = db.collection<{ _id: string; at: Date }>("password_reset_requests");

export async function ensureResetRequestIndexes(): Promise<void> {
  await resetRequests.createIndex({ at: 1 }, { expireAfterSeconds: 60 * 60 });
}

/**
 * One account per email, enforced by the database too — Better Auth checks
 * before creating, but two sign-ups at the same moment could both pass that
 * check. If duplicates somehow exist already, the index can't be built; the
 * server still starts and says so, rather than refusing to run.
 */
export async function ensureUserEmailIndex(): Promise<void> {
  try {
    await users.createIndex({ email: 1 }, { unique: true, name: "email_unique" });
  } catch (err) {
    console.error("[db] Couldn't make user emails unique (are there duplicate accounts?):", err);
  }
}

type AuthHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

function clientIp(ctx: AuthHookContext): string | null {
  return ctx.headers?.get(CLIENT_IP_HEADER) || null;
}

async function emailForUserId(id: unknown): Promise<string | null> {
  if (typeof id !== "string" || !ObjectId.isValid(id)) return null;
  const user = await users.findOne({ _id: new ObjectId(id) }, { projection: { email: 1 } });
  return typeof user?.email === "string" ? user.email : null;
}

/** Admin endpoints that only read — browsing the Users page isn't an action. */
const READ_ONLY_ADMIN_PATHS = new Set([
  "/admin/list-users",
  "/admin/get-user",
  "/admin/has-permission",
  "/admin/list-user-sessions",
]);

/** Records an audited auth endpoint's outcome (runs after it, success or not). */
async function auditAuthRequest(ctx: AuthHookContext): Promise<void> {
  const action =
    AUDITED_AUTH_PATHS[ctx.path] ??
    (ctx.path.startsWith("/admin/") && !READ_ONLY_ADMIN_PATHS.has(ctx.path)
      ? `admin.${ctx.path.slice("/admin/".length)}`
      : null);
  if (!action) return;

  const returned = ctx.context.returned;
  // The confirmation link answers with a redirect, which Better Auth models
  // as an APIError (302) either way; it worked only if it signed the user in.
  const failed =
    ctx.path === "/verify-email" ? !ctx.context.newSession : isAPIError(returned);
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  const user = ctx.context.newSession?.user ?? ctx.context.session?.user ?? null;
  const returnedUser = !failed ? (returned as { user?: { id?: string; email?: string } } | undefined)?.user : undefined;

  const details: Record<string, unknown> = {};
  if (failed && isAPIError(returned)) {
    const errorBody = (returned as { body?: { code?: string; message?: string } }).body;
    details.error = errorBody?.code ?? errorBody?.message ?? String(returned.status);
  }
  if (failed && ctx.path === "/verify-email") details.error = "INVALID_OR_EXPIRED_LINK";
  // Admin actions on another account name it as the target.
  let target: string | null = null;
  if (ctx.path.startsWith("/admin/") && typeof body.userId === "string") {
    target = deletedUserEmails.get(body.userId) ?? (await emailForUserId(body.userId));
    deletedUserEmails.delete(body.userId);
  }
  if (ctx.path === "/admin/set-role") {
    details.role = body.role === "admin" ? "admin" : "member";
  }
  if (ctx.path === "/passkey/verify-registration" && typeof body.name === "string") {
    details.name = body.name;
  }

  audit({
    action,
    outcome: failed ? "failure" : "success",
    actor: {
      id: user?.id ?? returnedUser?.id ?? null,
      // For a failed sign-in there's no user yet — record the email that was tried.
      email: user?.email ?? returnedUser?.email ?? (typeof body.email === "string" ? normalizeEmail(body.email) : null),
    },
    target,
    details: Object.keys(details).length ? details : undefined,
    ip: clientIp(ctx),
  });
}

/**
 * Signed-in actions refused while a password change is pending: anything
 * admin, passkey management and profile edits. Sign-in, sign-out,
 * get-session and change-password itself stay open.
 */
function isGuardedPath(path: string): boolean {
  return (
    path.startsWith("/admin/") ||
    (path.startsWith("/passkey/") &&
      path !== "/passkey/generate-authenticate-options" &&
      path !== "/passkey/verify-authentication") ||
    path === "/update-user" ||
    path === "/delete-user"
  );
}

/** Admin actions an admin may not aim at themselves (no locking yourself out). */
const SELF_PROTECTED_ADMIN_PATHS = new Set([
  "/admin/set-role",
  "/admin/ban-user",
  "/admin/remove-user",
  "/admin/impersonate-user",
]);

/** Admin actions refused against an ADMIN_EMAILS / INITIAL_ADMIN_EMAIL account. */
const CONFIGURED_ADMIN_PROTECTED_PATHS = new Set(["/admin/ban-user", "/admin/remove-user"]);

/** userId → email of an account being deleted, for its audit row. */
const deletedUserEmails = new Map<string, string>();

/**
 * Better Auth deletes the user and their sessions; this removes the rest
 * that belongs to them — sign-in methods, passkeys, settings, lockout state.
 */
async function removeUserLeftovers(ctx: AuthHookContext): Promise<void> {
  const userId = (ctx.body as { userId?: unknown } | undefined)?.userId;
  if (typeof userId !== "string" || !ObjectId.isValid(userId)) return;
  const owner = { userId: { $in: [userId, new ObjectId(userId)] } };
  await db.collection("account").deleteMany(owner);
  await db.collection("passkey").deleteMany(owner);
  await db.collection("session").deleteMany(owner);
  await userSettings.deleteOne({ _id: userId });
  const email = deletedUserEmails.get(userId);
  if (email) await clearLockout(normalizeEmail(email));
}

/** Endpoints that set a password, and which body field holds it. */
const PASSWORD_FIELDS: Record<string, string> = {
  "/sign-up/email": "password",
  "/change-password": "newPassword",
  "/reset-password": "newPassword",
  "/admin/create-user": "password",
  "/admin/set-user-password": "newPassword",
};

/** Error code for anything refused until the forced password change is done. */
export const PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";

export function isAdminEmail(email: string): boolean {
  return env.adminEmails.has(normalizeEmail(email));
}

/**
 * Creates the INITIAL_ADMIN_* account on first start. Goes through the normal
 * sign-up, so the password rules apply and a confirmation link is emailed;
 * it can't sign in until that's clicked, and must then change its password.
 */
export async function seedInitialAdmin(): Promise<void> {
  const seed = env.initialAdmin;
  if (!seed || (await users.findOne({ email: seed.email }))) return;
  try {
    await auth.api.signUpEmail({
      body: { email: seed.email, password: seed.password, name: seed.name, callbackURL: "/" },
    });
  } catch (err) {
    const reason = isAPIError(err) ? err.message : String(err);
    throw new Error(`Could not create the initial admin from INITIAL_ADMIN_*: ${reason}`);
  }
  await users.updateOne({ email: seed.email }, { $set: { mustChangePassword: true } });
  console.log(`[seed] Created the initial admin account ${seed.email} — confirmation email requested.`);
}

/**
 * Gives every confirmed ADMIN_EMAILS account the admin role (run at startup).
 * Unconfirmed ones are skipped: otherwise anyone could sign up with an admin's
 * address — without being able to read that inbox — and get admin rights.
 */
export async function promoteConfiguredAdmins(): Promise<void> {
  if (env.adminEmails.size === 0) return;
  await users.updateMany(
    { email: { $in: [...env.adminEmails] }, emailVerified: true },
    { $set: { role: "admin" } },
  );
}

async function promoteIfConfiguredAdmin(user: { email: string; emailVerified: boolean }): Promise<void> {
  if (user.emailVerified && isAdminEmail(user.email)) {
    await users.updateOne({ email: user.email }, { $set: { role: "admin" } });
  }
}

export const auth = betterAuth({
  appName: "Japanese Study App",
  baseURL: env.appUrl,
  basePath: "/api/auth",
  secret: env.authSecret,
  trustedOrigins: [env.appUrl],
  // No `client` passed, so no transactions — a standalone local mongod
  // doesn't support them.
  database: mongodbAdapter(db),
  user: {
    additionalFields: {
      // Set on the seeded first admin: they must pick their own password
      // before doing anything else. Cleared by a successful password change.
      mustChangePassword: { type: "boolean", defaultValue: false, input: false },
    },
  },
  session: {
    // A sign-in lasts exactly one day, then you sign in again. Refreshing is
    // off, so using the app doesn't push the expiry back.
    expiresIn: SESSION_LIFETIME_SECONDS,
    disableSessionRefresh: true,
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
    // New accounts must confirm their email before they can sign in.
    requireEmailVerification: true,
    // Forgot password: the reset link goes to the account's email address.
    sendResetPassword: async ({ user, url }) => {
      // Not awaited: Better Auth answers an unknown email straight away, so
      // waiting on the mail server here would make known emails measurably
      // slower — enough to tell who has an account.
      sendPasswordResetEmail(user.email, user.name, url).catch((err: unknown) => {
        console.error("[mail] password reset email failed", err);
      });
    },
    resetPasswordTokenExpiresIn: 60 * 60,
    // Whoever might have known the old password is signed out everywhere.
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({ user }) => {
      // The reset link proved they own the inbox, so a lock from wrong
      // guesses no longer applies, and a seeded temporary password is gone.
      await clearLockout(normalizeEmail(user.email));
      await users.updateOne({ email: user.email }, { $set: { mustChangePassword: false } });
      audit({
        action: "account.password_reset",
        outcome: "success",
        actor: { id: user.id, email: user.email },
        ip: null,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    // Signing in unconfirmed sends a fresh link (the old one may have expired).
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
    sendVerificationEmail: async ({ user, url }) => {
      await sendVerificationEmail(user.email, user.name, url);
    },
  },
  // On in development too, so brute-forcing a password is throttled everywhere.
  rateLimit: { enabled: true },
  advanced: {
    // Set by server/index.ts from Express's proxy-aware req.ip, overwriting
    // anything a client sent, so the rate limiter keys on the real client.
    ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
  },
  plugins: [
    // Roles: "admin" or the default "user" (shown as "Member").
    admin({
      // Shown when a disabled ("banned") account tries to sign in.
      bannedUserMessage: "This account has been disabled. Contact an admin if you think this is a mistake.",
    }),
    passkey({
      rpID: new URL(env.appUrl).hostname,
      rpName: "Japanese Study App",
      origin: env.appUrl,
    }),
  ],
  databaseHooks: {
    user: {
      create: { after: promoteIfConfiguredAdmin },
      // Only when the update is the email confirmation itself — running on
      // every update would silently undo an admin demoting this account.
      update: {
        after: async (user, ctx) => {
          if (ctx?.path === "/verify-email") await promoteIfConfiguredAdmin(user);
        },
      },
    },
  },
  hooks: {
    // The app's own email/password rules, on top of Better Auth's checks.
    before: createAuthMiddleware(async (ctx) => {
      // Logged before it runs, while the session (and so the actor) still exists.
      if (ctx.path === "/sign-out") {
        const session = await getSessionFromCtx(ctx).catch(() => null);
        if (session) {
          audit({
            action: "auth.sign_out",
            outcome: "success",
            actor: { id: session.user.id, email: session.user.email },
            ip: clientIp(ctx),
          });
        }
        return;
      }

      // Repeat reset requests for one address within a minute get the usual
      // reply but send nothing (the same for unknown addresses).
      if (ctx.path === "/request-password-reset") {
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
        if (!email) return;
        const recent = await resetRequests.findOne({
          _id: email,
          at: { $gt: new Date(Date.now() - RESET_COOLDOWN_MS) },
        });
        if (recent) {
          audit({
            action: "account.password_reset_requested",
            outcome: "success",
            actor: { id: null, email },
            details: { throttled: true },
            ip: clientIp(ctx),
          });
          return ctx.json({ status: true, message: RESET_REQUESTED_MESSAGE });
        }
        await resetRequests.updateOne({ _id: email }, { $set: { at: new Date() } }, { upsert: true });
        return;
      }

      // A locked address is refused before the password is even checked, so
      // guesses made during a lock can't succeed (or count).
      if (ctx.path === "/sign-in/email") {
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
        const until = email ? await lockedUntil(email) : null;
        if (until) {
          audit({
            action: "auth.sign_in",
            outcome: "failure",
            actor: { id: null, email },
            details: { error: ACCOUNT_LOCKED, lockedUntil: until.toISOString() },
            ip: clientIp(ctx),
          });
          // Same status as the wrong-password reply that triggers a lock.
          throw new APIError("UNAUTHORIZED", { message: lockedMessage(until), code: ACCOUNT_LOCKED });
        }
        return;
      }

      if (isGuardedPath(ctx.path)) {
        const session = await getSessionFromCtx(ctx).catch(() => null);
        // Everything except changing it waits for a required password change.
        if ((session?.user as { mustChangePassword?: boolean } | undefined)?.mustChangePassword) {
          throw new APIError("FORBIDDEN", {
            message: "Change your password first.",
            code: PASSWORD_CHANGE_REQUIRED,
          });
        }
        // Non-admins are refused before any of the checks below, whose
        // messages would otherwise reveal details about other accounts.
        if (ctx.path.startsWith("/admin/") && (session?.user as { role?: string } | undefined)?.role !== "admin") {
          throw new APIError("FORBIDDEN", { message: "Only admins can do that." });
        }
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        if (SELF_PROTECTED_ADMIN_PATHS.has(ctx.path) && session && body.userId === session.user.id) {
          throw new APIError("FORBIDDEN", {
            message: "You can't do that to your own account — ask another admin.",
          });
        }
        // Edits go through /api/admin/users/:id, which validates the email
        // and keeps the account consistent; this generic one could set any
        // field (role, emailVerified, …) unchecked.
        if (ctx.path === "/admin/update-user") {
          throw new APIError("FORBIDDEN", { message: "Edit users from Admin › Users." });
        }
        // Not used by the app, and it would let any admin act as any other
        // account (including the configured admins) — so it's switched off.
        if (ctx.path === "/admin/impersonate-user") {
          throw new APIError("FORBIDDEN", { message: "Impersonating users isn't allowed." });
        }
        const demoting = ctx.path === "/admin/set-role" && body.role !== "admin";
        if (demoting || CONFIGURED_ADMIN_PROTECTED_PATHS.has(ctx.path)) {
          const targetEmail = await emailForUserId(body.userId);
          if (targetEmail && isAdminEmail(targetEmail)) {
            throw new APIError("FORBIDDEN", {
              message: `${targetEmail} is listed in ADMIN_EMAILS / INITIAL_ADMIN_EMAIL, so it's always an active admin. Remove it there first.`,
            });
          }
        }
        // Remember who's being deleted: once they're gone, the audit row
        // (written after) can no longer look up their email.
        if (ctx.path === "/admin/remove-user" && typeof body.userId === "string") {
          const targetEmail = await emailForUserId(body.userId);
          if (targetEmail) deletedUserEmails.set(body.userId, targetEmail);
        }
      }

      const field = PASSWORD_FIELDS[ctx.path];
      if (!field) return;
      const body = (ctx.body ?? {}) as Record<string, unknown>;

      let email = typeof body.email === "string" ? body.email : "";
      if (ctx.path === "/sign-up/email" || ctx.path === "/admin/create-user") {
        const emailError = validateEmail(body.email);
        if (emailError) throw new APIError("BAD_REQUEST", { message: emailError });
      }
      if (ctx.path === "/change-password") {
        const session = await getSessionFromCtx(ctx).catch(() => null);
        email = session?.user.email ?? "";
        if (body.newPassword === body.currentPassword) {
          throw new APIError("BAD_REQUEST", {
            message: "Choose a new password that's different from the current one.",
          });
        }
      }

      if (ctx.path === "/reset-password" && typeof body.token === "string") {
        // The reset form doesn't send the email; find it from the token so
        // the "not the same as your email" rule still applies.
        const verification = await db
          .collection("verification")
          .findOne({ identifier: `reset-password:${body.token}` });
        email = (await emailForUserId(verification?.value)) ?? "";
      }

      const passwordError = validatePassword(body[field], email);
      if (passwordError) throw new APIError("BAD_REQUEST", { message: passwordError });
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/change-password" && !isAPIError(ctx.context.returned)) {
        const session = ctx.context.newSession ?? ctx.context.session;
        if (session && ObjectId.isValid(session.user.id)) {
          await users.updateOne(
            { _id: new ObjectId(session.user.id) },
            { $set: { mustChangePassword: false } },
          );
        }
      }
      if (ctx.path === "/admin/remove-user" && !isAPIError(ctx.context.returned)) {
        await removeUserLeftovers(ctx);
      }
      // Fire and forget, like every audit write.
      void auditAuthRequest(ctx).catch((err) => console.error("[audit] auth request", ctx.path, err));
      await applySignInLockout(ctx);
    }),
  },
});

/**
 * After a password or passkey sign-in: a wrong password counts towards a
 * lock (and, if it triggers one, the reply says so straight away); any
 * successful sign-in clears the address's failures and lock history.
 */
async function applySignInLockout(ctx: AuthHookContext): Promise<void> {
  const returned = ctx.context.returned;
  const failed = isAPIError(returned);
  if (!failed && (ctx.path === "/sign-in/email" || ctx.path === "/passkey/verify-authentication")) {
    const email = ctx.context.newSession?.user.email;
    if (email) await clearLockout(normalizeEmail(email));
    return;
  }
  if (ctx.path !== "/sign-in/email" || !failed) return;
  // Only a wrong password counts — not "confirm your email first", which
  // means the password was right.
  const code = (returned as { body?: { code?: string } }).body?.code;
  if (code !== "INVALID_EMAIL_OR_PASSWORD") return;
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  if (typeof body.email !== "string") return;
  const email = normalizeEmail(body.email);

  const lock = await recordFailedSignIn(email);
  if (!lock) return;
  audit({
    action: "auth.account_locked",
    outcome: "success",
    actor: { id: null, email },
    details: { minutes: lock.minutes, lockCount: lock.lockCount, afterFailures: LOCK_AFTER_FAILURES },
    ip: clientIp(ctx),
  });
  throw new APIError("UNAUTHORIZED", { message: lockedMessage(lock.until), code: ACCOUNT_LOCKED });
}
