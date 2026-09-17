/**
 * Unions two lists of entries by an identity key (case-insensitive), instead
 * of letting one side blindly replace the other. Used when reconciling a
 * browser's local word list with the on-disk server copy on load.
 *
 * The server file is the app's documented durable source of truth (every
 * edit writes through to it), so on a genuine conflict — the same identity
 * present on both sides — the SERVER version wins. `local` (whatever a tab
 * had cached in localStorage before this hydration ran) only contributes
 * entries the server doesn't have at all yet, i.e. real new/unsynced data
 * from a session where the write-through never reached the server (offline,
 * or the route was briefly unreachable). This function used to prefer
 * `local` unconditionally, which meant a single stale tab could silently
 * overwrite already-correct server data and then re-persist the stale
 * version — permanently losing the real edit. Never drops or collapses
 * anything already accepted onto either list on its own; the only thing
 * filtered is an exact identity match across the two sides.
 */
export function mergeEntriesById<T extends { id: string }>(
  local: T[],
  server: T[],
  identityKey: (entry: T) => string,
): T[] {
  const serverKeys = new Set(
    server.map((entry) => identityKey(entry).trim().toLowerCase()),
  );
  const onlyOnLocal = local.filter(
    (entry) => !serverKeys.has(identityKey(entry).trim().toLowerCase()),
  );
  return [...server, ...onlyOnLocal];
}
