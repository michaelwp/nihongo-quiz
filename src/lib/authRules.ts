// Account rules, shared by the sign-up/change-password forms (instant
// feedback) and the server (the actual enforcement — see server/auth.ts).

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
const EMAIL_MAX_LENGTH = 254;

// Deliberately simple: something@something.tld, no spaces. Anything stricter
// tends to reject real addresses.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Returns an error message, or null if the email is acceptable. */
export function validateEmail(email: unknown): string | null {
  if (typeof email !== "string" || !email.trim()) return "Enter your email address.";
  const normalized = normalizeEmail(email);
  if (normalized.length > EMAIL_MAX_LENGTH) return "That email address is too long.";
  if (!EMAIL_PATTERN.test(normalized)) return "Enter a valid email address, like name@example.com.";
  return null;
}

export interface PasswordRule {
  label: string;
  test: (password: string, email: string) => boolean;
  /** Can only be checked once the email is known (always passes without it). */
  needsEmail?: boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
  {
    label: `${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters`,
    test: (p) => p.length >= PASSWORD_MIN_LENGTH && p.length <= PASSWORD_MAX_LENGTH,
  },
  { label: "At least one letter", test: (p) => /\p{L}/u.test(p) },
  { label: "At least one number", test: (p) => /\p{N}/u.test(p) },
  {
    label: "Not the same as your email",
    test: (p, email) => !email || p.trim().toLowerCase() !== normalizeEmail(email),
    needsEmail: true,
  },
];

/** Returns the first broken rule as an error message, or null if the password passes. */
export function validatePassword(password: unknown, email = ""): string | null {
  if (typeof password !== "string" || !password) return "Enter a password.";
  const broken = PASSWORD_RULES.find((rule) => !rule.test(password, email));
  return broken ? `Password must meet this rule: ${broken.label.toLowerCase()}.` : null;
}
