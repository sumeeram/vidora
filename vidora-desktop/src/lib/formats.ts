import { FORMAT_PRESETS, type FormatInfo, type FormatSpec, type MediaInfo } from "../types";

function presetHeight(preset: FormatSpec) {
  const height = Number(preset.id);
  return Number.isFinite(height) ? height : null;
}

function maxHeight(info: MediaInfo | null) {
  if (!info || info.kind === "playlist") return null;
  return Math.max(0, ...info.formats.map((format) => format.height ?? 0)) || null;
}

/** False when a smaller preset already covers everything this video offers. */
export function isPresetUseful(preset: FormatSpec, info: MediaInfo | null) {
  const height = presetHeight(preset);
  const max = maxHeight(info);
  if (!height || !max || height <= max) return true;
  return !FORMAT_PRESETS.some((other) => {
    const otherHeight = presetHeight(other);
    return otherHeight !== null && otherHeight < height && otherHeight >= max;
  });
}

/** The preferred preset, or the best one the video can actually fill. */
export function pickPreset(id: string, info: MediaInfo | null) {
  const wanted = FORMAT_PRESETS.find((preset) => preset.id === id) ?? FORMAT_PRESETS[4];
  if (isPresetUseful(wanted, info)) return wanted;
  const usable = FORMAT_PRESETS.filter((p) => presetHeight(p) && isPresetUseful(p, info));
  return usable[usable.length - 1] ?? wanted;
}

export function fromRawFormat(raw: FormatInfo): FormatSpec {
  return {
    id: raw.id,
    label: raw.label,
    kind: "custom",
    selector: raw.hasVideo && !raw.hasAudio ? `${raw.id}+bestaudio` : raw.id,
    ext: raw.ext,
  };
}

/** Rough download size, or null when YouTube does not report one. */
export function estimateSize(info: MediaInfo, format: FormatSpec) {
  const biggest = (list: FormatInfo[]) => Math.max(0, ...list.map((f) => f.filesize ?? 0));
  const audio = biggest(info.formats.filter((f) => f.hasAudio && !f.hasVideo));
  if (format.kind === "audio") return null; // Converted, so the source size says little.
  if (format.kind === "custom") {
    const raw = info.formats.find((f) => f.id === format.id);
    if (!raw?.filesize) return null;
    return raw.filesize + (raw.hasVideo && !raw.hasAudio ? audio : 0);
  }
  const limit = presetHeight(format) ?? Infinity;
  const videos = info.formats.filter((f) => f.hasVideo && (f.height ?? 0) <= limit);
  const top = Math.max(0, ...videos.map((f) => f.height ?? 0));
  const video = biggest(videos.filter((f) => f.height === top));
  return video ? video + audio : null;
}
