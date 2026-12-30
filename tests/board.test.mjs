import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";
import land from "../src/land.json" with { type: "json" };
import places from "../src/client/places.json" with { type: "json" };

const origin = process.env.ATLAS_ORIGIN ?? "http://localhost:8787";
const cols = land.grid[0].length,
  codes = land.grid.join("");
const cells = [...codes].flatMap((s, i) => (s === "." ? [] : [i]));

test("the land mask, city locations and neighbor bits agree", () => {
  assert.equal(
    createHash("sha256").update(land.grid.join("\n")).digest("hex").slice(0, 16),
    land.version,
  );
  assert.equal(cells.length, 3081);
  assert.ok(land.grid.every((row) => row.length === cols));
  assert.equal(new Set(places.cities.map((c) => c.cell)).size, 18);
  for (const c of places.cities) assert.ok(cells.includes(c.cell), c.name);
  for (const id of cells) {
    const adjacent = [
      id - cols,
      id % cols === cols - 1 ? -1 : id + 1,
      id + cols,
      id % cols ? id - 1 : -1,
    ];
    assert.equal(
      parseInt(codes[id], 16),
      adjacent.reduce((n, v, i) => n + (codes[v] && codes[v] !== "." ? 1 << i : 0), 0),
    );
  }
});

const text = (page, str) => page.getByText(str, { exact: true }).waitFor({ timeout: 6000 });
const rev = (page, seq) => text(page, "Rev " + seq);
const canvas = (page) => page.locator("canvas");
const zoom = async (page) => Number(await canvas(page).getAttribute("data-zoom"));
const at = async (page, id) => {
  await page.evaluate(
    (hash) => (location.hash = hash),
    [(id % cols) + 0.5, Math.floor(id / cols) + 0.5, 9].join(","),
  );
  await page.locator('canvas[data-zoom="9.000"]').waitFor();
  const { x, y, width, height } = await canvas(page).boundingBox();
  return [x + width / 2, y + height / 2];
};
async function open(context, boards = []) {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("websocket", (ws) =>
    ws.on("framereceived", ({ payload }) => {
      const msg = JSON.parse(payload);
      if (msg.type === "board") boards.push(msg);
    }),
  );
  await page.goto(origin);
  await text(page, "Live");
  return page;
}

