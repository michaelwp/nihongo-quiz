export type ThemePreference = "system" | "light" | "dark";
export type Theme = "light" | "dark";

// Also read by the inline script in index.html, which applies the saved
// theme before React loads so the page never flashes the wrong colors.
const STORAGE_KEY = "japanese-word-quiz:theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export function coerceThemePreference(raw: unknown): ThemePreference {
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function loadThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : "system";
  } catch {
    return "system";
  }
}

export function saveThemePreference(preference: ThemePreference): void {
  try {
    if (preference === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Storage full or blocked — the choice just won't survive a reload.
  }
}

export function systemTheme(): Theme {
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** Calls `callback` whenever the OS switches between light and dark. */
export function subscribeToSystemTheme(callback: (theme: Theme) => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  const listener = () => callback(media.matches ? "dark" : "light");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** "system" removes the override so the CSS follows prefers-color-scheme. */
export function applyThemePreference(preference: ThemePreference): void {
  const root = document.documentElement;
  if (preference === "system") delete root.dataset.theme;
  else root.dataset.theme = preference;
}
