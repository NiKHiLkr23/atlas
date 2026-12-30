export const SIDE = 20;
export const LOCK_MS = 3000;

export type Tile = { cell: number; owner: number; version: number; until: number };
export type Claim = { type: "claim"; cell: number; expected: number; op: string };
export type Message =
  | { type: "board"; you: number; tiles: Tile[]; seq: number; now: number }
  | { type: "presence"; online: number }
  | { type: "change"; tile: Tile; seq: number; now: number }
  | {
      type: "result";
      op: string;
      status: "accepted" | "conflict" | "locked" | "owned" | "slow";
      seq: number;
    }
  | { type: "pong"; now: number };

export function isClaim(value: unknown): value is Claim {
  if (!value || typeof value !== "object") return false;
  const { type, cell, expected, op } = value as Claim;
  return (
    type === "claim" &&
    Number.isInteger(cell) &&
    cell >= 0 &&
    cell < SIDE * SIDE &&
    Number.isSafeInteger(expected) &&
    expected >= 0 &&
    typeof op === "string" &&
    /^[a-zA-Z0-9_-]{8,64}$/.test(op)
  );
}
