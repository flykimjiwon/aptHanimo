// Collects what the ground around every published world is: parks, woods, water, sports pitches,
// playgrounds and school grounds, as OpenStreetMap draws their outlines.
//   bun scripts/build-land.ts           ask Overpass once per world
//   bun scripts/build-land.ts --reuse   only ask for worlds without a cached answer
//   bun scripts/build-land.ts --reuse xi cherbo   only these worlds
// Outlines are cut at the edge of the world and thinned to about half a metre; water is followed
// a little further, so that a river does not end where the buildings do. Nothing is guessed: a
// world where the map draws no park gets none. What a surface looks like is decided on screen.
import { mkdir, writeFile } from "node:fs/promises";
import {
  type Land,
  type LandArea,
  landKind,
  landSchema,
  STREAM_WIDTH,
  surfaceOf,
  WATER_PAD,
} from "../src/land/data";
import { cutRing, ringArea, thinLine, thinRing } from "../src/land/outline";
import { parseSpatial } from "../src/spatial/load";
import type { XY } from "../src/spatial/types";
import { worldIndexSchema } from "../src/worlds";
import { answerSchema, box, collect, toMetres } from "./overpass";

const ROOT = new URL("../", import.meta.url),
  WORLDS = new URL("public/worlds/", ROOT),
  OUT = new URL("public/land/", ROOT);
const chosen = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const worlds = await Promise.all(
  worldIndexSchema
    .parse(await Bun.file(new URL("index.json", WORLDS)).json())
    .worlds.filter((entry) => chosen.length === 0 || chosen.includes(entry.id))
    .map(async (entry) => parseSpatial(await Bun.file(new URL(`${entry.id}.json`, WORLDS)).json())),
);
const AREAS = [
  `["natural"~"^(water|wood|scrub|grassland)$"]`,
  `["waterway"="riverbank"]`,
  `["leisure"~"^(park|garden|pitch|playground|track|golf_course|nature_reserve)$"]`,
  `["landuse"~"^(forest|grass|meadow|recreation_ground|village_green|reservoir|basin)$"]`,
  `["amenity"~"^(school|kindergarten|university|college)$"]`,
];
const parts = await collect(
  worlds,
  "land",
  (world) => {
    const area = box(world, 0),
      ways = AREAS.map((tags) => `way${tags}(${area});`).join(""),
      relations = AREAS.map((tags) => `relation["type"="multipolygon"]${tags}(${area});`).join("");
    return `[out:json][timeout:40];(${ways}${relations}way["waterway"~"^(river|stream|canal)$"](${area}););out body geom;`;
  },
  process.argv.includes("--reuse"),
  // Outlines of whole rivers come slowly when the public servers are busy.
  75_000,
);

const WATER = [`["natural"="water"]`, `["waterway"="riverbank"]`];
const wet = await collect(
  worlds,
  "water",
  (world) => {
    const area = box(world, WATER_PAD);
    return `[out:json][timeout:40];(${WATER.map((tags) => `way${tags}(${area});relation["type"="multipolygon"]${tags}(${area});`).join("")});out body geom;`;
  },
  process.argv.includes("--reuse"),
  75_000,
);

type Place = { readonly lat: number; readonly lon: number };
const same = (a: Place | undefined, b: Place | undefined): boolean =>
  a !== undefined && b !== undefined && a.lat === b.lat && a.lon === b.lon;
// The ways of a relation, joined end to end into closed outlines. Pieces that never close (a
// way that the map leaves open) are left out and counted.
function closed(pieces: readonly (readonly Place[])[]): { rings: Place[][]; open: number } {
  const rings: Place[][] = [],
    left = pieces.filter((piece) => piece.length > 1).map((piece) => [...piece]);
  let open = 0;
  for (let line = left.pop(); line !== undefined; line = left.pop()) {
    for (let joined = true; joined && !same(line[0], line.at(-1)); ) {
      joined = false;
      for (const [i, other] of left.entries()) {
        const end = line.at(-1);
        if (same(end, other[0])) line.push(...other.slice(1));
        else if (same(end, other.at(-1))) line.push(...other.reverse().slice(1));
        else continue;
        left.splice(i, 1);
        joined = true;
        break;
      }
    }
    if (same(line[0], line.at(-1)) && line.length > 3) rings.push(line);
    else open++;
  }
  return { rings, open };
}
const inside = (p: XY, ring: readonly XY[]): boolean => {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (!a || !b) continue;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      within = !within;
  }
  return within;
};

