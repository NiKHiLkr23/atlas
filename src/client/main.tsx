import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { cells } from "../protocol";
import { useWorld, type World } from "./useWorld";
import { WorldMap } from "./WorldMap";
import { useReplay } from "./Timeline";
import { player, color } from "./render";
import { home, viewURL, type View } from "./camera";
import "./style.css";

function Connection({ world }: { world: World }) {
  const live = world.link === "Live";
  return (
    <>
      <button
        className="link"
        data-live={live}
        popoverTarget="connection"
        aria-label={world.link + " · Connection details"}
      >
        <i />
        {world.link}
        <span>{world.latency === undefined ? "" : world.latency + " ms"}</span>
      </button>
      <aside id="connection" popover="auto" aria-label="Connection details">
        <button popoverTarget="connection" popoverTargetAction="hide" aria-label="Close details">
          ×
        </button>
        <h2>Live board</h2>
        <dl>
          <dt>Connection</dt>
          <dd>{world.link}</dd>
          <dt>Round trip</dt>
          <dd>{world.latency === undefined ? "–" : world.latency + " ms"}</dd>
          <dt>Latest revision</dt>
          <dd>{world.board.seq}</dd>
          <dt>Last sync</dt>
          <dd>{world.sync || "Waiting"}</dd>
          <dt>Pending claims</dt>
          <dd>{world.pending.size}</dd>
          <dt>Conflicts this visit</dt>
          <dd>{world.conflicts}</dd>
        </dl>
      </aside>
    </>
  );
}

function ShareView({ view }: { view: { current: View } }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  async function copy() {
    const url = viewURL(view.current);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this live map view", url);
    }
  }
  return (
    <button
      className="copy"
      onClick={copy}
      aria-label={copied ? "View copied" : "Copy live map view"}
      title="Copy a link to this location on the live board"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={
            copied
              ? "m4 12 5 5L20 6"
              : "M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l1.5-1.5"
          }
        />
      </svg>
      <span aria-live="polite">{copied ? "Copied" : "Copy view"}</span>
    </button>
  );
}

function initialTheme() {
  try {
    return localStorage.getItem("atlas-theme") === "dark";
  } catch {
    return false;
  }
}

function App() {
  const world = useWorld();
  const frame = useReplay(world.board);
  const view = useRef(home);
  const [dark, setDark] = useState(initialTheme);
  const mine = [...frame.tiles.values()].filter((tile) => tile.owner === frame.you).length;
  function toggleTheme() {
    setDark(!dark);
    try {
      localStorage.setItem("atlas-theme", dark ? "light" : "dark");
    } catch {
      /* Storage may be disabled. Keep the choice for this tab. */
    }
  }
  return (
    <main data-theme={dark ? "dark" : "light"}>
      <h1>
        <img src="/mark.svg" alt="" width="34" height="34" />
        Atlas
      </h1>
      <header>
        <Connection world={world} />
        <button
          className="theme"
          aria-label="Dark map"
          aria-pressed={dark}
          onClick={toggleTheme}
          title="Switch map theme"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          >
            <path
              d={
                dark
                  ? "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"
                  : "M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z"
              }
            />
          </svg>
        </button>
        <ShareView view={view} />
      </header>
      <WorldMap world={world} frame={frame} dark={dark} viewRef={view} />
      <div className="bar">
        <span className="swatch" style={{ background: frame.you ? color(frame.you) : undefined }} />
        <strong>{frame.you ? player(frame.you) : "Joining…"}</strong>
        <span>
          {mine} {mine === 1 ? "tile" : "tiles"}
        </span>
        <span className="presence">{world.link === "Live" ? world.online : "–"} online</span>
      </div>
      {frame.controls}
      <footer>
        {frame.tiles.size.toLocaleString("en-US")} / {cells.length.toLocaleString("en-US")} claimed · Rev{" "}
        {frame.revision}
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
