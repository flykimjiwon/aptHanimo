// Collects real bus stops and subway entrances around every published world.
//   bun scripts/build-transit.ts           ask Overpass once per world
//   bun scripts/build-transit.ts --reuse   only ask for worlds without a cached answer
// Raw answers are cached under research/spatial/raw/open/ (git-ignored). The result keeps
// OSM ids so each stop can be checked; a world without data gets empty lists, never guesses.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { z } from "zod";
import { transitSchema, type TransitPlace } from "../src/people/transit";
import { parseSpatial } from "../src/spatial/load";
import { METRES_PER_LATITUDE_DEGREE } from "../src/worldgen/open-world";
import { worldIndexSchema } from "../src/worlds";

const ROOT = new URL("../", import.meta.url),
  WORLDS = new URL("public/worlds/", ROOT),
  RAW = new URL("research/spatial/raw/open/", ROOT);
const OVERPASS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];
const answerSchema = z.object({
  osm3s: z.object({ timestamp_osm_base: z.string() }),
  elements: z.array(
    z.object({
      type: z.enum(["node", "way", "relation"]),
      id: z.number(),
      lat: z.number().optional(),
      lon: z.number().optional(),
      center: z.object({ lat: z.number(), lon: z.number() }).optional(),
      tags: z.record(z.string(), z.string()).default({}),
    }),
  ),
});
const worlds = await Promise.all(
  worldIndexSchema
    .parse(await Bun.file(new URL("index.json", WORLDS)).json())
    .worlds.map(async (entry) =>
      parseSpatial(await Bun.file(new URL(`${entry.id}.json`, WORLDS)).json()),
    ),
);
const box = (world: (typeof worlds)[number], pad: number): string => {
  const { latitude, longitude } = world.origin,
    east = METRES_PER_LATITUDE_DEGREE * Math.cos((latitude * Math.PI) / 180),
    { minX, maxX, minZ, maxZ } = world.bounds;
  return [
    latitude - (maxZ + pad) / METRES_PER_LATITUDE_DEGREE,
    longitude + (minX - pad) / east,
    latitude - (minZ - pad) / METRES_PER_LATITUDE_DEGREE,
    longitude + (maxX + pad) / east,
  ]
    .map((value) => value.toFixed(6))
    .join(",");
};
type Answer = z.infer<typeof answerSchema>;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
async function ask(world: (typeof worlds)[number]): Promise<Answer> {
  const query = `[out:json][timeout:25];(node["highway"="bus_stop"](${box(world, 0)});node["railway"="subway_entrance"](${box(world, 0)});nwr["railway"="station"]["name"](${box(world, 400)}););out body center;`;
  const failures: string[] = [];
  for (let round = 0; round < 12; round++) {
    for (const endpoint of OVERPASS) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          body: new URLSearchParams({ data: query }),
          // A generic name: requests to outside services carry nothing about this project.
          headers: { "User-Agent": "osm-transit-import/1.0" },
          signal: AbortSignal.timeout(30_000),
        });
        // Strict decoding of the whole body; some answers arrived with a letter cut in half.
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer()),
          whole = !text.includes("\uFFFD");
        if (response.ok && text.startsWith("{") && whole)
          return answerSchema.parse(JSON.parse(text));
        failures.push(`${new URL(endpoint).host} ${whole ? response.status : "broken text"}`);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        failures.push(`${new URL(endpoint).host} ${error.message}`);
      }
      await pause(2_000);
    }
    // 504 means "server busy": wait longer each round instead of hammering it.
    await pause(Math.min(60_000, 8_000 * (round + 1)));
  }
  throw new Error(`${world.name}: ${failures.join(" | ")}`);
}
// One small request per world, one at a time: the public servers refuse the combined query.
// Each answer is cached, so an interrupted run continues where it stopped.
await mkdir(RAW, { recursive: true });
const parts: string[] = [];
for (const world of worlds) {
  const cache = new URL(`${world.id}-transit.json`, RAW),
    file = Bun.file(cache);
  const known = process.argv.includes("--reuse") && (await file.exists()) ? await file.text() : "";
  if (known && !known.includes("\uFFFD")) parts.push(known);
  else {
    const text = JSON.stringify(await ask(world));
    await writeFile(cache, text);
    parts.push(text);
    await pause(700);
  }
}
const answers = parts.map((part) => answerSchema.parse(JSON.parse(part)));
const answer: Answer = {
  // The oldest copy is recorded, so the stated date never overstates freshness.
  osm3s: {
    timestamp_osm_base: answers.map((part) => part.osm3s.timestamp_osm_base).sort()[0] ?? "unknown",
  },
  elements: [
    ...new Map(
      answers.flatMap((part) => part.elements.map((e) => [`${e.type}/${e.id}`, e] as const)),
    ).values(),
  ],
};
const output = transitSchema.parse({
  source: "https://www.openstreetmap.org/copyright",
  osmBase: answer.osm3s.timestamp_osm_base,
  rawSha256: createHash("sha256").update(parts.join("\n")).digest("hex"),
  worlds: Object.fromEntries(
    worlds.map((world) => {
      const east = METRES_PER_LATITUDE_DEGREE * Math.cos((world.origin.latitude * Math.PI) / 180);
      const placed = answer.elements.flatMap((element) => {
        const lat = element.lat ?? element.center?.lat,
          lon = element.lon ?? element.center?.lon;
        if (lat === undefined || lon === undefined) return [];
        const position: [number, number] = [
          Number(((lon - world.origin.longitude) * east).toFixed(2)),
          Number((-(lat - world.origin.latitude) * METRES_PER_LATITUDE_DEGREE).toFixed(2)),
        ];
        return [{ element, position }];
      });
      const { minX, maxX, minZ, maxZ } = world.bounds;
      const inside = placed.filter(
        ({ position: [x, z] }) => x >= minX && x <= maxX && z >= minZ && z <= maxZ,
      );
      const stations = placed.filter(({ element }) => element.tags.railway === "station");
      const bus: TransitPlace[] = inside
        .filter(({ element }) => element.tags.highway === "bus_stop" && element.tags.name)
        .map(({ element, position }) => ({
          id: `node/${element.id}`,
          name: element.tags["name:ko"] ?? element.tags.name ?? "",
          ref: element.tags.ref ?? "",
          position,
        }));
      const subway: TransitPlace[] = inside
        .filter(({ element }) => element.tags.railway === "subway_entrance")
        .flatMap(({ element, position }) => {
          const near = stations
            .map((station) => ({
              name: station.element.tags["name:ko"] ?? station.element.tags.name ?? "",
              metres: Math.hypot(station.position[0] - position[0], station.position[1] - position[1]),
            }))
            .sort((a, b) => a.metres - b.metres)[0];
          if (!near || near.metres > 400) return [];
          const name = near.name.replace(/역$/, "");
          return [{ id: `node/${element.id}`, name: `${name}역`, ref: element.tags.ref ?? "", position }];
        });
      return [world.id, { bus, subway }];
    }),
  ),
});
await writeFile(new URL("transit.json", WORLDS), `${JSON.stringify(output)}\n`);
for (const world of worlds) {
  const item = output.worlds[world.id];
  console.log(world.name, "버스", item?.bus.length ?? 0, "출입구", item?.subway.length ?? 0);
}