await mkdir(OUT, { recursive: true });
for (const [i, world] of worlds.entries()) {
  const answer = answerSchema.parse(JSON.parse(parts[i] ?? "")),
    water = answerSchema.parse(JSON.parse(wet[i] ?? "")),
    isWater = (tags: Readonly<Record<string, string>>): boolean =>
      tags.natural === "water" || tags.waterway === "riverbank",
    // Water comes from the wider answer, everything else from the one that ends with the world.
    elements = [
      ...answer.elements.filter((element) => !isWater(element.tags)),
      ...water.elements.filter((element) => isWater(element.tags)),
    ],
    metres = (ring: readonly Place[]): XY[] => ring.map((p) => toMetres(world, p.lat, p.lon) as XY),
    { minX, maxX, minZ, maxZ } = world.bounds,
    wide = {
      minX: minX - WATER_PAD,
      maxX: maxX + WATER_PAD,
      minZ: minZ - WATER_PAD,
      maxZ: maxZ + WATER_PAD,
    },
    // Cut at the edge, without the closing point, thinned.
    shape = (ring: readonly Place[], far: boolean): XY[] =>
      thinRing(cutRing(metres(ring).slice(0, -1), far ? wide : world.bounds), 0.4);
  const areas: LandArea[] = [],
    lines: { id: string; points: XY[]; width: number }[] = [];
  let open = 0;
  for (const element of elements) {
    const { tags } = element,
      id = `${element.type}/${element.id}`;
    if (tags.tunnel || tags.covered === "yes" || tags.location === "underground") continue;
    if (element.type === "way" && tags.waterway && tags.waterway !== "riverbank") {
      const width = STREAM_WIDTH[tags.waterway];
      if (!width || !element.geometry) continue;
      const points = thinLine(
        metres(element.geometry).filter(
          ([x, z]) => x >= minX && x <= maxX && z >= minZ && z <= maxZ,
        ),
        0.4,
      );
      if (points.length > 1) lines.push({ id, points, width });
      continue;
    }
    const kind = landKind(tags);
    if (!kind) continue;
    const pieces = (role: string): Place[][] =>
        (element.members ?? [])
          .filter((member) => member.type === "way" && member.role === role)
          .map((member) => (member.geometry ?? []).filter((p): p is Place => p !== null)),
      outer = element.geometry ? closed([element.geometry]) : closed(pieces("outer")),
      inner = element.geometry ? { rings: [], open: 0 } : closed(pieces("inner"));
    open += outer.open + inner.open;
    const far = kind === "water",
      holes = inner.rings.map((ring) => shape(ring, far)).filter((ring) => ringArea(ring) >= 4);
    outer.rings.forEach((ring, k) => {
      const cut = shape(ring, far);
      if (ringArea(cut) < 12) return;
      areas.push({
        id: outer.rings.length > 1 ? `${id}#${k}` : id,
        kind,
        ring: cut,
        holes: holes.filter((hole) => hole[0] && inside(hole[0], cut)),
        ...(kind === "pitch" ? { surface: surfaceOf(tags) } : {}),
        // Names of public places; shops and other businesses are not collected at all.
        ...((kind === "park" || kind === "water") && tags.name ? { name: tags.name } : {}),
      });
    });
  }
  const pools = areas.filter((area) => area.kind === "water"),
    // A stream that the map also draws as an area is drawn once, as the area.
    streams = lines.filter(
      ({ points }) =>
        points.filter((p) => pools.some((area) => inside(p, area.ring))).length <
        points.length * 0.6,
    );
  const output: Land = landSchema.parse({
    source: "https://www.openstreetmap.org/copyright",
    osmBase: answer.osm3s.timestamp_osm_base,
    areas: areas.sort((a, b) => a.id.localeCompare(b.id)),
    streams: streams.sort((a, b) => a.id.localeCompare(b.id)),
  });
  await writeFile(new URL(`${world.id}.json`, OUT), `${JSON.stringify(output)}\n`);
  const count = (kind: LandArea["kind"]): number =>
    areas.filter((area) => area.kind === kind).length;
  console.log(
    world.name,
    `공원 ${count("park")} 숲 ${count("wood")} 풀밭 ${count("grass")} 물 ${count("water")} 물길 ${streams.length} 운동장 ${count("pitch")} 놀이터 ${count("playground")} 학교 ${count("school")}${open ? ` · 닫히지 않은 외곽선 ${open}` : ""}`,
  );
}
