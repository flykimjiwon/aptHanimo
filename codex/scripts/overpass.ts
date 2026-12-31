// Shared by the scripts that read OpenStreetMap through the public Overpass servers.
import { mkdir, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { SpatialWorld } from "../src/spatial/types";
import { METRES_PER_LATITUDE_DEGREE } from "../src/worldgen/open-world";

const RAW = new URL("../research/spatial/raw/open/", import.meta.url);
const OVERPASS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];
const pointSchema = z.object({ lat: z.number(), lon: z.number() });
export const answerSchema = z.object({
  osm3s: z.object({ timestamp_osm_base: z.string() }),
  elements: z.array(
    z.object({
      type: z.enum(["node", "way", "relation"]),
      id: z.number(),
      lat: z.number().optional(),
      lon: z.number().optional(),
      center: pointSchema.optional(),
      geometry: z.array(pointSchema).optional(),
      // Of a relation: its ways, each with its part of the outline.
      members: z
        .array(
          z.object({
            type: z.string(),
            role: z.string().default(""),
            geometry: z.array(pointSchema.nullable()).optional(),
          }),
        )
        .optional(),
      tags: z.record(z.string(), z.string()).default({}),
    }),
  ),
});
export type Answer = z.infer<typeof answerSchema>;

export const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const eastScale = (world: SpatialWorld): number =>
  METRES_PER_LATITUDE_DEGREE * Math.cos((world.origin.latitude * Math.PI) / 180);
export function box(world: SpatialWorld, pad: number): string {
  const { latitude, longitude } = world.origin,
    east = eastScale(world),
    { minX, maxX, minZ, maxZ } = world.bounds;
  return [
    latitude - (maxZ + pad) / METRES_PER_LATITUDE_DEGREE,
    longitude + (minX - pad) / east,
    latitude - (minZ - pad) / METRES_PER_LATITUDE_DEGREE,
    longitude + (maxX + pad) / east,
  ]
    .map((value) => value.toFixed(6))
    .join(",");
}
export function toMetres(world: SpatialWorld, lat: number, lon: number): [number, number] {
  return [
    Number(((lon - world.origin.longitude) * eastScale(world)).toFixed(2)),
    Number((-(lat - world.origin.latitude) * METRES_PER_LATITUDE_DEGREE).toFixed(2)),
  ];
}
async function ask(label: string, query: string, patience: number): Promise<string> {
  const failures: string[] = [];
  for (let round = 0; round < 12; round++) {
    for (const endpoint of OVERPASS) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          body: new URLSearchParams({ data: query }),
          // A generic name: requests to outside services carry nothing about this project.
          headers: { "User-Agent": "osm-open-data-import/1.0" },
          signal: AbortSignal.timeout(patience),
        });
        // Strict decoding of the whole body; some answers arrived with a letter cut in half.
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer()),
          whole = !text.includes("\uFFFD");
        if (response.ok && text.startsWith("{") && whole)
          return JSON.stringify(answerSchema.parse(JSON.parse(text)));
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
  throw new Error(`${label}: ${failures.join(" | ")}`);
}
// Answers a question from an answer that is already kept, for the worlds where no answer to the
// question itself is kept yet. `keep` picks the elements the question asks for and `tags` the
// tags it needs; nothing else is copied. No server is asked for those worlds.
export async function derive(
  worlds: readonly SpatialWorld[],
  name: string,
  from: string,
  keep: (tags: Readonly<Record<string, string>>, type: string) => boolean,
  tags: readonly string[],
): Promise<string[]> {
  const done: string[] = [];
  for (const world of worlds) {
    const target = new URL(`${world.id}-${name}.json`, RAW),
      source = Bun.file(new URL(`${world.id}-${from}.json`, RAW));
    if ((await Bun.file(target).exists()) || !(await source.exists())) continue;
    // A name cut in half somewhere in the kept answer does not matter: only plain tags are read.
    const answer = answerSchema.parse(
      JSON.parse(new TextDecoder("utf-8").decode(await source.arrayBuffer())),
    );
    await writeFile(
      target,
      JSON.stringify({
        osm3s: answer.osm3s,
        elements: answer.elements
          .filter((element) => keep(element.tags, element.type))
          .map(({ type, id, tags: all }) => ({
            type,
            id,
            tags: Object.fromEntries(tags.flatMap((tag) => (all[tag] ? [[tag, all[tag]]] : []))),
          })),
      }),
    );
    done.push(world.id);
  }
  return done;
}
// One small request per world, one at a time: the public servers refuse the combined query.
// Each answer is cached (git-ignored), so an interrupted run continues where it stopped.
export async function collect(
  worlds: readonly SpatialWorld[],
  name: string,
  query: (world: SpatialWorld) => string,
  reuse: boolean,
  // How long one server may take over one answer, in milliseconds.
  patience = 30_000,
): Promise<string[]> {
  await mkdir(RAW, { recursive: true });
  const parts: string[] = [];
  for (const world of worlds) {
    const cache = new URL(`${world.id}-${name}.json`, RAW),
      file = Bun.file(cache);
    const known = reuse && (await file.exists()) ? await file.text() : "";
    if (known && !known.includes("\uFFFD")) parts.push(known);
    else {
      const text = await ask(world.name, query(world), patience);
      await writeFile(cache, text);
      parts.push(text);
      await pause(700);
    }
  }
  return parts;
}
