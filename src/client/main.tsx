import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { cells } from "../protocol";
import { useWorld } from "./useWorld";
import { WorldMap } from "./WorldMap";
import { player, color } from "./render";
import { home, viewURL } from "./camera";
import "./style.css";

function App() {
  const world = useWorld();
  const live = world.link === "Live";
  const mine = [...world.tiles.values()].filter((t) => t.owner === world.you).length;
  const view = useRef(home);
  const [share, setShare] = useState("Copy view");
  const copyTimer = useRef(0);
  async function copy() {
    try {
      await navigator.clipboard.writeText(viewURL(view.current));
      setShare("Copied");
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setShare("Copy view"), 1700);
    } catch {
      window.prompt("Share the board", viewURL(view.current));
    }
  }
  return (
    <main>
      <header>
        <h1>
          <img src="/mark.svg" alt="" width="36" height="36" />
          Atlas
        </h1>
        <div className="link" data-live={live}>
          <i />
          {world.link}
        </div>
        <button className="copy" onClick={copy}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l1.5-1.5" />
          </svg>
          {share}
        </button>
      </header>

      <div className="bar">
        <span className="swatch" style={{ background: world.you ? color(world.you) : undefined }} />
        <strong title="You">{world.you ? player(world.you) : "Joining…"}</strong>
        <span className="count">
          {mine} {mine === 1 ? "tile" : "tiles"}
        </span>
        <span className="presence">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <circle cx="9" cy="8" r="3.5" />
            <path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 5a3 3 0 0 1 0 6M18 14.5q4 1 4 5" />
          </svg>
          {live ? world.online : "–"} online
        </span>
      </div>
      <WorldMap
        world={world}
        onView={(v) => {
          view.current = v;
        }}
      />
      <footer>
        <span>
          {world.tiles.size.toLocaleString("en-US")} / {cells.length.toLocaleString("en-US")} claimed
        </span>
        <span>Rev {world.seq}</span>
        <span>{world.latency ?? "–"} ms</span>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
