import { COLS, ROWS, LOCK_MS, isLand, neighbors } from "../protocol";
import { viewport, worldToScreen, type Size, type View } from "./camera";
import { cities, color, parallels, meridians, player } from "./places";
import type { WorldStore } from "./worldStore";

export type ArrivalHalo = {
  cell: number;
  born: number;
};

export type RenderState = {
  store: WorldStore;
  highlight: number | null;
  pressed: number | null;
  keyboard: boolean;
  dark: boolean;
  reducedMotion: boolean;
  arrival: ArrivalHalo | null;
  dt: number;
  perfNow: number;
};

// Cache visible stationary land Path2D so hover/lock/cursor frames skip rebuilding 3k paths.
type CoastCache = {
  left: number;
  top: number;
  unit: number;
  width: number;
  height: number;
  base: Path2D;
  visible: number[];
  visibleSet: Set<number>;
};

const coasts = new WeakMap<HTMLCanvasElement, CoastCache>();
const MAX_CURSOR_LABELS = 20;
const PEER_FADE_START_MS = 2100;
const PEER_EXPIRE_MS = 2400;

function drawOcean(ctx: CanvasRenderingContext2D, size: Size, view: View, dark: boolean) {
  const { unit, left, top } = viewport(view, size);

  // Atmospheric Precision Glass radial ocean depth.
  const cx = size.width * 0.5;
  const cy = size.height * 0.44;
  const r = Math.hypot(size.width, size.height) * 0.65;
  const bg = ctx.createRadialGradient(cx, cy, r * 0.06, cx, cy, r);
  if (dark) {
    bg.addColorStop(0, "#101d30");
    bg.addColorStop(1, "#09111e");
  } else {
    bg.addColorStop(0, "#f7fbff");
    bg.addColorStop(1, "#e7f0fa");
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size.width, size.height);

  // Subtle curved Robinson parallels & meridians fading at the poles.
  ctx.save();
  const lineColor = dark ? "rgba(120, 162, 214, 0.14)" : "rgba(116, 146, 184, 0.22)";
  const fade = ctx.createLinearGradient(0, top, 0, top + (ROWS + 2) * unit);
  fade.addColorStop(0, "rgba(120, 162, 214, 0)");
  fade.addColorStop(0.18, lineColor);
  fade.addColorStop(0.82, lineColor);
  fade.addColorStop(1, "rgba(120, 162, 214, 0)");
  ctx.beginPath();
  for (const y of parallels) {
    const sy = top + y * unit;
    if (sy < -4 || sy > size.height + 4) continue;
    ctx.moveTo(0, sy);
    ctx.lineTo(size.width, sy);
  }
  for (const curve of meridians) {
    ctx.moveTo(left + curve[0][0] * unit, top + curve[0][1] * unit);
    for (let i = 1; i < curve.length; i++) {
      ctx.lineTo(left + curve[i][0] * unit, top + curve[i][1] * unit);
    }
  }
  ctx.strokeStyle = fade;
  ctx.lineWidth = 0.85;
  ctx.stroke();
  ctx.restore();

  if (unit < 5.5 || unit > 24) return;
  const labelAlpha =
    unit < 7 ? (unit - 5.5) / 1.5 : unit > 20 ? Math.max(0, (24 - unit) / 4) : 1;
  ctx.save();
  ctx.globalAlpha = labelAlpha * (dark ? 0.5 : 0.55);
  ctx.fillStyle = dark ? "#6f8eb5" : "#6d89ab";
  ctx.textAlign = "center";
  ctx.font = '600 10px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.letterSpacing = "2px";
  for (const [x, y, name] of [
    [24, 42, "PACIFIC"],
    [61, 30, "ATLANTIC"],
    [116, 54, "INDIAN OCEAN"],
  ] as const) {
    ctx.fillText(name, left + x * unit, top + y * unit);
  }
  ctx.letterSpacing = "0px";
  ctx.restore();
}

