import { DurableObject } from "cloudflare:workers";
import {
  MAP,
  PROTOCOL,
  MAX_DELTA,
  isLand,
  type Capture,
  isClaim,
  LOCK_MS,
  type Claim,
  type Message,
  type Tile,
} from "../protocol";

type Env = { WORLD: DurableObjectNamespace<World> };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });

    const cookie = request.headers.get("Cookie")?.match(/(?:^|; )atlas=([a-f0-9-]{36})(?:;|$)/)?.[1];
    if (url.pathname === "/session" && request.method === "POST") {
      const headers = new Headers({ "Cache-Control": "no-store", "X-Atlas-Map": MAP });
      if (!cookie) {
        headers.set(
          "Set-Cookie",
          `atlas=${crypto.randomUUID()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict; Secure`,
        );
      }
      return new Response(null, { status: 204, headers });
    }
    if (url.pathname !== "/live") return new Response(null, { status: 404 });
    if (!cookie || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 400 });
    }

    if (url.searchParams.get("map") !== MAP) return new Response("Reload Atlas", { status: 409 });
    // A new land mask gets a separate world. Existing coordinates stay intact.
    const world = env.WORLD.getByName("land-" + MAP);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cookie));
    const session = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const headers = new Headers(request.headers);
    headers.delete("Cookie");
    headers.set("X-Atlas-Session", session);
    return world.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;

function send(ws: WebSocket, message: Message) {
  ws.send(JSON.stringify(message));
}

export class World extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private epoch: string;
  private rates = new Map<number, { start: number; count: number; claims: number; cursors: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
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
    const meta = this.sql
      .exec<{ epoch: string }>("SELECT epoch FROM world_meta WHERE id=1")
      .toArray()[0];
    this.epoch = meta?.epoch ?? crypto.randomUUID();
    if (!meta) this.sql.exec("INSERT INTO world_meta VALUES (1, ?)", this.epoch);
  }

  fetch(request: Request) {
    const token = request.headers.get("X-Atlas-Session")!;
    this.sql.exec("INSERT OR IGNORE INTO players(session) VALUES (?)", token);
    const { id } = this.sql
      .exec<{ id: number }>("SELECT id FROM players WHERE session = ?", token)
      .one();
    const { 0: client, 1: ws } = new WebSocketPair();
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment({ id, map: MAP });
    // No suspension point between registration and the snapshot.
    const params = new URL(request.url).searchParams;
    const seq = this.sequence();
    const since = Number(params.get("since"));
    const resume =
      params.get("epoch") === this.epoch &&
      params.has("since") &&
      Number.isSafeInteger(since) &&
      since >= 0 &&
      since <= seq &&
      seq - since <= MAX_DELTA;
    const board = {
      type: "board",
      protocol: PROTOCOL,
      map: MAP,
      epoch: this.epoch,
      you: id,
      now: Date.now(),
      seq,
    } as const;
    const recent = (after: number) =>
      this.sql
        .exec<Capture>(
          "SELECT cell, player AS owner, previous, seq AS version, time + ? AS until FROM captures WHERE seq > ? ORDER BY seq LIMIT ?",
          LOCK_MS,
          after,
          MAX_DELTA,
        )
        .toArray();
    const changes = resume ? recent(since) : null;
    if (changes && changes.length === seq - since) {
      send(ws, { ...board, from: since, tiles: changes });
    } else {
      send(ws, {
        ...board,
        from: null,
        tiles: this.sql.exec<Tile>("SELECT * FROM tiles").toArray(),
        history: recent(Math.max(0, seq - MAX_DELTA)),
      });
    }
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  private sequence() {
    return this.sql.exec<{ seq: number }>("SELECT COALESCE(MAX(seq), 0) AS seq FROM captures").one().seq;
  }

  private broadcast(message: Message, sockets = this.ctx.getWebSockets()) {
    const data = JSON.stringify(message);
    for (const ws of sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        ws.send(data);
      } catch {
        ws.close(1011, "Resync");
      }
    }
  }

  private presence() {
    const sockets = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    const active = new Set(sockets.map((ws) => ws.deserializeAttachment()?.id).filter(Boolean));
    for (const id of this.rates.keys()) if (!active.has(id)) this.rates.delete(id);
    const online = active.size;
    this.broadcast({ type: "presence", online }, sockets);
  }

  webSocketClose(ws: WebSocket) {
    ws.close();
    this.presence();
  }

  webSocketError(ws: WebSocket) {
    ws.close(1011, "Connection interrupted");
    this.presence();
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 512) return ws.close(1009);
    const guest = ws.deserializeAttachment();
    if (guest?.map !== MAP) return ws.close(1012, "Reload Atlas");
    const player: number = guest.id;
    const now = Date.now();
    let rate = this.rates.get(player);
    if (!rate || now - rate.start >= 1000) {
      rate = { start: now, count: 0, claims: 0, cursors: 0 };
      this.rates.set(player, rate);
    }
    if (++rate.count > 40) return ws.close(1008, "Too many messages");
    if (raw === "ping") return send(ws, { type: "pong", now });
    let claim: unknown;
    try {
      claim = JSON.parse(raw);
    } catch {
      return ws.close(1007);
    }
    // Cursor traffic is ephemeral and never consumes a capture slot.
    if (claim && typeof claim === "object" && "type" in claim && claim.type === "cursor") {
      const cell = "cell" in claim ? claim.cell : undefined;
      if (++rate.cursors <= 10 && (cell === null || (typeof cell === "number" && isLand(cell)))) {
        const peers = this.ctx
          .getWebSockets()
          .filter((other) => other.deserializeAttachment()?.id !== player);
        if (peers.length) this.broadcast({ type: "cursor", player, cell }, peers);
      }
      return;
    }
    if (!isClaim(claim)) {
      const op = (claim as Partial<Claim> | null)?.op;
      if (typeof op !== "string" || op.length > 64) return ws.close(1008, "Invalid capture");
      return send(ws, { type: "result", op, status: "invalid", seq: this.sequence() });
    }
    if (++rate.claims > 15) {
      return send(ws, { type: "result", op: claim.op, status: "slow", seq: this.sequence() });
    }
    const { result, tile } = this.ctx.storage.transactionSync(() => this.capture(player, claim, now));
    if (tile) this.broadcast({ type: "change", tile, seq: result.seq, now });
    send(ws, result);
  }

  private capture(player: number, { cell, expected, op }: Claim, now: number) {
    type Result = Extract<Message, { type: "result" }>;
    const reply = (status: Result["status"], seq: number, tile?: Capture) => ({
      result: { type: "result", op, status, seq } satisfies Result,
      tile,
    });
    const prior = this.sql
      .exec<{ seq: number; cell: number }>(
        "SELECT seq,cell FROM captures WHERE player = ? AND op = ?",
        player,
        op,
      )
      .toArray()[0];
    if (prior) return reply(prior.cell === cell ? "accepted" : "invalid", prior.seq);

    const current = this.sql.exec<Tile>("SELECT * FROM tiles WHERE cell = ?", cell).toArray()[0];
    const version = current?.version ?? 0;
    if (version !== expected) return reply("conflict", version);
    if (current?.owner === player) return reply("owned", version);
    if (current && current.until > now) return reply("locked", version);

    const previous = current?.owner ?? null;
    // The last event that changed a tile also serves as its version.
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
      "INSERT OR REPLACE INTO tiles(cell, owner, version, until) VALUES (?, ?, ?, ?)",
      cell,
      player,
      seq,
      until,
    );
    return reply("accepted", seq, {
      cell,
      owner: player,
      version: seq,
      until,
      previous,
    });
  }
}
