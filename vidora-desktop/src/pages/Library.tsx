import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FolderOpen, Library as LibraryIcon, Search, Trash2 } from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { MediaRow } from "../components/MediaRow";
import { PageHeader } from "../components/PageHeader";
import { attempt, openDownloadFolder } from "../lib/actions";
import { api } from "../lib/api";
import { formatBytes, matchesDateFilter, type DateFilter } from "../lib/format";
import { useApp } from "../store/app";
import type { HistoryItem } from "../types";

const SORTS = {
  newest: { label: "Newest first", compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  oldest: { label: "Oldest first", compare: (a, b) => a.createdAt.localeCompare(b.createdAt) },
  title: { label: "Title A–Z", compare: (a, b) => a.title.localeCompare(b.title) },
  size: { label: "Largest first", compare: (a, b) => (b.filesize ?? 0) - (a.filesize ?? 0) },
} satisfies Record<string, { label: string; compare: (a: HistoryItem, b: HistoryItem) => number }>;

function distinct(values: (string | null | undefined)[]) {
  return Array.from(new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v)))).sort((a, b) =>
    a.localeCompare(b),
  );
}

export default function Library() {
  const navigate = useNavigate();
  const history = useApp((s) => s.history);
  const favorites = useApp((s) => s.favorites);
  const setHistory = useApp((s) => s.setHistory);
  const setPendingUrl = useApp((s) => s.setPendingUrl);
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState("all");
  const [channel, setChannel] = useState("all");
  const [date, setDate] = useState<DateFilter>("all");
  const [sort, setSort] = useState<keyof typeof SORTS>("newest");
  const [confirmClear, setConfirmClear] = useState(false);
  const [removing, setRemoving] = useState<HistoryItem | null>(null);

  const formats = useMemo(() => distinct(history.map((item) => item.formatLabel)), [history]);
  const channels = useMemo(() => distinct(history.map((item) => item.channel)), [history]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history
      .filter((item) => {
        const haystack = `${item.title} ${item.channel ?? ""} ${item.url}`.toLowerCase();
        if (q && !haystack.includes(q)) return false;
        if (format !== "all" && item.formatLabel?.trim() !== format) return false;
        if (channel !== "all" && item.channel?.trim() !== channel) return false;
        return matchesDateFilter(item.createdAt, date);
      })
      .sort(SORTS[sort].compare);
  }, [history, query, format, channel, date, sort]);

  const totalSize = rows.reduce((sum, item) => sum + (item.filesize ?? 0), 0);

  function remove(item: HistoryItem, deleteFile: boolean) {
    void attempt("Could not remove", async () => {
      await api.deleteHistory(item.id, deleteFile);
      setHistory(await api.getHistory());
    });
  }

  function resetFilters() {
    setQuery("");
    setFormat("all");
    setChannel("all");
    setDate("all");
  }

  return (
    <section>
      <PageHeader title="Library" description="Everything you have downloaded with Vidora.">
        <button className="btn btn-sm" onClick={() => void openDownloadFolder()}>
          <FolderOpen size={14} />
          Open folder
        </button>
        <button className="btn btn-sm" disabled={history.length === 0} onClick={() => setConfirmClear(true)}>
          <Trash2 size={14} />
          Clear list
        </button>
      </PageHeader>

      {history.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={LibraryIcon}
          title="No downloads yet"
          body="Finished downloads are listed here so you can find them again."
          action={
            <Link to="/" className="btn btn-primary">
              Add a link
            </Link>
          }
        />
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_repeat(4,9rem)]">
            <label className="input input-sm col-span-2 w-full lg:col-span-1">
              <Search size={14} className="text-muted" aria-hidden />
              <input
                placeholder="Search title, channel or link"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search library"
              />
            </label>
            <select
              className="select select-sm w-full"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              aria-label="Filter by format"
            >
              <option value="all">All formats</option>
              {formats.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <select
              className="select select-sm w-full"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              aria-label="Filter by channel"
            >
              <option value="all">All channels</option>
              {channels.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <select
              className="select select-sm w-full"
              value={date}
              onChange={(e) => setDate(e.target.value as DateFilter)}
              aria-label="Filter by date"
            >
              <option value="all">Any time</option>
              <option value="today">Today</option>
              <option value="week">Past week</option>
              <option value="month">Past month</option>
            </select>
            <select
              className="select select-sm w-full"
              value={sort}
              onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}
              aria-label="Sort by"
            >
              {Object.entries(SORTS).map(([key, value]) => (
                <option key={key} value={key}>
                  {value.label}
                </option>
              ))}
            </select>
          </div>

          <p className="mt-4 text-xs text-muted tabular-nums">
            {[
              rows.length === history.length
                ? `${rows.length} ${rows.length === 1 ? "download" : "downloads"}`
                : `${rows.length} of ${history.length} downloads`,
              formatBytes(totalSize),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>

          <div className="mt-2 space-y-2">
            {rows.length === 0 ? (
              <EmptyState
                icon={Search}
                title="No matching downloads"
                body="Try a different search, or clear the filters."
                action={
                  <button className="btn" onClick={resetFilters}>
                    Clear filters
                  </button>
                }
              />
            ) : (
              rows.map((item) => (
                <MediaRow
                  key={item.id}
                  item={item}
                  favorited={favorites.some(
                    (fav) => fav.url === item.url || (item.videoId && fav.videoId === item.videoId),
                  )}
                  onAgain={() => {
                    setPendingUrl(item.url);
                    navigate("/");
                  }}
                  onDelete={() => (item.filesize == null ? remove(item, false) : setRemoving(item))}
                />
              ))
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear the whole list?"
        body="This empties the library list. Your downloaded files stay on disk."
        confirmLabel="Clear list"
        onConfirm={() =>
          void attempt("Could not clear", async () => {
            await api.clearHistory();
            setHistory([]);
          })
        }
        onClose={() => setConfirmClear(false)}
      />
      <RemoveDialog item={removing} onRemove={remove} onClose={() => setRemoving(null)} />
    </section>
  );
}

function RemoveDialog({
  item,
  onRemove,
  onClose,
}: {
  item: HistoryItem | null;
  onRemove: (item: HistoryItem, deleteFile: boolean) => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={item !== null}
      title="Remove this download?"
      body={item?.title ?? ""}
      confirmLabel="Move file to Recycle Bin"
      secondaryLabel="Keep file"
      onSecondary={() => item && onRemove(item, false)}
      onConfirm={() => item && onRemove(item, true)}
      onClose={onClose}
    />
  );
}
