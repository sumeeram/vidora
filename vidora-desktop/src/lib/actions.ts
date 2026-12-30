import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api } from "./api";
import { useApp } from "../store/app";
import { isThemeMode, useTheme } from "../store/theme";
import type { Settings } from "../types";

/** Runs a backend call and reports a failure as a toast. Returns true on success. */
export async function attempt(failTitle: string, action: () => Promise<unknown>) {
  try {
    await action();
    return true;
  } catch (err) {
    useApp.getState().pushToast({ title: failTitle, body: String(err), tone: "error" });
    return false;
  }
}

/** Applies a settings change at once, then saves it; reverts if saving fails. */
export async function updateSettings(patch: Partial<Settings>) {
  const { settings: before, setSettings } = useApp.getState();
  const modeBefore = useTheme.getState().mode;
  const next = { ...before, ...patch };
  setSettings(next);
  if (isThemeMode(patch.theme)) useTheme.getState().setMode(patch.theme);
  const saved = await attempt("Could not save settings", () => api.saveSettings(next));
  if (!saved) {
    setSettings(before);
    useTheme.getState().setMode(modeBefore);
  }
}

let copiedHere = "";

/** Links copied from inside Vidora should not trigger the clipboard prompt. */
export function wasCopiedHere(url: string) {
  return url === copiedHere;
}

export async function copyLink(url: string) {
  copiedHere = url;
  if (await attempt("Could not copy link", () => writeText(url))) {
    useApp.getState().pushToast({ title: "Link copied", tone: "success" });
  }
}

export async function toggleFavorite(item: {
  url: string;
  title: string;
  thumbnail?: string | null;
  channel?: string | null;
  videoId?: string | null;
}) {
  await attempt("Could not update favorites", async () => {
    await api.toggleFavorite({
      url: item.url,
      title: item.title,
      thumbnail: item.thumbnail,
      channel: item.channel,
      videoId: item.videoId,
    });
    useApp.getState().setFavorites(await api.getFavorites());
  });
}

export function openDownloadFolder() {
  return attempt("Could not open folder", () =>
    api.openDownloadFolder(useApp.getState().settings.outputDir),
  );
}
