import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { LOCK_MS, SIDE } from "../protocol";
import { useWorld } from "./useWorld";
import "./style.css";

const colors = ["#3966e7", "#e45c37", "#168568", "#9954c9", "#ca8113", "#c13d78", "#157fba", "#637b23"];
const names = ["Kestrel", "Finch", "Heron", "Swift", "Oriole", "Ibis", "Martin", "Wren"];
const player = (id: number) => names[(id - 1) % names.length] + " " + String(id).padStart(2, "0");
const color = (id: number) =>
  id <= colors.length ? colors[id - 1] : `hsl(${(id * 137.5) % 360} 62% 46%)`;
const axis = Array.from({ length: SIDE }, (_, i) => i);
const cells = Array.from({ length: SIDE ** 2 }, (_, i) => i);
const letter = (n: number) => String.fromCharCode(65 + n);
const coord = (i: number) => letter(i % SIDE) + (1 + Math.floor(i / SIDE));

function App() {
  const world = useWorld();
  const live = world.link === "Live";
  const mine = [...world.tiles.values()].filter((t) => t.owner === world.you).length;
  const [focus, setFocus] = useState(0);
  const [hover, setHover] = useState<number>();
  const [share, setShare] = useState("Copy link");
  const copyTimer = useRef<number>(0);
  const grid = useRef<HTMLDivElement>(null);
  const [, refresh] = useState(0);
  const now = world.now();
  const nextUnlock = Math.min(...[...world.tiles.values()].map((t) => t.until).filter((t) => t > now));
  useEffect(() => {
    if (!Number.isFinite(nextUnlock)) return;
    const timer = window.setTimeout(() => refresh((n) => n + 1), nextUnlock - now + 1);
    return () => clearTimeout(timer);
  }, [now, nextUnlock]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      setShare("Copied");
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setShare("Copy link"), 1700);
    } catch {
      window.prompt("Share the board", location.href);
    }
  }
  function move(event: KeyboardEvent, i: number) {
    const col = i % SIDE;
    const target = (
      {
        ArrowRight: i + Number(col < SIDE - 1),
        ArrowLeft: i - Number(col > 0),
        ArrowUp: i - SIDE,
        ArrowDown: i + SIDE,
        Home: i - col,
        End: i - col + SIDE - 1,
      } as Record<string, number>
    )[event.key];
    if (target === undefined) return;
    event.preventDefault();
    if (target >= 0 && target < cells.length) grid.current?.querySelectorAll("button")[target].focus();
  }
  const selected = hover === undefined ? undefined : world.tiles.get(hover);
  const hint = !live
    ? "Waiting for the board to sync…"
    : world.notice ||
      (hover !== undefined && selected
        ? `${coord(hover)} · ${selected.owner === world.you ? "Your tile" : player(selected.owner)}${selected.until > now ? " · Protected" : ""}`
        : "Claim a tile. It’s yours for at least 3 seconds.");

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
      <section aria-label="Shared board">
        <div className="bar">
          <span className="swatch" style={{ background: world.you ? color(world.you) : undefined }} />
          <strong>{world.you ? player(world.you) : "Joining…"}</strong>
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
        <div className="frame">
          <div className="letters" aria-hidden>
            {axis.map((n) => (
              <span key={n}>{letter(n)}</span>
            ))}
          </div>
          <div className="numbers" aria-hidden>
            {axis.map((n) => (
              <span key={n}>{n + 1}</span>
            ))}
          </div>
          <div
            className="grid"
            ref={grid}
            role="group"
            aria-label="Tiles. Use arrow keys to move and Enter to claim."
            onMouseLeave={() => setHover(undefined)}
            onBlur={() => setHover(undefined)}
          >
            {cells.map((i) => {
              const tile = world.tiles.get(i);
              const own = tile?.owner === world.you;
              const protectedMs = tile ? Math.max(0, tile.until - now) : 0;
              const blocked = !live || own || protectedMs > 0 || world.pending.has(i);
              const label = tile ? (own ? "Yours" : player(tile.owner)) : "Available";
              return (
                <button
                  key={i}
                  data-cell={i}
                  data-owner={tile?.owner}
                  data-mine={own}
                  aria-label={`${coord(i)}, ${label}${protectedMs ? ", protected" : ""}`}
                  aria-disabled={blocked}
                  tabIndex={focus === i ? 0 : -1}
                  onFocus={() => {
                    setFocus(i);
                    setHover(i);
                  }}
                  onMouseEnter={() => setHover(i)}
                  onKeyDown={(e) => move(e, i)}
                  onClick={() => {
                    if (!blocked) world.claim(i);
                  }}
                  style={
                    {
                      "--fill": tile && color(tile.owner),
                      "--preview": world.you && color(world.you),
                    } as CSSProperties
                  }
                >
                  <span className={world.pending.has(i) ? "face pending" : "face"}>
                    {protectedMs > 0 && (
                      <i key={tile?.version} style={{ animationDelay: protectedMs - LOCK_MS + "ms" }} />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <p role="status">{hint}</p>
      </section>
      <footer>
        <span>20 × 20</span>
        <span>Rev {world.seq}</span>
        <span>{world.latency ?? "–"} ms</span>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
