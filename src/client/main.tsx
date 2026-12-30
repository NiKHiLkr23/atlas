import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { cells } from "../protocol";
import { home, viewURL, type View } from "./camera";
import { Logo } from "./Logo";
import { color, player } from "./places";
import { useWorld, type World } from "./useWorld";
import { WorldMap } from "./WorldMap";
import "./style.css";

function Connection({ world }: { world: World }) {
  const { hud } = world;
  const live = hud.link === "Live";
  return (
    <>
      <button
        type="button"
        className="conn-trigger"
        data-live={live}
        popoverTarget="connection"
        aria-label={`${hud.link} — open connection details`}
      >
        <i aria-hidden="true" />
        <strong>{hud.link}</strong>
        {hud.latency !== undefined && <span className="mono">{hud.latency} ms</span>}
      </button>

      <aside id="connection" className="glass-panel conn-popover" popover="auto" aria-label="Connection details">
        <div className="conn-head">
          <h2>Connection</h2>
          <button
            type="button"
            className="conn-close"
            popoverTarget="connection"
            popoverTargetAction="hide"
            aria-label="Close details"
          >
            ×
          </button>
        </div>
        <dl>
          <dt>Status</dt>
          <dd>{hud.link}</dd>
          <dt>Round trip</dt>
          <dd className="mono">{hud.latency === undefined ? "–" : `${hud.latency} ms`}</dd>
          <dt>Board revision</dt>
          <dd className="mono">#{hud.seq.toLocaleString("en-US")}</dd>
          <dt>Last sync</dt>
          <dd>{hud.sync || "Waiting"}</dd>
          <dt>Online guests</dt>
          <dd className="mono">{live ? hud.online : "–"}</dd>
          <dt>Pending claims</dt>
          <dd className="mono">{hud.pendingCount}</dd>
          <dt>Conflicts this visit</dt>
          <dd className="mono">{hud.conflicts}</dd>
        </dl>
      </aside>
    </>
  );
}

function ShareView({ view, onAnnounce }: { view: { current: View }; onAnnounce: (msg: string) => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);

  async function copy() {
    const url = viewURL(view.current);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      onAnnounce("Map view link copied");
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this live map view", url);
    }
  }

  return (
    <button
      type="button"
      className="glass-pill action-btn copy-btn"
      onClick={copy}
      aria-label={copied ? "View copied" : "Copy live map view"}
      title="Copy a link to this exact location on the live board"
    >
      <svg
        aria-hidden="true"
        width="15"
        height="15"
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
      <span>{copied ? "Copied" : "Copy view"}</span>
    </button>
  );
}

function initialTheme(): boolean {
  try {
    const saved = localStorage.getItem("atlas-theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
  } catch {
    /* ignore */
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function App() {
  const world = useWorld();
  const { hud } = world;
  const view = useRef<View>(home);
  const [dark, setDark] = useState(initialTheme);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0c1524" : "#f3f8fe");
  }, [dark]);

  useEffect(() => {
    if (hud.link !== "Connecting") setAnnouncement(`Connection status: ${hud.link}`);
  }, [hud.link]);

  function toggleTheme() {
    setDark((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("atlas-theme", next ? "dark" : "light");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  return (
    <main className="atlas-stage" data-theme={dark ? "dark" : "light"}>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>

      <header className="hud-top-left">
        <div className="glass-pill brand-pill">
          <div className="brand">
            <Logo size={28} />
            <h1>Atlas</h1>
          </div>
          <span className="pill-divider" aria-hidden="true" />
          <Connection world={world} />
        </div>
      </header>

      <div className="hud-top-right">
        <button
          type="button"
          className="glass-pill icon-btn"
          aria-label={dark ? "Switch to light map" : "Switch to dark map"}
          aria-pressed={dark}
          onClick={toggleTheme}
          title={dark ? "Switch to light map" : "Switch to dark map"}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.8"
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
        <ShareView view={view} onAnnounce={setAnnouncement} />
      </div>

      <WorldMap world={world} dark={dark} viewRef={view} />

      <div className="hud-bottom-left">
        <div className="glass-pill stats-pill">
          <span
            className="swatch"
            style={{ background: hud.you ? color(hud.you, dark) : undefined }}
          />
          <strong className="player-name">{hud.you ? player(hud.you) : "Joining…"}</strong>
          <span className="stat-muted mono">
            {hud.mine} {hud.mine === 1 ? "tile" : "tiles"}
          </span>
          <span className="pill-divider hide-xs" aria-hidden="true" />
          <span className="stat-online mono hide-xs">
            {hud.link === "Live" ? hud.online : "–"} online
          </span>
          <span className="pill-divider hide-sm" aria-hidden="true" />
          <span className="stat-world mono hide-sm">
            {hud.claimed.toLocaleString("en-US")}/{cells.length.toLocaleString("en-US")} · #{hud.seq}
          </span>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
