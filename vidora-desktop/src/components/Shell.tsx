import { NavLink, Outlet } from "react-router-dom";
import { MotionConfig } from "motion/react";
import clsx from "clsx";
import { ArrowRightLeft, House, Library, ListVideo, Settings, Star } from "lucide-react";
import { BrandMark } from "./BrandMark";
import { ToastHost } from "./ToastHost";
import { useApp } from "../store/app";
import { useAppBootstrap } from "../hooks/useAppBootstrap";
import { useClipboardWatch } from "../hooks/useClipboardWatch";
import { NAV_PATHS, useShortcuts } from "../hooks/useShortcuts";

const links = [
  { to: "/", label: "Home", icon: House },
  { to: "/converter", label: "Converter", icon: ArrowRightLeft },
  { to: "/queue", label: "Queue", icon: ListVideo },
  { to: "/library", label: "Library", icon: Library },
  { to: "/favorites", label: "Favorites", icon: Star },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Shell() {
  useAppBootstrap();
  useClipboardWatch();
  useShortcuts();
  const queue = useApp((s) => s.queue);
  const sidecar = useApp((s) => s.sidecar);
  const running = queue.filter((job) => job.status === "running");
  const pending = running.length + queue.filter((job) => job.status === "queued").length;
  const progress = running.length
    ? running.reduce((sum, job) => sum + job.progress, 0) / running.length
    : 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full">
        <aside className="flex w-56 shrink-0 flex-col border-r border-base-content/12 bg-base-100 p-3">
          <div className="flex items-center gap-3 px-3 py-3">
            <BrandMark size={28} />
            <span className="font-display text-lg font-semibold tracking-tight">Vidora</span>
          </div>
          <nav className="mt-4 flex flex-col gap-1" aria-label="Main">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.to === "/"}
                title={`${link.label} (Ctrl+${NAV_PATHS.indexOf(link.to) + 1})`}
                className={({ isActive }) =>
                  clsx(
                    "flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors",
                    isActive ? "bg-primary/15 text-primary" : "text-muted hover:bg-base-200 hover:text-base-content",
                  )
                }
              >
                <link.icon size={18} aria-hidden />
                <span>{link.label}</span>
                {link.to === "/queue" && pending > 0 ? (
                  <span className="ml-auto text-xs tabular-nums">{pending}</span>
                ) : null}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto px-3 pb-2 text-xs text-muted">
            {running.length > 0 ? (
              <NavLink to="/queue" className="block hover:text-base-content">
                <span className="flex justify-between tabular-nums">
                  <span>{running.length} running</span>
                  <span>{Math.round(progress)}%</span>
                </span>
                <span className="mt-2 block h-1 overflow-hidden rounded-full bg-base-300">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                </span>
              </NavLink>
            ) : sidecar ? (
              <span className="flex items-center gap-2">
                <span
                  className={clsx("size-2 rounded-full", sidecar.ready ? "bg-success" : "bg-warning")}
                  aria-hidden
                />
                {sidecar.ready ? "Ready to download" : "Engine missing"}
              </span>
            ) : null}
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto px-8 py-6 [scrollbar-gutter:stable]">
          <div className="mx-auto max-w-5xl">
            <Outlet />
          </div>
        </main>
        <ToastHost />
      </div>
    </MotionConfig>
  );
}
