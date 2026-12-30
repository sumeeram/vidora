import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

export const NAV_PATHS = ["/", "/queue", "/library", "/favorites", "/settings", "/converter"];
export const LINK_INPUT_ID = "youtube-link";

/** Ctrl+1–6 switches pages; Ctrl+L jumps to the link box. */
export function useShortcuts() {
  const navigate = useNavigate();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return;
      const path = NAV_PATHS[Number(event.key) - 1];
      if (path) {
        event.preventDefault();
        navigate(path);
      } else if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        navigate("/", { state: { focusLink: Date.now() } });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}
