import { cells, LOCK_MS, COLS, ROWS, neighbors, type Tile } from "../protocol";
import { viewport, type View, type Size } from "./camera";
import { cities, parallels, meridians } from "./places.json";

const colors = ["#3966e7", "#e45c37", "#168568", "#9954c9", "#ca8113", "#c13d78", "#157fba", "#637b23"];
const names = ["Kestrel", "Finch", "Heron", "Swift", "Oriole", "Ibis", "Martin", "Wren"];
export const player = (id: number) => names[(id - 1) % names.length] + " " + String(id).padStart(2, "0");
export const color = (id: number) =>
  id <= colors.length ? colors[id - 1] : `hsl(${(id * 137.5) % 360} 62% 46%)`;
export const tileName = (id: number) => cities.find((p) => p.cell === id)?.name ?? `Tile ${id}`;

type Frame = {
  tiles: ReadonlyMap<number, Pick<Tile, "owner" | "until">>;
  you: number;
  pending: ReadonlySet<number>;
  now: () => number;
  highlight: number | null;
  keyboard: boolean;
  replay: boolean;
  dark: boolean;
};

function water(ctx: CanvasRenderingContext2D, size: Size, view: View, dark: boolean) {
  const { unit, left, top } = viewport(view, size);
  ctx.save();
  const line = dark ? "#253953" : "#dfe8f2";
  const fade = ctx.createLinearGradient(0, top, 0, top + (ROWS + 2) * unit);
  fade.addColorStop(0, line + "00");
  fade.addColorStop(0.2, line);
  fade.addColorStop(0.8, line);
  fade.addColorStop(1, line + "00");
  ctx.beginPath();
  for (const y of parallels) {
    ctx.moveTo(0, top + y * unit);
    ctx.lineTo(size.width, top + y * unit);
  }
  for (const curve of meridians) {
    ctx.moveTo(left + curve[0][0] * unit, top + curve[0][1] * unit);
    for (const [x, y] of curve) ctx.lineTo(left + x * unit, top + y * unit);
  }
  ctx.strokeStyle = fade;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();
  if (unit < 6 || unit > 22) return;
  ctx.fillStyle = dark ? "#91abc9" : "#647e9c";
  ctx.textAlign = "center";
  ctx.font = "500 10px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.letterSpacing = "1.6px";
  for (const [x, y, name] of [
    [24, 42, "Pacific"],
    [61, 30, "Atlantic"],
    [116, 54, "Indian Ocean"],
  ] as const)
    ctx.fillText(name.toUpperCase(), left + x * unit, top + y * unit);
  ctx.letterSpacing = "0px";
}

// Pointer movement and lock countdowns reuse the geometry of a stationary view.
type Coast = {
  left: number;
  top: number;
  unit: number;
  width: number;
  height: number;
  base: Path2D;
  visible: number[];
};
const coasts = new WeakMap<HTMLCanvasElement, Coast>();

