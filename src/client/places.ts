import { cities, parallels, meridians } from "./places.json";

export { cities, parallels, meridians };

const lightPalette = [
  "#2e5bff",
  "#eb5434",
  "#10966e",
  "#8c4de8",
  "#d9820b",
  "#d6387b",
  "#0e89c9",
  "#5d8719",
];

const darkPalette = [
  "#527aff",
  "#f46d4f",
  "#21b387",
  "#a36cf2",
  "#eb9824",
  "#e65291",
  "#2aa0de",
  "#78a62a",
];

const birdNames = ["Kestrel", "Finch", "Heron", "Swift", "Oriole", "Ibis", "Martin", "Wren"];

export const player = (id: number) =>
  `${birdNames[(id - 1) % birdNames.length]} ${String(id).padStart(2, "0")}`;

export function color(id: number, dark = false): string {
  const palette = dark ? darkPalette : lightPalette;
  if (id > 0 && id <= palette.length) return palette[id - 1];
  const hue = Math.round(((id * 137.508) % 360 + 360) % 360);
  return `hsl(${hue} ${dark ? 70 : 66}% ${dark ? 56 : 48}%)`;
}

const regionByCity: Record<string, string> = {
  Bengaluru: "India",
  Mumbai: "India",
  "New Delhi": "India",
  Dubai: "UAE",
  London: "UK",
  Paris: "France",
  Tokyo: "Japan",
  Seoul: "South Korea",
  Singapore: "Singapore",
  Jakarta: "Indonesia",
  Sydney: "Australia",
  "New York": "USA",
  "San Francisco": "USA",
  "Mexico City": "Mexico",
  "São Paulo": "Brazil",
  Cairo: "Egypt",
  Nairobi: "Kenya",
  "Cape Town": "South Africa",
};

export type Destination = {
  name: string;
  cell: number;
  region: string;
};

export const destinations: Destination[] = [...cities]
  .map((c) => ({ ...c, region: regionByCity[c.name] ?? "" }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const cityByCell = new Map<number, Destination>(destinations.map((c) => [c.cell, c]));

export const tileName = (id: number) => cityByCell.get(id)?.name ?? `Tile ${id}`;
