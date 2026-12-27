// Collects real bus stops and subway entrances around every published world.
//   bun scripts/build-transit.ts           ask Overpass once per world
//   bun scripts/build-transit.ts --reuse   only ask for worlds without a cached answer
// Raw answers are cached under research/spatial/raw/open/ (git-ignored). The result keeps
// OSM ids so each stop can be checked; a world without data gets empty lists, never guesses.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { type TransitPlace, transitSchema } from "../src/people/transit";
import { parseSpatial } from "../src/spatial/load";
import { worldIndexSchema } from "../src/worlds";
import { type Answer, answerSchema, box, collect, toMetres } from "./overpass";

const ROOT = new URL("../", import.meta.url),
  WORLDS = new URL("public/worlds/", ROOT);
const worlds = await Promise.all(
  worldIndexSchema
    .parse(await Bun.file(new URL("index.json", WORLDS)).json())
    .worlds.map(async (entry) =>
      parseSpatial(await Bun.file(new URL(`${entry.id}.json`, WORLDS)).json()),
    ),
);
const parts = await collect(
  worlds,
  "transit",
  (world) =>
    `[out:json][timeout:25];(node["highway"="bus_stop"](${box(world, 0)});node["railway"="subway_entrance"](${box(world, 0)});nwr["railway"="station"]["name"](${box(world, 400)}););out body center;`,
  process.argv.includes("--reuse"),
);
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
      const placed = answer.elements.flatMap((element) => {
        const lat = element.lat ?? element.center?.lat,
          lon = element.lon ?? element.center?.lon;
        if (lat === undefined || lon === undefined) return [];
        return [{ element, position: toMetres(world, lat, lon) }];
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
              metres: Math.hypot(
                station.position[0] - position[0],
                station.position[1] - position[1],
              ),
            }))
            .sort((a, b) => a.metres - b.metres)[0];
          if (!near || near.metres > 400) return [];
          const name = near.name.replace(/역$/, "");
          return [
            { id: `node/${element.id}`, name: `${name}역`, ref: element.tags.ref ?? "", position },
          ];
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
