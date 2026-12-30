import { Download, Link2, Star } from "lucide-react";
import { copyLink, toggleFavorite } from "../lib/actions";
import type { FavoriteItem } from "../types";
import { IconButton } from "./IconButton";
import { Thumb } from "./Thumb";

export function MediaCard({ item, onUse }: { item: FavoriteItem; onUse: () => void }) {
  return (
    <article className="surface flex flex-col p-3">
      <button
        type="button"
        className="cursor-pointer rounded-lg"
        aria-label={`Preview ${item.title}`}
        onClick={onUse}
      >
        <Thumb src={item.thumbnail} className="w-full" />
      </button>
      <h2 className="mt-3 line-clamp-2 text-sm leading-snug font-semibold" title={item.title}>
        {item.title}
      </h2>
      <p className="mt-1 truncate text-xs text-muted">{item.channel || item.url}</p>
      <div className="mt-auto flex items-center gap-1 pt-3">
        <button className="btn btn-sm mr-auto" onClick={onUse}>
          <Download size={14} />
          Download
        </button>
        <IconButton label="Copy link" onClick={() => void copyLink(item.url)}>
          <Link2 size={16} />
        </IconButton>
        <IconButton label="Remove favorite" onClick={() => void toggleFavorite(item)}>
          <Star size={16} className="fill-primary text-primary" />
        </IconButton>
      </div>
    </article>
  );
}
