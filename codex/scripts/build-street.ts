// Collects what stands along the real streets around every published world: crossings, traffic
// lights, surface car parks, kinds of shops, and which roads are one-way.
//   bun scripts/build-street.ts           ask Overpass once per world
//   bun scripts/build-street.ts --reuse   only ask for worlds without a cached answer
//   bun scripts/build-street.ts --reuse xi cherbo   only these worlds
// Shop names are not kept, only what kind of shop it is. Nothing is guessed: a world where the
// map has no crossings gets none.
import { mkdir, writeFile } from "node:fs/promises";
import { parseSpatial } from "../src/spatial/load";
import type { XY } from "../src/spatial/types";
import { type Street, type StreetShop, shopKind, streetSchema } from "../src/street/data";
import { worldIndexSchema } from "../src/worlds";
import { answerSchema, box, collect, toMetres } from "./overpass";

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
  const output = streetSchema.parse({
    source: "https://www.openstreetmap.org/copyright",
    osmBase: answer.osm3s.timestamp_osm_base,
    crossings,
    signals,
    parking,
    shops,
    oneway: oneway.sort(),
  });
  await writeFile(new URL(`${world.id}.json`, OUT), `${JSON.stringify(output)}\n`);
  console.log(
    world.name,
    `횡단보도 ${crossings.length} 신호 ${signals.length} 주차장 ${parking.length} 가게 ${shops.length} 일방 ${oneway.length}`,
  );
}
