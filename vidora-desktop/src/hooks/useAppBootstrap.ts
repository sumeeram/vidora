import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";
import { api } from "../lib/api";
import { checkForAppUpdate, installAppUpdate } from "../lib/updater";
import { applyBrowserDemo, shouldLoadBrowserDemo } from "../lib/demoPreview";
import { useApp } from "../store/app";
import { isThemeMode, useTheme } from "../store/theme";
import { attempt } from "../lib/actions";
import type { Job } from "../types";

export function useAppBootstrap() {
  const setSettings = useApp((s) => s.setSettings);
  const setSidecar = useApp((s) => s.setSidecar);
  const setQueue = useApp((s) => s.setQueue);
  const setHistory = useApp((s) => s.setHistory);
  const setFavorites = useApp((s) => s.setFavorites);

  useEffect(() => {
    let disposed = false;
    const unlisten: (() => void)[] = [];
    const track = (stop: () => void) => {
      if (disposed) stop();
      else unlisten.push(stop);
    };

    async function boot() {
      if (shouldLoadBrowserDemo()) {
        applyBrowserDemo();
        return;
      }
      if (!isTauri()) {
        setSidecar({
          ready: false,
          message:
            "You are viewing Vidora in a browser. Downloads only work in the desktop app: run npm run tauri dev.",
        });
        return;
      }

      // Subscribe before loading, so no change slips in between.
      track(await listen<Job[]>("queue:update", (event) => setQueue(event.payload)));
      track(
        await listen("history:update", async () => {
          setHistory(await api.getHistory());
        }),
      );

      const [settings, sidecar, queue, history, favorites] = await Promise.all([
        api.getSettings(),
        api.sidecarStatus(),
        api.getQueue(),
        api.getHistory(),
        api.getFavorites(),
      ]);
      setSettings(settings);
      if (isThemeMode(settings.theme)) useTheme.getState().setMode(settings.theme);
      setSidecar(sidecar);
      setQueue(queue);
      setHistory(history);
      setFavorites(favorites);

      if (disposed) return;

      const paused = queue.filter((job) => job.status === "paused").length;
      if (paused > 0) {
        useApp.getState().pushToast({
          title: `${paused} unfinished ${paused === 1 ? "job" : "jobs"}`,
          body: "Downloads resume and conversions restart from the beginning.",
          actionLabel: "Resume",
          onAction: () => void attempt("Could not resume", api.resumeAll),
        });
      }

      if (!(await isPermissionGranted())) {
        await requestPermission();
      }

      if (!import.meta.env.DEV) {
        try {
          const update = await checkForAppUpdate();
          if (update) {
            useApp.getState().pushToast({
              title: `Vidora ${update.version} is available`,
              body: "Install now, or check Settings later.",
              actionLabel: "Install",
              onAction: () => {
                void installAppUpdate(update).catch((err) => {
                  useApp.getState().pushToast({
                    title: "Update failed",
                    body: String(err),
                    tone: "error",
                  });
                });
              },
            });
          }
        } catch (err) {
          console.warn("Launch update check skipped", err);
        }
      }
    }

    void boot().catch((err) => {
      console.error(err);
      useApp.getState().pushToast({
        title: "Vidora did not start correctly",
        body: String(err),
        tone: "error",
      });
    });

    return () => {
      disposed = true;
      unlisten.forEach((stop) => stop());
    };
  }, [setFavorites, setHistory, setQueue, setSettings, setSidecar]);
}
