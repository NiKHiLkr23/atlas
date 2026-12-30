import { COLS, cells } from "../protocol";
import { center, type Point } from "./camera";

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function nearestCell(point: Point): number {
  return cells.reduce((best, cell) =>
    dist(center(cell), point) < dist(center(best), point) ? cell : best,
  );
}

export function stepCell(current: number, delta: number): number {
  const offset = delta > 0 ? 1 : -1;
  const origin = center(current);
  let next = current;
  let best = Infinity;
  for (const cell of cells) {
    const candidate = center(cell);
    const dx = candidate.x - origin.x;
    const dy = candidate.y - origin.y;
    const [along, across] = Math.abs(delta) === 1 ? [dx, dy] : [dy, dx];
    const score = Math.abs(along) + 3 * Math.abs(across);
    if (along * offset > 0 && score < best) {
      best = score;
      next = cell;
    }
  }
  return next;
}
