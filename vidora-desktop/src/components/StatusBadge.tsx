import clsx from "clsx";
import type { Job, JobStatus } from "../types";

const LABELS: Record<JobStatus, string> = {
  queued: "Waiting",
  running: "Downloading",
  paused: "Paused",
  completed: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

const TONES: Record<JobStatus, string> = {
  queued: "text-muted",
  running: "text-primary",
  paused: "text-warning",
  completed: "text-success",
  failed: "text-error",
  cancelled: "text-muted",
};

export function StatusBadge({ job }: { job: Pick<Job, "status" | "stage"> }) {
  const label = job.status === "running" && job.stage ? job.stage : LABELS[job.status];
  return (
    <span className={clsx("inline-flex items-center gap-1.5 font-semibold", TONES[job.status])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {label}
    </span>
  );
}
