import { COLS, ROWS, isLand } from "../protocol";

export type View = { x: number; y: number; zoom: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const home: View = { x: COLS / 2, y: ROWS / 2, zoom: 1 };
export const maxZoom = 18;
const WORLD_W = COLS + 6;
const WORLD_H = ROWS + 5;

const clip = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
const hasSize = (size: Size) => size.width > 0 && size.height > 0;

export const fit = ({ width, height }: Size) =>
  width > 0 && height > 0 ? Math.min(width / WORLD_W, height / WORLD_H) : 0;

export function constrain(v: View, size: Size): View {
  if (!hasSize(size)) return home;
  const zoom = Number.isFinite(v.zoom) ? clip(v.zoom, 1, maxZoom) : 1;
  const scale = fit(size) * zoom;
  if (scale <= 0) return home;
  const dx = Math.max(0, (WORLD_W - size.width / scale) / 2);
  const dy = Math.max(0, (WORLD_H - size.height / scale) / 2);
  const x = Number.isFinite(v.x) ? clip(v.x, home.x - dx, home.x + dx) : home.x;
  const y = Number.isFinite(v.y) ? clip(v.y, home.y - dy, home.y + dy) : home.y;
  return { x, y, zoom };
}

export function viewport(v: View, size: Size) {
  const unit = fit(size) * v.zoom;
  const left = size.width / 2 - v.x * unit;
  const top = size.height / 2 - v.y * unit;
  return { unit, left, top };
}

export function worldToScreen(p: Point, v: View, size: Size): Point {
  const { unit, left, top } = viewport(v, size);
  return { x: left + p.x * unit, y: top + p.y * unit };
}

export function screenToWorld(p: Point, v: View, size: Size): Point {
  const { unit, left, top } = viewport(v, size);
  if (unit <= 0) return { x: home.x, y: home.y };
  return { x: (p.x - left) / unit, y: (p.y - top) / unit };
}

export const center = (id: number): Point => ({
  x: (id % COLS) + 0.5,
  y: Math.floor(id / COLS) + 0.5,
});

export function cellScreen(id: number, v: View, size: Size): Point {
  return worldToScreen(center(id), v, size);
}

export function hit(p: Point, v: View, size: Size): number | null {
  if (!hasSize(size)) return null;
  const { left, top, unit } = viewport(v, size);
  if (unit <= 0) return null;
  const x = Math.floor((p.x - left) / unit);
  const y = Math.floor((p.y - top) / unit);
  const id = y * COLS + x;
  return x >= 0 && x < COLS && isLand(id) ? id : null;
}

// Keep the world point under `from` fixed under `to` after zooming by `ratio`.
export function transform(v: View, size: Size, from: Point, to: Point, ratio: number): View {
  if (!hasSize(size)) return home;
  const cur = constrain(v, size);
  const zoom = clip(cur.zoom * ratio, 1, maxZoom);
  const before = fit(size) * cur.zoom;
  const after = fit(size) * zoom;
  if (before <= 0 || after <= 0) return home;
  return constrain(
    {
      x: cur.x + (from.x - size.width / 2) / before - (to.x - size.width / 2) / after,
      y: cur.y + (from.y - size.height / 2) / before - (to.y - size.height / 2) / after,
      zoom,
    },
    size,
  );
}

export function readView(): View {
  const raw = location.hash.slice(1).trim();
  if (!raw) return home;
  const segments = raw.split(",");
  if (segments.length !== 3 || segments.some((s) => !s.trim())) return home;
  const parts = segments.map(Number);
  if (!parts.every(Number.isFinite)) return home;
  const [x, y, zoom] = parts;
  if (zoom <= 0) return home;
  return { x, y, zoom: clip(zoom, 1, maxZoom) };
}

export function viewURL(view: View): string {
  const url = new URL(location.pathname, location.origin);
  url.hash =
    view.zoom <= 1.001
      ? ""
      : [view.x, view.y, view.zoom].map((n) => n.toFixed(3)).join(",");
  return url.href;
}

// Asymmetric ease-in-out curve (confident takeoff, long smooth landing settle).
function cubicBezierY(t: number, p1x: number, p1y: number, p2x: number, p2y: number) {
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  let u = t;
  for (let i = 0; i < 5; i++) {
    const x = ((ax * u + bx) * u + cx) * u - t;
    const dx = (3 * ax * u + 2 * bx) * u + cx;
    if (Math.abs(dx) < 1e-6) break;
    u = clip(u - x / dx, 0, 1);
  }
  return ((ay * u + by) * u + cy) * u;
}

export type FlyArc = {
  duration: number;
  target: View;
  sample: (t: number) => View;
};

// Optimal parabolic zoom-pan trajectory (van Wijk & Nuij 2003).
export function createFlyArc(fromView: View, toView: View, size: Size, fitMode = false): FlyArc {
  const from = constrain(fromView, size);
  const to = constrain(toView, size);
  const baseScale = fit(size);
  if (baseScale <= 0) {
    return { duration: 0, target: to, sample: () => to };
  }

  const worldSpan = size.width / baseScale;
  const w0 = worldSpan / from.zoom;
  const w1 = worldSpan / to.zoom;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  const rho = d <= 24 ? 1.28 : 1.42;

  if (d < 1e-5) {
    const logRatio = Math.log(w1 / w0);
    const S = Math.abs(logRatio) / rho;
    const duration = fitMode ? 540 : clip(420 + 220 * S, 520, 860);
    return {
      duration,
      target: to,
      sample(rawT: number) {
        const t = clip(rawT, 0, 1);
        const e = fitMode ? 1 - (1 - t) ** 3 : cubicBezierY(t, 0.32, 0, 0.18, 1);
        const w = w0 * Math.exp(logRatio * e);
        return constrain({ x: from.x + dx * e, y: from.y + dy * e, zoom: worldSpan / w }, size);
      },
    };
  }

  const rho2 = rho * rho;
  const rho4 = rho2 * rho2;
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d * d) / (2 * w0 * rho2 * d);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d * d) / (2 * w1 * rho2 * d);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const duration = fitMode ? clip(480 + 90 * S, 520, 650) : clip(420 + 220 * S, 540, 960);

  return {
    duration,
    target: to,
    sample(rawT: number) {
      const t = clip(rawT, 0, 1);
      if (t <= 0) return from;
      if (t >= 1) return to;
      const e = fitMode ? 1 - (1 - t) ** 3 : cubicBezierY(t, 0.32, 0, 0.18, 1);
      const s = e * S;
      const coshR0 = Math.cosh(r0);
      const sinhR0 = Math.sinh(r0);
      const u = (w0 / (rho2 * d)) * (coshR0 * Math.tanh(rho * s + r0) - sinhR0);
      const w = (w0 * coshR0) / Math.cosh(rho * s + r0);
      const zoom = clip(worldSpan / w, 1, maxZoom);
      return constrain({ x: from.x + u * dx, y: from.y + u * dy, zoom }, size);
    },
  };
}
