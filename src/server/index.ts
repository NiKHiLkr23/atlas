import { DurableObject } from "cloudflare:workers";
import { isClaim, LOCK_MS, type Claim, type Message, type Tile } from "../protocol";

type Env = { WORLD: DurableObjectNamespace<World> };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });

    const cookie = request.headers.get("Cookie")?.match(/(?:^|; )atlas=([a-f0-9-]{36})(?:;|$)/)?.[1];
    if (url.pathname === "/session" && request.method === "POST") {
      const headers = new Headers({ "Cache-Control": "no-store" });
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

    const world = env.WORLD.getByName("board-1");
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
  private rates = new Map<number, { start: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, session TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS tiles (
        cell INTEGER PRIMARY KEY, owner INTEGER NOT NULL, version INTEGER NOT NULL, until INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS captures (
        seq INTEGER PRIMARY KEY, player INTEGER NOT NULL, op TEXT NOT NULL,
        cell INTEGER NOT NULL, time INTEGER NOT NULL, UNIQUE(player, op)
      );
    `);
  }

  fetch(request: Request) {
    const token = request.headers.get("X-Atlas-Session")!;
    this.sql.exec("INSERT OR IGNORE INTO players(session) VALUES (?)", token);
    const { id } = this.sql
      .exec<{ id: number }>("SELECT id FROM players WHERE session = ?", token)
      .one();
    const { 0: client, 1: ws } = new WebSocketPair();
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment(id);
    // No suspension point between registration and the snapshot.
    send(ws, {
      type: "board",
      you: id,
      now: Date.now(),
      seq: this.sequence(),
      tiles: this.sql.exec<Tile>("SELECT * FROM tiles").toArray(),
    });
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  private sequence() {
    return this.sql.exec<{ seq: number }>("SELECT COALESCE(MAX(seq), 0) AS seq FROM captures").one().seq;
  }

  private broadcast(message: Message, sockets = this.ctx.getWebSockets()) {
    const data = JSON.stringify(message);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  }

  private presence() {
    const sockets = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    const active = new Set(sockets.map((ws) => ws.deserializeAttachment()));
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
    const player = ws.deserializeAttachment() as number;
    const now = Date.now();
    let rate = this.rates.get(player);
    if (!rate || now - rate.start >= 1000) {
      rate = { start: now, count: 0 };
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
    if (!isClaim(claim)) return ws.close(1008, "Invalid capture");
    if (rate.count > 15) {
      return send(ws, { type: "result", op: claim.op, status: "slow", seq: this.sequence() });
    }
    const { result, tile } = this.ctx.storage.transactionSync(() => this.capture(player, claim, now));
    if (tile) this.broadcast({ type: "change", tile, seq: result.seq, now });
    send(ws, result);
  }

  private capture(player: number, { cell, expected, op }: Claim, now: number) {
    type Result = Extract<Message, { type: "result" }>;
    const reply = (status: Result["status"], seq: number, tile?: Tile) => ({
      result: { type: "result", op, status, seq } satisfies Result,
      tile,
    });
    const prior = this.sql
      .exec<{ seq: number }>("SELECT seq FROM captures WHERE player = ? AND op = ?", player, op)
      .toArray()[0];
    if (prior) return reply("accepted", prior.seq);

    const current = this.sql.exec<Tile>("SELECT * FROM tiles WHERE cell = ?", cell).toArray()[0];
    const version = current?.version ?? 0;
    if (version !== expected) return reply("conflict", version);
    if (current?.owner === player) return reply("owned", version);
    if (current && current.until > now) return reply("locked", version);

    // The last event that changed a tile also serves as its version.
    const { seq } = this.sql
      .exec<{ seq: number }>(
        "INSERT INTO captures(player, op, cell, time) VALUES (?, ?, ?, ?) RETURNING seq",
        player,
        op,
        cell,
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
    return reply("accepted", seq, { cell, owner: player, version: seq, until });
  }
}
