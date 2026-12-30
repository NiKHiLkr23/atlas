import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAP,
  PROTOCOL,
  MAX_DELTA,
  cursorInterval,
  isLand,
  normalizeName,
  type Claim,
  type Cursor,
  type Message,
  type SetName,
  type Tile,
} from "../protocol";
import { WorldStore, type HudSnapshot } from "./worldStore";

const reasons = {
  invalid: "Choose a land tile on the current map.",
  conflict: "Another player claimed that tile first.",
  locked: "That tile is still protected.",
  owned: "You already own this tile.",
  slow: "Give it a moment before your next claim.",
};

export type World = {
  store: WorldStore;
  hud: HudSnapshot;
  now: () => number;
  claim: (cell: number) => void;
  sendCursor: (cell: number | null) => void;
  setName: (name: string) => boolean;
  retryNow: () => void;
};

function validDelta(tiles: Tile[], from: number, expectedSeq: number) {
  if (!Array.isArray(tiles) || tiles.length > MAX_DELTA || expectedSeq !== from + tiles.length) {
    return false;
  }
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (!t || !isLand(t.cell) || t.version !== from + i + 1) return false;
  }
  return true;
}

async function openSession() {
  const run = async () => {
    const res = await fetch("/session", { method: "POST", signal: AbortSignal.timeout(9000) });
    if (!res.ok) throw new Error("Unable to start session");
    return res.headers.get("X-Atlas-Map");
  };
  // Coordinate simultaneous tabs opened together so they share one guest cookie.
  return navigator.locks ? navigator.locks.request("atlas-session", run) : run();
}

