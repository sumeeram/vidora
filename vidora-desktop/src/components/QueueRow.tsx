import clsx from "clsx";
import { motion } from "motion/react";
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { Job } from "../types";
import { springs } from "../motion/tokens";
import { api } from "../lib/api";
import { attempt } from "../lib/actions";
import { IconButton } from "./IconButton";
import { StatusBadge } from "./StatusBadge";
import { Thumb } from "./Thumb";

const BAR: Partial<Record<Job["status"], string>> = {
  running: "bg-primary",
  paused: "bg-warning",
  failed: "bg-error",
};

export function QueueRow({
  job,
  isFirst,
  isLast,
  selected,
  onToggleSelect,
}: {
  job: Job;
  /** Position among waiting jobs, the only ones that can be reordered. */
  isFirst: boolean;
  isLast: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const bar = BAR[job.status];
  const { status } = job;
  // No percentage yet, or a merge/convert step that does not report one.
  const busy = status === "running" && (job.progress === 0 || (!job.conversion && job.stage !== "Downloading"));
  const numbers = [
    job.progress > 0 && (status === "running" || (status === "paused" && !job.conversion)) ? `${Math.round(job.progress)}%` : null,
    job.speed,
    job.eta ? `${job.eta} left` : null,
  ].filter(Boolean);

  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={springs.soft}
      className={clsx(
        "surface grid grid-cols-[auto_7rem_minmax(0,1fr)_8.5rem] items-center gap-4 p-3",
        selected && "border-primary",
      )}
    >
      <input
        type="checkbox"
        className="checkbox checkbox-sm checkbox-primary ml-1"
        checked={selected}
        onChange={() => onToggleSelect(job.id)}
        aria-label={`Select ${job.title}`}
      />
      <Thumb src={job.thumbnail} audio={job.format.kind === "audio"} />
      <div className="min-w-0">
        <h2 className="truncate text-sm font-semibold" title={job.title}>
          {job.title}
        </h2>
        <p className="mt-0.5 truncate text-xs text-muted">
          {[job.conversion ? "Convert to" : job.channel, job.format.label, job.conversion && status === "paused" && "Resuming restarts this file"].filter(Boolean).join(" · ")}
        </p>
        {bar ? (
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-base-300"
            role="progressbar"
            aria-label={`Progress of ${job.title}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={busy ? undefined : Math.round(job.progress)}
          >
            {busy ? (
              <div className={clsx("progress-busy h-full w-1/3 rounded-full", bar)} />
            ) : (
              <motion.div
                className={clsx("progress-fill h-full w-full rounded-full", bar)}
                initial={false}
                animate={{ scaleX: job.progress / 100 }}
                transition={springs.soft}
              />
            )}
          </div>
        ) : null}
        <div className="mt-1.5 flex items-center justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-2">
            <StatusBadge job={job} />
            {job.error ? (
              <span className="truncate text-muted" title={job.error}>
                {job.error}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-muted tabular-nums">{numbers.join(" · ")}</span>
        </div>
      </div>
      <div className="flex items-center justify-end">
        {status === "queued" ? (
          <>
            {!isFirst ? (
              <IconButton
                label="Move to front"
                onClick={() => void attempt("Could not reorder", () => api.moveJob(job.id, "top"))}
              >
                <ArrowUpToLine size={16} />
              </IconButton>
            ) : null}
            <div className="flex flex-col">
              <button
                className="btn btn-ghost btn-xs h-4 min-h-0 px-1"
                aria-label="Move up"
                disabled={isFirst}
                onClick={() => void attempt("Could not reorder", () => api.moveJob(job.id, "up"))}
              >
                <ChevronUp size={14} />
              </button>
              <button
                className="btn btn-ghost btn-xs h-4 min-h-0 px-1"
                aria-label="Move down"
                disabled={isLast}
                onClick={() => void attempt("Could not reorder", () => api.moveJob(job.id, "down"))}
              >
                <ChevronDown size={14} />
              </button>
            </div>
          </>
        ) : null}
        {status === "running" ? (
          <IconButton label={job.conversion ? "Pause (restarts this file)" : "Pause"} onClick={() => void attempt("Could not pause", () => api.pauseJob(job.id))}>
            <Pause size={16} />
          </IconButton>
        ) : null}
        {status === "paused" ? (
          <IconButton label={job.conversion ? "Restart conversion" : "Resume"} onClick={() => void attempt("Could not resume", () => api.resumeJob(job.id))}>
            <Play size={16} />
          </IconButton>
        ) : null}
        {status === "failed" || status === "cancelled" ? (
          <IconButton label="Retry" onClick={() => void attempt("Could not retry", () => api.retryJob(job.id))}>
            <RotateCcw size={16} />
          </IconButton>
        ) : null}
        {status === "completed" && job.outputPath ? (
          <>
            <IconButton
              label="Open file"
              onClick={() => void attempt("Could not open file", () => api.openPath(job.outputPath!))}
            >
              <Play size={16} />
            </IconButton>
            <IconButton
              label="Show in folder"
              onClick={() => void attempt("Could not show the file", () => api.revealPath(job.outputPath!))}
            >
              <FolderOpen size={16} />
            </IconButton>
          </>
        ) : null}
        {status === "queued" || status === "running" || status === "paused" ? (
          <IconButton label="Cancel" onClick={() => void attempt("Could not cancel", () => api.cancelJob(job.id))}>
            <X size={16} />
          </IconButton>
        ) : (
          <IconButton
            label="Remove from list"
            onClick={() => void attempt("Could not remove", () => api.removeJobs([job.id]))}
          >
            <Trash2 size={16} />
          </IconButton>
        )}
      </div>
    </motion.article>
  );
}
