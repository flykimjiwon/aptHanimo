// Collects what stands along the real streets around every published world: crossings, traffic
// lights, surface car parks, kinds of shops, which roads are one-way, and which footways are
// footbridges or underpasses.
//   bun scripts/build-street.ts           ask Overpass once per world
//   bun scripts/build-street.ts --reuse   only ask for worlds without a cached answer
//   bun scripts/build-street.ts --reuse xi cherbo   only these worlds
// Shop names are not kept, only what kind of shop it is. Nothing is guessed: a world where the
// map has no crossings gets none.
import { mkdir, writeFile } from "node:fs/promises";
import { parseSpatial } from "../src/spatial/load";
import type { XY } from "../src/spatial/types";
import { type Street, type StreetShop, shopKind, spanKind, streetSchema } from "../src/street/data";
import { worldIndexSchema } from "../src/worlds";
import { answerSchema, box, collect, derive, toMetres } from "./overpass";

const ROOT = new URL("../", import.meta.url),
  WORLDS = new URL("public/worlds/", ROOT),
  OUT = new URL("public/street/", ROOT);
const chosen = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const worlds = await Promise.all(
  worldIndexSchema
    .parse(await Bun.file(new URL("index.json", WORLDS)).json())
    .worlds.filter((entry) => chosen.length === 0 || chosen.includes(entry.id))
    .map(async (entry) => parseSpatial(await Bun.file(new URL(`${entry.id}.json`, WORLDS)).json())),
);
const parts = await collect(
  worlds,
  "street",
  (world) => {
    const area = box(world, 0);
    return `[out:json][timeout:25];(node["highway"~"^(crossing|traffic_signals)$"](${area});nw["shop"](${area});nw["amenity"~"^(cafe|restaurant|fast_food|bar|pub|pharmacy|bank|clinic|dentist|doctors|veterinary|kindergarten|childcare|prep_school|language_school|music_school|post_office)$"](${area});nw["office"="estate_agent"](${area});way["amenity"="parking"](${area});way["highway"~"^(primary|secondary|tertiary|trunk|unclassified|residential|service|living_street)(_link)?$"]["oneway"="yes"](${area}););out body geom;`;
  },
  process.argv.includes("--reuse"),
);
// Asked separately, so that the first answer stays as it was cached. Only the tags are needed:
// where these ways run is already in the world. A world whose own map answer is still kept is
// answered from that: it is the very map its paths were made from.
const WALKED = /^(footway|path|pedestrian|steps|cycleway)$/,
  fromArea = await derive(
    worlds,
    "spans",
    "area",
    (tags, type) =>
      type === "way" && WALKED.test(tags.highway ?? "") && Boolean(tags.bridge || tags.tunnel),
    ["highway", "bridge", "tunnel", "layer"],
  );
if (fromArea.length > 0)
  console.log(`육교·지하보도: 보관된 지도 응답에서 읽음 ${fromArea.length}곳`);
const spanParts = await collect(
  worlds,
  "spans",
  (world) =>
    `[out:json][timeout:25];way["highway"~"^(footway|path|pedestrian|steps|cycleway)$"][~"^(bridge|tunnel)$"~"."](${box(world, 0)});out tags;`,
  process.argv.includes("--reuse"),
);
await mkdir(OUT, { recursive: true });
for (const [i, world] of worlds.entries()) {
  const answer = answerSchema.parse(JSON.parse(parts[i] ?? "")),
    { minX, maxX, minZ, maxZ } = world.bounds,
    inside = ([x, z]: XY): boolean => x >= minX && x <= maxX && z >= minZ && z <= maxZ,
    roads = new Set(world.paths.map((path) => path.id.replace(/-\d+$/, "")));
  const crossings: Street["crossings"] = [],
    signals: Street["signals"] = [],
    parking: Street["parking"] = [],
    shops: StreetShop[] = [],
    oneway: string[] = [];
  for (const element of answer.elements) {
    const { tags } = element,
      id = `${element.type}/${element.id}`,
      ring = element.geometry?.map((p) => toMetres(world, p.lat, p.lon)),
      at: XY | undefined =
        element.lat !== undefined && element.lon !== undefined
          ? toMetres(world, element.lat, element.lon)
          : ring && ring.length > 0
            ? [
                Number((ring.reduce((sum, p) => sum + p[0], 0) / ring.length).toFixed(2)),
                Number((ring.reduce((sum, p) => sum + p[1], 0) / ring.length).toFixed(2)),
              ]
            : undefined;
    if (!at) continue;
    if (element.type === "way" && tags.highway) {
      if (roads.has(`osm-way-${element.id}`)) oneway.push(`osm-way-${element.id}`);
      continue;
    }
    if (!inside(at)) continue;
    if (tags.highway === "crossing") {
      // Mapped as a place people cross without any paint: nothing to draw.
      if (tags.crossing === "unmarked" || tags["crossing:markings"] === "no") continue;
      crossings.push({
        id,
        position: [...at],
        signals: tags.crossing === "traffic_signals" || tags["crossing:signals"] === "yes",
      });
    } else if (tags.highway === "traffic_signals") signals.push({ id, position: [...at] });
    else if (tags.amenity === "parking") {
      // Without a stated type it could be underground, so only stated surface parking is drawn.
      if (ring && ring.length > 3 && tags.parking === "surface" && ring.every(inside))
        parking.push({ id, ring: ring.slice(0, -1) });
    } else {
      const kind = shopKind(tags);
      if (kind) shops.push({ id, kind, position: [...at] });
    }
  }
  const spans = answerSchema.parse(JSON.parse(spanParts[i] ?? "")),
    bridges: string[] = [],
    tunnels: string[] = [];
  for (const element of spans.elements) {
    const kind = spanKind(element.tags),
      way = `osm-way-${element.id}`;
    // A way the world does not have cannot be walked in it.
    if (element.type !== "way" || !kind || !roads.has(way)) continue;
    (kind === "bridge" ? bridges : tunnels).push(way);
  }
  const output = streetSchema.parse({
    source: "https://www.openstreetmap.org/copyright",
    osmBase: answer.osm3s.timestamp_osm_base,
    crossings,
    signals,
    parking,
    shops,
    oneway: oneway.sort(),
    bridges: bridges.sort(),
    tunnels: tunnels.sort(),
    spansBase: spans.osm3s.timestamp_osm_base,
  });
  await writeFile(new URL(`${world.id}.json`, OUT), `${JSON.stringify(output)}\n`);
  console.log(
    world.name,
    `횡단보도 ${crossings.length} 신호 ${signals.length} 주차장 ${parking.length} 가게 ${shops.length} 일방 ${oneway.length} 육교 ${bridges.length} 지하보도 ${tunnels.length}`,
  );
}
