import { useCallback, useEffect, useState } from "react";

export type QlfTheme =
  | "light"
  | "dark"
  | "minimalist-flat"
  | "minimalist-flat-dark";

export type QlfThemeMode = "light" | "dark";
export type QlfThemeStyle = "default" | "minimalist-flat";

export const THEME_STORAGE_KEY = "pitwall.theme";

export const THEME_OPTIONS: ReadonlyArray<QlfTheme> = [
  "light",
  "dark",
  "minimalist-flat",
  "minimalist-flat-dark",
];

export function isQlfTheme(value: unknown): value is QlfTheme {
  return (
    typeof value === "string" &&
    (THEME_OPTIONS as ReadonlyArray<string>).includes(value)
  );
}

export function getThemeMode(theme: QlfTheme): QlfThemeMode {
  return theme === "dark" || theme === "minimalist-flat-dark" ? "dark" : "light";
}

export function getThemeStyle(theme: QlfTheme): QlfThemeStyle {
  return theme.startsWith("minimalist-flat") ? "minimalist-flat" : "default";
}

function readInitialTheme(): QlfTheme {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isQlfTheme(saved)) return saved;
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return "light";
}

function applyThemeToDocument(theme: QlfTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const mode = getThemeMode(theme);
  root.dataset.theme = mode;
  root.dataset.themeStyle = getThemeStyle(theme);
  root.classList.toggle("light", mode === "light");
  root.classList.toggle("dark", mode === "dark");
}

export function useTheme() {
  const [theme, setThemeState] = useState<QlfTheme>(readInitialTheme);

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  const setTheme = useCallback((next: QlfTheme) => {
    if (isQlfTheme(next)) setThemeState(next);
  }, []);

  return { theme, setTheme };
}
