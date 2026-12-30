import { type CursorItem, type NameItem, type Tile } from "../protocol";
import { center } from "./camera";
import { player as fallbackPlayer } from "./places";

export type LinkStatus = "Connecting" | "Live" | "Reconnecting" | "Offline" | "Update available";

export type CaptureFx = {
  born: number;
  owner: number;
  ripple: boolean;
};

export type RecoilFx = {
  born: number;
  kind: "conflict" | "locked";
};

export type PeerCursor = {
  player: number;
  cell: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  born: number;
  lastSeen: number;
  pulseAt: number;
};

export type HudSnapshot = {
  link: LinkStatus;
  you: number;
  myName: string | null;
  seq: number;
  claimed: number;
  mine: number;
  online: number;
  latency?: number;
  sync: string;
  pendingCount: number;
  conflicts: number;
  notice: string;
  noticeKind: "info" | "warn";
  noticeTick: number;
};

const MAX_ACTIVE_FX = 64;
const HUD_THROTTLE_MS = 100;

export class WorldStore {
  readonly tiles = new Map<number, Tile>();
  readonly pending = new Set<number>();
  readonly captureFx = new Map<number, CaptureFx>();
  readonly recoilFx = new Map<number, RecoilFx>();
  readonly peers = new Map<number, PeerCursor>();
  readonly names = new Map<number, string>();

  you = 0;
  seq = 0;
  online = 0;
  claimed = 0;
  mine = 0;
  link: LinkStatus = "Connecting";
  latency: number | undefined = undefined;
  sync = "";
  conflicts = 0;
  notice = "";
  noticeKind: "info" | "warn" = "info";
  noticeTick = 0;

  private offset = 0;
  private hudListeners = new Set<(snap: HudSnapshot) => void>();
  private frameListeners = new Set<() => void>();
  private hudTimer: number | null = null;
  private hudDirty = false;
  private lastHudEmit = 0;

  now = () => Date.now() + this.offset;

  setClockOffset(next: number, smooth = false) {
    if (!Number.isFinite(next)) return;
    if (!smooth || Math.abs(next - this.offset) > 4000) {
      this.offset = next;
    } else {
      // Smooth minor jitter so lock bars never jump backward on a network spike.
      this.offset += (next - this.offset) * 0.25;
    }
  }

  nameOf(id: number): string {
    return this.names.get(id) ?? fallbackPlayer(id);
  }

  snapshot(): HudSnapshot {
    return {
      link: this.link,
      you: this.you,
      myName: this.you ? (this.names.get(this.you) ?? null) : null,
      seq: this.seq,
      claimed: this.claimed,
      mine: this.mine,
      online: this.online,
      latency: this.latency,
      sync: this.sync,
      pendingCount: this.pending.size,
      conflicts: this.conflicts,
      notice: this.notice,
      noticeKind: this.noticeKind,
      noticeTick: this.noticeTick,
    };
  }

  subscribeHud(fn: (snap: HudSnapshot) => void) {
    this.hudListeners.add(fn);
    return () => {
      this.hudListeners.delete(fn);
    };
  }

  subscribeFrame(fn: () => void) {
    this.frameListeners.add(fn);
    return () => {
      this.frameListeners.delete(fn);
    };
  }

  requestFrame() {
    for (const fn of this.frameListeners) fn();
  }

  emitHud(immediate = false) {
    if (immediate) {
      if (this.hudTimer !== null) {
        clearTimeout(this.hudTimer);
        this.hudTimer = null;
      }
      this.hudDirty = false;
      this.lastHudEmit = performance.now();
      const snap = this.snapshot();
      for (const fn of this.hudListeners) fn(snap);
      return;
    }
    const elapsed = performance.now() - this.lastHudEmit;
    if (elapsed >= HUD_THROTTLE_MS && this.hudTimer === null) {
      this.emitHud(true);
      return;
    }
    this.hudDirty = true;
    if (this.hudTimer === null) {
      this.hudTimer = window.setTimeout(() => {
        this.hudTimer = null;
        if (this.hudDirty) this.emitHud(true);
      }, Math.max(16, HUD_THROTTLE_MS - elapsed));
    }
  }

  applyFullBoard(
    tiles: Tile[],
    you: number,
    seq: number,
    online: number,
    syncLabel: string,
    names: NameItem[],
  ) {
    this.tiles.clear();
    this.captureFx.clear();
    this.recoilFx.clear();
    this.peers.clear();
    this.names.clear();
    for (const [id, name] of names) this.names.set(id, name);
    let mine = 0;
    for (const tile of tiles) {
      this.tiles.set(tile.cell, tile);
      if (tile.owner === you) mine++;
    }
    this.you = you;
    this.seq = seq;
    this.online = online;
    this.claimed = this.tiles.size;
    this.mine = mine;
    this.sync = syncLabel;
    this.link = "Live";
    this.requestFrame();
    this.emitHud(true);
  }

