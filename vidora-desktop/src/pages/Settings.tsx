import { useEffect, useState, type ReactNode } from "react";
import { FolderOpen, TriangleAlert } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import clsx from "clsx";
import { EmptyState } from "../components/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { attempt, openDownloadFolder, updateSettings } from "../lib/actions";
import { api } from "../lib/api";
import { engineAgeDays, isRateLimit } from "../lib/format";
import {
  checkForAppUpdate,
  getAppVersion,
  installAppUpdate,
  type Update,
} from "../lib/updater";
import { useApp } from "../store/app";
import { useTheme, type ThemeMode } from "../store/theme";
import { FORMAT_PRESETS } from "../types";

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "System" },
  { value: "vidora-light", label: "Light" },
  { value: "vidora-dark", label: "Dark" },
];

/** YouTube changes often; engines older than this tend to start failing. */
const STALE_ENGINE_DAYS = 60;

export default function SettingsPage() {
  const settings = useApp((s) => s.settings);
  const sidecar = useApp((s) => s.sidecar);
  const pushToast = useApp((s) => s.pushToast);
  const themeMode = useTheme((s) => s.mode);
  const [busy, setBusy] = useState(false);
  const [updateLog, setUpdateLog] = useState("");
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [appUpdate, setAppUpdate] = useState<Update | null>(null);
  const [appUpdateBusy, setAppUpdateBusy] = useState(false);
  const [appUpdateMessage, setAppUpdateMessage] = useState(
    "Updates install from GitHub Releases.",
  );
  const [appUpdateProgress, setAppUpdateProgress] = useState<number | null>(
    null,
  );

  useEffect(() => {
    void getAppVersion().then((version) => {
      if (version) setAppVersion(version);
    });
    void api.engineVersion().then(setEngineVersion, () => undefined);
  }, []);

  async function pickFolder() {
    await attempt("Could not choose a folder", async () => {
      const dir = await open({ directory: true, multiple: false, defaultPath: settings.outputDir });
      if (typeof dir === "string") await updateSettings({ outputDir: dir });
    });
  }

  async function updateEngine() {
    setBusy(true);
    try {
      const log = await api.updateYtdlp();
      setUpdateLog(log);
      setEngineVersion(await api.engineVersion());
      pushToast({ title: "Engine is up to date", tone: "success" });
      useApp.getState().setSidecar(await api.sidecarStatus());
    } catch (err) {
      setUpdateLog(String(err));
      pushToast({ title: "Update failed", body: String(err), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function checkAppUpdate() {
    setAppUpdateBusy(true);
    setAppUpdate(null);
    setAppUpdateProgress(null);
    setAppUpdateMessage("Checking GitHub Releases…");
    try {
      const update = await checkForAppUpdate();
      setAppUpdate(update);
      if (update) {
        setAppUpdateMessage(`Version ${update.version} is ready to install.`);
        pushToast({ title: `Vidora ${update.version} is available` });
      } else {
        setAppUpdateMessage("You are on the latest version.");
        pushToast({ title: "Vidora is up to date" });
      }
    } catch (err) {
      setAppUpdate(null);
      setAppUpdateMessage(String(err));
      pushToast({ title: "Update check failed", body: String(err), tone: "error" });
    } finally {
      setAppUpdateBusy(false);
    }
  }

  async function installApp() {
    if (!appUpdate) return;
    setAppUpdateBusy(true);
    setAppUpdateMessage(
      "Downloading update… Vidora will restart when it is ready.",
    );
    try {
      await installAppUpdate(appUpdate, (progress) => {
        setAppUpdateProgress(progress.percent);
      });
    } catch (err) {
      setAppUpdateMessage(String(err));
      pushToast({ title: "Update failed", body: String(err), tone: "error" });
      setAppUpdateBusy(false);
    }
  }

  const engineAge = engineVersion ? engineAgeDays(engineVersion) : null;
  const engineStale = engineAge !== null && engineAge > STALE_ENGINE_DAYS;

  return (
    <section className="space-y-6">
      <PageHeader title="Settings" description="Changes save automatically." />

      {sidecar && !sidecar.ready ? (
        <EmptyState tone="warning" icon={TriangleAlert} title="Engine not ready" body={sidecar.message} />
      ) : null}

      <Group title="Downloads and conversions">
        <Row label="Save to" hint={settings.outputDir}>
          <button className="btn btn-sm" onClick={() => void pickFolder()}>
            Change
          </button>
          <button className="btn btn-sm" onClick={() => void openDownloadFolder()}>
            <FolderOpen size={14} />
            Open
          </button>
        </Row>
        <Row label="Preferred format" hint="Selected first when you preview a link.">
          <select
            className="select select-sm w-40"
            aria-label="Preferred format"
            value={settings.defaultFormat}
            onChange={(e) => void updateSettings({ defaultFormat: e.target.value })}
          >
            {FORMAT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Jobs at once" hint="Downloads and conversions share these slots.">
          <Segmented
            label="Jobs at once"
            options={[1, 2, 3, 4].map((value) => ({ value, label: String(value) }))}
            value={settings.concurrency}
            onChange={(concurrency) => void updateSettings({ concurrency })}
          />
        </Row>
        <TextRow
          label="Speed limit"
          hint="Per download, for example 500K or 2M. Leave empty for full speed."
          placeholder="No limit"
          value={settings.rateLimit}
          validate={(value) => (isRateLimit(value) ? null : "Use a number with K, M or G, like 2M.")}
          onSave={(rateLimit) => void updateSettings({ rateLimit })}
        />
        <TextRow
          label="File name"
          hint="Uses yt-dlp fields such as %(title)s, %(channel)s and %(upload_date)s."
          mono
          value={settings.filenameTemplate}
          validate={(value) => (value.includes("%(ext)s") ? null : "Keep .%(ext)s at the end so files open correctly.")}
          onSave={(filenameTemplate) => void updateSettings({ filenameTemplate })}
        />
      </Group>

      <Group title="Included with each download">
        <ToggleRow
          label="Chapters"
          checked={settings.embedChapters}
          onChange={(embedChapters) => void updateSettings({ embedChapters })}
        />
        <ToggleRow
          label="Cover image"
          checked={settings.embedThumbnail}
          onChange={(embedThumbnail) => void updateSettings({ embedThumbnail })}
        />
        <ToggleRow
          label="Subtitles"
          checked={settings.writeSubs}
          onChange={(writeSubs) => void updateSettings({ writeSubs })}
        />
        <ToggleRow
          label="Auto-generated captions"
          checked={settings.writeAutoSubs}
          onChange={(writeAutoSubs) => void updateSettings({ writeAutoSubs })}
        />
        <TextRow
          label="Subtitle languages"
          hint="Language codes separated by commas, for example en,si,ta."
          value={settings.subLangs}
          validate={(value) => (/^[\w.*-]+(\s*,\s*[\w.*-]+)*$/.test(value) ? null : "Use codes like en or en,si.")}
          onSave={(value) => void updateSettings({ subLangs: value.replace(/\s+/g, "") })}
        />
      </Group>

      <Group title="App">
        <Row label="Theme">
          <Segmented
            label="Theme"
            options={THEMES}
            value={themeMode}
            onChange={(theme) => void updateSettings({ theme })}
          />
        </Row>
        <ToggleRow
          label="Notify when a job finishes or fails"
          checked={settings.notify}
          onChange={(notify) => void updateSettings({ notify })}
        />
        <ToggleRow
          label="Offer YouTube links I copy"
          checked={settings.clipboardWatch}
          onChange={(clipboardWatch) => void updateSettings({ clipboardWatch })}
        />
        <ToggleRow
          label="Also while Vidora is in the background"
          disabled={!settings.clipboardWatch}
          checked={settings.clipboardUnfocused}
          onChange={(clipboardUnfocused) => void updateSettings({ clipboardUnfocused })}
        />
      </Group>

      <Group title="Updates">
        <Row label={appVersion ? `Vidora ${appVersion}` : "Vidora"} hint={appUpdateMessage}>
          {appUpdate ? (
            <button className="btn btn-primary btn-sm" disabled={appUpdateBusy} onClick={() => void installApp()}>
              {appUpdateBusy ? <span className="loading loading-spinner loading-xs" /> : null}
              Install {appUpdate.version}
            </button>
          ) : (
            <button className="btn btn-sm" disabled={appUpdateBusy} onClick={() => void checkAppUpdate()}>
              {appUpdateBusy ? <span className="loading loading-spinner loading-xs" /> : null}
              Check for updates
            </button>
          )}
        </Row>
        {appUpdateProgress != null ? (
          <div className="px-5 py-3">
            <progress className="progress progress-primary w-full" value={appUpdateProgress} max={100} />
          </div>
        ) : null}
        <Row
          label={engineVersion ? `Download engine ${engineVersion}` : "Download engine"}
          hint={
            engineStale
              ? `This engine is ${engineAge} days old. Update it if downloads fail.`
              : "yt-dlp reads YouTube. Keep it current so downloads keep working."
          }
          hintTone={engineStale ? "warning" : undefined}
        >
          <button
            className={clsx("btn btn-sm", engineStale && "btn-primary")}
            disabled={busy || !sidecar?.ready}
            onClick={() => void updateEngine()}
          >
            {busy ? <span className="loading loading-spinner loading-xs" /> : null}
            Update engine
          </button>
        </Row>
        {updateLog ? (
          <pre className="max-h-40 overflow-y-auto px-5 py-3 text-xs whitespace-pre-wrap text-muted">{updateLog}</pre>
        ) : null}
      </Group>

      <p className="pb-4 text-xs text-muted">
        Ctrl+L goes to the link box. Ctrl+1 to Ctrl+6 switch pages. Ctrl+6 opens the converter.
      </p>
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="font-display mb-2 font-semibold">{title}</h2>
      <div className="surface divide-y divide-base-content/12">{children}</div>
    </div>
  );
}

function Row({
  label,
  hint,
  hintTone,
  children,
}: {
  label: string;
  hint?: string;
  hintTone?: "warning" | "error";
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-6 px-5 py-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{label}</p>
        {hint ? (
          <p
            className={clsx(
              "mt-0.5 text-xs break-words",
              hintTone === "warning" ? "text-warning" : hintTone === "error" ? "text-error" : "text-muted",
            )}
          >
            {hint}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={clsx(
        "flex min-h-14 items-center justify-between gap-6 px-5 py-3",
        disabled ? "opacity-50" : "cursor-pointer",
      )}
    >
      <span className="text-sm font-semibold">{label}</span>
      <input
        type="checkbox"
        className="toggle toggle-primary"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

/** Text setting that saves on Enter or when you leave the field, once it is valid. */
function TextRow({
  label,
  hint,
  value,
  placeholder,
  mono,
  validate,
  onSave,
}: {
  label: string;
  hint: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  validate: (value: string) => string | null;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const problem = validate(draft.trim());

  return (
    <Row label={label} hint={problem ?? hint} hintTone={problem ? "error" : undefined}>
      <input
        className={clsx("input input-sm w-72", mono && "font-mono text-xs", problem && "input-error")}
        aria-label={label}
        aria-invalid={Boolean(problem)}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setDraft(value);
        }}
        onBlur={() => {
          const next = draft.trim();
          if (!problem && next !== value) onSave(next);
        }}
      />
    </Row>
  );
}

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="join" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          className={clsx("btn btn-sm join-item min-w-10", option.value === value && "btn-primary")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