function getCoast(
  canvas: HTMLCanvasElement,
  size: Size,
  left: number,
  top: number,
  u: number,
  gap: number,
  side: number,
  radius: number,
): CoastCache {
  const cached = coasts.get(canvas);
  if (
    cached &&
    cached.unit === u &&
    cached.left === left &&
    cached.top === top &&
    cached.width === size.width &&
    cached.height === size.height
  ) {
    return cached;
  }

  // Spatial grid bounds avoid iterating off-screen continents when zoomed in.
  const colMin = Math.max(0, Math.floor((-u - left) / u));
  const colMax = Math.min(COLS - 1, Math.ceil((size.width - left) / u));
  const rowMin = Math.max(0, Math.floor((-u - top) / u));
  const rowMax = Math.min(ROWS - 1, Math.ceil((size.height - top) / u));

  const visible: number[] = [];
  const visibleSet = new Set<number>();
  const base = new Path2D();
  const halfGap = gap / 2;

  for (let r = rowMin; r <= rowMax; r++) {
    const rowBase = r * COLS;
    const py = top + r * u + halfGap;
    for (let c = colMin; c <= colMax; c++) {
      const id = rowBase + c;
      if (!isLand(id)) continue;
      visible.push(id);
      visibleSet.add(id);
      base.roundRect(left + c * u + halfGap, py, side, side, radius);
    }
  }

  const next: CoastCache = {
    left,
    top,
    unit: u,
    width: size.width,
    height: size.height,
    base,
    visible,
    visibleSet,
  };
  coasts.set(canvas, next);
  return next;
}

