import clsx from "clsx";
import { Music, Video } from "lucide-react";
import { useState } from "react";

/** 16:9 thumbnail with a quiet placeholder when there is no usable image. */
export function Thumb({
  src,
  audio,
  className,
}: {
  src?: string | null;
  audio?: boolean;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const Icon = audio ? Music : Video;
  return (
    <div
      className={clsx(
        "grid aspect-video shrink-0 place-items-center overflow-hidden rounded-lg bg-base-300 text-muted",
        className,
      )}
    >
      {src && src !== failedSrc ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <Icon size={18} aria-hidden />
      )}
    </div>
  );
}
