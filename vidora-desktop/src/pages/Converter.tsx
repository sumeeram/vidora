import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowRightLeft, AudioLines, FileAudio, FileVideo, FolderOpen, Plus,
  Scissors, ShieldCheck, SlidersHorizontal, Video, X,
} from "lucide-react";
import clsx from "clsx";
import { PageHeader } from "../components/PageHeader";
import { attempt } from "../lib/actions";
import { api } from "../lib/api";
import { shouldLoadBrowserDemo } from "../lib/demoPreview";
import { formatBytes, formatDuration, parseTime, trimError } from "../lib/format";
import { useApp } from "../store/app";
import { addFiles, clearFiles, filename, useConverter } from "../store/converter";
import type { AudioTarget, ConversionProfile, VideoTarget } from "../types";

const videoFormats = { mp4: "MP4 · H.264", mkv: "MKV · H.264", mov: "MOV · H.264", webm: "WebM · VP9" };
const audioFormats = { mp3: "MP3", m4a: "M4A · AAC", opus: "Opus", flac: "FLAC · Lossless", wav: "WAV · 16-bit PCM" };
const extensions = [
  ...Object.keys(videoFormats), ...Object.keys(audioFormats),
  "m4v", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "m2ts", "3gp",
  "aac", "ogg", "oga", "ogv", "weba", "wma", "aif", "aiff", "m4b",
];
const update = useConverter.setState;

async function browse() {
  if (shouldLoadBrowserDemo()) {
    return addFiles(["C:\\Users\\Demo\\Videos\\Vidora\\coastal.mp4"]);
  }
  await attempt("Could not select files", async () => {
    const paths = await open({ multiple: true, filters: [{ name: "Video and audio", extensions }] });
    if (paths) await addFiles(paths);
  });
}

