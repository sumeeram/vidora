import { create } from "zustand";

export type ThemeMode = "system" | "vidora-dark" | "vidora-light";

const KEY = "vidora-theme";
const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "vidora-dark" || value === "vidora-light";
}

function applyTheme(mode: ThemeMode) {
  const theme =
    mode === "system" ? (prefersDark.matches ? "vidora-dark" : "vidora-light") : mode;
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(KEY, mode);
}

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

const stored = localStorage.getItem(KEY);
const initial: ThemeMode = isThemeMode(stored) ? stored : "vidora-dark";
applyTheme(initial);

export const useTheme = create<ThemeState>((set) => ({
  mode: initial,
  setMode: (mode) => {
    applyTheme(mode);
    set({ mode });
  },
}));

prefersDark.addEventListener("change", () => {
  if (useTheme.getState().mode === "system") applyTheme("system");
});
