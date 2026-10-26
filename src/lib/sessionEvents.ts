/** Fired when the server says we're not signed in any more (session revoked or expired). */
export const UNAUTHORIZED_EVENT = "app:unauthorized";

export function notifyUnauthorized(): void {
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}