export function draw(canvas: HTMLCanvasElement, size: Size, view: View, frame: Frame) {
  const ctx = canvas.getContext("2d")!;
  const dpr = Math.min(window.devicePixelRatio, 3);
  const width = Math.round(size.width * dpr),
    height = Math.round(size.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  const { tiles, you, keyboard, highlight, replay, dark } = frame;
  const pending = replay ? null : frame.pending;
  water(ctx, size, view, dark);
  const { left, top, unit: u } = viewport(view, size);
  const gap = Math.min(3, u * 0.16),
    side = u - gap,
    radius = side * 0.21;
  const motion = !replay && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Overlap by one device pixel to avoid seams at fractional zoom levels.
  const join = gap / 2 + 0.5 / dpr;
  const now = frame.now();
  let lockVisible = false;
  const pos = (id: number) => [
    left + (id % COLS) * u + gap / 2,
    top + Math.floor(id / COLS) * u + gap / 2,
  ];
  let coast = coasts.get(canvas);
  if (
    !coast ||
    coast.unit !== u ||
    coast.left !== left ||
    coast.top !== top ||
    coast.width !== size.width ||
    coast.height !== size.height
  ) {
    const visible = cells.filter((id) => {
      const x = left + (id % COLS) * u,
        y = top + Math.floor(id / COLS) * u;
      return x >= -u && y >= -u && x < size.width && y < size.height;
    });
    const base = new Path2D();
    for (const id of visible) {
      const [x, y] = pos(id);
      base.roundRect(x, y, side, side, radius);
    }
    coast = { left, top, unit: u, ...size, base, visible };
    coasts.set(canvas, coast);
  }
  const { base, visible } = coast;
  ctx.save();
  ctx.translate(0, Math.min(1.6, u * 0.1));
  ctx.fillStyle = dark ? "#22354f" : "#a2b5cc";
  ctx.fill(base);
  ctx.restore();
  ctx.fillStyle = dark ? "#3b516c" : "#c2d1e2";
  ctx.fill(base);
  for (const id of visible) {
    const tile = tiles.get(id);
    const waiting = pending?.has(id);
    if (!tile && highlight !== id && !waiting) continue;
    const [x, y] = pos(id);
    ctx.beginPath();
    if (!tile) {
      ctx.roundRect(x, y, side, side, radius);
      ctx.fillStyle = replay ? "white" : color(you || 1);
      ctx.globalAlpha = waiting ? 0.66 : 0.38;
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }
    // Extend shared edges only. Diagonal claims and opposite shores stay separate.
    const mask = neighbors(id);
    const n = mask & 1 && tiles.get(id - COLS)?.owner === tile.owner ? join : 0;
    const e = mask & 2 && tiles.get(id + 1)?.owner === tile.owner ? join : 0;
    const s = mask & 4 && tiles.get(id + COLS)?.owner === tile.owner ? join : 0;
    const w = mask & 8 && tiles.get(id - 1)?.owner === tile.owner ? join : 0;
    ctx.roundRect(x - w, y - n, side + w + e, side + n + s, [
      n || w ? 0 : radius,
      n || e ? 0 : radius,
      s || e ? 0 : radius,
      s || w ? 0 : radius,
    ]);
    ctx.fillStyle = color(tile.owner);
    ctx.fill();
    if (tile.owner === you) {
      ctx.beginPath();
      ctx.arc(x + side / 2, y + side / 2, Math.max(0.55, side * 0.115), 0, Math.PI * 2);
      ctx.fillStyle = "white";
      ctx.fill();
    }
    if (!replay && tile.until > now) {
      lockVisible = true;
      const remaining = Math.min(LOCK_MS, tile.until - now);
      const elapsed = LOCK_MS - remaining;
      if (motion && elapsed < 420) {
        const progress = elapsed / 420;
        const inset = side * 0.28 * (1 - progress) ** 2;
        ctx.beginPath();
        ctx.roundRect(x + inset, y + inset, side - 2 * inset, side - 2 * inset, radius);
        ctx.strokeStyle = "white";
        ctx.globalAlpha = 0.85 * (1 - progress);
        ctx.lineWidth = Math.min(3, side * 0.15);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = "white";
      ctx.fillRect(
        x + 0.14 * side,
        y + 0.8 * side,
        (0.72 * side * remaining) / LOCK_MS,
        Math.min(3, side * 0.12),
      );
    }
  }

  if (highlight !== null) {
    const [x, y] = pos(highlight);
    ctx.beginPath();
    ctx.roundRect(x, y, side, side, radius);
    ctx.lineWidth = keyboard ? 2.5 : 1.5;
    ctx.strokeStyle = dark ? "#f2f8ff" : "#132647";
    ctx.stroke();
  }

  if (u >= 14) {
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    const labels: { x: number; y: number; width: number }[] = [];
    for (const { name, cell } of cities) {
      if (!visible.includes(cell) || cell === highlight || tiles.has(cell) || pending?.has(cell))
        continue;
      const [x, y] = pos(cell);
      const width = ctx.measureText(name).width + 16;
      if (labels.some((p) => Math.abs(x - p.x) < (p.width + width) / 2 + 4 && Math.abs(y - p.y) < 28))
        continue;
      // Keep the selected tile and owned squares readable under nearby city labels.
      const covered = (id: number) => {
        const [cx, cy] = pos(id);
        return Math.abs(cx - x) < (width + side) / 2 && cy < y - 5 && cy + side > y - 26;
      };
      if (
        (highlight !== null && covered(highlight)) ||
        visible.some((id) => tiles.has(id) && covered(id))
      )
        continue;
      labels.push({ x, y, width });
      ctx.beginPath();
      ctx.arc(x + side / 2, y + side / 2, 3, 0, Math.PI * 2);
      ctx.fillStyle = dark ? "#cadcf2" : "#425675";
      ctx.fill();
      ctx.fillStyle = dark ? "#182a44f5" : "#ffffffed";
      ctx.beginPath();
      ctx.roundRect(x + side / 2 - width / 2, y - 26, width, 21, 6);
      ctx.fill();
      ctx.fillStyle = dark ? "#e3efff" : "#273c59";
      ctx.fillText(name, x + side / 2, y - 11);
    }
  }
  return lockVisible;
}
