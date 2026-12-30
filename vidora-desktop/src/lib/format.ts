export function formatDuration(seconds?: number | null) {
  if (seconds === undefined || seconds === null || Number.isNaN(seconds)) return "";
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function formatBytes(bytes?: number | null) {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

const YOUTUBE_RE =
  /https?:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be)\/[^\s<>"']+/gi;

/** Every distinct YouTube link in a block of text, in order. */
export function extractYoutubeUrls(text: string) {
  const found = (text.match(YOUTUBE_RE) ?? []).map((url) => url.replace(/[),.;]+$/, ""));
  return Array.from(new Set(found));
}

export function extractYoutubeUrl(text: string) {
  return extractYoutubeUrls(text)[0] ?? null;
}

/**
 * Playlist link behind a video opened from a playlist, if any.
 * Auto-generated mixes (RD…) have no page of their own.
 */
export function playlistUrlOf(url: string) {
  try {
    const parsed = new URL(url);
    const list = parsed.searchParams.get("list");
    if (!list || list.startsWith("RD") || parsed.pathname === "/playlist") return null;
    return `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`;
  } catch {
    return null;
  }
}

/** Parses "90", "1:30" or "0:01:30.5" into seconds; null when malformed. */
export function parseTime(text: string) {
  const value = text.trim();
  if (!/^\d+(:[0-5]?\d){0,2}(\.\d+)?$/.test(value)) return null;
  return value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

export function trimError(start: string, end: string, duration?: number | null) {
  const from = start.trim() ? parseTime(start) : 0;
  const to = end.trim() ? parseTime(end) : Infinity;
  if (from === null || to === null) return "Use a time like 1:30 or 0:01:30.";
  if (to <= from) return "The end must be after the start.";
  if (duration && from >= duration) return "The start is past the end of the video.";
  return null;
}

/** yt-dlp rate syntax: a number with an optional K, M or G. */
export function isRateLimit(text: string) {
  return /^(\d+(\.\d+)?[KMG]?)?$/i.test(text.trim());
}

/** Whole days since a yt-dlp version such as "2026.08.19". */
export function engineAgeDays(version: string) {
  const match = version.match(/^(\d{4})\.(\d{2})\.(\d{2})/);
  if (!match) return null;
  const released = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor((Date.now() - released) / 86_400_000);
}

export function extractYoutubeUrlsFromDrop(data: DataTransfer | null) {
  if (!data) return [];
  const raw = [
    data.getData("text/uri-list"),
    data.getData("text/plain"),
    data.getData("text"),
    data.getData("text/html"),
  ]
    .filter(Boolean)
    .join("\n");
  return extractYoutubeUrls(raw);
}

export function formatDate(iso?: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export type DateFilter = "all" | "today" | "week" | "month";

export function matchesDateFilter(iso: string | null | undefined, filter: DateFilter) {
  if (filter === "all" || !iso) return filter === "all";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const now = Date.now();
  if (filter === "today") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return date.getTime() >= start.getTime();
  }
  const days = filter === "week" ? 7 : 30;
  return now - date.getTime() <= days * 86_400_000;
}
