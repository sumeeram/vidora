import { ClipboardEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRightLeft, ClipboardPaste, Download, Link2, ListVideo, Search, Star } from "lucide-react";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { AdvancedOptions } from "../components/AdvancedOptions";
import { EmptyState } from "../components/EmptyState";
import { FormatPicker } from "../components/FormatPicker";
import { IconButton } from "../components/IconButton";
import { MediaRow } from "../components/MediaRow";
import { PageHeader } from "../components/PageHeader";
import { Thumb } from "../components/Thumb";
import { LINK_INPUT_ID } from "../hooks/useShortcuts";
import { attempt, toggleFavorite } from "../lib/actions";
import { api, type EnqueueShape } from "../lib/api";
import {
  extractYoutubeUrls,
  extractYoutubeUrlsFromDrop,
  formatBytes,
  formatDuration,
  isRateLimit,
  playlistUrlOf,
  trimError,
} from "../lib/format";
import { estimateSize, fromRawFormat, pickPreset } from "../lib/formats";
import { useApp } from "../store/app";
import { emptyOptions, type FormatSpec, type MediaInfo, type PlaylistEntry } from "../types";

/** Id of the made-up playlist that groups several pasted links. */
const BATCH_ID = "vidora-batch";

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const settings = useApp((s) => s.settings);
  const sidecar = useApp((s) => s.sidecar);
  const history = useApp((s) => s.history);
  const favorites = useApp((s) => s.favorites);
  const pushToast = useApp((s) => s.pushToast);
  const pendingUrl = useApp((s) => s.pendingUrl);
  const setPendingUrl = useApp((s) => s.setPendingUrl);
  const { url: previewedUrl, info } = useApp((s) => s.preview);
  const setPreview = useApp((s) => s.setPreview);

  const [url, setUrl] = useState(previewedUrl);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Bumped per request; an answer to an older one is ignored. */
  const request = useRef(0);

  const engineBlocked = sidecar !== null && !sidecar.ready;
  const playlistUrl = info?.kind === "video" ? playlistUrlOf(previewedUrl) : null;

  useEffect(() => () => void (request.current += 1), []);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [location.state]);

  useEffect(() => {
    if (!pendingUrl) return;
    setPendingUrl("");
    void previewUrl(pendingUrl);
  }, [pendingUrl, setPendingUrl]);

  function stopLoading() {
    request.current += 1;
    setLoading(null);
  }

  async function previewUrl(target: string) {
    const trimmed = target.trim();
    if (!trimmed) return;
    const id = ++request.current;
    setUrl(trimmed);
    setPreview("", null);
    setError(null);
    setLoading("Reading link…");
    try {
      const next = await api.fetchInfo(trimmed);
      if (id === request.current) setPreview(trimmed, next);
    } catch (err) {
      if (id === request.current) setError(String(err));
    } finally {
      if (id === request.current) setLoading(null);
    }
  }

  /** Looks up several links and shows them together as one selectable list. */
  async function previewMany(urls: string[]) {
    const id = ++request.current;
    setUrl("");
    setPreview("", null);
    setError(null);
    const results: (MediaInfo | null)[] = urls.map(() => null);
    let next = 0;
    let done = 0;
    const show = () => setLoading(`Reading links… ${done} of ${urls.length}`);
    show();
    const worker = async () => {
      while (next < urls.length && id === request.current) {
        const index = next++;
        results[index] = await api.fetchInfo(urls[index]).catch(() => null);
        done += 1;
        if (id === request.current) show();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (id !== request.current) return;
    setLoading(null);

    const entries = new Map<string, PlaylistEntry>();
    for (const found of results) {
      if (!found) continue;
      const list = found.kind === "playlist" ? found.entries : [found];
      for (const entry of list) {
        entries.set(entry.id, {
          id: entry.id,
          title: entry.title,
          url: entry.url,
          thumbnail: entry.thumbnail,
          duration: entry.duration,
          channel: entry.channel ?? found.channel,
        });
      }
    }
    const failed = results.filter((result) => !result).length;
    if (!entries.size) {
      setError("None of those links could be read.");
      return;
    }
    if (failed) {
      pushToast({ title: `${failed} of ${urls.length} links could not be read`, tone: "error" });
    }
    setPreview("", {
      kind: "playlist",
      id: BATCH_ID,
      title: `${urls.length} pasted links`,
      url: "",
      formats: [],
      entries: Array.from(entries.values()),
    });
  }

  function submitText(text: string) {
    const urls = extractYoutubeUrls(text);
    if (urls.length > 1) void previewMany(urls);
    else void previewUrl(urls[0] ?? text);
  }

  async function pasteFromClipboard() {
    await attempt("Could not read the clipboard", async () => {
      const text = (await readText()) ?? "";
      if (!extractYoutubeUrls(text).length) {
        pushToast({ title: "No YouTube link on the clipboard" });
        return;
      }
      submitText(text);
    });
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    if (engineBlocked || !extractYoutubeUrls(text).length) return;
    event.preventDefault();
    submitText(text);
  }

  function handleDrag(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    if (engineBlocked) return;
    const urls = extractYoutubeUrlsFromDrop(event.dataTransfer);
    if (urls.length) submitText(urls.join("\n"));
    else pushToast({ title: "That is not a YouTube link", tone: "error" });
  }

  return (
    <section
      className="relative min-h-[calc(100vh-3rem)]"
      onDragEnter={handleDrag}
      onDragOver={handleDrag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      {dragging ? (
        <div className="drop-overlay pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-box">
          <p className="font-display text-xl">Drop to preview</p>
        </div>
      ) : null}

      <PageHeader
        title="Download from YouTube"
        description="Paste a video, playlist or channel link. Several links at once work too."
      >
        <Link to="/converter" className="btn btn-sm">
          <ArrowRightLeft size={14} /> Convert local files
        </Link>
      </PageHeader>

      <form
        className="mt-5 flex gap-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          submitText(url);
        }}
      >
        <label className="input input-lg min-w-0 flex-1 gap-3 text-base">
          <Link2 size={18} className="shrink-0 text-muted" aria-hidden />
          <input
            id={LINK_INPUT_ID}
            ref={inputRef}
            className="grow"
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            spellCheck={false}
            onPaste={handlePaste}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
              if (loading) stopLoading();
              if (info) setPreview("", null);
            }}
            aria-label="YouTube link"
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm -mr-1"
            disabled={engineBlocked}
            onClick={() => void pasteFromClipboard()}
          >
            <ClipboardPaste size={16} />
            Paste
          </button>
        </label>
        {loading ? (
          <button type="button" className="btn btn-lg w-32 text-base" onClick={stopLoading}>
            Stop
          </button>
        ) : (
          <button
            type="submit"
            className={`btn btn-lg w-32 text-base ${info ? "" : "btn-primary"}`}
            disabled={!url.trim() || engineBlocked}
          >
            Preview
          </button>
        )}
      </form>

      {engineBlocked ? (
        <p className="mt-3 text-sm text-warning" role="alert">
          {sidecar?.message}
        </p>
      ) : null}

      {loading ? <PreviewSkeleton label={loading} /> : null}

      {error ? (
        <EmptyState
          className="mt-6"
          tone="error"
          icon={AlertCircle}
          title="Could not read that link"
          body={error}
          action={
            url.trim() ? (
              <button className="btn btn-primary" onClick={() => submitText(url)}>
                Try again
              </button>
            ) : undefined
          }
        />
      ) : null}

      {playlistUrl ? (
        <div className="surface mt-6 flex items-center gap-3 px-4 py-2.5 text-sm">
          <ListVideo size={18} className="shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">This video is part of a playlist.</span>
          <button className="btn btn-sm" onClick={() => void previewUrl(playlistUrl)}>
            Show whole playlist
          </button>
        </div>
      ) : null}

      {info ? (
        <Preview
          key={`${info.id}:${previewedUrl}`}
          info={info}
          engineBlocked={engineBlocked}
          onQueued={() => {
            setPreview("", null);
            setUrl("");
            navigate("/queue");
          }}
        />
      ) : null}

      {!loading && !error && !info ? (
        history.length > 0 ? (
          <div className="mt-8">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-semibold">Recent files</h2>
              <Link to="/library" className="btn btn-ghost btn-sm">
                See all
              </Link>
            </div>
            <div className="mt-3 space-y-2">
              {history.slice(0, 4).map((item) => (
                <MediaRow
                  key={item.id}
                  item={item}
                  favorited={favorites.some((fav) => fav.url === item.url || (item.videoId && fav.videoId === item.videoId))}
                  onAgain={() => void previewUrl(item.url)}
                />
              ))}
            </div>
          </div>
        ) : (
          <EmptyState
            className="mt-6"
            icon={Download}
            title="Your recent files will appear here"
            body="You can also drag a link onto this page. Only download media you have the right to save."
          />
        )
      ) : null}

      {settings.outputDir && info ? (
        <p className="mt-3 truncate text-xs text-muted">Saves to {settings.outputDir}</p>
      ) : null}
    </section>
  );
}

