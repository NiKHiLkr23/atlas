import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAP,
  PROTOCOL,
  MAX_DELTA,
  type Capture,
  type Cursor,
  type Claim,
  type Message,
  type Tile,
} from "../protocol";

const reasons = {
  invalid: "Choose a land tile on the current map.",
  conflict: "Another player got there first.",
  locked: "That tile is still protected.",
  owned: "You already own this tile.",
  slow: "Give it a moment before your next claim.",
};

export type Board = { tiles: Map<number, Tile>; seq: number; you: number; history: Capture[] };
export type World = ReturnType<typeof useWorld>;
type RemoteCursor = Extract<Message, { type: "cursor" }>;

// Live changes and reconnect deltas have the same order and replay semantics.
function advance(board: Board, changes: Capture[]): Board {
  if (!changes.length) return board;
  const tiles = new Map(board.tiles);
  for (const tile of changes) tiles.set(tile.cell, tile);
  return {
    ...board,
    tiles,
    seq: changes[changes.length - 1].version,
    history: board.history.concat(changes).slice(-MAX_DELTA),
  };
}

type Link = "Connecting" | "Live" | "Reconnecting" | "Update available";

async function session() {
  const open = async () => {
    const res = await fetch("/session", { method: "POST", signal: AbortSignal.timeout(9000) });
    if (!res.ok) throw new Error("Unable to start a session");
    return res.headers.get("X-Atlas-Map");
  };
  // Two tabs opened together must first agree on the guest cookie.
  return navigator.locks ? navigator.locks.request("atlas-session", open) : open();
}

export function useWorld() {
  const [board, setBoard] = useState<Board>({ tiles: new Map(), seq: 0, you: 0, history: [] });
  const [link, setLink] = useState<Link>("Connecting");
  const [online, setOnline] = useState(0);
  const [latency, setLatency] = useState<number>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(new Set<number>());
  const [sync, setSync] = useState("");
  const [conflicts, setConflicts] = useState(0);
  const receiveCursor = useRef<((cursor: RemoteCursor) => void) | null>(null);
  const sendCursor = useRef<((cell: number | null) => void) | null>(null);
  const [offset, setOffset] = useState(0);
  const now = useCallback(() => Date.now() + offset, [offset]);
  const transport = useRef<(cell: number, version: number) => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let socket: WebSocket | undefined;
    let reconnect: number, heartbeat: number, timeout: number, dismiss: number;
    let wait = 400;
    let seq = 0;
    let epoch = "";
    const claims = new Map<string, { cell: number; timer: number }>();
    const updatePending = () => setPending(new Set([...claims.values()].map((c) => c.cell)));
    function notify(text: string) {
      setNotice(text);
      clearTimeout(dismiss);
      dismiss = window.setTimeout(() => setNotice(""), 2100);
    }
    function reset() {
      attempt++;
      clearTimeout(reconnect);
      clearInterval(heartbeat);
      clearTimeout(timeout);
      claims.forEach((c) => clearTimeout(c.timer));
      claims.clear();
      const old = socket;
      socket = undefined;
      old?.close();
      sendCursor.current = null;
      transport.current = () => {};
    }
    function retry() {
      reset();
      updatePending();
      setLink("Reconnecting");
      setLatency(undefined);
      reconnect = window.setTimeout(connect, wait + Math.random() * 200);
      wait = Math.min(wait * 2, 8000);
    }
    async function connect() {
      const generation = ++attempt;
      try {
        const version = await session();
        if (stopped || generation !== attempt) return;
        if (version !== MAP) {
          setLink("Update available");
          return;
        }
        const url = new URL("/live", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("map", MAP);
        if (epoch) {
          url.searchParams.set("epoch", epoch);
          url.searchParams.set("since", String(seq));
        }
        const ws = new WebSocket(url);
        socket = ws;
        timeout = window.setTimeout(retry, 10000);
        let sent = 0;
        function ping() {
          if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
          sent = performance.now();
          ws.send("ping");
          timeout = window.setTimeout(retry, 8000);
        }
        ws.onclose = () => {
          if (ws === socket) retry();
        };
        ws.onmessage = (event) => {
          if (ws !== socket) return;
          const msg: Message = JSON.parse(event.data);
          switch (msg.type) {
            case "board": {
              clearTimeout(timeout);
              if (msg.map !== MAP || msg.protocol !== PROTOCOL) {
                reset();
                setLink("Update available");
                return;
              }
              const delta = msg.from !== null;
              if (
                delta &&
                (msg.from !== seq ||
                  epoch !== msg.epoch ||
                  msg.seq !== seq + msg.tiles.length ||
                  msg.tiles.some((t, i) => t.version !== seq + i + 1))
              ) {
                epoch = "";
                return retry();
              }
              if (epoch && delta && msg.tiles.length)
                notify(
                  `Reconnected · ${msg.tiles.length} ${msg.tiles.length === 1 ? "change" : "changes"} recovered`,
                );
              epoch = msg.epoch;
              wait = 400;
              setOffset(msg.now - Date.now());
              seq = msg.seq;
              setBoard((prev) =>
                msg.from === null
                  ? {
                      tiles: new Map<number, Tile>(msg.tiles.map((tile) => [tile.cell, tile])),
                      history: msg.history,
                      seq: msg.seq,
                      you: msg.you,
                    }
                  : { ...advance(prev, msg.tiles), you: msg.you },
              );
              setSync(delta ? "Resumed · " + msg.tiles.length + " missed" : "Full snapshot");
              setLink("Live");
              sendCursor.current = (cell) => {
                if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount === 0)
                  ws.send(JSON.stringify({ type: "cursor", cell } satisfies Cursor));
              };
              transport.current = (cell, expected) => {
                if (
                  ws.readyState !== WebSocket.OPEN ||
                  [...claims.values()].some((c) => c.cell === cell)
                )
                  return;
                const op = crypto.randomUUID();
                claims.set(op, { cell, timer: window.setTimeout(retry, 6000) });
                updatePending();
                ws.send(JSON.stringify({ type: "claim", cell, expected, op } satisfies Claim));
              };
              ping();
              heartbeat = window.setInterval(ping, 20000);
              break;
            }
            case "cursor":
              receiveCursor.current?.(msg);
              break;
            case "change":
              if (msg.seq <= seq) return;
              if (!epoch || msg.seq !== seq + 1) return retry();
              seq = msg.seq;
              setBoard((prev) => advance(prev, [msg.tile]));
              break;
            case "result":
              clearTimeout(claims.get(msg.op)?.timer);
              claims.delete(msg.op);
              updatePending();
              if (msg.status === "conflict") setConflicts((count) => count + 1);
              if (msg.status !== "accepted") notify(reasons[msg.status]);
              if (msg.seq > seq) retry();
              break;
            case "pong": {
              clearTimeout(timeout);
              const ms = performance.now() - sent;
              setOffset(msg.now - Date.now() + ms / 2);
              setLatency(Math.round(ms));
              break;
            }
            case "presence":
              setOnline(msg.online);
          }
        };
      } catch {
        if (!stopped && generation === attempt) retry();
      }
    }
    function onOnline() {
      if (!socket) {
        clearTimeout(reconnect);
        void connect();
      }
    }
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", retry);
    void connect();
    return () => {
      stopped = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", retry);
      clearTimeout(dismiss);
      reset();
    };
  }, []);

  return {
    board,
    sync,
    conflicts,
    sendCursor,
    receiveCursor,
    online,
    latency,
    link,
    notice,
    pending,
    now,
    claim: (cell: number) => transport.current(cell, board.tiles.get(cell)?.version ?? 0),
  };
}