export function useWorld(): World {
  const storeRef = useRef<WorldStore | null>(null);
  if (!storeRef.current) storeRef.current = new WorldStore();
  const store = storeRef.current;

  const [hud, setHud] = useState<HudSnapshot>(() => store.snapshot());
  const transportRef = useRef<(cell: number, expected: number) => void>(() => {});
  const cursorTransportRef = useRef<(cell: number | null) => void>(() => {});
  const nameTransportRef = useRef<(name: string) => boolean>(() => false);
  const retryTriggerRef = useRef<() => void>(() => {});

  // Client-side adaptive cursor throttle state (never triggers React renders).
  const cursorState = useRef<{ lastSent: number; lastCell: number | null; timer: number | null }>({
    lastSent: 0,
    lastCell: null,
    timer: null,
  });

  useEffect(() => {
    const unsub = store.subscribeHud(setHud);
    return () => {
      unsub();
      store.dispose();
    };
  }, [store]);

  useEffect(() => {
    let stopped = false;
    let away = false;
    let offline = !navigator.onLine;
    let outdated = false;
    let attempt = 0;
    let socket: WebSocket | undefined;
    let reconnectTimer = 0;
    let heartbeatTimer = 0;
    let pongTimeout = 0;
    let dismissTimer = 0;
    let wait = 400;
    let seq = 0;
    let epoch = "";
    let hasSessionCookie = false;
    const claims = new Map<string, { cell: number; timer: number }>();

    const syncPending = () => store.setPending([...claims.values()].map((c) => c.cell));

    function notify(text: string, kind: "info" | "warn" = "info") {
      store.setNotice(text, kind);
      clearTimeout(dismissTimer);
      dismissTimer = window.setTimeout(() => store.setNotice(""), 2400);
    }

    function reset() {
      attempt++;
      clearTimeout(reconnectTimer);
      clearInterval(heartbeatTimer);
      clearTimeout(pongTimeout);
      if (cursorState.current.timer !== null) {
        clearTimeout(cursorState.current.timer);
        cursorState.current.timer = null;
      }
      cursorState.current.lastCell = null;
      claims.forEach((c) => clearTimeout(c.timer));
      claims.clear();
      const old = socket;
      socket = undefined;
      if (old) {
        old.onclose = null;
        old.onmessage = null;
        try {
          old.close();
        } catch {
          /* ignore */
        }
      }
      cursorTransportRef.current = () => {};
      nameTransportRef.current = () => false;
      transportRef.current = () => {};
    }

    function retry(minDelay = 0) {
      if (stopped || outdated) return;
      reset();
      syncPending();
      store.setLatency(undefined);
      if (away) {
        store.setLink("Offline");
        return;
      }
      if (offline) {
        store.setLink("Offline");
        // Gentle fallback probe in case navigator.onLine is stale (VPN / captive portal).
        reconnectTimer = window.setTimeout(() => {
          if (!stopped && !away && !outdated) void connect();
        }, 20000);
        return;
      }
      store.setLink("Reconnecting");
      const delay = Math.max(minDelay, wait);
      reconnectTimer = window.setTimeout(connect, delay + Math.random() * (delay * 0.45));
      wait = Math.min(wait * 2, 8000);
    }

    let sendPing = () => {};

    async function connect() {
      if (stopped || away || outdated) return;
      const generation = ++attempt;
      try {
        if (!hasSessionCookie) {
          const version = await openSession();
          if (stopped || generation !== attempt) return;
          if (version !== MAP) {
            outdated = true;
            reset();
            store.setLink("Update available");
            return;
          }
          hasSessionCookie = true;
        }
        offline = false;

        const url = new URL("/live", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("map", MAP);
        if (epoch) {
          url.searchParams.set("epoch", epoch);
          url.searchParams.set("since", String(seq));
        }

        const ws = new WebSocket(url);
        socket = ws;
        pongTimeout = window.setTimeout(() => retry(), 10000);
        let pingSentAt = 0;
        let joined = false;

        sendPing = () => {
          if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
          pingSentAt = performance.now();
          try {
            ws.send("ping");
          } catch {
            retry();
            return;
          }
          clearTimeout(pongTimeout);
          pongTimeout = window.setTimeout(() => retry(), 8000);
        };

        ws.onclose = (event) => {
          if (ws !== socket) return;
          if (event.code === 1012) {
            outdated = true;
            reset();
            store.setLink("Update available");
            return;
          }
          // If cookie was missing/cleared on server rejection, re-run /session next attempt.
          if (event.code === 1006 || event.code === 1008) hasSessionCookie = false;
          retry(event.code === 1008 ? 2000 : 0);
        };

        ws.onmessage = (event) => {
          if (ws !== socket) return;
          // Edge WebSocket auto-response returns plain "pong" without waking the Durable Object.
          if (event.data === "pong") {
            clearTimeout(pongTimeout);
            if (pingSentAt > 0) {
              store.setLatency(Math.max(1, Math.round(performance.now() - pingSentAt)));
            }
            return;
          }

          let msg: Message;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return retry();
          }
          if (!msg || typeof msg.type !== "string") return retry();
          if (!joined && msg.type !== "board") return retry();

          switch (msg.type) {
            case "board": {
              if (msg.map !== MAP || msg.protocol !== PROTOCOL) {
                outdated = true;
                reset();
                store.setLink("Update available");
                return;
              }
              if (joined || typeof msg.epoch !== "string" || !msg.epoch || !Array.isArray(msg.tiles)) {
                epoch = "";
                return retry();
              }
              const isDelta = msg.from !== null;
              if (isDelta && (msg.epoch !== epoch || !validDelta(msg.tiles, seq, msg.seq))) {
                epoch = "";
                return retry();
              }

              joined = true;
              clearTimeout(pongTimeout);
              const prevEpoch = epoch;
              epoch = msg.epoch;
              seq = msg.seq;
              wait = 400;
              store.setClockOffset(msg.now - Date.now(), false);

              const names = Array.isArray(msg.names) ? msg.names : [];
              if (isDelta) {
                store.applyDeltaBoard(
                  msg.tiles,
                  msg.you,
                  msg.seq,
                  msg.online,
                  `Resumed · ${msg.tiles.length} missed`,
                  names,
                );
                if (prevEpoch && msg.tiles.length > 0) {
                  notify(
                    `Reconnected · ${msg.tiles.length} ${msg.tiles.length === 1 ? "change" : "changes"} recovered`,
                  );
                }
              } else {
                store.applyFullBoard(msg.tiles, msg.you, msg.seq, msg.online, "Full snapshot", names);
              }

              cursorTransportRef.current = (cell) => {
                if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount === 0) {
                  ws.send(JSON.stringify({ type: "cursor", cell } satisfies Cursor));
                }
              };

              nameTransportRef.current = (name) => {
                if (ws.readyState !== WebSocket.OPEN) return false;
                try {
                  ws.send(JSON.stringify({ type: "name", name } satisfies SetName));
                  return true;
                } catch {
                  return false;
                }
              };

              transportRef.current = (cell, expected) => {
                if (ws.readyState !== WebSocket.OPEN) return;
                for (const active of claims.values()) {
                  if (active.cell === cell) return;
                }
                const op = crypto.randomUUID();
                claims.set(op, { cell, timer: window.setTimeout(() => retry(), 6000) });
                syncPending();
                ws.send(JSON.stringify({ type: "claim", cell, expected, op } satisfies Claim));
              };

              sendPing();
              heartbeatTimer = window.setInterval(sendPing, 20000);
              break;
            }

            case "cursors":
              store.applyCursors(msg.items);
              break;

            case "changes": {
              if (!Array.isArray(msg.tiles) || !msg.tiles.length) return;
              if (msg.seq <= seq) return;
              const first = msg.tiles[0].version;
              if (!epoch || first !== seq + 1 || msg.seq !== seq + msg.tiles.length) {
                return retry();
              }
              seq = msg.seq;
              store.setClockOffset(msg.now - Date.now(), true);
              store.applyChanges(msg.tiles, msg.seq, true);
              break;
            }

            case "result": {
              const entry = claims.get(msg.op);
              if (entry) {
                clearTimeout(entry.timer);
                claims.delete(msg.op);
                syncPending();
              }
              if (msg.tile) store.reconcileTile(msg.tile, msg.status === "accepted");
              if (msg.status === "conflict") {
                store.incrementConflicts();
                if (entry) store.triggerRecoil(entry.cell, "conflict");
              } else if (msg.status === "locked" && entry) {
                store.triggerRecoil(entry.cell, "locked");
              }
              if (msg.status !== "accepted") {
                notify(
                  reasons[msg.status],
                  msg.status === "conflict" || msg.status === "locked" ? "warn" : "info",
                );
              }
              break;
            }

            case "player":
              if (typeof msg.name === "string" && Number.isSafeInteger(msg.id)) {
                store.setPlayerName(msg.id, msg.name);
              }
              break;

            case "presence":
              store.setOnline(msg.online);
              break;
          }
        };
      } catch {
        if (!stopped && generation === attempt) {
          offline = !navigator.onLine;
          retry();
        }
      }
    }

    retryTriggerRef.current = () => {
      if (stopped || outdated) return;
      offline = false;
      away = false;
      wait = 400;
      reset();
      store.setLink("Reconnecting");
      void connect();
    };

    function onOffline() {
      offline = true;
      retry();
    }

    function onOnline() {
      offline = false;
      if (!away && !outdated && !socket) {
        wait = 400;
        clearTimeout(reconnectTimer);
        store.setLink("Reconnecting");
        void connect();
      }
    }

    function onPageHide() {
      away = true;
      retry();
    }

    function onPageShow() {
      if (!away) return;
      away = false;
      offline = !navigator.onLine;
      if (!offline && !outdated && !socket) {
        wait = 400;
        clearTimeout(reconnectTimer);
        store.setLink("Reconnecting");
        void connect();
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState !== "visible" || stopped || outdated) return;
      away = false;
      offline = !navigator.onLine;
      if (socket && socket.readyState === WebSocket.OPEN) {
        // Probe immediately on mobile tab wake instead of waiting up to 20s.
        sendPing();
      } else if (!offline && !socket) {
        wait = 400;
        clearTimeout(reconnectTimer);
        store.setLink("Reconnecting");
        void connect();
      }
    }

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void connect();

    return () => {
      stopped = true;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimeout(dismissTimer);
      reset();
    };
  }, [store]);

  const claim = useCallback(
    (cell: number) => {
      const expected = store.tiles.get(cell)?.version ?? 0;
      transportRef.current(cell, expected);
    },
    [store],
  );

  const sendCursor = useCallback(
    (cell: number | null) => {
      const cs = cursorState.current;
      if (store.link !== "Live" || store.online <= 1) {
        if (cs.timer !== null) {
          clearTimeout(cs.timer);
          cs.timer = null;
        }
        cs.lastCell = null;
        return;
      }
      if (cell === cs.lastCell && cs.timer === null) return;
      const interval = cursorInterval(store.online);
      const now = performance.now();
      const remaining = interval - (now - cs.lastSent);
      if (remaining <= 0) {
        if (cs.timer !== null) {
          clearTimeout(cs.timer);
          cs.timer = null;
        }
        cs.lastSent = now;
        cs.lastCell = cell;
        cursorTransportRef.current(cell);
      } else {
        if (cs.timer !== null) clearTimeout(cs.timer);
        cs.timer = window.setTimeout(() => {
          cs.timer = null;
          cs.lastSent = performance.now();
          cs.lastCell = cell;
          cursorTransportRef.current(cell);
        }, remaining);
      }
    },
    [store],
  );

  const setName = useCallback(
    (raw: string) => {
      const clean = normalizeName(raw);
      if (!clean) return false;
      if (!nameTransportRef.current(clean)) {
        store.setNotice("Reconnect to save your display name.", "warn");
        return false;
      }
      if (store.you) store.setPlayerName(store.you, clean);
      return true;
    },
    [store],
  );

  const retryNow = useCallback(() => retryTriggerRef.current(), []);

  return {
    store,
    hud,
    now: store.now,
    claim,
    sendCursor,
    setName,
    retryNow,
  };
}
