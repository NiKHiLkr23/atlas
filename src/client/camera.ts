import { COLS, ROWS, isLand } from "../protocol";
export type View = { x: number; y: number; zoom: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export const home: View = { x: COLS / 2, y: ROWS / 2, zoom: 1 };
export const maxZoom = 18;
const clip = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
export const fit = ({ width, height }: Size) => Math.min(width / (COLS + 6), height / (ROWS + 5));
export function constrain(v: View, size: Size) {
  const zoom = clip(v.zoom, 1, maxZoom);
  const scale = fit(size) * zoom;
  const dx = Math.max(0, (COLS + 6 - size.width / scale) / 2);
  const dy = Math.max(0, (ROWS + 5 - size.height / scale) / 2);
  return { x: clip(v.x, home.x - dx, home.x + dx), y: clip(v.y, home.y - dy, home.y + dy), zoom };
}
export function viewport(v: View, size: Size) {
  const unit = fit(size) * v.zoom;
  const left = size.width / 2 - v.x * unit,
    top = size.height / 2 - v.y * unit;
  return { unit, left, top };
}
export function hit(p: Point, v: View, size: Size) {
  const { left, top, unit } = viewport(v, size);
  const x = Math.floor((p.x - left) / unit),
    y = Math.floor((p.y - top) / unit);
  const id = y * COLS + x;
  return x >= 0 && x < COLS && isLand(id) ? id : null;
}
// Keep the world point under the old gesture midpoint fixed under the new one.
export function transform(v: View, size: Size, from: Point, to: Point, ratio: number) {
  const zoom = clip(v.zoom * ratio, 1, maxZoom);
  const before = fit(size) * v.zoom,
    after = fit(size) * zoom;
  return constrain(
    {
      x: v.x + (from.x - size.width / 2) / before - (to.x - size.width / 2) / after,
      y: v.y + (from.y - size.height / 2) / before - (to.y - size.height / 2) / after,
      zoom,
    },
    size,
  );
}
export const center = (id: number) => ({ x: (id % COLS) + 0.5, y: Math.floor(id / COLS) + 0.5 });
export function readView() {
  const parts = location.hash.slice(1).split(",").map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return home;
  const [x, y, zoom] = parts;
  return { x, y, zoom };
}
export function viewURL(view: View) {
  const url = new URL(location.pathname, location.origin);
  url.hash = view.zoom === 1 ? "" : [view.x, view.y, view.zoom].map((n) => n.toFixed(3)).join(",");
  return url.href;
}
