import { invoke } from "@tauri-apps/api/core";
import type {
  ConversionProfile,
  LocalMedia,
  FavoriteItem,
  HistoryItem,
  Job,
  JobOptions,
  FormatSpec,
  MediaInfo,
  Settings,
  SidecarStatus,
} from "../types";

export interface EnqueueShape {
  url: string;
  title: string;
  thumbnail?: string | null;
  channel?: string | null;
  videoId?: string | null;
  format: FormatSpec;
  options: JobOptions;
}

export const api = {
  inspectMedia: (path: string) => invoke<LocalMedia>("inspect_media", { path }),
  enqueueConversions: (files: LocalMedia[], profile: ConversionProfile, outputDir: string) =>
    invoke<void>("enqueue_conversions", { files, profile, outputDir }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  sidecarStatus: () => invoke<SidecarStatus>("sidecar_status"),
  fetchInfo: (url: string) => invoke<MediaInfo>("fetch_info", { url }),
  enqueue: (request: EnqueueShape) => invoke<Job>("enqueue", { request }),
  enqueueBatch: (requests: EnqueueShape[]) =>
    invoke<Job[]>("enqueue_batch", { requests }),
  getQueue: () => invoke<Job[]>("get_queue"),
  pauseJob: (id: string) => invoke<void>("pause_job", { id }),
  resumeJob: (id: string) => invoke<void>("resume_job", { id }),
  cancelJob: (id: string) => invoke<void>("cancel_job", { id }),
  retryJob: (id: string) => invoke<void>("retry_job", { id }),
  moveJob: (id: string, to: "top" | "up" | "down") => invoke<void>("move_job", { id, to }),
  pauseAll: () => invoke<void>("pause_all"),
  resumeAll: () => invoke<void>("resume_all"),
  removeJobs: (ids: string[]) => invoke<void>("remove_jobs", { ids }),
  getHistory: () => invoke<HistoryItem[]>("get_history"),
  clearHistory: () => invoke<void>("clear_history"),
  deleteHistory: (id: string, deleteFile: boolean) =>
    invoke<void>("delete_history", { id, deleteFile }),
  getFavorites: () => invoke<FavoriteItem[]>("get_favorites"),
  toggleFavorite: (payload: {
    url: string;
    title: string;
    thumbnail?: string | null;
    channel?: string | null;
    videoId?: string | null;
  }) => invoke<boolean>("toggle_favorite", payload),
  isFavorite: (url: string, videoId?: string | null) =>
    invoke<boolean>("is_favorite", { url, videoId }),
  engineVersion: () => invoke<string>("engine_version"),
  updateYtdlp: () => invoke<string>("update_ytdlp"),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  defaultFolder: () => invoke<string>("default_folder"),
  openDownloadFolder: async (dir?: string | null) => {
    const path = dir?.trim() || (await invoke<string>("default_folder"));
    return invoke<void>("open_path", { path });
  },
};