export function draw(
  canvas: HTMLCanvasElement,
  size: Size,
  view: View,
  state: RenderState,
): boolean {
  if (size.width <= 0 || size.height <= 0) return false;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const width = Math.round(size.width * dpr);
  const height = Math.round(size.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const { store, highlight, pressed, keyboard, dark, reducedMotion, arrival, dt, perfNow } = state;
  const { tiles, pending, captureFx, recoilFx, peers, you } = store;
  const motion = !reducedMotion;

  drawOcean(ctx, size, view, dark);

  const { left, top, unit: u } = viewport(view, size);
  const gap = Math.min(3, u * 0.16);
  const side = Math.max(1, u - gap);
  const radius = side * 0.21;
  const join = gap / 2 + 0.5 / dpr;
  const halfGap = gap / 2;
  const serverNow = store.now();

  let needsMoreFrames = false;

  const coast = getCoast(canvas, size, left, top, u, gap, side, radius);
  const { base, visible, visibleSet } = coast;

  // Floating continental coastal shelf drop.
  ctx.save();
  ctx.translate(0, Math.min(1.8, u * 0.12));
  ctx.fillStyle = dark ? "#162336" : "#9eb4ce";
  ctx.fill(base);
  ctx.restore();

  // Base unclaimed land tiles.
  ctx.fillStyle = dark ? "#2b3f59" : "#c7d7e8";
  ctx.fill(base);

  // Subtle top rim highlight in dark mode for crisp figure-ground lift.
  if (dark && u >= 8) {
    ctx.save();
    ctx.strokeStyle = "rgba(120, 168, 224, 0.14)";
    ctx.lineWidth = 0.75;
    ctx.stroke(base);
    ctx.restore();
  }

  // Prune expired animations lazily.
  for (const [cell, fx] of captureFx) {
    if (perfNow - fx.born >= 480) captureFx.delete(cell);
  }
  for (const [cell, fx] of recoilFx) {
    if (perfNow - fx.born >= 340) recoilFx.delete(cell);
  }

  // Claimed tiles, pending shimmers, spring pops, and lock countdowns.
  for (let i = 0; i < visible.length; i++) {
    const id = visible[i];
    const tile = tiles.get(id);
    const waiting = pending.has(id);
    const isHighlight = highlight === id;
    if (!tile && !isHighlight && !waiting) continue;

    const col = id % COLS;
    const row = Math.floor(id / COLS);
    let x = left + col * u + halfGap;
    const y = top + row * u + halfGap;

    const recoil = recoilFx.get(id);
    if (recoil) {
      const elapsed = Math.max(0, perfNow - recoil.born);
      if (elapsed < 340) {
        needsMoreFrames = true;
        if (motion && elapsed < 260) {
          const t = elapsed / 260;
          x += Math.sin(t * Math.PI * 5) * Math.min(4.5, u * 0.22) * (1 - t);
        }
      }
    }

    if (!tile) {
      const pressScale = motion && pressed === id ? 0.94 : 1;
      ctx.save();
      if (pressScale !== 1) {
        const cx = x + side / 2;
        const cy = y + side / 2;
        ctx.translate(cx, cy);
        ctx.scale(pressScale, pressScale);
        ctx.translate(-cx, -cy);
      }
      ctx.beginPath();
      ctx.roundRect(x, y, side, side, radius);
      ctx.fillStyle = color(you || 1, dark);
      if (waiting) {
        needsMoreFrames = true;
        const pulse = motion ? 0.52 + 0.2 * (0.5 + 0.5 * Math.sin(perfNow / 145)) : 0.62;
        ctx.globalAlpha = pulse;
        ctx.fill();
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(0.8, Math.min(1.5, side * 0.08));
        ctx.setLineDash([2.5, 2.5]);
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.34;
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    const fx = captureFx.get(id);
    const fxElapsed = fx ? Math.max(0, perfNow - fx.born) : 9999;
    let mergeFactor = 1;
    let popScale = 1;
    if (fx && fxElapsed < 480) {
      needsMoreFrames = true;
      if (motion) {
        if (fxElapsed < 160) {
          const mt = fxElapsed / 160;
          mergeFactor = 1 - (1 - mt) ** 3;
        }
        if (fxElapsed < 280) {
          const pt = fxElapsed / 280;
          popScale = 1 + 0.14 * Math.exp(-11 * pt) * Math.sin(20 * pt);
        }
      }
    }

    const effJoin = join * mergeFactor;
    const mask = neighbors(id);
    const hasN = Boolean(mask & 1 && tiles.get(id - COLS)?.owner === tile.owner);
    const hasE = Boolean(mask & 2 && tiles.get(id + 1)?.owner === tile.owner);
    const hasS = Boolean(mask & 4 && tiles.get(id + COLS)?.owner === tile.owner);
    const hasW = Boolean(mask & 8 && tiles.get(id - 1)?.owner === tile.owner);

    const n = hasN ? effJoin : 0;
    const e = hasE ? effJoin : 0;
    const s = hasS ? effJoin : 0;
    const w = hasW ? effJoin : 0;
    const effRadius = (edgeA: boolean, edgeB: boolean) =>
      edgeA || edgeB ? radius * (1 - mergeFactor) : radius;

    const tileColor = color(tile.owner, dark);
    const pressScale = motion && pressed === id && tile.owner !== you ? 0.95 : 1;
    const scale = popScale * pressScale;

    ctx.save();
    if (Math.abs(scale - 1) > 0.001) {
      const cx = x + side / 2;
      const cy = y + side / 2;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }

    ctx.beginPath();
    ctx.roundRect(x - w, y - n, side + w + e, side + n + s, [
      effRadius(hasN, hasW),
      effRadius(hasN, hasE),
      effRadius(hasS, hasE),
      effRadius(hasS, hasW),
    ]);
    ctx.fillStyle = tileColor;
    ctx.fill();

    // Precision Glass porcelain top-edge specular sheen on exposed north edges.
    if (!hasN && u >= 9) {
      ctx.beginPath();
      const insetL = hasW ? 0 : Math.min(radius, side * 0.25);
      const insetR = hasE ? 0 : Math.min(radius, side * 0.25);
      ctx.moveTo(x - w + insetL, y + 0.65);
      ctx.lineTo(x + side + e - insetR, y + 0.65);
      ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Own-tile marker: crisp white dot with subtle dark halo for legibility on all hues.
    if (tile.owner === you) {
      const cx = x + side / 2;
      const cy = y + side / 2;
      const dotR = Math.max(0.85, Math.min(3.4, side * 0.11));
      if (side >= 10) {
        ctx.beginPath();
        ctx.arc(cx, cy, dotR + 0.85, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }

    // 3-second server protection countdown (60fps scale-adaptive indicator).
    if (tile.until > serverNow) {
      needsMoreFrames = true;
      const remaining = Math.min(LOCK_MS, tile.until - serverNow);
      const ratio = remaining / LOCK_MS;
      if (u >= 13) {
        const trackW = side * 0.72;
        const trackH = Math.max(2, Math.min(3, side * 0.1));
        const tx = x + (side - trackW) / 2;
        const ty = y + side - trackH - Math.max(2.2, side * 0.09);
        ctx.beginPath();
        ctx.roundRect(tx, ty, trackW, trackH, trackH / 2);
        ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
        ctx.fill();
        if (ratio > 0.01) {
          ctx.beginPath();
          ctx.roundRect(tx, ty, Math.max(trackH, trackW * ratio), trackH, trackH / 2);
          ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
          ctx.fill();
        }
      } else {
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 0.5, Math.max(1, side - 1), Math.max(1, side - 1), radius);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.25 + 0.55 * ratio).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Pending capture overlay over an existing rival tile.
    if (waiting) {
      needsMoreFrames = true;
      ctx.beginPath();
      ctx.roundRect(x + 0.8, y + 0.8, Math.max(1, side - 1.6), Math.max(1, side - 1.6), radius);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1, Math.min(1.6, side * 0.08));
      ctx.setLineDash([2.5, 2.5]);
      ctx.stroke();
    }

    // Localized conflict / locked semantic outline flash.
    if (recoil) {
      const elapsed = Math.max(0, perfNow - recoil.born);
      if (elapsed < 320) {
        const alpha = 0.95 * (1 - elapsed / 320);
        ctx.beginPath();
        ctx.roundRect(x - 0.5, y - 0.5, side + 1, side + 1, radius + 0.5);
        ctx.strokeStyle = recoil.kind === "conflict" ? "#ef4444" : "#f59e0b";
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  // Outward capture ripple rings (drawn above territories so global claims twinkle cleanly).
  if (motion && captureFx.size > 0) {
    for (const [id, fx] of captureFx) {
      if (!fx.ripple || !visibleSet.has(id)) continue;
      const elapsed = Math.max(0, perfNow - fx.born);
      if (elapsed >= 460) continue;
      needsMoreFrames = true;
      const t = elapsed / 460;
      const ease = 1 - (1 - t) ** 4;
      const cx = left + (id % COLS + 0.5) * u;
      const cy = top + (Math.floor(id / COLS) + 0.5) * u;
      const minR = Math.max(side * 0.55, 5);
      const maxR = Math.max(side * 1.45, 11);
      const r = Math.max(1, minR + (maxR - minR) * ease);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = color(fx.owner, dark);
      ctx.globalAlpha = 0.68 * (1 - t);
      ctx.lineWidth = Math.max(1.2, Math.min(2, u * 0.08));
      ctx.stroke();
      ctx.restore();
    }
  }

  // City flyTo arrival destination beacon halo.
  if (arrival) {
    const elapsed = Math.max(0, perfNow - arrival.born);
    const total = motion ? 720 : 280;
    if (elapsed < total && visibleSet.has(arrival.cell)) {
      needsMoreFrames = true;
      const cx = left + (arrival.cell % COLS + 0.5) * u;
      const cy = top + (Math.floor(arrival.cell / COLS) + 0.5) * u;
      const accent = dark ? "#6ea0ff" : "#2e5bff";
      ctx.save();
      if (motion) {
        for (let ring = 0; ring < 2; ring++) {
          const local = elapsed - ring * 140;
          if (local < 0 || local >= 580) continue;
          const t = local / 580;
          const ease = 1 - (1 - t) ** 4;
          const r = u * (0.55 + 1.55 * ease);
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(8, r), 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = (ring === 0 ? 0.78 : 0.45) * (1 - t);
          ctx.lineWidth = ring === 0 ? 1.8 : 1.2;
          ctx.stroke();
        }
      } else {
        const t = elapsed / total;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(10, u * 0.85), 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.75 * (1 - t);
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Hovered or keyboard-focused tile ring.
  if (highlight !== null && visibleSet.has(highlight)) {
    const hx = left + (highlight % COLS) * u + halfGap;
    const hy = top + Math.floor(highlight / COLS) * u + halfGap;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(hx - 0.5, hy - 0.5, side + 1, side + 1, radius + 0.5);
    ctx.lineWidth = keyboard ? 2.4 : 1.6;
    ctx.strokeStyle = dark ? "#eef5ff" : "#101c33";
    ctx.stroke();
    ctx.restore();
  }

  // Persistent collision-checked city labels (fade smoothly u = 11 -> 15; stay visible when claimed!).
  if (u >= 11) {
    const labelAlpha = Math.min(1, (u - 11) / 4);
    ctx.save();
    ctx.font = '600 11.5px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const placed: { x: number; y: number; w: number }[] = [];

    for (const { name, cell } of cities) {
      if (!visibleSet.has(cell)) continue;
      const cx = left + (cell % COLS + 0.5) * u;
      const cy = top + (Math.floor(cell / COLS) + 0.5) * u;
      const claimed = tiles.has(cell) || pending.has(cell);
      const pillW = ctx.measureText(name).width + 16;
      const pillH = 22;
      const lift = claimed ? side / 2 + 18 : side / 2 + 15;
      const pillCenterY = cy - lift;

      if (
        placed.some(
          (p) => Math.abs(cx - p.x) < (p.w + pillW) / 2 + 6 && Math.abs(pillCenterY - p.y) < 26,
        )
      ) {
        continue;
      }
      placed.push({ x: cx, y: pillCenterY, w: pillW });

      ctx.globalAlpha = labelAlpha;

      // Subtle anchor dot or crisp 5px leader stem when the city tile is claimed.
      if (claimed) {
        ctx.beginPath();
        ctx.moveTo(cx, pillCenterY + pillH / 2);
        ctx.lineTo(cx, cy - side / 2 - 2);
        ctx.strokeStyle = dark ? "rgba(238, 245, 255, 0.45)" : "rgba(16, 28, 51, 0.35)";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = dark ? "#c9ddf5" : "#3a5070";
        ctx.fill();
      }

      const px = cx - pillW / 2;
      const py = pillCenterY - pillH / 2;
      ctx.save();
      ctx.shadowColor = dark ? "rgba(0, 0, 0, 0.42)" : "rgba(16, 28, 51, 0.12)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 999);
      ctx.fillStyle = dark ? "rgba(16, 28, 46, 0.88)" : "rgba(255, 255, 255, 0.90)";
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 999);
      ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.14)" : "rgba(16, 28, 51, 0.09)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = dark ? "#eef5ff" : "#101c33";
      ctx.fillText(name, cx, pillCenterY + 0.5);
    }
    ctx.restore();
  }

  // Zero-swim Canvas 2D remote cursors (world-space damped interpolation; 100-agent safe).
  if (peers.size > 0) {
    const smoothK = motion ? 1 - Math.exp(-13 * Math.min(dt, 0.1)) : 1;
    const activePeers: {
      peer: (typeof peers extends Map<number, infer T> ? T : never);
      sx: number;
      sy: number;
      alpha: number;
      scale: number;
    }[] = [];

    for (const [playerId, peer] of peers) {
      const age = perfNow - peer.lastSeen;
      if (age >= PEER_EXPIRE_MS) {
        peers.delete(playerId);
        continue;
      }
      needsMoreFrames = true;
      peer.x += (peer.targetX - peer.x) * smoothK;
      peer.y += (peer.targetY - peer.y) * smoothK;

      const sp = worldToScreen({ x: peer.x, y: peer.y }, view, size);
      if (sp.x < -80 || sp.y < -40 || sp.x > size.width + 80 || sp.y > size.height + 40) {
        continue;
      }

      const appear = motion ? Math.min(1, Math.max(0, perfNow - peer.born) / 180) : 1;
      const fadeOut =
        age > PEER_FADE_START_MS
          ? Math.max(0, 1 - (age - PEER_FADE_START_MS) / (PEER_EXPIRE_MS - PEER_FADE_START_MS))
          : 1;
      const alpha = Math.max(0, Math.min(1, appear * fadeOut));
      const scale = motion ? 0.72 + 0.28 * appear : 1;
      activePeers.push({ peer, sx: sp.x, sy: sp.y, alpha, scale });
    }

    // Prioritize most recently active peers for full pill nameplates; render overflow as crisp dots.
    if (activePeers.length > MAX_CURSOR_LABELS) {
      activePeers.sort((a, b) => b.peer.lastSeen - a.peer.lastSeen);
    }

    ctx.save();
    ctx.font = '600 11px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    for (let i = activePeers.length - 1; i >= 0; i--) {
      const { peer, sx, sy, alpha, scale } = activePeers[i];
      const fill = color(peer.player, dark);
      const showLabel = i < MAX_CURSOR_LABELS;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(sx, sy);
      if (scale !== 1) ctx.scale(scale, scale);

      // Click pulse when this peer claims a tile.
      if (motion && peer.pulseAt > 0) {
        const pAge = Math.max(0, perfNow - peer.pulseAt);
        if (pAge < 320) {
          const pt = pAge / 320;
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(1, 5 + 14 * (1 - (1 - pt) ** 3)), 0, Math.PI * 2);
          ctx.strokeStyle = fill;
          ctx.globalAlpha = alpha * 0.65 * (1 - pt);
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.globalAlpha = alpha;
        }
      }

      if (!showLabel) {
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.restore();
        continue;
      }

      // Crisp Figma-style pointer arrow tip + compact color capsule pill.
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(1.8, 12.5);
      ctx.lineTo(5.6, 9.2);
      ctx.lineTo(11, 8.6);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      const label = player(peer.player);
      const pillW = ctx.measureText(label).width + 14;
      const pillH = 20;
      const flipLeft = sx + 12 + pillW > size.width - 10;
      const lx = flipLeft ? -pillW - 6 : 11;
      const ly = 9;

      ctx.beginPath();
      ctx.roundRect(lx, ly, pillW, pillH, 999);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, lx + 7, ly + pillH / 2 + 0.5);
      ctx.restore();
    }
    ctx.restore();
  }

  return needsMoreFrames;
}
