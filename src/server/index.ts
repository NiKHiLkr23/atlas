import { DurableObject } from "cloudflare:workers";
import {
  MAP,
  PROTOCOL,
  MAX_DELTA,
  LOCK_MS,
  isLand,
  isClaim,
  normalizeName,
  type Claim,
  type CursorItem,
  type Message,
  type NameItem,
  type Tile,
} from "../protocol";

type Env = {
  ASSETS: Fetcher;
  WORLD: DurableObjectNamespace<World>;
  WORLD_VERSION?: string;
};
type SocketMeta = { id: number; map: string };
type RateBucket = { start: number; count: number; claims: number; cursors: number; names: number };

const JOIN_BURST_LIMIT = 250;
const CURSOR_FLUSH_MS = 100;
const PRESENCE_DEBOUNCE_MS = 150;
const CHANGE_BATCH_WINDOW_MS = 20;
const RECENT_OPS_MAX = 4000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      if (url.hostname === "atlas.nikhilkr23.workers.dev") {
        return Response.redirect(`https://atlas.aakhorstudio.in/${url.search}`, 302);
      }
      return env.ASSETS.fetch(request);
    }

    if (url.pathname !== "/session" && url.pathname !== "/live") {
      return new Response(null, { status: 404 });
    }
    if (request.headers.get("Origin") !== url.origin) {
      return new Response(null, { status: 403 });
    }

    const cookie = request.headers
      .get("Cookie")
      ?.match(/(?:^|;\s*)atlas=([a-f0-9-]{36})(?:;|$)/)?.[1];

    if (url.pathname === "/session" && request.method === "POST") {
      const headers = new Headers({ "Cache-Control": "no-store", "X-Atlas-Map": MAP });
      if (!cookie) {
        const secure = url.protocol === "https:" ? "; Secure" : "";
        headers.set(
          "Set-Cookie",
          `atlas=${crypto.randomUUID()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict${secure}`,
        );
      }
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname !== "/live") return new Response(null, { status: 405 });
    if (!cookie || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 400 });
    }
    if (url.searchParams.get("map") !== MAP) {
      return new Response("Reload Atlas", { status: 409 });
    }

    // Keep the original storage name for v1. Each new version gets its own board.
    const version = env.WORLD_VERSION?.trim() || "v1";
    const base = "land-" + MAP;
    const world = env.WORLD.getByName(version === "v1" ? base : `${base}-${version}`);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cookie));
    const session = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const headers = new Headers(request.headers);
    headers.delete("Cookie");
    headers.set("X-Atlas-Session", session);
    return world.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;