// Independent probe sockets let us send simultaneous requests with the same version.
async function channel(page, cursor = {}) {
  return page.evaluate(
    (params) =>
      new Promise((resolve, reject) => {
        window.closeProbe?.();
        const url = new URL("/live", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        url.search = new URLSearchParams(params);
        const socket = new WebSocket(url);
        window.closeProbe = () => socket.close();
        const pending = new Map();
        window.sendClaim = (claim) =>
          new Promise((done) => {
            pending.set(claim.op, done);
            socket.send(JSON.stringify(claim));
          });
        socket.onerror = () => reject(new Error("probe failed"));
        socket.onmessage = (e) => {
          const msg = JSON.parse(e.data);
          if (msg.type === "board") resolve(msg);
          if (msg.type === "result") pending.get(msg.op)?.(msg);
        };
      }),
    { map: land.version, ...cursor },
  );
}
const send = (page, claim) => page.evaluate((value) => window.sendClaim(value), claim);
const claim = (cell, expected = 0) => ({ type: "claim", cell, expected, op: crypto.randomUUID() });

test(
  "captures survive simultaneous play, retries, navigation and a dropped connection",
  { timeout: 60000 },
  async (t) => {
    assert.ok(
      ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname),
      "Use an isolated local world",
    );
    const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
    t.after(() => browser.close());
    const first = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const second = await browser.newContext({
      viewport: { width: 375, height: 720 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const boards = [];
    const [a, mirror, b] = await Promise.all([open(first), open(first), open(second, boards)]);
    const [a0, m0, b0] = await Promise.all([channel(a), channel(mirror), channel(b)]);
    assert.equal(m0.you, a0.you);
    assert.notEqual(a0.you, b0.you);
    assert.equal(a0.seq, b0.seq);
    await text(a, "2 online");
    assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const used = new Set(a0.tiles.map((tile) => tile.cell));
    const available = cells.filter(
      (id) =>
        !used.has(id) &&
        id % cols > 38 &&
        id % cols < 120 &&
        Math.floor(id / cols) > 20 &&
        Math.floor(id / cols) < 48,
    );
    const y = available.find((id) =>
      [1, 2, 3].every((n) => available.includes(id + n) && (id + n) % cols > id % cols),
    );
    assert.ok(y, "Test world needs two adjacent free tiles");
    const [x, z, u, v] = available.filter((id) => id < y || id > y + 3);
    const moves = [claim(x), claim(x)];
    const replies = await Promise.all([send(a, moves[0]), send(b, moves[1])]);
    assert.deepEqual(replies.map((r) => r.status).sort(), ["accepted", "conflict"]);
    const win = replies.findIndex((r) => r.status === "accepted");
    const winner = [a, b][win],
      loser = [b, a][win];
    const seq = a0.seq + 1;
    assert.equal(replies[win].seq, seq);
    assert.deepEqual(await send(winner, moves[win]), replies[win]);
    assert.equal((await send(winner, { ...moves[win], cell: z })).status, "invalid");
    assert.equal((await send(loser, claim(x, seq))).status, "locked");
    assert.equal((await send(winner, claim(x, seq))).status, "owned");
    assert.equal((await send(a, claim(codes.indexOf(".")))).status, "invalid");
    await Promise.all([a, b, mirror].map((p) => rev(p, seq)));
    const parallel = await Promise.all([send(a, claim(u)), send(b, claim(v))]);
    assert.ok(parallel.every((r) => r.status === "accepted"));
    await wait(3100);
    assert.equal((await send(loser, claim(x, seq))).status, "accepted");
    await rev(mirror, seq + 3);
    await mirror.close();
    await a.reload();
    await text(a, "Live");
    assert.equal((await channel(a)).you, a0.you);
    assert.deepEqual(await send(winner, moves[win]), replies[win]);
    const snap = await channel(a, { since: seq, epoch: "wrong" });
    assert.equal(snap.from, null);
    assert.equal(snap.seq, seq + 3);
    assert.equal(snap.tiles.find((t) => t.cell === x).owner, [b0, a0][win].you);
    const future = await channel(a, { since: seq + 4, epoch: snap.epoch });
    assert.equal(future.from, null);
    assert.deepEqual(future.tiles, snap.tiles);
    await Promise.all([a, b].map((p) => p.evaluate(() => window.closeProbe())));
    await second.setOffline(true);
    await text(b, "Reconnecting");
    await text(a, "1 online");
    const point = await at(a, y);
    await canvas(a).focus();
    await a.mouse.move(...point);
    await a.locator('canvas[data-selected="' + y + '"]').waitFor();
    await a.keyboard.press("ArrowRight");
    assert.equal(Number(await canvas(a).getAttribute("data-selected")), y + 1);
    await a.keyboard.press("Enter");
    await rev(a, seq + 4);
    await a
      .locator("#hint")
      .filter({ hasText: /Your tile · Protected [1-3]s/ })
      .waitFor();
    await a.mouse.click(...point);
    await rev(a, seq + 5);
    await wait(10000);
    await second.setOffline(false);
    await text(b, "Live");
    await rev(b, seq + 5);
    const delta = boards.at(-1);
    assert.equal(delta.from, seq + 3);
    assert.deepEqual(
      delta.tiles.map((t) => t.cell),
      [y + 1, y],
    );
    assert.equal(delta.you, b0.you);
    await b.touchscreen.tap(188, 356);
    assert.ok((await zoom(b)) > 1);
    await b.getByRole("button", { name: "Fit world" }).click();
    assert.equal(await zoom(b), 1);
    const cdp = await second.newCDPSession(b);
    const touch = (type, dx) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: dx
          ? [
              { x: 188 - dx, y: 350, id: 0 },
              { x: 188 + dx, y: 350, id: 1 },
            ]
          : [],
      });
    await touch("touchStart", 30);
    await touch("touchMove", 75);
    await touch("touchEnd", 0);
    await b.waitForFunction(() => Number(document.querySelector("canvas").dataset.zoom) > 1.5);
    await a.mouse.move(...(await at(a, z)));
    await a.mouse.down();
    await a.mouse.move(point[0] + 100, point[1], { steps: 6 });
    await a.mouse.up();
    await a.keyboard.press("Home");
    assert.equal(await zoom(a), 1);
    await a.locator("select").selectOption({ label: "Bengaluru" });
    await a.locator("#hint").filter({ hasText: "Bengaluru" }).waitFor();
    await first.grantPermissions(["clipboard-read", "clipboard-write"]);
    await a.locator(".copy").click();
    await text(a, "Copied");
    const url = await a.evaluate(() => navigator.clipboard.readText());
    assert.equal(new URL(url).origin, origin);
    assert.ok(new URL(url).hash);
    await b.goto(url);
    await b.waitForFunction(
      (z) => Number(document.querySelector("canvas").dataset.zoom) === z,
      await zoom(a),
    );
    assert.equal((await channel(b)).seq, seq + 5, "navigation cannot change ownership");
    const tap = await at(b, z);
    await b.touchscreen.tap(...tap);
    await rev(a, seq + 6);
    await rev(b, seq + 6);
    const [endA, endB] = await Promise.all([channel(a), channel(b)]);
    assert.deepEqual(endA.tiles, endB.tiles);
    assert.equal(endA.tiles.find((t) => t.cell === z).owner, b0.you);
    // Adjacent cells can be closer than a double-click threshold at world scale.
    await a.getByRole("button", { name: "Fit world" }).click();
    const rect = await canvas(a).boundingBox();
    const unit = Math.min(rect.width / (cols + 6), rect.height / (land.grid.length + 5));
    for (const id of [y + 2, y + 3]) {
      await a.mouse.click(
        rect.x + rect.width / 2 + ((id % cols) + 0.5 - cols / 2) * unit,
        rect.y + rect.height / 2 + (Math.floor(id / cols) + 0.5 - land.grid.length / 2) * unit,
      );
    }
    await rev(b, seq + 8);
    assert.equal(await zoom(a), 1);
    const end = await channel(b);
    for (const id of [y + 2, y + 3]) assert.equal(end.tiles.find((t) => t.cell === id)?.owner, a0.you);
    t.diagnostic("Both guests converged at revision " + end.seq);
    if (process.env.ATLAS_LONG_TEST !== "1") return;
    const free = cells.filter((id) => !end.tiles.some((tile) => tile.cell === id)).slice(0, 201);
    assert.equal(free.length, 201);
    for (let i = 0; i < free.length; i += 12) {
      await wait(1050);
      const batch = await Promise.all(free.slice(i, i + 12).map((id) => send(a, claim(id))));
      assert.ok(batch.every((result) => result.status === "accepted"));
    }
    const full = await channel(b, { since: end.seq, epoch: end.epoch });
    assert.equal(full.from, null);
    assert.equal(full.tiles.length, end.tiles.length + 201);
    const recent = await channel(b, { since: end.seq + 1, epoch: end.epoch });
    assert.equal(recent.from, end.seq + 1);
    assert.equal(recent.tiles.length, 200);
    assert.deepEqual(
      recent.tiles.map((t) => t.version),
      Array.from({ length: 200 }, (_, i) => end.seq + 2 + i),
    );
    t.diagnostic("Verified 200-event recovery and 201-event snapshot at revision " + full.seq);
  },
);
