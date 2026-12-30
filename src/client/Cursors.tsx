import { useEffect, useRef, useState } from "react";
import { center, viewport, type Size, type View } from "./camera";
import { color, player } from "./render";
import type { World } from "./useWorld";

// Only share tile positions. An idle cursor expires even if the peer disappears.
export function Cursors({
  world,
  highlight,
  size,
  view,
}: {
  world: World;
  highlight: number | null;
  size: Size;
  view: View;
}) {
  const { sendCursor, receiveCursor } = world;
  const [positions, setPositions] = useState(new Map<number, number>());
  const lastSent = useRef(0);
  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        lastSent.current = performance.now();
        sendCursor.current?.(highlight);
      },
      Math.max(0, 125 - (performance.now() - lastSent.current)),
    );
    return () => clearTimeout(timer);
  }, [sendCursor, highlight]);
  useEffect(() => {
    const timers = new Map<number, number>();
    function remove(id: number) {
      timers.delete(id);
      setPositions((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    }
    receiveCursor.current = ({ player: id, cell }) => {
      clearTimeout(timers.get(id));
      if (cell === null) return remove(id);
      setPositions((prev) => new Map(prev).set(id, cell));
      timers.set(
        id,
        window.setTimeout(() => remove(id), 2300),
      );
    };
    return () => {
      receiveCursor.current = null;
      timers.forEach((timer) => clearTimeout(timer));
      sendCursor.current?.(null);
    };
  }, [receiveCursor, sendCursor]);
  const { unit, left, top } = viewport(view, size);
  return (
    <div className="cursors" aria-hidden="true">
      {[...positions].map(([id, cell]) => {
        const point = center(cell);
        const x = left + point.x * unit,
          y = top + point.y * unit;
        if (x < 0 || x > size.width || y < 0 || y > size.height) return null;
        return (
          <div
            key={id}
            className="cursor"
            style={{ transform: "translate(" + x + "px," + y + "px)", color: color(id) }}
          >
            <svg viewBox="0 0 22 24" width="21">
              <path
                d="M2 2 20 14 11 15 7 22Z"
                fill="currentColor"
                stroke="white"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
            <span
              style={{
                borderLeftColor: color(id),
                left: x > size.width - 112 ? "auto" : 15,
                right: x > size.width - 112 ? 6 : "auto",
                top: y > size.height - 48 ? -27 : 18,
              }}
            >
              {player(id)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
