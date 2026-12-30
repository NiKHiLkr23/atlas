import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as Pointer,
  type KeyboardEvent,
} from "react";
import { COLS, cells } from "../protocol";
import {
  center,
  constrain,
  fit,
  hit,
  home,
  readView,
  transform,
  viewport,
  type Point,
  type View,
} from "./camera";
import { draw, player, tileName } from "./render";
import { cities } from "./places.json";
import type { World } from "./useWorld";
import type { useReplay } from "./Timeline";
import { Cursors } from "./Cursors";

const destinations = [...cities].sort((a, b) => a.name.localeCompare(b.name));
const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function WorldMap({
  world,
  frame,
  dark,
  viewRef,
}: {
  world: World;
  frame: ReturnType<typeof useReplay>;
  dark: boolean;
  viewRef: { current: View };
}) {
  const { tiles, you, replay, event } = frame;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(readView);
  const [highlight, highlightCell] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const points = useRef(new Map<number, Point>());
  const tap = useRef<(Point & { cell: number | null }) | null>(null);
  const lastWaterTap = useRef<{ point: Point; time: number } | null>(null);
  const live = world.link === "Live";
  const selected = highlight === null ? null : tiles.get(highlight);
  const focus = highlight ?? event?.cell ?? null;
  const canClaim = live && !replay;
  useLayoutEffect(() => {
    // A press started during replay or offline cannot become a live claim on release.
    tap.current = null;
    lastWaterTap.current = null;
    highlightCell(null);
  }, [replay, live]);
  const currentView = size.width ? constrain(view, size) : home;
  const { x, y, zoom } = currentView;
  const smallTargets = fit(size) * zoom < 12;
  const [, tick] = useState(0);
  const seconds =
    selected && !replay ? Math.max(0, Math.ceil((selected.until - world.now()) / 1000)) : 0;
  useEffect(() => {
    if (!seconds || !selected) return;
    const delay = selected.until - world.now() - (seconds - 1) * 1000;
    const timer = window.setTimeout(() => tick((n) => n + 1), Math.max(20, delay + 5));
    return () => clearTimeout(timer);
  }, [seconds, selected, world.now]);

  useLayoutEffect(() => {
    const el = canvas.current!;
    const resize = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const restore = () => {
      highlightCell(null);
      setView(readView());
    };
    window.addEventListener("hashchange", restore);
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", restore);
    };
  }, []);
  useEffect(() => {
    const el = canvas.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      tap.current = null;
      const pos = { x: e.offsetX, y: e.offsetY };
      const ratio = Math.exp(
        -Math.sign(e.deltaY) *
          Math.min(0.45, Math.abs(e.deltaY) * (e.deltaMode ? 0.08 : e.ctrlKey ? 0.016 : 0.0025)),
      );
      highlightCell(null);
      setView((v) => transform(constrain(v, size), size, pos, pos, ratio));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [size]);

  useLayoutEffect(() => {
    if (!size.width) return;
    const camera = { x, y, zoom };
    viewRef.current = camera;
    let timer: number;
    function paint() {
      const locked = draw(canvas.current!, size, camera, {
        tiles,
        you,
        pending: world.pending,
        now: world.now,
        highlight: focus,
        keyboard,
        replay,
        dark,
      });
      if (locked) timer = window.setTimeout(paint, 60);
    }
    paint();
    return () => clearTimeout(timer);
  }, [size, x, y, zoom, focus, keyboard, tiles, you, world.pending, world.now, replay, dark, viewRef]);

  function zoomAt(ratio: number, pos = { x: size.width / 2, y: size.height / 2 }) {
    highlightCell(null);
    setView(transform(currentView, size, pos, pos, ratio));
  }
  function jump(cell: number) {
    const point = center(cell);
    setView(constrain({ ...point, zoom: Math.max(2.6, 30 / fit(size)) }, size));
    highlightCell(cell);
  }
  function claim(cell: number) {
    if (!canClaim) return;
    const tile = tiles.get(cell);
    if (tile && (tile.owner === you || tile.until > world.now())) return;
    world.claim(cell);
  }
  function pointer(e: Pointer) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function down(e: Pointer<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    setKeyboard(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointer(e);
    points.current.set(e.pointerId, p);
    tap.current = points.current.size === 1 ? { ...p, cell: hit(p, currentView, size) } : null;
    highlightCell(tap.current?.cell ?? null);
  }
  function move(e: Pointer<HTMLCanvasElement>) {
    const p = pointer(e),
      active = points.current;
    const before = active.get(e.pointerId);
    if (!before) {
      if (!active.size && e.pointerType === "mouse") {
        setKeyboard(false);
        highlightCell(hit(p, currentView, size));
      }
      return;
    }
    if (tap.current && between(tap.current, p) < 5) return;
    tap.current = null;
    lastWaterTap.current = null;
    highlightCell(null);
    active.set(e.pointerId, p);
    const other = [...active.entries()].find(([id]) => id !== e.pointerId)?.[1];
    const from = other ? midpoint(before, other) : before;
    const to = other ? midpoint(p, other) : p;
    const ratio = other ? between(p, other) / Math.max(1, between(before, other)) : 1;
    setView((v) => transform(constrain(v, size), size, from, to, ratio));
  }
  function up(e: Pointer<HTMLCanvasElement>) {
    if (!points.current.delete(e.pointerId)) return;
    const start = tap.current;
    tap.current = null;
    const p = pointer(e);
    if (!start || between(p, start) >= 5) return;
    const cell = hit(p, currentView, size);
    // A fingertip covers many squares at world scale. Zoom into the area first.
    if (e.pointerType === "touch" && smallTargets) {
      const { left, top, unit } = viewport(currentView, size);
      setView(constrain({ x: (p.x - left) / unit, y: (p.y - top) / unit, zoom: 26 / fit(size) }, size));
      highlightCell(null);
      return;
    }
    if (cell !== start.cell) return;
    if (cell !== null) {
      lastWaterTap.current = null;
      claim(cell);
      return;
    }
    const prev = lastWaterTap.current;
    if (prev && e.timeStamp - prev.time < 320 && between(p, prev.point) < 12) {
      zoomAt(2, p);
      lastWaterTap.current = null;
      return;
    }
    lastWaterTap.current = { time: e.timeStamp, point: p };
  }
  function cancel(e: Pointer<HTMLCanvasElement>) {
    if (points.current.delete(e.pointerId)) {
      tap.current = null;
      highlightCell(null);
    }
  }
  function keys(e: KeyboardEvent<HTMLCanvasElement>) {
    const id = focus ?? nearest();
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (e.repeat) return;
      claim(id);
      highlightCell(id);
      return;
    }
    if (e.key === "+" || e.key === "=" || e.key === "-") {
      e.preventDefault();
      zoomAt(e.key === "-" ? 0.65 : 1.5, screen(id));
      highlightCell(id);
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      setView(home);
      highlightCell(null);
      return;
    }
    const delta = (
      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLS, ArrowDown: COLS } as Record<string, number>
    )[e.key];
    if (!delta) return;
    e.preventDefault();
    setKeyboard(true);
    const offset = delta > 0 ? 1 : -1;
    const a = center(id);
    let next = id,
      best = Infinity;
    for (const cell of cells) {
      const b = center(cell);
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const [along, across] = Math.abs(delta) === 1 ? [dx, dy] : [dy, dx];
      const score = Math.abs(along) + 3 * Math.abs(across);
      if (along * offset > 0 && score < best) {
        best = score;
        next = cell;
      }
    }
    highlightCell(next);
    const pos = screen(next);
    if (pos.x < 12 || pos.x > size.width - 12 || pos.y < 12 || pos.y > size.height - 12)
      setView(constrain({ ...center(next), zoom }, size));
  }
  function nearest() {
    return cells.reduce((a, b) =>
      between(center(a), currentView) < between(center(b), currentView) ? a : b,
    );
  }
  function screen(id: number) {
    const { unit, left, top } = viewport(currentView, size);
    const c = center(id);
    return { x: left + c.x * unit, y: top + c.y * unit };
  }
  function hint() {
    if (replay && highlight === null) return frame.description;
    if (!live && !replay) return "Waiting for the world to sync…";
    if (!replay && world.notice) return world.notice;
    if (highlight === null)
      return smallTargets && matchMedia("(pointer: coarse)").matches
        ? "Tap to zoom in, or jump to a city."
        : "Claim land with a tap. Each tile stays protected for 3 seconds.";
    const label = tileName(highlight) + " · ";
    if (!replay && world.pending.has(highlight)) return label + "Claiming…";
    if (!selected) return label + (replay ? "Unclaimed" : "Available");
    const owner = selected.owner === you ? "Your tile" : player(selected.owner);
    return label + owner + (seconds ? " · Protected " + seconds + "s" : "");
  }
  return (
    <>
      <div className="places">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
          <circle cx="12" cy="10" r="2.4" />
        </svg>
        <select aria-label="Jump to city" value="" onChange={(e) => jump(Number(e.target.value))}>
          <option value="" disabled>
            Jump to city
          </option>
          {destinations.map((city) => (
            <option key={city.cell} value={city.cell}>
              {city.name}
            </option>
          ))}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
        >
          <path d="m5 8 5 5 5-5" />
        </svg>
      </div>
      <div className="map">
        <canvas
          ref={canvas}
          role="application"
          tabIndex={0}
          aria-label={
            replay
              ? "Replay. Explore land with arrow keys. Go live to claim tiles."
              : "Atlas world. Arrow keys select land, Enter claims it, plus and minus zoom, Home fits the world."
          }
          aria-describedby="hint"
          style={{
            cursor: highlight !== null && canClaim ? "crosshair" : zoom > 1 ? "grab" : "default",
          }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onPointerLeave={(e) => {
            if (!keyboard && e.pointerType === "mouse") highlightCell(null);
          }}
          onFocus={(e) => {
            if (e.target.matches(":focus-visible")) {
              setKeyboard(true);
              highlightCell(nearest());
            }
          }}
          onBlur={() => {
            setKeyboard(false);
            highlightCell(null);
          }}
          onKeyDown={keys}
        />
        {canClaim && world.online > 1 && (
          <Cursors world={world} highlight={highlight} size={size} view={currentView} />
        )}
      </div>
      <div className="zoom">
        <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => zoomAt(1 / 1.5)}>
          −
        </button>
        <button
          aria-label="Fit world"
          className="fit"
          onClick={() => {
            setView(home);
            highlightCell(null);
          }}
        >
          <svg
            width="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <path d="M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <button aria-label="Zoom in" disabled={zoom >= 18} onClick={() => zoomAt(1.5)}>
          +
        </button>
      </div>
      <div id="hint" role="status" aria-live={replay ? "off" : "polite"}>
        {replay && <strong>Replay · </strong>}
        {world.link === "Update available" ? (
          <button onClick={() => location.reload()}>Reload to see the new map</button>
        ) : (
          hint()
        )}
      </div>
    </>
  );
}
