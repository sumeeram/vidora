import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence } from "motion/react";
import { FolderOpen, ListVideo, Pause, Play, RotateCcw, Trash2, X } from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { QueueRow } from "../components/QueueRow";
import { attempt, openDownloadFolder } from "../lib/actions";
import { api } from "../lib/api";
import { useApp } from "../store/app";
import type { JobStatus } from "../types";

const BULK: {
  label: string;
  icon: typeof Pause;
  statuses: JobStatus[];
  action: (id: string) => Promise<void>;
}[] = [
  { label: "Pause", icon: Pause, statuses: ["running"], action: api.pauseJob },
  { label: "Resume", icon: Play, statuses: ["paused"], action: api.resumeJob },
  { label: "Retry", icon: RotateCcw, statuses: ["failed", "cancelled"], action: api.retryJob },
  { label: "Cancel", icon: X, statuses: ["queued", "running", "paused"], action: api.cancelJob },
  {
    label: "Remove",
    icon: Trash2,
    statuses: ["completed", "failed", "cancelled"],
    action: (id) => api.removeJobs([id]),
  },
];

export default function Queue() {
  const queue = useApp((s) => s.queue);
  const concurrency = useApp((s) => s.settings.concurrency);
  const pushToast = useApp((s) => s.pushToast);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelected((ids) => {
      const kept = ids.filter((id) => queue.some((job) => job.id === id));
      return kept.length === ids.length ? ids : kept;
    });
  }, [queue]);

  const selectedJobs = useMemo(() => queue.filter((job) => selected.includes(job.id)), [queue, selected]);
  const waiting = queue.filter((job) => job.status === "queued");
  const running = queue.filter((job) => job.status === "running").length;
  const paused = queue.filter((job) => job.status === "paused").length;
  const finished = queue.filter((job) => job.status === "completed" || job.status === "cancelled");

  async function runBulk(bulk: (typeof BULK)[number]) {
    const ids = selectedJobs.filter((job) => bulk.statuses.includes(job.status)).map((job) => job.id);
    setBusy(true);
    const results = await Promise.allSettled(ids.map(bulk.action));
    setBusy(false);
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) {
      pushToast({
        title: `${bulk.label} did not work for every item`,
        body: `${failed} of ${ids.length} could not be changed.`,
        tone: "error",
      });
    }
  }

  return (
    <section>
      <PageHeader
        title="Queue"
        description={
          queue.length
            ? `${running} running, ${waiting.length} waiting. Up to ${concurrency} at once.`
            : "Downloads and conversions run here in the order you set."
        }
      >
        {running + waiting.length > 0 ? (
          <button className="btn btn-sm" onClick={() => void attempt("Could not pause", api.pauseAll)}>
            <Pause size={14} />
            Pause all
          </button>
        ) : null}
        {paused > 0 ? (
          <button className="btn btn-sm" onClick={() => void attempt("Could not resume", api.resumeAll)}>
            <Play size={14} />
            Resume all
          </button>
        ) : null}
        {finished.length > 0 ? (
          <button
            className="btn btn-sm"
            onClick={() =>
              void attempt("Could not clear", () => api.removeJobs(finished.map((job) => job.id)))
            }
          >
            <Trash2 size={14} />
            Clear finished
          </button>
        ) : null}
        <button className="btn btn-sm" onClick={() => void openDownloadFolder()}>
          <FolderOpen size={14} />
          Open folder
        </button>
      </PageHeader>

      {queue.length > 0 ? (
        <div className="mt-5 flex min-h-8 flex-wrap items-center gap-2 pl-[17px]">
          {queue.some((job) => job.conversion && (job.status === "running" || job.status === "paused")) && (
            <p className="w-full pb-1 text-xs text-muted">Paused conversions restart from the beginning of the file.</p>
          )}
          <label className="mr-2 flex cursor-pointer items-center gap-4 text-sm text-muted">
            <input
              type="checkbox"
              className="checkbox checkbox-sm checkbox-primary"
              checked={selected.length === queue.length}
              onChange={(e) => setSelected(e.target.checked ? queue.map((job) => job.id) : [])}
            />
            {selected.length ? `${selected.length} selected` : "Select all"}
          </label>
          {BULK.filter((bulk) => selectedJobs.some((job) => bulk.statuses.includes(job.status))).map(
            (bulk) => (
              <button
                key={bulk.label}
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => void runBulk(bulk)}
              >
                <bulk.icon size={14} />
                {bulk.label}
              </button>
            ),
          )}
        </div>
      ) : null}

      {queue.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={ListVideo}
          title="Nothing in the queue"
          body="Add a YouTube link or convert a file on your computer."
          action={
            <div className="flex gap-2">
              <Link to="/" className="btn btn-primary">Add a link</Link>
              <Link to="/converter" className="btn">Convert files</Link>
            </div>
          }
        />
      ) : (
        <div className="mt-2 space-y-2">
          <AnimatePresence initial={false}>
            {queue.map((job) => (
              <QueueRow
                key={job.id}
                job={job}
                isFirst={waiting[0]?.id === job.id}
                isLast={waiting[waiting.length - 1]?.id === job.id}
                selected={selected.includes(job.id)}
                onToggleSelect={(id) =>
                  setSelected((curr) =>
                    curr.includes(id) ? curr.filter((other) => other !== id) : [...curr, id],
                  )
                }
              />
            ))}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}
