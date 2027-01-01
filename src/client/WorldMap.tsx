import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as Pointer,
} from "react";
import { COLS } from "../protocol";
import {
  cellScreen,
  center,
  constrain,
  createFlyArc,
  fit,
  hit,
  home,
  maxZoom,
  readView,
  screenToWorld,
  transform,
  type FlyArc,
  type Point,
  type Size,
  type View,
} from "./camera";
import { nearestCell, stepCell } from "./navigation";
import { destinations, tileName, type Destination } from "./places";
import { draw, type ArrivalHalo } from "./render";
import type { World } from "./useWorld";

const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

type Flight = {
  arc: FlyArc;
  start: number;
  arrivalCell: number | null;
  arrivalEmitted: boolean;
};

type ZoomAnim = {
  from: View;
  to: View;
  start: number;
  duration: number;
};

type WheelAnim = {
  targetZoom: number;
  anchor: Point;
};

function CityPicker({
  activeCity,
  onSelect,
  onRestoreMapFocus,
}: {
  activeCity: string | null;
  onSelect: (city: Destination) => void;
  onRestoreMapFocus: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return destinations;
    return destinations.filter(
      (c) => c.name.toLowerCase().includes(q) || c.region.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    setIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (open) itemRefs.current[index]?.scrollIntoView({ block: "nearest" });
  }, [index, open]);

  useEffect(() => {
    function onDocKey(e: globalThis.KeyboardEvent) {
      if (document.querySelector(".name-modal-backdrop, dialog[open]")) return;
      if (
        (e.key === "k" || e.key === "K") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== "INPUT"
      ) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onDocKey);
    return () => window.removeEventListener("keydown", onDocKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function pick(city: Destination) {
    setOpen(false);
    setQuery("");
    onSelect(city);
    onRestoreMapFocus();
  }

  function onInputKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length) setIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length) setIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter" && filtered[index]) {
      e.preventDefault();
      pick(filtered[index]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  return (
    <div className="city-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="glass-pill city-trigger"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
          <circle cx="12" cy="10" r="2.4" />
        </svg>
        <span className="city-label">{activeCity ?? "Jump to city"}</span>
        <kbd className="city-kbd" aria-hidden="true">
          K
        </kbd>
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          className={open ? "chev open" : "chev"}
        >
          <path d="m5 8 5 5 5-5" />
        </svg>
      </button>

      {open && (
        <div className="city-menu glass-panel" role="dialog" aria-label="Jump to city">
          <div className="city-search-wrap">
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={inputRef}
              type="text"
              className="city-search"
              placeholder="Search 18 cities…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKey}
              aria-label="Filter cities"
            />
          </div>
          <ul className="city-list" role="listbox">
            {filtered.length === 0 ? (
              <li className="city-empty">No matching city</li>
            ) : (
              filtered.map((city, i) => (
                <li key={city.cell} role="option" aria-selected={i === index}>
                  <button
                    ref={(el) => {
                      itemRefs.current[i] = el;
                    }}
                    type="button"
                    className={i === index ? "city-item active" : "city-item"}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => pick(city)}
                  >
                    <strong>{city.name}</strong>
                    <span>{city.region}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export function WorldMap({
  world,
  dark,
  viewRef,
}: {
  world: World;
  dark: boolean;
  viewRef: { current: View };
}) {
  const { store, hud, claim, sendCursor, now: serverNow, retryNow } = world;
  const live = hud.link === "Live";

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef<Size>({ width: 0, height: 0 });
  const cameraRef = useRef<View>(readView());
  const highlightRef = useRef<number | null>(null);
  const pressedRef = useRef<number | null>(null);
  const keyboardRef = useRef(false);
  const darkRef = useRef(dark);
  darkRef.current = dark;

  // Motion controllers (all ref-driven inside one demand-driven rAF loop).
  const flightRef = useRef<Flight | null>(null);
  const zoomAnimRef = useRef<ZoomAnim | null>(null);
  const wheelAnimRef = useRef<WheelAnim | null>(null);
  const inertiaRef = useRef<{ vx: number; vy: number } | null>(null);
  const arrivalRef = useRef<ArrivalHalo | null>(null);
  const dragVelRef = useRef<{ vx: number; vy: number; lastTime: number }>({
    vx: 0,
    vy: 0,
    lastTime: 0,
  });

  // Pointer gesture tracking.
  const pointsRef = useRef(new Map<number, Point>());
  const tapRef = useRef<(Point & { cell: number | null }) | null>(null);
  const lastWaterTapRef = useRef<{ point: Point; time: number } | null>(null);

  // Minimal reactive UI state (updated only when discrete flags change — never per frame!).
  const [zoomFlags, setZoomFlags] = useState({
    atMin: true,
    atMax: false,
    smallTargets: false,
  });
  const [highlightState, setHighlightState] = useState<number | null>(null);
  const [keyboardState, setKeyboardState] = useState(false);
  const [activeCity, setActiveCity] = useState<string | null>(null);
  const [lockTick, setLockTick] = useState(0);

  const reducedMotion = useCallback(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  // Demand-driven rAF scheduler (0% idle CPU; native 60/120fps when active).
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef(0);

  const syncZoomFlags = useCallback(() => {
    const cam = cameraRef.current;
    const size = sizeRef.current;
    const atMin = cam.zoom <= 1.005;
    const atMax = cam.zoom >= maxZoom - 0.05;
    const smallTargets = fit(size) * cam.zoom < 12;
    setZoomFlags((prev) =>
      prev.atMin === atMin && prev.atMax === atMax && prev.smallTargets === smallTargets
        ? prev
        : { atMin, atMax, smallTargets },
    );
  }, []);

  const scheduleFrame = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(function tick(ts) {
      rafRef.current = null;
      const dt = lastFrameTimeRef.current ? Math.min(0.05, (ts - lastFrameTimeRef.current) / 1000) : 1 / 60;
      lastFrameTimeRef.current = ts;
      const size = sizeRef.current;
      let keepGoing = false;

      if (size.width > 0 && size.height > 0) {
        // 1. Parabolic flyTo camera arc.
        const flight = flightRef.current;
        if (flight) {
          const t =
            flight.arc.duration <= 0
              ? 1
              : Math.min(1, Math.max(0, ts - flight.start) / flight.arc.duration);
          cameraRef.current = flight.arc.sample(t);
          if (t >= 0.72 && !flight.arrivalEmitted && flight.arrivalCell !== null) {
            flight.arrivalEmitted = true;
            arrivalRef.current = { cell: flight.arrivalCell, born: ts };
          }
          if (t >= 1) {
            cameraRef.current = flight.arc.target;
            flightRef.current = null;
            syncZoomFlags();
          } else {
            keepGoing = true;
          }
        }

        // 2. Smooth button / double-tap zoom.
        const zAnim = zoomAnimRef.current;
        if (zAnim) {
          const t = Math.min(1, Math.max(0, ts - zAnim.start) / zAnim.duration);
          const e = 1 - (1 - t) ** 3;
          const zoom = zAnim.from.zoom * (zAnim.to.zoom / zAnim.from.zoom) ** e;
          const w =
            Math.abs(zAnim.to.zoom - zAnim.from.zoom) > 1e-4
              ? (1 / zAnim.from.zoom - 1 / zoom) / (1 / zAnim.from.zoom - 1 / zAnim.to.zoom)
              : e;
          cameraRef.current = constrain(
            {
              x: zAnim.from.x + (zAnim.to.x - zAnim.from.x) * w,
              y: zAnim.from.y + (zAnim.to.y - zAnim.from.y) * w,
              zoom,
            },
            size,
          );
          if (t >= 1) {
            cameraRef.current = zAnim.to;
            zoomAnimRef.current = null;
            syncZoomFlags();
          } else {
            keepGoing = true;
          }
        }

        // 3. Damped wheel zoom anchored under pointer.
        const wAnim = wheelAnimRef.current;
        if (wAnim) {
          const cur = cameraRef.current;
          const alpha = 1 - Math.exp(-16 * dt);
          const nextZoom = cur.zoom * (wAnim.targetZoom / cur.zoom) ** alpha;
          const ratio = nextZoom / cur.zoom;
          cameraRef.current = transform(cur, size, wAnim.anchor, wAnim.anchor, ratio);
          if (Math.abs(Math.log(wAnim.targetZoom / cameraRef.current.zoom)) < 0.002) {
            cameraRef.current = transform(
              cameraRef.current,
              size,
              wAnim.anchor,
              wAnim.anchor,
              wAnim.targetZoom / cameraRef.current.zoom,
            );
            wheelAnimRef.current = null;
            syncZoomFlags();
          } else {
            keepGoing = true;
          }
        }

        // 4. Gentle damped pan inertia after brisk drag release.
        const inertia = inertiaRef.current;
        if (inertia) {
          const decay = Math.exp(-10 * dt);
          inertia.vx *= decay;
          inertia.vy *= decay;
          const stepX = inertia.vx * dt;
          const stepY = inertia.vy * dt;
          if (Math.hypot(stepX, stepY) < 0.18) {
            inertiaRef.current = null;
          } else {
            const origin = { x: size.width / 2, y: size.height / 2 };
            cameraRef.current = transform(
              cameraRef.current,
              size,
              origin,
              { x: origin.x + stepX, y: origin.y + stepY },
              1,
            );
            keepGoing = true;
          }
        }

        viewRef.current = cameraRef.current;
        if (arrivalRef.current && ts - arrivalRef.current.born >= (reducedMotion() ? 280 : 720)) {
          arrivalRef.current = null;
        }
        const canvas = canvasRef.current;
        if (canvas) {
          const drawMore = draw(canvas, size, cameraRef.current, {
            store,
            highlight: highlightRef.current,
            pressed: pressedRef.current,
            keyboard: keyboardRef.current,
            dark: darkRef.current,
            reducedMotion: reducedMotion(),
            arrival: arrivalRef.current,
            dt,
            perfNow: ts,
          });
          if (drawMore) keepGoing = true;
        }
      }

      if (keepGoing) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        lastFrameTimeRef.current = 0;
      }
    });
  }, [reducedMotion, store, syncZoomFlags, viewRef]);

  const stopCameraMotion = useCallback(() => {
    flightRef.current = null;
    zoomAnimRef.current = null;
    wheelAnimRef.current = null;
    inertiaRef.current = null;
  }, []);

  const setHighlight = useCallback(
    (cell: number | null, fromKeyboard = false) => {
      if (highlightRef.current !== cell || keyboardRef.current !== fromKeyboard) {
        highlightRef.current = cell;
        keyboardRef.current = fromKeyboard;
        setHighlightState(cell);
        setKeyboardState(fromKeyboard);
        sendCursor(cell);
        scheduleFrame();
      }
    },
    [scheduleFrame, sendCursor],
  );

  // Subscribe to store dirty notifications & theme changes.
  useEffect(() => {
    const unsub = store.subscribeFrame(scheduleFrame);
    return () => {
      unsub();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scheduleFrame, store]);

  useEffect(() => {
    scheduleFrame();
  }, [dark, scheduleFrame]);

  // Preserve active pan/pinch gestures on brief reconnect; only cancel pending tap/hover.
  useLayoutEffect(() => {
    tapRef.current = null;
    lastWaterTapRef.current = null;
    pressedRef.current = null;
    if (!live) setHighlight(null, false);
  }, [live, setHighlight]);

  const clearAllGestures = useCallback(() => {
    pointsRef.current.clear();
    tapRef.current = null;
    lastWaterTapRef.current = null;
    pressedRef.current = null;
    setHighlight(null, false);
  }, [setHighlight]);

  // ResizeObserver, hashchange, DPR change, blur/pagehide listeners.
  useLayoutEffect(() => {
    const el = canvasRef.current!;
    const resize = () => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      sizeRef.current = next;
      if (next.width > 0 && next.height > 0) {
        cameraRef.current = constrain(cameraRef.current, next);
        viewRef.current = cameraRef.current;
        syncZoomFlags();
        scheduleFrame();
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const onHash = () => {
      stopCameraMotion();
      setHighlight(null, false);
      setActiveCity(null);
      cameraRef.current = constrain(readView(), sizeRef.current);
      viewRef.current = cameraRef.current;
      syncZoomFlags();
      scheduleFrame();
    };

    // Repaint cleanly if window moves between 1x and 2x Retina displays.
    let dprQuery: MediaQueryList | null = null;
    const watchDpr = () => {
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener("change", onDprChange, { once: true });
    };
    const onDprChange = () => {
      scheduleFrame();
      watchDpr();
    };
    watchDpr();

    window.addEventListener("hashchange", onHash);
    window.addEventListener("blur", clearAllGestures);
    window.addEventListener("pagehide", clearAllGestures);
    return () => {
      observer.disconnect();
      dprQuery?.removeEventListener("change", onDprChange);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("blur", clearAllGestures);
      window.removeEventListener("pagehide", clearAllGestures);
    };
  }, [clearAllGestures, scheduleFrame, setHighlight, stopCameraMotion, syncZoomFlags, viewRef]);

  // Smooth wheel & trackpad zoom.
  useEffect(() => {
    const el = canvasRef.current!;
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      if (!e.deltaY) return;
      const size = sizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;

      flightRef.current = null;
      zoomAnimRef.current = null;
      inertiaRef.current = null;
      tapRef.current = null;
      setActiveCity(null);

      const pos = { x: e.offsetX, y: e.offsetY };
      const factor = Math.exp(
        -Math.sign(e.deltaY) *
          Math.min(0.45, Math.abs(e.deltaY) * (e.deltaMode ? 0.08 : e.ctrlKey ? 0.016 : 0.0024)),
      );

      if (reducedMotion() || e.ctrlKey || (e.deltaMode === 0 && Math.abs(e.deltaY) < 38)) {
        // Trackpad pinch & fine trackpad scroll track 1:1 immediately.
        wheelAnimRef.current = null;
        cameraRef.current = transform(cameraRef.current, size, pos, pos, factor);
        syncZoomFlags();
      } else {
        // Coarse mouse-wheel notches ease smoothly toward target zoom anchored at cursor.
        const baseZoom = wheelAnimRef.current?.targetZoom ?? cameraRef.current.zoom;
        const targetZoom = Math.max(1, Math.min(maxZoom, baseZoom * factor));
        wheelAnimRef.current = { targetZoom, anchor: pos };
      }
      scheduleFrame();
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [reducedMotion, scheduleFrame, syncZoomFlags]);

  // Lock countdown 1-second text ticker for the currently inspected tile only.
  const inspectedTile = highlightState === null ? null : store.tiles.get(highlightState) ?? null;
  const lockSeconds = inspectedTile
    ? Math.max(0, Math.ceil((inspectedTile.until - serverNow()) / 1000))
    : 0;
  useEffect(() => {
    if (!lockSeconds || !inspectedTile) return;
    const delay = inspectedTile.until - serverNow() - (lockSeconds - 1) * 1000;
    const timer = window.setTimeout(() => setLockTick((n) => n + 1), Math.max(25, delay + 5));
    return () => clearTimeout(timer);
  }, [lockSeconds, inspectedTile, serverNow, lockTick]);

  const flyTo = useCallback(
    (target: View, opts: { arrivalCell?: number | null; fitMode?: boolean } = {}) => {
      const size = sizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;
      stopCameraMotion();
      const constrained = constrain(target, size);
      if (reducedMotion()) {
        cameraRef.current = constrained;
        viewRef.current = constrained;
        if (opts.arrivalCell !== undefined && opts.arrivalCell !== null) {
          arrivalRef.current = { cell: opts.arrivalCell, born: performance.now() };
        }
        syncZoomFlags();
        scheduleFrame();
        return;
      }
      const arc = createFlyArc(cameraRef.current, constrained, size, Boolean(opts.fitMode));
      flightRef.current = {
        arc,
        start: performance.now(),
        arrivalCell: opts.arrivalCell ?? null,
        arrivalEmitted: false,
      };
      scheduleFrame();
    },
    [reducedMotion, scheduleFrame, stopCameraMotion, syncZoomFlags, viewRef],
  );

  const smoothZoom = useCallback(
    (ratio: number, anchor?: Point) => {
      const size = sizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;
      stopCameraMotion();
      setActiveCity(null);
      const pos = anchor ?? { x: size.width / 2, y: size.height / 2 };
      const target = transform(cameraRef.current, size, pos, pos, ratio);
      if (reducedMotion()) {
        cameraRef.current = target;
        viewRef.current = target;
        syncZoomFlags();
        scheduleFrame();
        return;
      }
      zoomAnimRef.current = {
        from: cameraRef.current,
        to: target,
        start: performance.now(),
        duration: 240,
      };
      scheduleFrame();
    },
    [reducedMotion, scheduleFrame, stopCameraMotion, syncZoomFlags, viewRef],
  );

  const jumpToCity = useCallback(
    (city: Destination) => {
      const size = sizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;
      const point = center(city.cell);
      const targetZoom = Math.max(3.2, 32 / Math.max(1, fit(size)));
      setActiveCity(city.name);
      setHighlight(city.cell, false);
      flyTo({ x: point.x, y: point.y, zoom: targetZoom }, { arrivalCell: city.cell });
    },
    [flyTo, setHighlight],
  );

  const fitWorld = useCallback(() => {
    setActiveCity(null);
    setHighlight(null, false);
    flyTo(home, { fitMode: true });
  }, [flyTo, setHighlight]);

  const attemptClaim = useCallback(
    (cell: number) => {
      if (!live) return;
      const tile = store.tiles.get(cell);
      if (tile && tile.owner === store.you) {
        return;
      }
      if (tile && tile.until > serverNow()) {
        store.triggerRecoil(cell, "locked");
        return;
      }
      claim(cell);
    },
    [claim, live, serverNow, store],
  );

  function pointerPos(e: Pointer<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e: Pointer<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    if (document.querySelector(":popover-open, .city-menu, .name-modal-backdrop")) return;
    stopCameraMotion();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointerPos(e);
    pointsRef.current.set(e.pointerId, p);
    dragVelRef.current = { vx: 0, vy: 0, lastTime: e.timeStamp };

    if (pointsRef.current.size === 1) {
      const cell = hit(p, cameraRef.current, sizeRef.current);
      tapRef.current = { ...p, cell };
      pressedRef.current = cell;
      setHighlight(cell, false);
      scheduleFrame();
    } else {
      tapRef.current = null;
      pressedRef.current = null;
    }
  }

  function onPointerMove(e: Pointer<HTMLCanvasElement>) {
    const p = pointerPos(e);
    const active = pointsRef.current;
    const before = active.get(e.pointerId);
    if (!before) {
      if (!active.size && e.pointerType === "mouse") {
        setHighlight(hit(p, cameraRef.current, sizeRef.current), false);
      }
      return;
    }
    if (tapRef.current && between(tapRef.current, p) < 5) return;

    tapRef.current = null;
    pressedRef.current = null;
    lastWaterTapRef.current = null;
    setActiveCity(null);
    setHighlight(null, false);

    const dtMs = Math.max(4, e.timeStamp - dragVelRef.current.lastTime);
    if (active.size === 1) {
      const ivx = ((p.x - before.x) / dtMs) * 1000;
      const ivy = ((p.y - before.y) / dtMs) * 1000;
      dragVelRef.current = {
        vx: dragVelRef.current.vx * 0.4 + ivx * 0.6,
        vy: dragVelRef.current.vy * 0.4 + ivy * 0.6,
        lastTime: e.timeStamp,
      };
    } else {
      dragVelRef.current = { vx: 0, vy: 0, lastTime: e.timeStamp };
    }

    active.set(e.pointerId, p);
    const other = [...active.entries()].find(([id]) => id !== e.pointerId)?.[1];
    const from = other ? midpoint(before, other) : before;
    const to = other ? midpoint(p, other) : p;
    const ratio = other ? between(p, other) / Math.max(1, between(before, other)) : 1;
    cameraRef.current = transform(cameraRef.current, sizeRef.current, from, to, ratio);
    viewRef.current = cameraRef.current;
    syncZoomFlags();
    scheduleFrame();
  }

  function onPointerUp(e: Pointer<HTMLCanvasElement>) {
    if (!pointsRef.current.delete(e.pointerId)) return;
    const start = tapRef.current;
    tapRef.current = null;
    pressedRef.current = null;
    scheduleFrame();

    const p = pointerPos(e);
    if (!start || between(p, start) >= 5) {
      // Launch subtle pan inertia if released briskly from single-pointer drag.
      if (!reducedMotion() && pointsRef.current.size === 0 && cameraRef.current.zoom > 1.01) {
        const speed = Math.hypot(dragVelRef.current.vx, dragVelRef.current.vy);
        if (speed > 350 && e.timeStamp - dragVelRef.current.lastTime < 90) {
          const cap = Math.min(1800, speed) / speed;
          inertiaRef.current = {
            vx: dragVelRef.current.vx * cap,
            vy: dragVelRef.current.vy * cap,
          };
          scheduleFrame();
        }
      }
      return;
    }

    const size = sizeRef.current;
    const cell = hit(p, cameraRef.current, size);

    // Touch tap at world scale smoothly flies in before claiming tiny targets.
    if (e.pointerType === "touch" && zoomFlags.smallTargets) {
      const worldPt = screenToWorld(p, cameraRef.current, size);
      flyTo({ x: worldPt.x, y: worldPt.y, zoom: 28 / Math.max(1, fit(size)) });
      setHighlight(null, false);
      return;
    }

    if (cell !== start.cell) return;
    if (cell !== null) {
      lastWaterTapRef.current = null;
      attemptClaim(cell);
      return;
    }

    const prev = lastWaterTapRef.current;
    if (prev && e.timeStamp - prev.time < 320 && between(p, prev.point) < 14) {
      smoothZoom(2, p);
      lastWaterTapRef.current = null;
      return;
    }
    lastWaterTapRef.current = { time: e.timeStamp, point: p };
  }

  function onPointerCancel(e: Pointer<HTMLCanvasElement>) {
    if (pointsRef.current.delete(e.pointerId)) {
      tapRef.current = null;
      pressedRef.current = null;
      setHighlight(null, false);
    }
  }

  function revealCell(cell: number): boolean {
    setHighlight(cell, true);
    const size = sizeRef.current;
    const margin = Math.max(14, fit(size) * cameraRef.current.zoom);
    const sp = cellScreen(cell, cameraRef.current, size);
    const inView =
      sp.x >= margin &&
      sp.x <= size.width - margin &&
      sp.y >= margin &&
      sp.y <= size.height - margin;
    if (!inView) {
      const target = center(cell);
      flyTo({ x: target.x, y: target.y, zoom: cameraRef.current.zoom });
    }
    return inView;
  }

  function onKeyDown(e: KeyboardEvent<HTMLCanvasElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey || pointsRef.current.size) return;

    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (e.repeat) return;
      const id = highlightRef.current ?? nearestCell(cameraRef.current);
      if (revealCell(id) && highlightRef.current !== null) attemptClaim(id);
      return;
    }

    if (e.key === "+" || e.key === "=" || e.key === "-") {
      e.preventDefault();
      const size = sizeRef.current;
      let anchor: Point = { x: size.width / 2, y: size.height / 2 };
      if (highlightRef.current !== null) {
        const sp = cellScreen(highlightRef.current, cameraRef.current, size);
        if (sp.x >= 0 && sp.x <= size.width && sp.y >= 0 && sp.y <= size.height) {
          anchor = sp;
        }
      }
      smoothZoom(e.key === "-" ? 1 / 1.5 : 1.5, anchor);
      return;
    }

    if (e.key === "Home") {
      e.preventDefault();
      fitWorld();
      return;
    }

    const delta = (
      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLS, ArrowDown: COLS } as Record<string, number>
    )[e.key];
    if (!delta) return;
    e.preventDefault();
    const id = highlightRef.current ?? nearestCell(cameraRef.current);
    revealCell(stepCell(id, delta));
  }

  function hintText(): string {
    if (!live) {
      if (hud.link === "Offline") return "Offline — claims resume when you reconnect.";
      return "Syncing live world…";
    }
    if (hud.notice) return hud.notice;
    if (highlightState === null) {
      return zoomFlags.smallTargets && window.matchMedia("(pointer: coarse)").matches
        ? "Tap the map to zoom in, or jump to a city."
        : "Click any land tile to claim it. Claims stay protected for 3 seconds.";
    }
    const prefix = `${tileName(highlightState)} · `;
    if (store.pending.has(highlightState)) return prefix + "Claiming…";
    if (!inspectedTile) return prefix + "Available";
    const owner = inspectedTile.owner === hud.you ? "Your tile" : store.nameOf(inspectedTile.owner);
    return prefix + owner + (lockSeconds ? ` · Protected ${lockSeconds}s` : "");
  }

  const isWarnNotice = Boolean(hud.notice && hud.noticeKind === "warn");

  return (
    <>
      <div className="hud-top-center">
        <CityPicker
          activeCity={activeCity}
          onSelect={jumpToCity}
          onRestoreMapFocus={() => canvasRef.current?.focus({ preventScroll: true })}
        />
      </div>

      <canvas
        ref={canvasRef}
        className="map-canvas"
        role="application"
        tabIndex={0}
        aria-label="Atlas shared world map. Arrow keys select land, Enter claims it, plus and minus zoom, Home fits the world."
        aria-describedby="hint"
        style={{
          cursor:
            highlightState !== null && live
              ? "crosshair"
              : !zoomFlags.atMin
                ? "grab"
                : "default",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onPointerLeave={(e) => {
          if (!keyboardRef.current && e.pointerType === "mouse") setHighlight(null, false);
        }}
        onFocus={(e) => {
          if (e.target.matches(":focus-visible")) {
            revealCell(highlightRef.current ?? nearestCell(cameraRef.current));
          }
        }}
        onBlur={clearAllGestures}
        onKeyDown={onKeyDown}
      />

      <div className="hud-bottom-center">
        <div
          id="hint"
          key={isWarnNotice ? `warn-${hud.noticeTick}` : "calm"}
          className={isWarnNotice ? "glass-pill hint-pill warn" : "glass-pill hint-pill"}
          aria-live={keyboardState || Boolean(hud.notice) ? "polite" : "off"}
        >
          {hud.link === "Update available" ? (
            <button type="button" className="hint-action" onClick={() => location.reload()}>
              New map version ready · Reload
            </button>
          ) : hud.link === "Offline" ? (
            <span className="hint-inline">
              <span>Offline — claims paused</span>
              <button type="button" className="hint-action" onClick={retryNow}>
                Retry
              </button>
            </span>
          ) : (
            hintText()
          )}
        </div>
      </div>

      <div className="hud-bottom-right">
        <div className="glass-pill zoom-capsule" role="group" aria-label="Map zoom controls">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoomFlags.atMin}
            onClick={() => smoothZoom(1 / 1.5)}
          >
            −
          </button>
          <button type="button" aria-label="Fit world" className="fit-btn" onClick={fitWorld}>
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <path d="M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4" />
              <circle cx="12" cy="12" r="2.8" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoomFlags.atMax}
            onClick={() => smoothZoom(1.5)}
          >
            +
          </button>
        </div>
      </div>
    </>
  );
}
