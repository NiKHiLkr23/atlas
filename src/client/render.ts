import { cells, LOCK_MS, COLS, ROWS, type Tile } from "../protocol";
import { viewport, type View, type Size } from "./camera";
import { cities, parallels, meridians } from "./places.json";

const colors = ["#3966e7", "#e45c37", "#168568", "#9954c9", "#ca8113", "#c13d78", "#157fba", "#637b23"];
const names = ["Kestrel", "Finch", "Heron", "Swift", "Oriole", "Ibis", "Martin", "Wren"];
export const player = (id: number) => names[(id - 1) % names.length] + " " + String(id).padStart(2, "0");
export const color = (id: number) =>
  id <= colors.length ? colors[id - 1] : `hsl(${(id * 137.5) % 360} 62% 46%)`;
export const tileName = (id: number) => cities.find((p) => p.cell === id)?.name ?? `Tile ${id}`;

type Frame = {
  tiles: Map<number, Tile>;
  you: number;
  pending: Set<number>;
  now: () => number;
  highlight: number | null;
  keyboard: boolean;
};

function water(ctx: CanvasRenderingContext2D, size: Size, view: View) {
  const { unit, left, top } = viewport(view, size);
  ctx.save();
  const fade = ctx.createLinearGradient(0, top, 0, top + (ROWS + 2) * unit);
  fade.addColorStop(0, "#dfe8f200");
  fade.addColorStop(0.2, "#dfe8f2");
  fade.addColorStop(0.8, "#dfe8f2");
  fade.addColorStop(1, "#dfe8f200");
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
  ctx.fillStyle = "#899eb7";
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
  const w = Math.round(size.width * dpr),
    h = Math.round(size.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  water(ctx, size, view);
  const { left, top, unit: u } = viewport(view, size);
  const gap = Math.min(3, u * 0.16),
    side = u - gap,
    radius = side * 0.21;
  const { tiles, you, pending, keyboard, highlight } = frame;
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
  ctx.fillStyle = "#a2b5cc";
  ctx.fill(base);
  ctx.restore();
  ctx.fillStyle = "#c2d1e2";
  ctx.fill(base);
  for (const id of visible) {
    const tile = tiles.get(id),
      focus = highlight === id;
    if (!tile && !focus && !pending.has(id)) continue;
    const [x, y] = pos(id);
    ctx.beginPath();
    ctx.roundRect(x, y, side, side, radius);
    ctx.fillStyle = tile ? color(tile.owner) : color(you || 1);
    ctx.globalAlpha = tile ? 1 : pending.has(id) ? 0.66 : 0.38;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (focus) {
      ctx.lineWidth = keyboard ? 2.5 : 1.5;
      ctx.strokeStyle = "#132647";
      ctx.stroke();
    }
    if (tile?.owner === you) {
      ctx.beginPath();
      ctx.arc(x + side / 2, y + side / 2, Math.max(1, side * 0.115), 0, Math.PI * 2);
      ctx.fillStyle = "white";
      ctx.fill();
    }
    if (tile && tile.until > now) {
      lockVisible = true;
      const rem = Math.min(1, (tile.until - now) / LOCK_MS);
      ctx.fillStyle = "white";
      ctx.fillRect(x + 0.14 * side, y + 0.8 * side, 0.72 * side * rem, Math.min(3, side * 0.12));
    }
  }

  if (u >= 14) {
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    const labels: { x: number; y: number; width: number }[] = [];
    for (const { name, cell } of cities) {
      if (!visible.includes(cell) || cell === highlight || tiles.has(cell) || pending.has(cell))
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
      ctx.fillStyle = "#425675";
      ctx.fill();
      ctx.fillStyle = "#ffffffed";
      ctx.beginPath();
      ctx.roundRect(x + side / 2 - width / 2, y - 26, width, 21, 6);
      ctx.fill();
      ctx.fillStyle = "#273c59";
      ctx.fillText(name, x + side / 2, y - 11);
    }
  }
  return lockVisible;
}
