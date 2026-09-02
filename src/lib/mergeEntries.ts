/**
 * Unions two lists of entries by an identity key (case-insensitive), instead
 * of letting one side blindly replace the other. Used when reconciling a
 * browser's local word list with the on-disk server copy on load — if the
 * two ever disagree (e.g. the server file only has stale/sample data while
 * the browser has real, unsynced entries), a naive "server wins" overwrite
 * would silently delete real user data.
 *
 * Deliberately conservative: every entry already present in `local` is kept
 * as-is, including any pre-existing duplicates within it — this function
 * only ADDS server entries whose identity isn't already in `local`. It never
 * drops or collapses anything that was already accepted onto either list on
 * its own; the only thing it filters is an exact identity match across the
 * two sides, which is the actual "same word, reconcile once" case.
 */
export function mergeEntriesById<T extends { id: string }>(
  local: T[],
  server: T[],
  identityKey: (entry: T) => string,
): T[] {
  const localKeys = new Set(
    local.map((entry) => identityKey(entry).trim().toLowerCase()),
  );
  const onlyOnServer = server.filter(
    (entry) => !localKeys.has(identityKey(entry).trim().toLowerCase()),
  );
  return [...local, ...onlyOnServer];
}
