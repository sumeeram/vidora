import { create } from "zustand";
import { api } from "../lib/api";
import { shouldLoadBrowserDemo } from "../lib/demoPreview";
import type { AudioTarget, ConversionProfile, LocalMedia, VideoTarget } from "../types";
import { useApp } from "./app";

export const filename = (path: string) => path.split(/[\\/]/).pop() ?? path;

interface Draft {
  files: LocalMedia[];
  inspecting: number;
  submitting: boolean;
  mode: "video" | "audio";
  video: VideoTarget;
  audio: AudioTarget;
  quality: ConversionProfile["quality"];
  maxHeight: number | null;
  bitrate: number;
  mute: boolean;
  normalize: boolean;
  start: string;
  end: string;
  folder: string;
}

// Keep the selection and edit settings when switching pages.
export const useConverter = create<Draft>(() => ({
  files: [],
  inspecting: 0,
  submitting: false,
  mode: "video",
  video: "mp4",
  audio: "mp3",
  quality: "balanced",
  maxHeight: null,
  bitrate: 192,
  mute: false,
  normalize: false,
  start: "",
  end: "",
  folder: "",
}));

export function clearFiles() {
  useConverter.setState({ files: [], start: "", end: "" });
}

function demoFile(path: string): LocalMedia {
  const video = !path.endsWith(".mp3");
  return {
    path,
    size: video ? 184_000_000 : 7_400_000,
    duration: video ? 624 : 246,
    video: video ? "1920×1080 H264" : null,
    audio: video ? "AAC" : "MP3",
  };
}

// Probe one file at a time, even when several batches are dropped in succession.
const pending = new Set<string>();
export async function addFiles(paths: string[]) {
  const draft = useConverter.getState();
  if (draft.submitting) return;
  for (const path of paths) {
    if (!draft.files.some((file) => file.path === path)) pending.add(path);
  }
  useConverter.setState({ inspecting: pending.size });
  if (draft.inspecting) return;
  for (const path of pending) {
    try {
      const file = shouldLoadBrowserDemo() ? demoFile(path) : await api.inspectMedia(path);
      useConverter.setState(({ files, mode }) => ({
        files: [...files, file],
        mode: !files.length && !file.video ? "audio" : mode,
      }));
    } catch (err) {
      useApp.getState().pushToast({
        title: `Could not add ${filename(path)}`, body: String(err), tone: "error",
      });
    } finally {
      pending.delete(path);
      useConverter.setState({ inspecting: pending.size });
    }
  }
}