function Sources() {
  const { files, inspecting, submitting, mode } = useConverter();
  const [dragging, setDragging] = useState(false);
  const desktop = isTauri();
  useEffect(() => {
    if (!desktop) return;
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      setDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") void addFiles(payload.paths);
    });
    return () => { void stop.then((unlisten) => unlisten()); };
  }, [desktop]);

  return (
    <div className="surface min-w-0 p-5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="font-display font-semibold">Source files</h2>
        {files.length > 0 && (
          <button className="btn btn-ghost btn-xs text-muted" onClick={clearFiles} disabled={!!inspecting || submitting}>
            Clear all
          </button>
        )}
      </div>
      <button
        type="button"
        className={clsx(
          "mt-4 flex w-full cursor-pointer items-center justify-center rounded-xl border border-dashed text-sm transition-colors hover:border-primary hover:bg-primary/10 disabled:cursor-default",
          dragging ? "border-primary bg-primary/15" : "border-primary/45 bg-primary/4",
          files.length ? "gap-2 py-3 font-semibold text-primary" : "min-h-56 flex-col gap-2 px-3 py-7",
        )}
        onClick={() => void browse()}
        disabled={submitting || (!desktop && !shouldLoadBrowserDemo())}
      >
        {files.length ? <><Plus size={16} /> Add more files</> : (
          <>
            <span aria-hidden className="relative mb-2 h-16 w-24">
              <span className="absolute top-1 left-2 grid h-14 w-12 -rotate-12 place-items-center rounded-xl border border-secondary/40 bg-base-100 text-secondary shadow-sm">
                <FileAudio size={25} />
              </span>
              <span className="absolute top-1 right-2 grid h-14 w-12 rotate-12 place-items-center rounded-xl border border-primary/40 bg-base-100 text-primary shadow-sm">
                <FileVideo size={25} />
              </span>
            </span>
            <span className="font-display text-base font-semibold">Drop video or audio files here</span>
            <span className="text-xs text-muted">Choose one file or convert a batch</span>
            <span className="btn btn-primary btn-sm mt-3"><Plus size={15} /> {shouldLoadBrowserDemo() ? "Add sample file" : "Choose files"}</span>
          </>
        )}
      </button>
      {!desktop && <p className="mt-3 text-xs text-warning">Preview only. Open Vidora on Windows to convert files.</p>}
      {!!inspecting && <p className="mt-3 text-xs text-muted" role="status">Reading media · {inspecting} remaining</p>}
      {files.length > 0 && (
        <>
          <ul className="mt-2 max-h-64 divide-y divide-base-content/10 overflow-x-hidden overflow-y-auto">
            {files.map((file) => {
              const Icon = file.video ? FileVideo : FileAudio;
              const incompatible = mode === "video" ? !file.video : !file.audio;
              return (
                <li className="flex items-center gap-3 py-3" key={file.path}>
                  <Icon size={22} className={clsx("shrink-0", incompatible ? "text-warning" : "text-primary")} />
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="truncate text-sm font-semibold" title={file.path}>{filename(file.path)}</p>
                    <p className="mt-1 text-muted tabular-nums">
                      {[formatDuration(file.duration), formatBytes(file.size), file.video, file.audio].filter(Boolean).join(" · ")}
                    </p>
                    {incompatible && <p className="mt-1 text-warning">No {mode} track</p>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-square shrink-0"
                    aria-label={`Remove ${filename(file.path)}`}
                    title="Remove file"
                    disabled={submitting}
                    onClick={() => files.length === 1 ? clearFiles() : update({ files: files.filter((f) => f !== file) })}
                  >
                    <X size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-base-content/10 pt-3 text-xs text-muted">
            {files.length} {files.length === 1 ? "file" : "files"} · {formatBytes(files.reduce((sum, f) => sum + f.size, 0))}
          </p>
        </>
      )}
    </div>
  );
}

function Trim() {
  const { start, end, files } = useConverter();
  const from = parseTime(start) ?? 0;
  const to = parseTime(end) ?? Infinity;
  const duration = files[0]?.duration;
  const length = Math.min(to, duration ?? Infinity) - from;
  return (
    <div className="surface p-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-display text-sm font-semibold"><Scissors size={16} /> Trim</h2>
        {start || end ? (
          <button className="btn btn-ghost btn-xs" onClick={() => update({ start: "", end: "" })}>Reset</button>
        ) : <span className="text-xs text-muted">Optional</span>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {(["start", "end"] as const).map((key) => (
          <label key={key} className="text-xs font-semibold">
            {key === "start" ? "Start" : "End"}
            <input
              className="input input-sm mt-1.5 w-full tabular-nums"
              placeholder={key === "start" ? "0:00" : "End of file"}
              value={key === "start" ? start : end}
              onChange={(e) => update({ [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">
        {files.length === 1 && Number.isFinite(length) && length > 0 && !trimError(start, end)
          ? `Output duration · ${formatDuration(length)}`
          : "Use seconds or mm:ss. Times apply to every file."}
      </p>
    </div>
  );
}

export default function Converter() {
  const navigate = useNavigate();
  const defaultFolder = useApp((s) => s.settings.outputDir);
  const draft = useConverter();
  const { mode, video, audio, maxHeight, quality, bitrate, start, end, files, inspecting, submitting } = draft;
  const isVideo = mode === "video";
  const target = isVideo ? video : audio;
  const folder = draft.folder || defaultFolder;
  const mute = isVideo && draft.mute;
  const sound = !mute && (!files.length || files.some((f) => f.audio));
  const error = trimError(start, end)
    || (files.some((f) => f.duration != null && (parseTime(start) ?? 0) >= f.duration)
      ? "The start time must be before the end of every file." : null)
    || (files.some((f) => !f[mode]) ? `Some files have no ${mode} track. Remove them or switch output type.` : null);

  async function submit() {
    if (error || !files.length || submitting || inspecting || !isTauri()) return;
    const profile: ConversionProfile = {
      target, quality, maxHeight, bitrate, mute, normalize: sound && draft.normalize,
      start: parseTime(start) ?? 0, end: parseTime(end),
    };
    update({ submitting: true });
    const ok = await attempt("Could not queue conversions", () => api.enqueueConversions(files, profile, folder));
    update({ submitting: false });
    if (ok) {
      clearFiles();
      navigate("/queue");
    }
  }

  async function pickFolder() {
    const path = await open({ directory: true, defaultPath: folder || undefined });
    if (path) update({ folder: path });
  }

  return (
    <section>
      <PageHeader title="Converter" description="Convert files, extract audio or trim clips on your device.">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-primary">
          <ShieldCheck size={16} /> Offline processing
        </span>
      </PageHeader>
      <div className="mt-5 grid items-start gap-4 min-[940px]:grid-cols-[minmax(0,1fr)_minmax(19rem,42%)]">
        <div className="grid min-w-0 gap-4">
          <Sources />
          <Trim />
        </div>
        <div className="surface min-w-0 p-5">
          <h2 className="flex items-center gap-2 font-display font-semibold">
            <SlidersHorizontal size={17} className="text-primary" /> Output settings
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-base-200 p-1">
            {(["video", "audio"] as const).map((kind) => (
              <button
                key={kind}
                className={clsx("btn btn-sm", mode === kind ? "btn-primary" : "btn-ghost text-muted")}
                aria-pressed={mode === kind}
                onClick={() => update({ mode: kind })}
              >
                {kind === "video" ? <><Video size={15} /> Video</> : <><AudioLines size={15} /> Audio</>}
              </button>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 text-xs font-semibold">
            <label className="col-span-2">
              Format
              <select
                className="select mt-1.5 w-full"
                value={target}
                onChange={(e) => update(isVideo ? { video: e.target.value as VideoTarget } : { audio: e.target.value as AudioTarget })}
              >
                {Object.entries(isVideo ? videoFormats : audioFormats).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </label>
            {isVideo && (
              <>
                <label>
                  Max height
                  <select className="select select-sm mt-1.5 w-full" value={maxHeight ?? ""} onChange={(e) => update({ maxHeight: Number(e.target.value) || null })}>
                    <option value="">Original</option>
                    {[2160, 1440, 1080, 720, 480].map((h) => <option key={h} value={h}>{h}p</option>)}
                  </select>
                </label>
                <label>
                  Video quality
                  <select className="select select-sm mt-1.5 w-full" value={quality} onChange={(e) => update({ quality: e.target.value as ConversionProfile["quality"] })}>
                    <option value="high">High</option>
                    <option value="balanced">Balanced</option>
                    <option value="compact">Compact</option>
                  </select>
                </label>
              </>
            )}
            {sound && target !== "flac" && target !== "wav" && (
              <label className="col-span-2 flex items-center justify-between gap-2">
                Audio bitrate
                <select className="select select-sm w-32" value={bitrate} onChange={(e) => update({ bitrate: Number(e.target.value) })}>
                  {[96, 128, 192, 256, 320].map((rate) => <option key={rate} value={rate}>{rate} kbps</option>)}
                </select>
              </label>
            )}
            {isVideo && (
              <label className="col-span-2 flex cursor-pointer items-center justify-between">
                Remove audio
                <input type="checkbox" className="toggle toggle-primary toggle-sm" checked={draft.mute} onChange={(e) => update({ mute: e.target.checked })} />
              </label>
            )}
            {sound && (
              <label className="col-span-2 flex cursor-pointer items-center justify-between">
                Normalize volume
                <input type="checkbox" className="toggle toggle-primary toggle-sm" checked={draft.normalize} onChange={(e) => update({ normalize: e.target.checked })} />
              </label>
            )}
          </div>
          <div className="mt-5 border-t border-base-content/10 pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">Save to</span>
              {draft.folder && <button className="btn btn-ghost btn-xs" onClick={() => update({ folder: "" })}>Use default</button>}
            </div>
            <button className="btn btn-sm mt-2 w-full justify-start" title={folder} disabled={!isTauri()} onClick={() => void attempt("Could not select folder", pickFolder)}>
              <FolderOpen size={15} className="shrink-0" />
              <span className="truncate text-xs">{folder || "Choose folder"}</span>
            </button>
            <p className="mt-2 text-xs text-muted">Original files stay untouched.</p>
          </div>
          {error && <p className="mt-3 text-xs text-warning" role="alert">{error}</p>}
          <button
            className="btn btn-primary mt-5 w-full"
            disabled={!files.length || !!error || !!inspecting || submitting || !folder || !isTauri()}
            onClick={() => void submit()}
          >
            <ArrowRightLeft size={16} />
            {submitting ? "Adding to queue…" : `Convert${files.length > 1 ? ` ${files.length} files` : ""} to ${target.toUpperCase()}`}
          </button>
        </div>
      </div>
    </section>
  );
}