export class World extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private epoch: string;
  private seq = 0;
  private hydrated = false;

  // Warm in-memory mirrors keep 100+ concurrent joins and delta resumes off SQLite.
  private tilesMap = new Map<number, Tile>();
  private tilesSnapshot: Tile[] | null = null;
  private deltaRing: Tile[] = [];
  private sessionCache = new Map<string, number>();
  private playerNames = new Map<number, string>();
  private recentOps = new Map<string, { cell: number; seq: number }>();

  // Rate limits & high-fanout coalescing queues (ephemeral; safe across hibernation).
  private joins = { start: 0, count: 0 };
  private rates = new Map<number, RateBucket>();
  private lastOnline = -1;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingCursors = new Map<number, number | null>();
  private cursorTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingChanges: Tile[] = [];
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastChangeBroadcast = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Let Cloudflare's edge answer heartbeats directly so idle rooms truly hibernate.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS world_meta (id INTEGER PRIMARY KEY, epoch TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, session TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS tiles (
        cell INTEGER PRIMARY KEY, owner INTEGER NOT NULL, version INTEGER NOT NULL, until INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS captures (
        seq INTEGER PRIMARY KEY, player INTEGER NOT NULL, op TEXT NOT NULL,
        cell INTEGER NOT NULL, previous INTEGER, time INTEGER NOT NULL, UNIQUE(player, op)
      );
    `);
    // Safe additive migration for existing live Durable Object storage.
    const playerCols = this.sql.exec<{ name: string }>("PRAGMA table_info(players)").toArray();
    if (!playerCols.some((col) => col.name === "name")) {
      this.sql.exec("ALTER TABLE players ADD COLUMN name TEXT");
    }

    const meta = this.sql
      .exec<{ epoch: string }>("SELECT epoch FROM world_meta WHERE id=1")
      .toArray()[0];
    this.epoch = meta?.epoch ?? crypto.randomUUID();
    if (!meta) this.sql.exec("INSERT INTO world_meta VALUES (1, ?)", this.epoch);
  }

  private hydrate() {
    if (this.hydrated) return;
    this.seq = this.sql
      .exec<{ seq: number }>("SELECT COALESCE(MAX(seq), 0) AS seq FROM captures")
      .one().seq;
    this.tilesMap.clear();
    for (const tile of this.sql.exec<Tile>("SELECT cell, owner, version, until FROM tiles")) {
      this.tilesMap.set(tile.cell, tile);
    }
    this.tilesSnapshot = [...this.tilesMap.values()];
    this.deltaRing = this.sql
      .exec<Tile>(
        "SELECT cell, player AS owner, seq AS version, time + ? AS until FROM captures WHERE seq > ? ORDER BY seq ASC",
        LOCK_MS,
        Math.max(0, this.seq - MAX_DELTA),
      )
      .toArray();
    this.playerNames.clear();
    for (const row of this.sql.exec<{ id: number; name: string }>(
      "SELECT id, name FROM players WHERE name IS NOT NULL AND name != ''",
    )) {
      this.playerNames.set(row.id, row.name);
    }
    this.hydrated = true;
  }

  private activeNames(you: number): NameItem[] {
    if (!this.playerNames.size) return [];
    const relevant = new Set<number>([you]);
    for (const tile of this.tilesMap.values()) relevant.add(tile.owner);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta?.id && meta.map === MAP) relevant.add(meta.id);
    }
    const items: NameItem[] = [];
    for (const id of relevant) {
      const name = this.playerNames.get(id);
      if (name) items.push([id, name]);
    }
    return items;
  }

  private resolvePlayer(token: string): number {
    const cached = this.sessionCache.get(token);
    if (cached !== undefined) return cached;
    const existing = this.sql
      .exec<{ id: number }>("SELECT id FROM players WHERE session = ?", token)
      .toArray()[0];
    const id =
      existing?.id ??
      this.sql
        .exec<{ id: number }>("INSERT INTO players(session) VALUES (?) RETURNING id", token)
        .one().id;
    if (this.sessionCache.size >= 4000) this.sessionCache.clear();
    this.sessionCache.set(token, id);
    return id;
  }

  private countOnline(sockets = this.ctx.getWebSockets()): number {
    const active = new Set<number>();
    for (const ws of sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta?.id && meta.map === MAP) active.add(meta.id);
    }
    return active.size;
  }

  private send(ws: WebSocket, message: Message) {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      this.drop(ws, 1011, "Resync");
    }
  }

  private broadcastRaw(data: string, excludePlayer?: number) {
    let dropped = false;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (excludePlayer !== undefined) {
        const meta = ws.deserializeAttachment() as SocketMeta | null;
        if (meta?.id === excludePlayer) continue;
      }
      try {
        ws.send(data);
      } catch {
        dropped = true;
        try {
          ws.close(1011, "Resync");
        } catch {
          /* already closed */
        }
      }
    }
    if (dropped) this.schedulePresence();
  }

  private drop(ws: WebSocket, code = 1000, reason = "") {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
    if (meta?.id && !this.hasOtherSocket(meta.id, ws)) {
      this.queueCursor(meta.id, null);
    }
    this.schedulePresence();
  }

  private hasOtherSocket(playerId: number, ignore: WebSocket): boolean {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === ignore || ws.readyState !== WebSocket.OPEN) continue;
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta?.id === playerId) return true;
    }
    return false;
  }

  private schedulePresence() {
    if (this.presenceTimer !== null) return;
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      const now = Date.now();
      for (const [id, rate] of this.rates) {
        if (now - rate.start >= 1000) this.rates.delete(id);
      }
      const online = this.countOnline();
      if (online === this.lastOnline) return;
      this.lastOnline = online;
      this.broadcastRaw(JSON.stringify({ type: "presence", online } satisfies Message));
    }, PRESENCE_DEBOUNCE_MS);
  }

  private queueCursor(player: number, cell: number | null) {
    this.pendingCursors.set(player, cell);
    if (this.cursorTimer !== null) return;
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = null;
      if (!this.pendingCursors.size) return;
      const items: CursorItem[] = [...this.pendingCursors.entries()];
      this.pendingCursors.clear();
      this.broadcastRaw(JSON.stringify({ type: "cursors", items } satisfies Message));
    }, CURSOR_FLUSH_MS);
  }

  private emitChange(tile: Tile, now: number) {
    this.pendingChanges.push(tile);
    // Low-traffic clicks go out immediately (0ms added latency); bursts coalesce over 20ms.
    if (this.changeTimer === null && now - this.lastChangeBroadcast >= CHANGE_BATCH_WINDOW_MS) {
      this.flushChanges(now);
      return;
    }
    if (this.changeTimer === null) {
      this.changeTimer = setTimeout(() => {
        this.changeTimer = null;
        this.flushChanges(Date.now());
      }, CHANGE_BATCH_WINDOW_MS);
    }
  }

  private flushChanges(now: number) {
    if (!this.pendingChanges.length) return;
    const tiles = this.pendingChanges;
    this.pendingChanges = [];
    this.lastChangeBroadcast = now;
    this.broadcastRaw(
      JSON.stringify({
        type: "changes",
        tiles,
        seq: tiles[tiles.length - 1].version,
        now,
      } satisfies Message),
    );
  }

  fetch(request: Request) {
    const now = Date.now();
    if (now - this.joins.start >= 1000) this.joins = { start: now, count: 0 };
    if (++this.joins.count > JOIN_BURST_LIMIT) {
      return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
    }
    const token = request.headers.get("X-Atlas-Session");
    if (!token) return new Response(null, { status: 400 });

    this.hydrate();
    // Flush any queued captures so the joining snapshot matches exact committed seq.
    if (this.pendingChanges.length) {
      if (this.changeTimer !== null) {
        clearTimeout(this.changeTimer);
        this.changeTimer = null;
      }
      this.flushChanges(now);
    }

    const id = this.resolvePlayer(token);
    const { 0: client, 1: ws } = new WebSocketPair();
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment({ id, map: MAP } satisfies SocketMeta);

    const params = new URL(request.url).searchParams;
    const seq = this.seq;
    const since = Number(params.get("since"));
    const online = this.countOnline();
    const canResume =
      params.get("epoch") === this.epoch &&
      params.has("since") &&
      Number.isSafeInteger(since) &&
      since >= 0 &&
      since <= seq &&
      seq - since <= MAX_DELTA;

    const base = {
      type: "board",
      protocol: PROTOCOL,
      map: MAP,
      epoch: this.epoch,
      you: id,
      now,
      seq,
      online,
      names: this.activeNames(id),
    } as const;

    let delta: Tile[] | null = null;
    if (canResume) {
      const needed = seq - since;
      if (needed === 0) {
        delta = [];
      } else if (
        this.deltaRing.length >= needed &&
        this.deltaRing[this.deltaRing.length - needed].version === since + 1
      ) {
        delta = this.deltaRing.slice(this.deltaRing.length - needed);
      }
    }

    if (delta !== null) {
      this.send(ws, { ...base, from: since, tiles: delta });
    } else {
      if (!this.tilesSnapshot) this.tilesSnapshot = [...this.tilesMap.values()];
      this.send(ws, { ...base, from: null, tiles: this.tilesSnapshot });
    }

    // Announce a returning player's saved name to peers already in the room.
    const savedName = this.playerNames.get(id);
    if (savedName && !this.hasOtherSocket(id, ws)) {
      this.broadcastRaw(
        JSON.stringify({ type: "player", id, name: savedName } satisfies Message),
        id,
      );
    }

    this.schedulePresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketClose(ws: WebSocket) {
    this.drop(ws, 1000, "");
  }

  webSocketError(ws: WebSocket) {
    this.drop(ws, 1011, "Connection interrupted");
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 512) return this.drop(ws, 1009, "Message too large");
    const guest = ws.deserializeAttachment() as SocketMeta | null;
    if (guest?.map !== MAP || !guest.id) return this.drop(ws, 1012, "Reload Atlas");

    this.hydrate();
    const player = guest.id;
    const now = Date.now();
    let rate = this.rates.get(player);
    if (!rate || now - rate.start >= 1000) {
      rate = { start: now, count: 0, claims: 0, cursors: 0, names: 0 };
      this.rates.set(player, rate);
    }
    if (++rate.count > 60) return this.drop(ws, 1008, "Too many messages");

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return this.drop(ws, 1007, "Invalid JSON");
    }

    if (payload && typeof payload === "object" && "type" in payload && payload.type === "name") {
      if (++rate.names > 5) return;
      const clean = normalizeName("name" in payload ? payload.name : undefined);
      if (!clean) return;
      if (this.playerNames.get(player) === clean) return;
      this.sql.exec("UPDATE players SET name = ? WHERE id = ?", clean, player);
      this.playerNames.set(player, clean);
      this.broadcastRaw(JSON.stringify({ type: "player", id: player, name: clean } satisfies Message));
      return;
    }

    if (payload && typeof payload === "object" && "type" in payload && payload.type === "cursor") {
      const cell = "cell" in payload ? payload.cell : undefined;
      if (cell !== null && (typeof cell !== "number" || !isLand(cell))) return;
      if (++rate.cursors > 10) return;
      this.queueCursor(player, cell);
      return;
    }

    if (!isClaim(payload)) {
      const op = (payload as Partial<Claim> | null)?.op;
      if (typeof op !== "string" || op.length > 64) return this.drop(ws, 1008, "Invalid capture");
      return this.send(ws, { type: "result", op, status: "invalid", seq: this.seq });
    }

    if (++rate.claims > 15) {
      return this.send(ws, { type: "result", op: payload.op, status: "slow", seq: this.seq });
    }

    const { result, tile } = this.ctx.storage.transactionSync(() =>
      this.capture(player, payload, now),
    );
    if (tile) {
      this.seq = tile.version;
      this.tilesMap.set(tile.cell, tile);
      this.tilesSnapshot = null;
      this.deltaRing.push(tile);
      if (this.deltaRing.length > MAX_DELTA) {
        this.deltaRing.splice(0, this.deltaRing.length - MAX_DELTA);
      }
      if (this.recentOps.size >= RECENT_OPS_MAX) this.recentOps.clear();
      this.recentOps.set(`${player}:${payload.op}`, { cell: tile.cell, seq: tile.version });
      this.emitChange(tile, now);
    }
    this.send(ws, result);
  }

  private capture(player: number, { cell, expected, op }: Claim, now: number) {
    type Result = Extract<Message, { type: "result" }>;
    const reply = (status: Result["status"], seq: number, tile?: Tile, broadcastTile?: Tile) => ({
      result: { type: "result", op, status, seq, ...(tile ? { tile } : {}) } satisfies Result,
      tile: broadcastTile,
    });

    const opKey = `${player}:${op}`;
    const cachedOp = this.recentOps.get(opKey);
    if (cachedOp) {
      return reply(cachedOp.cell === cell ? "accepted" : "invalid", this.seq);
    }
    const prior = this.sql
      .exec<{ seq: number; cell: number }>(
        "SELECT seq, cell FROM captures WHERE player = ? AND op = ?",
        player,
        op,
      )
      .toArray()[0];
    if (prior) return reply(prior.cell === cell ? "accepted" : "invalid", this.seq);

    const current = this.tilesMap.get(cell);
    const version = current?.version ?? 0;
    // Check same-player ownership before version mismatch so two tabs of one guest see "owned".
    if (current?.owner === player) return reply("owned", this.seq, current);
    if (version !== expected) return reply("conflict", this.seq, current);
    if (current && current.until > now) return reply("locked", this.seq, current);

    const previous = current?.owner ?? null;
    const { seq } = this.sql
      .exec<{ seq: number }>(
        "INSERT INTO captures(player, op, cell, previous, time) VALUES (?, ?, ?, ?, ?) RETURNING seq",
        player,
        op,
        cell,
        previous,
        now,
      )
      .one();
    const until = now + LOCK_MS;
    this.sql.exec(
      `INSERT INTO tiles(cell, owner, version, until) VALUES (?, ?, ?, ?)
       ON CONFLICT(cell) DO UPDATE SET owner=excluded.owner, version=excluded.version, until=excluded.until`,
      cell,
      player,
      seq,
      until,
    );
    const updated: Tile = { cell, owner: player, version: seq, until };
    return reply("accepted", seq, updated, updated);
  }
}
