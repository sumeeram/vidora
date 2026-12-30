import clsx from "clsx";
import { FORMAT_PRESETS, type FormatSpec, type MediaInfo } from "../types";
import { isPresetUseful } from "../lib/formats";

const GROUPS = [
  { kind: "video", label: "Video" },
  { kind: "audio", label: "Audio" },
];

export function FormatPicker({
  value,
  info,
  onChange,
}: {
  value: FormatSpec;
  info: MediaInfo | null;
  onChange: (format: FormatSpec) => void;
}) {
  return (
    <div className="grid grid-cols-[4rem_1fr] items-center gap-y-2">
      {GROUPS.map((group) => (
        <div key={group.kind} className="contents" role="group" aria-label={`${group.label} formats`}>
          <span className="text-sm text-muted">{group.label}</span>
          <div className="flex flex-wrap gap-2">
            {FORMAT_PRESETS.filter((preset) => preset.kind === group.kind).map((preset) => {
              const active = value.id === preset.id;
              const useful = isPresetUseful(preset, info);
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  disabled={!useful}
                  title={useful ? undefined : "This video is not available in that quality"}
                  onClick={() => onChange(preset)}
                  className={clsx("btn btn-sm min-w-16", active && "btn-primary")}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
