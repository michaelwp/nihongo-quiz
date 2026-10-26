import { rateLimit } from "express-rate-limit";
import type { Request } from "express";

// Limits for the app's own API, per client IP (Express's req.ip, which honours
// TRUST_PROXY). Sign-in, sign-up and the rest of /api/auth have Better Auth's
// own, stricter limits, so they're skipped here. Counters live in memory:
// fine for one server process; several would each count separately.

const MINUTE = 60 * 1000;

/** Not counted: Better Auth's routes, and container health checks. */
function isExempt(req: Request): boolean {
  return req.path.startsWith("/auth/") || req.path === "/health";
}

const common = {
  standardHeaders: "draft-8" as const, // tells clients their remaining budget
  legacyHeaders: false,
};

/** Every app API request: generous enough for normal use, stops scripted floods. */
export const apiLimiter = rateLimit({
  ...common,
  windowMs: MINUTE,
  limit: 300,
  skip: isExempt,
  message: { error: "Too many requests. Please slow down and try again in a minute." },
});

/** Saves (word list, settings, events): far fewer needed than reads. */
export const writeLimiter = rateLimit({
  ...common,
  windowMs: MINUTE,
  limit: 60,
  skip: (req) => isExempt(req) || ["GET", "HEAD", "OPTIONS"].includes(req.method),
  message: { error: "Too many changes in a short time. Please wait a moment and try again." },
});

/** Finished-quiz events: open to guests, so tightest — keeps the audit trail from being flooded. */
export const quizEventLimiter = rateLimit({
  ...common,
  windowMs: 10 * MINUTE,
  limit: 30,
  message: { error: "Too many quiz events." },
});