function Preview({
  info,
  engineBlocked,
  onQueued,
}: {
  info: MediaInfo;
  engineBlocked: boolean;
  onQueued: () => void;
}) {
  const settings = useApp((s) => s.settings);
  const history = useApp((s) => s.history);
  const favorites = useApp((s) => s.favorites);
  const pushToast = useApp((s) => s.pushToast);
  const [preset, setPreset] = useState<FormatSpec>(() => pickPreset(settings.defaultFormat, info));
  const [customId, setCustomId] = useState("");
  const [options, setOptions] = useState(() => emptyOptions(settings));
  const [selected, setSelected] = useState(() => new Set(info.entries.map((entry) => entry.id)));
  const [queuing, setQueuing] = useState(false);

  const isPlaylist = info.kind === "playlist";
  const favorited = favorites.some((fav) => fav.url === info.url || fav.videoId === info.id);
  const savedAs = history
    .filter((item) => item.videoId === info.id && item.filesize != null)
    .map((item) => item.formatLabel);
  const format = useMemo(() => {
    const raw = info.formats.find((item) => item.id === customId);
    return raw ? fromRawFormat(raw) : preset;
  }, [customId, info, preset]);

  const trimProblem = isPlaylist ? null : trimError(options.trimStart, options.trimEnd, info.duration);
  const trimmed = Boolean(options.trimStart.trim() || options.trimEnd.trim());
  const size = isPlaylist || trimmed ? null : estimateSize(info, format);
  const blocked =
    queuing ||
    engineBlocked ||
    Boolean(trimProblem) ||
    !isRateLimit(options.rateLimit) ||
    (isPlaylist && selected.size === 0);

  async function queue() {
    const requests: EnqueueShape[] = isPlaylist
      ? info.entries
          .filter((entry) => selected.has(entry.id))
          .map((entry) => ({
            url: entry.url,
            title: entry.title,
            thumbnail: entry.thumbnail,
            channel: entry.channel ?? info.channel,
            videoId: entry.id,
            format,
            options,
          }))
      : [
          {
            url: info.url,
            title: info.title,
            thumbnail: info.thumbnail,
            channel: info.channel,
            videoId: info.id,
            format,
            options,
          },
        ];
    setQueuing(true);
    const ok = await attempt("Could not add to queue", () => api.enqueueBatch(requests));
    setQueuing(false);
    if (!ok) return;
    pushToast({
      title: requests.length === 1 ? "Added to queue" : `${requests.length} videos added to queue`,
      body: requests.length === 1 ? requests[0].title : undefined,
      tone: "success",
    });
    onQueued();
  }

  return (
    <div className="surface mt-6 divide-y divide-base-content/12">
      <div className="flex gap-5 p-5">
        {info.id !== BATCH_ID ? <Thumb src={info.thumbnail} className="w-52" /> : null}
        <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display line-clamp-3 text-xl leading-snug font-semibold">{info.title}</h2>
            <p className="mt-2 text-sm text-muted">
              {[
                info.channel,
                info.duration ? formatDuration(info.duration) : null,
                isPlaylist ? `${info.entries.length} videos` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {savedAs.length ? (
              <p className="mt-2 text-sm text-success">
                Already in your library ({Array.from(new Set(savedAs)).join(", ")})
              </p>
            ) : null}
          </div>
          {info.id !== BATCH_ID ? (
            <IconButton
              label={favorited ? "Remove favorite" : "Add favorite"}
              onClick={() => void toggleFavorite({ ...info, videoId: info.id })}
            >
              <Star size={18} className={favorited ? "fill-primary text-primary" : ""} />
            </IconButton>
          ) : null}
        </div>
      </div>

      {isPlaylist ? <EntryList entries={info.entries} selected={selected} onChange={setSelected} /> : null}

      <div className="space-y-4 p-5">
        <FormatPicker
          value={format}
          info={info}
          onChange={(next) => {
            setPreset(next);
            setCustomId("");
          }}
        />
        {info.formats.length > 0 ? (
          <label className="grid grid-cols-[4rem_minmax(0,1fr)] items-center">
            <span className="text-sm text-muted">Exact</span>
            <select
              className="select select-sm w-full max-w-md"
              value={customId}
              onChange={(e) => setCustomId(e.target.value)}
            >
              <option value="">Use the choice above</option>
              {info.formats.map((raw) => (
                <option key={raw.id} value={raw.id}>
                  {[raw.label, formatBytes(raw.filesize)].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <AdvancedOptions
          value={options}
          onChange={setOptions}
          allowTrim={!isPlaylist}
          trimProblem={trimProblem}
        />
      </div>

      <div className="flex items-center justify-between gap-4 p-5">
        <p className="text-sm text-muted">
          {format.label}
          {size ? ` · about ${formatBytes(size)}` : ""}
        </p>
        <button type="button" className="btn btn-primary px-6" disabled={blocked} onClick={() => void queue()}>
          {queuing ? <span className="loading loading-spinner loading-sm" /> : <Download size={18} />}
          {isPlaylist ? `Download ${selected.size} videos` : "Download"}
        </button>
      </div>
    </div>
  );
}

function EntryList({
  entries,
  selected,
  onChange,
}: {
  entries: PlaylistEntry[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState("");
  const selectAllRef = useRef<HTMLInputElement>(null);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => `${entry.title} ${entry.channel ?? ""}`.toLowerCase().includes(q));
  }, [entries, query]);
  const allVisible = visible.length > 0 && visible.every((entry) => selected.has(entry.id));
  const someVisible = visible.some((entry) => selected.has(entry.id));

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisible && !allVisible;
  }, [allVisible, someVisible]);

  function set(ids: string[], on: boolean) {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onChange(next);
  }

  return (
    <div className="p-5">
      <div className="flex h-8 items-center justify-between gap-3 px-2">
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input
            ref={selectAllRef}
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary"
            checked={allVisible}
            onChange={(e) => set(visible.map((entry) => entry.id), e.target.checked)}
          />
          {selected.size} of {entries.length} selected
        </label>
        {entries.length > 8 ? (
          <label className="input input-sm w-64">
            <Search size={14} className="text-muted" aria-hidden />
            <input
              placeholder="Filter list"
              aria-label="Filter list"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        ) : null}
      </div>
      <div className="mt-2 max-h-72 overflow-y-auto">
        {visible.length === 0 ? <p className="px-2 py-4 text-sm text-muted">No videos match.</p> : null}
        {visible.map((entry) => (
          <label
            key={entry.id}
            className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-base-200"
          >
            <input
              type="checkbox"
              className="checkbox checkbox-sm checkbox-primary"
              checked={selected.has(entry.id)}
              onChange={(e) => set([entry.id], e.target.checked)}
            />
            <Thumb src={entry.thumbnail} className="w-16" />
            <span className="min-w-0 flex-1 truncate">{entry.title}</span>
            <span className="shrink-0 text-xs text-muted tabular-nums">{formatDuration(entry.duration)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function PreviewSkeleton({ label }: { label: string }) {
  return (
    <div className="surface mt-6 p-5" role="status">
      <div className="flex animate-pulse gap-5">
        <div className="aspect-video w-52 rounded-lg bg-base-300" />
        <div className="flex-1 space-y-3 pt-1">
          <div className="h-5 w-3/4 rounded bg-base-300" />
          <div className="h-4 w-1/3 rounded bg-base-300" />
        </div>
      </div>
      <p className="mt-4 text-sm text-muted">{label}</p>
    </div>
  );
}
