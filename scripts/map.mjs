import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import topology from "world-atlas/land-110m.json" with { type: "json" };
import { geoStream } from "d3-geo";
import { feature } from "topojson-client";
import { geoRobinson } from "d3-geo-projection";

const cols = 164;
const project = geoRobinson()
  .scale(cols / (2 * Math.PI))
  .translate([cols / 2, 0]);
const north = Math.floor(project([0, 85])[1]);
const rows = Math.ceil(project([0, -57])[1]) - north;
project.translate([cols / 2, -north]);

// Intersect each projected polygon with the line through the cell centers.
// Even/odd spans leave lakes unfilled. Clip the southern edge above Antarctica.
const land = new Set();
// Let D3 split shorelines at the antimeridian before rasterizing.
const polygons = [];
geoStream(
  feature(topology, topology.objects.land),
  project.stream({
    polygonStart() {
      polygons.push([]);
    },
    polygonEnd() {},
    lineStart() {
      polygons.at(-1).push([]);
    },
    lineEnd() {},
    point(x, y) {
      polygons.at(-1).at(-1).push([x, y]);
    },
  }),
);
for (const polygon of polygons) {
  const crossings = Array.from({ length: rows }, () => []);
  for (const ring of polygon) {
    let [x1, y1] = ring.at(-1);
    for (const point of ring) {
      const [x2, y2] = point;
      const start = Math.max(0, Math.ceil(Math.min(y1, y2) - 0.5));
      for (let r = start; r < rows && r + 0.5 < Math.max(y1, y2); r++) {
        crossings[r].push(x1 + ((r + 0.5 - y1) * (x2 - x1)) / (y2 - y1));
      }
      x1 = x2;
      y1 = y2;
    }
  }
  crossings.forEach((xs, r) => {
    xs.sort((a, b) => a - b);
    for (let i = 0; i < xs.length; i += 2) {
      for (let c = Math.max(0, Math.ceil(xs[i] - 0.5)); c < cols && c + 0.5 < xs[i + 1]; c++)
        land.add(r * cols + c);
    }
  });
}

const cities = [
  ["Bengaluru", 77.59, 12.97],
  ["Dubai", 55.27, 25.2],
  ["London", -0.12, 51.5],
  ["Tokyo", 139.69, 35.68],
  ["New York", -74, 40.71],
  ["San Francisco", -122.42, 37.77],
  ["Mumbai", 72.88, 19.08],
  ["New Delhi", 77.2, 28.61],
  ["Singapore", 103.82, 1.35],
  ["Sydney", 151.21, -33.87],
  ["Cape Town", 18.42, -33.92],
  ["São Paulo", -46.63, -23.55],
  ["Mexico City", -99.13, 19.43],
  ["Nairobi", 36.82, -1.29],
  ["Cairo", 31.24, 30.04],
  ["Seoul", 126.98, 37.57],
  ["Paris", 2.35, 48.86],
  ["Jakarta", 106.85, -6.21],
];
const citiesOnGrid = cities.map(([name, lon, lat]) => {
  const [x, y] = project([lon, lat]);
  // Preserve small islands and coastal cities lost at this sampling resolution.
  const cell = Math.floor(y) * cols + Math.floor(x);
  land.add(cell);
  return { name, cell };
});

// Each hexadecimal digit encodes land neighbors N/E/S/W. A dot is open water.
const grid = Array.from({ length: rows }, (_, r) =>
  Array.from({ length: cols }, (_, c) => {
    const i = r * cols + c;
    if (!land.has(i)) return ".";
    return (
      Number(land.has(i - cols)) +
      2 * Number(c < cols - 1 && land.has(i + 1)) +
      4 * Number(land.has(i + cols)) +
      8 * Number(c > 0 && land.has(i - 1))
    ).toString(16);
  }).join(""),
);
const version = createHash("sha256").update(grid.join("\n")).digest("hex").slice(0, 16);
const parallels = [-45, -15, 15, 45, 75].map((lat) => +project([0, lat])[1].toFixed(2));
const meridians = Array.from({ length: 11 }, (_, m) =>
  Array.from({ length: 51 }, (_, n) => project([(m - 5) * 30, 90 - n * 3]).map((x) => +x.toFixed(2))),
);
const save = (name, value) =>
  writeFileSync(
    new URL("../src/" + name, import.meta.url),
    JSON.stringify(value, null, name === "land.json" ? 2 : undefined) + "\n",
  );
save("land.json", { version, grid });
save("client/places.json", { cities: citiesOnGrid, parallels, meridians });
console.log(land.size + " land cells, " + cols + " × " + rows + " · " + version);
