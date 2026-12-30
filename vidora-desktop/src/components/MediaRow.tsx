import { useNavigate } from "react-router-dom";
import { addFiles } from "../store/converter";
import { ArrowRightLeft, FolderOpen, Link2, Play, RotateCcw, Star, Trash2 } from "lucide-react";
import clsx from "clsx";
import { api } from "../lib/api";
import { attempt, copyLink, toggleFavorite } from "../lib/actions";
import { formatBytes, formatDate } from "../lib/format";
import type { HistoryItem } from "../types";
import { IconButton } from "./IconButton";
import { Thumb } from "./Thumb";

const AUDIO_LABELS = ["MP3", "M4A", "OPUS", "WAV", "FLAC"];

export function MediaRow({
  item,
  favorited,
  onAgain,
  onDelete,
}: {
  item: HistoryItem;
  favorited: boolean;
  onAgain: () => void;
  onDelete?: () => void;
}) {
  const navigate = useNavigate();
  const missing = item.filesize == null || !item.filepath;
  const path = item.filepath;
  const openFile = () => void attempt("Could not open file", () => api.openPath(path!));

  return (
    <article className="surface grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center gap-4 p-3">
      <button
        type="button"
        className={clsx("rounded-lg", missing ? "opacity-50" : "cursor-pointer")}
        aria-label={`Open ${item.title}`}
        onClick={openFile}
        disabled={missing}
      >
        <Thumb src={item.thumbnail} audio={AUDIO_LABELS.includes(item.formatLabel?.toUpperCase() ?? "")} className="w-full" />
      </button>
      <div className="min-w-0">
        <h2 className="truncate text-sm font-semibold" title={item.title}>
          {item.title}
        </h2>
        <p className="mt-0.5 truncate text-xs text-muted">{item.channel || item.url || "Converted file"}</p>
        <p className="mt-1 text-xs text-muted tabular-nums">
          {[item.formatLabel, formatBytes(item.filesize), formatDate(item.createdAt)]
            .filter(Boolean)
            .join(" · ")}
          {missing ? <span className="text-warning"> · File moved or deleted</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center">
        {item.url && (
          <>
            <IconButton
              label={favorited ? "Remove favorite" : "Add favorite"}
              onClick={() => void toggleFavorite(item)}
            >
              <Star size={16} className={favorited ? "fill-primary text-primary" : ""} />
            </IconButton>
            <IconButton label="Copy link" onClick={() => void copyLink(item.url)}>
              <Link2 size={16} />
            </IconButton>
            <IconButton label="Download again" onClick={onAgain}>
              <RotateCcw size={16} />
            </IconButton>
          </>
        )}
        <IconButton
          label="Convert file"
          disabled={missing}
          onClick={() => {
            if (path) void addFiles([path]);
            navigate("/converter");
          }}
        >
          <ArrowRightLeft size={16} />
        </IconButton>
        <IconButton label="Open file" disabled={missing} onClick={openFile}>
          <Play size={16} />
        </IconButton>
        <IconButton
          label="Show in folder"
          disabled={missing}
          onClick={() => void attempt("Could not show the file", () => api.revealPath(path!))}
        >
          <FolderOpen size={16} />
        </IconButton>
        {onDelete ? (
          <IconButton label="Remove" onClick={onDelete}>
            <Trash2 size={16} />
          </IconButton>
        ) : null}
      </div>
    </article>
  );
}
