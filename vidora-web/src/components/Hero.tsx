import { motion } from "motion/react";
import { Play } from "lucide-react";
import { DownloadCta } from "./DownloadCta";
import { item, springs, stagger } from "../motion/tokens";
import { hasInstaller } from "../lib/download";

const previewJobs = [
  { title: "Coastal hike, golden hour", meta: "1080p", status: "Downloading", value: 64 },
  { title: "Rooftop live set", meta: "MP3", status: "Downloading", value: 28 },
  { title: "Interview: analog film", meta: "720p", status: "Waiting", value: 0 },
];

/** A small, static picture of the app's queue. */
function HeroPreview() {
  return (
    <motion.div variants={item} className="glass rounded-box p-5" aria-hidden>
      <div className="flex items-center justify-between">
        <p className="font-display font-semibold">Queue</p>
        <p className="text-xs text-base-content/70">2 downloading, 1 waiting</p>
      </div>
      <div className="mt-4 space-y-2">
        {previewJobs.map((job) => (
          <div
            key={job.title}
            className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3 rounded-lg border border-base-content/12 p-2.5"
          >
            <div className="grid aspect-video place-items-center rounded-md bg-base-300">
              <Play size={14} className="text-base-content/70" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{job.title}</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-base-300">
                <div className="h-full rounded-full bg-primary" style={{ width: `${job.value}%` }} />
              </div>
              <p className="mt-1.5 flex justify-between text-xs text-base-content/70">
                <span>
                  {job.status} · {job.meta}
                </span>
                <span className="tabular-nums">{job.value ? `${job.value}%` : ""}</span>
              </p>
            </div>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

export function Hero() {
  return (
    <motion.section
      id="top"
      variants={stagger}
      initial="initial"
      animate="animate"
      className="mx-auto grid min-h-[auto] max-w-6xl items-center gap-10 px-5 pb-16 pt-6 sm:px-6 sm:pt-8 lg:min-h-[calc(100svh-5.75rem)] lg:grid-cols-[minmax(0,1.08fr)_minmax(18rem,0.92fr)] lg:gap-16 lg:pb-20 lg:pt-4"
    >
      <div>
        <motion.p
          variants={item}
          className="text-xs font-semibold uppercase tracking-[0.22em] text-primary"
        >
          Windows · free · local-first
        </motion.p>
        <motion.h1
          variants={item}
          className="mt-4 font-display text-5xl leading-[0.95] tracking-tight sm:text-6xl lg:text-7xl"
        >
          Vidora
        </motion.h1>
        <motion.p
          variants={item}
          className="mt-5 max-w-xl text-lg leading-snug text-base-content/75 sm:text-2xl"
        >
          Save any YouTube video, any format.
        </motion.p>
        <motion.div
          variants={item}
          className="mt-9 flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:items-center"
        >
          <DownloadCta />
          <motion.a
            href="#features"
            whileTap={{ scale: 0.97 }}
            transition={springs.snappy}
            className="btn btn-ghost btn-lg rounded-2xl"
          >
            See features
          </motion.a>
        </motion.div>
        <motion.p
          variants={item}
          className="mt-5 max-w-md text-caption leading-relaxed text-base-content/70"
        >
          {hasInstaller()
            ? "Windows may warn about unsigned apps the first time. Choose More info, then Run anyway."
            : "The installer link appears here after the first GitHub Release is published."}
        </motion.p>
      </div>
      <div className="lg:pt-6">
        <HeroPreview />
      </div>
    </motion.section>
  );
}
