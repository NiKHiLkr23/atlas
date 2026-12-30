import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";

const origin = process.env.ATLAS_ORIGIN ?? "http://localhost:8787";
const live = (page) => page.getByText("Live", { exact: true }).waitFor({ timeout: 8000 });
const cell = (page, index) => page.locator(`[data-cell="${index}"]`);
const board = (page) =>
  page.locator(".grid button").evaluateAll((nodes) => nodes.map((n) => n.dataset.owner ?? null));
const revision = (page) =>
  page
    .locator("footer span")
    .nth(1)
    .textContent()
    .then((s) => Number(s.slice(4)));

async function open(context) {
  const page = await context.newPage();
  await page.goto(origin);
  await live(page);
  return page;
}

// Use a second real connection for exact-version races and retries that
// the normal interface prevents (e.g. clicking a protected tile).
async function channel(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const url = new URL("/live", location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        window.closeTestSocket = () => socket.close();
        const pending = new Map();
        window.sendClaim = (claim) =>
          new Promise((done) => {
            pending.set(claim.op, done);
            socket.send(JSON.stringify(claim));
          });
        socket.onmessage = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.type === "board") resolve(msg);
          if (msg.type === "result") pending.get(msg.op)?.(msg);
        };
      }),
  );
}
const send = (page, claim) => page.evaluate((value) => window.sendClaim(value), claim);

test(
  "a shared board survives races, duplicate delivery and disconnects",
  { timeout: 60000 },
  async (t) => {
    const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
    t.after(() => browser.close());
    const first = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const second = await browser.newContext({
      viewport: { width: 375, height: 720 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const a = await open(first);
    const b = await open(second);
    const mirror = await open(first);
    const third = await open(first);
    const [a0, b0, mirror0] = await Promise.all([a, b, mirror].map(channel));
    assert.equal(a0.you, mirror0.you);
    assert.notEqual(a0.you, b0.you);
    assert.equal(a0.seq, b0.seq);
    await a.getByText("2 online").waitFor({ timeout: 3000 });
    assert.equal(await a.locator(".grid button").count(), 400);
    assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const empty = (await board(a)).flatMap((owner, i) => (owner ? [] : [i]));
    assert.ok(empty.length >= 3, "Use an isolated test board with at least three unclaimed cells");
    const [x, y, z] = empty.slice(Math.floor((empty.length - 3) / 2));
    const claims = [a, b].map(() => ({ type: "claim", expected: 0, cell: x, op: crypto.randomUUID() }));
    const results = await Promise.all([send(a, claims[0]), send(b, claims[1])]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["accepted", "conflict"]);
    const win = results.findIndex((r) => r.status === "accepted");
    const winner = [a, b][win],
      loser = [b, a][win];
    const seq = a0.seq + 1;
    assert.equal(results[win].seq, seq);
    assert.deepEqual(await send(winner, claims[win]), results[win]);
    const fresh = () => ({ ...claims[win], op: crypto.randomUUID(), expected: seq });
    assert.equal((await send(loser, fresh())).status, "locked");
    assert.equal((await send(winner, fresh())).status, "owned");
    await Promise.all(
      [a, b, mirror].map((page) =>
        page.getByText(`Rev ${seq}`, { exact: true }).waitFor({ timeout: 3000 }),
      ),
    );
    assert.equal(await revision(mirror), seq);
    assert.deepEqual(await board(a), await board(b));
    await wait(3100);
    assert.equal((await send(loser, fresh())).status, "accepted");
    await mirror.close();
    await third.close();
    await a.reload();
    await live(a);
    assert.equal(await revision(a), seq + 1);
    assert.equal((await channel(a)).you, a0.you);
    // A retry after reconnection must not restore an earlier owner.
    assert.deepEqual(await send(winner, claims[win]), results[win]);
    assert.equal(await revision(a), seq + 1);
    await Promise.all([a, b].map((page) => page.evaluate(() => window.closeTestSocket())));
    await second.setOffline(true);
    await b.getByText("Reconnecting", { exact: true }).waitFor({ timeout: 4000 });
    await a.getByText("1 online").waitFor({ timeout: 4000 });
    await cell(a, y % 20 === 0 ? y + 1 : y - 1).focus();
    await a.keyboard.press(y % 20 === 0 ? "ArrowLeft" : "ArrowRight");
    await a.keyboard.press("Enter");
    await a.locator(`[data-cell="${y}"][data-mine=true]`).waitFor();
    await wait(10000);
    await second.setOffline(false);
    await live(b);
    assert.deepEqual(await board(a), await board(b));
    await cell(b, z).tap();
    await b.locator(`[data-cell="${z}"][data-mine=true]`).waitFor({ timeout: 3000 });
    await a.locator(`[data-cell="${z}"][data-owner="${b0.you}"]`).waitFor();
    assert.equal(await revision(a), seq + 3);
    assert.deepEqual(await board(a), await board(b));
    t.diagnostic(`Both clients at revision ${seq + 3}`);
  },
);
