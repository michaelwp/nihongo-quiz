import { createAuthClient } from "better-auth/react";
import { adminClient, inferAdditionalFields } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

// Same origin as the app (Vite proxies /api in development), so the session
// cookie is first-party and no base URL is needed.
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [
    adminClient(),
    passkeyClient(),
    // Mirrors server/auth.ts's user.additionalFields.
    inferAdditionalFields({ user: { mustChangePassword: { type: "boolean", input: false } } }),
  ],
});

export type SessionUser = NonNullable<
  ReturnType<typeof authClient.useSession>["data"]
>["user"];

export function isAdmin(user: SessionUser): boolean {
  return user.role === "admin";
}

/** Better Auth errors carry a message; fall back to something readable. */
export function authErrorMessage(error: { message?: string } | null | undefined): string {
  return error?.message || "Something went wrong. Please try again.";
}
