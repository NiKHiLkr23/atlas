import land from "./land.json";

export const MAP = land.version;
export const PROTOCOL = 4;
export const COLS = land.grid[0].length;
export const ROWS = land.grid.length;
const codes = land.grid.join("");
export const cells = Array.from(codes, (_, i) => i).filter((i) => codes[i] !== ".");
export const isLand = (cell: number) =>
  Number.isInteger(cell) && cell >= 0 && cell < codes.length && codes[cell] !== ".";
export const neighbors = (cell: number) => parseInt(codes[cell], 16);
export const MAX_DELTA = 200;
export const LOCK_MS = 3000;
export const MAX_NAME_LEN = 20;

// Keep room-wide cursor traffic bounded as concurrent players scale to 100+.
export const cursorInterval = (online: number) =>
  online <= 8 ? 120 : Math.min(1000, Math.round(online * 16));

export function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LEN);
  return clean.length > 0 ? clean : null;
}

export type Tile = { cell: number; owner: number; version: number; until: number };
export type Cursor = { type: "cursor"; cell: number | null };
export type Claim = { type: "claim"; cell: number; expected: number; op: string };
export type SetName = { type: "name"; name: string };
export type CursorItem = [player: number, cell: number | null];
export type NameItem = [player: number, name: string];

export type Message =
  | {
      type: "board";
      protocol: number;
      map: string;
      epoch: string;
      you: number;
      seq: number;
      now: number;
      online: number;
      from: number | null;
      tiles: Tile[];
      names: NameItem[];
    }
  | { type: "cursors"; items: CursorItem[] }
  | { type: "presence"; online: number }
  | { type: "player"; id: number; name: string }
  | { type: "changes"; tiles: Tile[]; seq: number; now: number }
  | {
      type: "result";
      op: string;
      status: "accepted" | "conflict" | "locked" | "owned" | "slow" | "invalid";
      seq: number;
      tile?: Tile;
    };

export function isClaim(value: unknown): value is Claim {
  if (!value || typeof value !== "object") return false;
  const { type, cell, expected, op } = value as Claim;
  return (
    type === "claim" &&
    isLand(cell) &&
    Number.isSafeInteger(expected) &&
    expected >= 0 &&
    typeof op === "string" &&
    /^[a-zA-Z0-9_-]{8,64}$/.test(op)
  );
}
