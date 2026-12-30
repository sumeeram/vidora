import type { ReactNode } from "react";
import type { JobOptions } from "../types";
import { isRateLimit } from "../lib/format";

export function AdvancedOptions({
  value,
  onChange,
  allowTrim,
  trimProblem,
}: {
  value: JobOptions;
  onChange: (next: JobOptions) => void;
  allowTrim: boolean;
  trimProblem: string | null;
}) {
  const set = (patch: Partial<JobOptions>) => onChange({ ...value, ...patch });

  return (
    <details className="group rounded-lg border border-base-content/12">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold select-none">
        More options
      </summary>
      <div className="grid gap-4 border-t border-base-content/12 p-4 md:grid-cols-2">
        {allowTrim ? (
          <>
            <Field label="Start at">
              <input
                className="input input-sm w-full"
                placeholder="0:15"
                value={value.trimStart}
                aria-invalid={Boolean(trimProblem)}
                onChange={(e) => set({ trimStart: e.target.value })}
              />
            </Field>
            <Field label="End at">
              <input
                className="input input-sm w-full"
                placeholder="1:30"
                value={value.trimEnd}
                aria-invalid={Boolean(trimProblem)}
                onChange={(e) => set({ trimEnd: e.target.value })}
              />
            </Field>
            {trimProblem ? (
              <p className="-mt-2 text-xs text-error md:col-span-2" role="alert">
                {trimProblem}
              </p>
            ) : null}
          </>
        ) : null}
        <Field
          label="Speed limit"
          error={isRateLimit(value.rateLimit) ? null : "Use a number with K, M or G, like 2M."}
        >
          <input
            className="input input-sm w-full"
            placeholder="No limit"
            value={value.rateLimit}
            onChange={(e) => set({ rateLimit: e.target.value })}
          />
        </Field>
        <Field label="File name">
          <input
            className="input input-sm w-full font-mono text-xs"
            value={value.filenameTemplate}
            onChange={(e) => set({ filenameTemplate: e.target.value })}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2 md:col-span-2">
          <Check label="Subtitles" checked={value.subtitles} onChange={(subtitles) => set({ subtitles })} />
          <Check label="Auto-generated captions" checked={value.autoSubs} onChange={(autoSubs) => set({ autoSubs })} />
          <Check label="Chapters" checked={value.embedChapters} onChange={(embedChapters) => set({ embedChapters })} />
          <Check label="Cover image" checked={value.embedThumbnail} onChange={(embedThumbnail) => set({ embedThumbnail })} />
        </div>
      </div>
    </details>
  );
}

function Field({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm text-muted">{label}</span>
      {children}
      {error ? <span className="text-xs text-error">{error}</span> : null}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-sm">
      <input
        type="checkbox"
        className="checkbox checkbox-sm checkbox-primary"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
