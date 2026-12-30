# Atlas

Atlas is a multiplayer game played on a world map. Everyone shares the same 3,081 land tiles.

**[Play Atlas](https://atlas.nikhilkr23.workers.dev/)** · [See it in action](#see-it-in-action) · [Full demo (21s)](./docs/atlas.mp4?raw=1)

[![Six players claiming territory on the Atlas world map](./docs/world.png)](https://atlas.nikhilkr23.workers.dev/)

<details>
<summary>See the map in dark mode</summary>

![A closer look at India and neighboring territories in dark mode](./docs/dark-mode.png)

</details>

## How to play

- Press `K` to jump to a city, or drag the map and scroll or pinch to zoom.
- Click a land tile to claim it. It's yours for at least 3 seconds. After that, anyone can take it.
- Claim neighboring tiles to grow your territory. A white dot marks each tile you own.
- Use **Copy view** to bring a friend to the same spot on the map.

Want to try it by yourself? Open the link in a private window as well. Regular tabs share the same player, so the private window lets you play as someone else.

## See it in action

Watch the blue tiles around Bengaluru. As soon as the white bars run out, Mira can take them.

![Blue tiles join together around Bengaluru, then Mira claims some of them in orange](./docs/bengaluru.gif)

## How it works

I built Atlas with React and TypeScript. React handles the controls and player stats. I used Canvas to draw the map, cursors and animations. The map is generated from [Natural Earth](https://www.naturalearthdata.com/) data.

```text
Browser (React + Canvas)
         │
      WebSocket
         │
Cloudflare Worker
         │
World (Durable Object + SQLite)
```

The Worker gives you a guest session and connects you to the same world as everyone else. The world runs in a single Cloudflare Durable Object. It decides who owns each tile, saves changes in SQLite and sends updates to everyone connected.

### What if two people click the same tile?

Say we both click Bengaluru at the same time. Each of us sends the tile version we saw. The first valid claim wins and changes that version. When the second claim arrives, the server sees that the version has changed and sends back the current owner.

The server saves the new owner and the capture history in one transaction. Each claim has a unique ID so the same move can't be counted twice.

### What if you lose your connection?

Every capture gets a number. If your browser last saw capture 185 and the world is now at 190, the server sends you the five moves you missed. If you missed more than 200 moves, you get the current board instead.

## Trade-offs

I went with one Durable Object because there's only one shared map. It keeps the game logic and storage together, and I don't have to manage a separate database or keep multiple servers in sync. The downside is that one instance handles every move, and players farther away may see updates a little later.

You can play without an account, but your identity stays in that browser profile.

## Run locally

You'll need Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Wrangler. You don't need a Cloudflare account to run Atlas locally.

## Deploy

Sign in to Cloudflare with Wrangler, set a unique Worker name in `wrangler.jsonc` and run `npm run deploy`.

### Start a fresh world

In the Cloudflare dashboard, open your Worker and go to **Settings → Variables and Secrets**. Set the text variable `WORLD_VERSION` to an unused value like `v3`, click **Deploy** and refresh the map. Each world has its own tiles, capture history and player names. Reuse a value to go back to that world. The original world is `v1`.
