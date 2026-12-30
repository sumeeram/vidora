import { Link, useNavigate } from "react-router-dom";
import { Star } from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { MediaCard } from "../components/MediaCard";
import { PageHeader } from "../components/PageHeader";
import { useApp } from "../store/app";

export default function Favorites() {
  const favorites = useApp((s) => s.favorites);
  const setPendingUrl = useApp((s) => s.setPendingUrl);
  const navigate = useNavigate();

  return (
    <section>
      <PageHeader title="Favorites" description="Videos and playlists you starred, ready to download again." />
      {favorites.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={Star}
          title="No favorites yet"
          body="Press the star on a preview or a library item to keep its link here."
          action={
            <Link to="/" className="btn btn-primary">
              Add a link
            </Link>
          }
        />
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {favorites.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              onUse={() => {
                setPendingUrl(item.url);
                navigate("/");
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