  applyDeltaBoard(
    tiles: Tile[],
    you: number,
    seq: number,
    online: number,
    syncLabel: string,
    names: NameItem[],
  ) {
    const youChanged = this.you !== you;
    this.you = you;
    this.online = online;
    this.sync = syncLabel;
    this.link = "Live";
    for (const [id, name] of names) this.names.set(id, name);
    if (youChanged) {
      let mine = 0;
      for (const tile of this.tiles.values()) if (tile.owner === you) mine++;
      this.mine = mine;
    }
    this.applyChanges(tiles, seq, false);
    this.emitHud(true);
  }

  setPlayerName(id: number, name: string) {
    if (this.names.get(id) === name) return;
    this.names.set(id, name);
    this.requestFrame();
    if (id === this.you) this.emitHud(true);
  }

  applyChanges(changes: Tile[], seq: number, animate = true) {
    const perfNow = performance.now();
    let touchedMine = false;
    for (const tile of changes) {
      const prev = this.tiles.get(tile.cell);
      if (prev && prev.version >= tile.version) continue;
      if (!prev) {
        this.claimed++;
        if (tile.owner === this.you) {
          this.mine++;
          touchedMine = true;
        }
      } else {
        if (prev.owner === this.you && tile.owner !== this.you) {
          this.mine--;
          touchedMine = true;
        } else if (prev.owner !== this.you && tile.owner === this.you) {
          this.mine++;
          touchedMine = true;
        }
      }
      this.tiles.set(tile.cell, tile);
      if (animate) {
        this.addCaptureFx(tile.cell, tile.owner, perfNow, changes.length <= 8);
      }
      const peer = this.peers.get(tile.owner);
      if (peer) peer.pulseAt = perfNow;
    }
    if (seq > this.seq) this.seq = seq;
    this.requestFrame();
    this.emitHud(touchedMine);
  }

  reconcileTile(tile: Tile, animate = false) {
    const prev = this.tiles.get(tile.cell);
    if (prev && prev.version >= tile.version) return;
    this.applyChanges([tile], Math.max(this.seq, tile.version), animate);
  }

  private addCaptureFx(cell: number, owner: number, born: number, ripple: boolean) {
    if (this.captureFx.size >= MAX_ACTIVE_FX && !this.captureFx.has(cell)) {
      const oldestKey = this.captureFx.keys().next().value;
      if (oldestKey !== undefined) this.captureFx.delete(oldestKey);
    }
    this.captureFx.set(cell, { born, owner, ripple });
  }

  triggerRecoil(cell: number, kind: "conflict" | "locked") {
    this.recoilFx.set(cell, { born: performance.now(), kind });
    this.requestFrame();
  }

  applyCursors(items: CursorItem[]) {
    const perfNow = performance.now();
    let changed = false;
    for (const [playerId, cell] of items) {
      if (playerId === this.you) continue;
      if (cell === null) {
        if (this.peers.delete(playerId)) changed = true;
        continue;
      }
      const target = center(cell);
      const existing = this.peers.get(playerId);
      if (existing) {
        existing.cell = cell;
        existing.targetX = target.x;
        existing.targetY = target.y;
        existing.lastSeen = perfNow;
      } else {
        this.peers.set(playerId, {
          player: playerId,
          cell,
          x: target.x,
          y: target.y,
          targetX: target.x,
          targetY: target.y,
          born: perfNow,
          lastSeen: perfNow,
          pulseAt: 0,
        });
      }
      changed = true;
    }
    if (changed) this.requestFrame();
  }

  clearPeers() {
    if (!this.peers.size) return;
    this.peers.clear();
    this.requestFrame();
  }

  setPending(cells: Iterable<number>) {
    this.pending.clear();
    for (const c of cells) this.pending.add(c);
    this.requestFrame();
    this.emitHud(true);
  }

  setNotice(text: string, kind: "info" | "warn" = "info") {
    this.notice = text;
    this.noticeKind = kind;
    if (text) this.noticeTick++;
    this.emitHud(true);
  }

  setOnline(online: number) {
    if (this.online === online) return;
    this.online = online;
    this.emitHud(false);
  }

  setLink(link: LinkStatus) {
    if (this.link === link) return;
    this.link = link;
    if (link !== "Live") this.clearPeers();
    this.emitHud(true);
  }

  setLatency(ms: number | undefined) {
    if (this.latency === ms) return;
    this.latency = ms;
    this.emitHud(false);
  }

  incrementConflicts() {
    this.conflicts++;
    this.emitHud(true);
  }

  dispose() {
    if (this.hudTimer !== null) {
      clearTimeout(this.hudTimer);
      this.hudTimer = null;
    }
  }
}
