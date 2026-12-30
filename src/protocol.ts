import land from "./land.json";

export const MAP = land.version;
export const PROTOCOL = 2;
export const COLS = land.grid[0].length;
export const ROWS = land.grid.length;
const codes = land.grid.join("");
export const cells = Array.from(codes, (_, i) => i).filter((i) => codes[i] !== ".");
export const isLand = (cell: number) =>
  Number.isInteger(cell) && cell >= 0 && cell < codes.length && codes[cell] !== ".";
export const neighbors = (cell: number) => parseInt(codes[cell], 16);
export const MAX_DELTA = 200;
export const LOCK_MS = 3000;

export type Tile = { cell: number; owner: number; version: number; until: number };
export type Capture = Tile & { previous: number | null };
export type Cursor = { type: "cursor"; cell: number | null };
export type Claim = { type: "claim"; cell: number; expected: number; op: string };
export type Message =
  | ({
      type: "board";
      protocol: number;
      map: string;
      epoch: string;
      you: number;
      seq: number;
      now: number;
    } & ({ from: null; tiles: Tile[]; history: Capture[] } | { from: number; tiles: Capture[] }))
  | (Cursor & { player: number })
  | { type: "presence"; online: number }
  | { type: "change"; tile: Capture; seq: number; now: number }
  | {
      type: "result";
      op: string;
      status: "accepted" | "conflict" | "locked" | "owned" | "slow" | "invalid";
      seq: number;
    }
  | { type: "pong"; now: number };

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
