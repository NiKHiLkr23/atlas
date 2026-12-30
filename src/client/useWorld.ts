import { useEffect, useRef, useState } from "react";
import type { Claim, Message, Tile } from "../protocol";

const reasons = {
  conflict: "Another player got there first.",
  locked: "That tile is still protected.",
  owned: "You already own this tile.",
  slow: "Give it a moment before your next claim.",
};

type Board = { tiles: Map<number, Tile>; seq: number; you: number };
type Link = "Connecting" | "Live" | "Reconnecting";

async function session() {
  const open = async () => {
    const res = await fetch("/session", { method: "POST" });
    if (!res.ok) throw new Error("Unable to start a session");
  };
  // Two tabs opened together must first agree on the guest cookie.
  if (navigator.locks) await navigator.locks.request("atlas-session", open);
  else await open();
}

export function useWorld() {
  const [board, setBoard] = useState<Board>({ tiles: new Map(), seq: 0, you: 0 });
  const [link, setLink] = useState<Link>("Connecting");
  const [online, setOnline] = useState(0);
  const [latency, setLatency] = useState<number>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(new Set<number>());
  const offset = useRef(0);
  const transport = useRef<(cell: number, version: number) => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let socket: WebSocket | undefined;
    let reconnect: number, heartbeat: number, timeout: number, dismiss: number;
    let wait = 400;
    let seq = 0;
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
        await session();
        if (stopped || generation !== attempt) return;
        const url = new URL("/live", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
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
            case "board":
              clearTimeout(timeout);
              wait = 400;
              offset.current = msg.now - Date.now();
              seq = msg.seq;
              setBoard({ tiles: new Map(msg.tiles.map((t) => [t.cell, t])), you: msg.you, seq });
              setLink("Live");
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
            case "change":
              if (msg.seq <= seq) return;
              if (msg.seq !== seq + 1) return retry();
              seq = msg.seq;
              setBoard((prev) => ({
                ...prev,
                seq: msg.seq,
                tiles: new Map(prev.tiles).set(msg.tile.cell, msg.tile),
              }));
              break;
            case "result":
              clearTimeout(claims.get(msg.op)?.timer);
              claims.delete(msg.op);
              updatePending();
              if (msg.status !== "accepted") notify(reasons[msg.status]);
              if (msg.seq > seq) retry();
              break;
            case "pong": {
              clearTimeout(timeout);
              const ms = performance.now() - sent;
              offset.current = msg.now - Date.now() + ms / 2;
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
    ...board,
    online,
    latency,
    link,
    notice,
    pending,
    now: () => Date.now() + offset.current,
    claim: (cell: number) => transport.current(cell, board.tiles.get(cell)?.version ?? 0),
  };
}
