// Builds walkable complex worlds from open data only.
//   bun scripts/build-world.ts --apt A13384202,A13805002   one or more Seoul OA-15818 codes
//   bun scripts/build-world.ts --apt A13384202 --dry-run   report quality, write nothing
//   bun scripts/build-world.ts --apt A13384202 --reuse     rebuild from cached raw responses
//   bun scripts/build-world.ts --index                     only rewrite public/worlds/index.json
//   bun scripts/build-world.ts --reference-places          refresh nearest places of xi/haiver/cherbo
// Raw responses are cached under research/spatial/raw/open/ (git-ignored); their hashes and
// the quality report are recorded in research/spatial/open-worlds.json.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { IslandNavigation } from "../src/island/site";
import { parseSpatial } from "../src/spatial/load";
import type { SpatialWorld } from "../src/spatial/types";
import { siteFor } from "../src/village/sites";
import {
  buildOpenWorld,
  type CatalogRow,
  chooseBoundary,
  type LonLat,
  METRES_PER_LATITUDE_DEGREE,
  NEAR_METRES,
  type NearPlaces,
  nearPlaces,
  type OsmElement,
  osmUrl,
  qualityProblems,
  siteFrame,
  type WorldQuality,
} from "../src/worldgen/open-world";
import { decodeRgbPng, elevationGrid, type TerrainTile, tileUrl } from "../src/worldgen/terrarium";
import { type WorldEntry, worldEntrySchema, worldIdSchema, worldIndexSchema } from "../src/worlds";

const ROOT = new URL("../", import.meta.url),
  RAW = new URL("research/spatial/raw/open/", ROOT),
  WORLDS = new URL("public/worlds/", ROOT),
  LEDGER = new URL("research/spatial/open-worlds.json", ROOT);
// A generic name: requests to outside services carry nothing about this project.
const AGENT = "osm-open-data-import/1.0";
// Public Overpass instances serving the same OSM data; tried in order.
const OVERPASS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const GRID = 65;
// The three original worlds. Their facts are read from the same Seoul record as every
// other world; only the short id and the display name are fixed here.
const REFERENCE: readonly { id: string; name: string; catalogId: string }[] = [
  { id: "xi", name: "왕십리자이", catalogId: "A10026900" },
  { id: "haiver", name: "래미안신당하이베르", catalogId: "A10078901" },
  { id: "cherbo", name: "라체르보푸르지오써밋", catalogId: "A10020503" },
];

const point = z.object({ lon: z.number(), lat: z.number() });
const overpassSchema = z.object({
  osm3s: z.object({ timestamp_osm_base: z.string() }).optional(),
  elements: z.array(
    z.object({
      type: z.enum(["node", "way", "relation"]),
      id: z.number().int(),
      lon: z.number().optional(),
      lat: z.number().optional(),
      geometry: z.array(point).optional(),
      members: z
        .array(z.object({ role: z.string(), geometry: z.array(point).optional() }))
        .optional(),
      tags: z.record(z.string(), z.string()).optional(),
    }),
  ),
});
// The public record has rows with missing fields; only complete rows can become a world.
const catalogRow = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  district: z.string().min(1),
  dong: z
    .string()
    .nullable()
    .transform((value) => value ?? ""),
  address: z.string().min(1),
  households: z
    .number()
    .nullable()
    .transform((value) => value ?? 0),
  buildings: z
    .number()
    .nullable()
    .transform((value) => value ?? 0),
  approved: z
    .string()
    .nullable()
    .transform((value) => value ?? ""),
  longitude: z.coerce.number().min(124).max(132),
  latitude: z.coerce.number().min(33).max(39),
  url: z.string().url(),
});
const catalogSchema = z.object({ rows: z.array(z.unknown()) });
const rawRecord = z.object({
  file: z.string(),
  url: z.string(),
  sha256: z.string(),
  bytes: z.number(),
});
const nearSchema = worldEntrySchema.shape.near;
const ledgerSchema = z.object({
  generator: z.string(),
  worlds: z.record(
    z.string(),
    z.object({
      catalogId: z.string(),
      name: z.string(),
      built: z.iso.date(),
      boundary: z.string().url(),
      osmBase: z.string(),
      quality: z.unknown(),
      raw: z.array(rawRecord),
    }),
  ),
  // Nearest named places for the three original worlds, measured like the generated ones.
  referencePlaces: z
    .record(
      z.string(),
      z.object({ osmBase: z.string(), near: nearSchema, raw: z.array(rawRecord) }),
    )
    .default({}),
});
type Ledger = z.infer<typeof ledgerSchema>;
type RawRecord = z.infer<typeof rawRecord>;

const args = process.argv.slice(2),
  flag = (name: string): boolean => args.includes(`--${name}`),
  option = (name: string): string | undefined => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
  };
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
const sha256 = (value: Uint8Array | string): string =>
  createHash("sha256").update(value).digest("hex");
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function cached(
  file: string,
  url: string,
  records: RawRecord[],
  fetcher: () => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const target = new URL(file, RAW);
  let bytes: Uint8Array;
  if (flag("reuse") || file.startsWith("terrarium-")) {
    const existing = Bun.file(target);
    const kept = (await existing.exists()) ? new Uint8Array(await existing.arrayBuffer()) : null;
    bytes = kept && (!file.endsWith(".json") || kept[0] === 0x7b) ? kept : await fetcher();
  } else bytes = await fetcher();
  await writeFile(target, bytes);
  records.push({ file: `raw/open/${file}`, url, sha256: sha256(bytes), bytes: bytes.length });
  return bytes;
}
async function overpass(query: string): Promise<Uint8Array> {
  let last: unknown;
  for (let round = 0; round < 2; round++)
    for (const endpoint of OVERPASS) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          body: new URLSearchParams({ data: query }),
          headers: { "User-Agent": AGENT },
          signal: AbortSignal.timeout(90_000),
        });
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Overpass can answer 200 with an HTML error page while its database is restarting.
        if (response.ok && bytes[0] === 0x7b) {
          // Some mirrors lag by months; a world must not be built from a stale copy.
          const stamp = Date.parse(overpassOf(bytes).osm3s?.timestamp_osm_base ?? "");
          if (Date.now() - stamp < 7 * 86_400_000) return bytes;
          last = new Error(`Overpass mirror is stale (${new URL(endpoint).host})`);
        } else last = new Error(`Overpass ${response.status}${response.ok ? " (error page)" : ""}`);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        last = error;
      }
      await pause(2_000);
    }
  throw new Error(`All Overpass endpoints failed: ${last instanceof Error ? last.message : last}`);
}
const overpassOf = (bytes: Uint8Array): z.infer<typeof overpassSchema> =>
  overpassSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
const elementsOf = (bytes: Uint8Array): OsmElement[] => overpassOf(bytes).elements;

type Outcome =
  | {
      readonly status: "built" | "dry-run";
      readonly entry: WorldEntry;
      readonly quality: WorldQuality;
    }
  | { readonly status: "skipped"; readonly name: string; readonly reasons: readonly string[] };

async function build(row: CatalogRow, ledger: Ledger): Promise<Outcome> {
  const id = row.id.toLowerCase();
  // Checked before anything is fetched or written: a world the app cannot load is not built.
  if (!worldIdSchema.safeParse(id).success || REFERENCE.some((r) => r.catalogId === row.id))
    return {
      status: "skipped",
      name: row.name,
      reasons: ["월드 ID로 쓸 수 없는 단지 코드이거나 이미 있는 기준 단지"],
    };
  const records: RawRecord[] = [],
    at = `${row.latitude},${row.longitude}`;
  const boundaryQuery = `[out:json][timeout:60];(way["landuse"="residential"](around:300,${at});relation["landuse"="residential"](around:300,${at}););out geom tags;`;
  const boundary = chooseBoundary(
    elementsOf(
      await cached(
        `${id}-boundary.json`,
        "Overpass API: landuse=residential around the catalog coordinate",
        records,
        () => overpass(boundaryQuery),
      ),
    ),
    [row.longitude, row.latitude],
    row.name,
  );
  if (!boundary)
    return {
      status: "skipped",
      name: row.name,
      reasons: ["OSM에 이 단지의 경계(landuse=residential)가 없음"],
    };
  const { origin, radius } = siteFrame(boundary.ring),
    latitudeSpan = radius / METRES_PER_LATITUDE_DEGREE,
    longitudeSpan = radius / (METRES_PER_LATITUDE_DEGREE * Math.cos((origin[1] * Math.PI) / 180)),
    box = `${origin[1] - latitudeSpan},${origin[0] - longitudeSpan},${origin[1] + latitudeSpan},${origin[0] + longitudeSpan}`;
  const reach = `around:${NEAR_METRES},${origin[1]},${origin[0]}`;
  const areaQuery = `[out:json][timeout:120];(way["building"](${box});way["highway"](${box});nwr["amenity"="school"]["name"](${reach});nwr["shop"~"^(supermarket|mall)$"]["name"](${reach});nwr["leisure"~"^(park|garden|playground)$"]["name"](${reach});nwr["railway"="station"]["name"](${reach});nwr["public_transport"="station"]["name"](${reach}););out geom tags;`;
  if (!flag("reuse")) await pause(2_000);
  const area = overpassOf(
      await cached(
        `${id}-area.json`,
        "Overpass API: buildings, highways and named places in the world square",
        records,
        () => overpass(areaQuery),
      ),
    ),
    elements: OsmElement[] = area.elements,
    osmBase = area.osm3s?.timestamp_osm_base ?? "unknown";
  const grid = await elevationGrid(
    origin,
    radius,
    GRID,
    async (tileX, tileY): Promise<TerrainTile> => {
      const file = `terrarium-z14-${tileX}-${tileY}.png`,
        note = new URL(`${file}.source.txt`, RAW);
      const bytes = await cached(file, tileUrl(tileX, tileY), records, async () => {
        const response = await fetch(tileUrl(tileX, tileY), {
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error(`Terrain tile ${response.status}`);
        // Record what the tile itself declares. A missing header stays "unknown" — it is not
        // rewritten to a single assumed source.
        await writeFile(note, response.headers.get("x-amz-meta-x-imagery-sources") ?? "unknown");
        return new Uint8Array(await response.arrayBuffer());
      });
      const provenance = (await Bun.file(note).exists())
        ? (await readFile(note, "utf8")).trim()
        : "unknown";
      return { ...decodeRgbPng(bytes), provenance };
    },
  );
  const spacing = ((radius * 2) / (GRID - 1)).toFixed(1);
  const draft = buildOpenWorld({
    id,
    row,
    boundary,
    elements,
    radius,
    origin,
    checked: today,
    osmBase,
    elevation: {
      columns: GRID,
      rows: GRID,
      values: grid.values,
      source: `Mapzen/Tilezen Terrarium · AWS 공개 지형 타일 · 타일이 밝힌 원자료: ${grid.provenance.join(" / ")}`,
      resolution: `${GRID}×${GRID} 렌더 격자(약 ${spacing}m 간격), Terrarium z14 타일을 쌍선형 재표본화한 절대 표고(m)`,
      status:
        "공개 저해상도 DEM입니다. 격자 간격은 표시용 재표본이며 측량 정밀도를 뜻하지 않습니다. 출입구·경사로·계단·접근성 판단에는 사용할 수 없습니다.",
    },
  });
  const reasons = qualityProblems(draft.quality);
  let world: SpatialWorld | null = null;
  if (draft.quality.coreBuildings > 0) {
    const parsed = parseSpatial(draft.world),
      site = siteFor(parsed),
      spawn = new IslandNavigation(parsed, site).nearestPassable(site.center, "walk", 120);
    if (spawn)
      world = { ...parsed, spawn: [Number(spawn[0].toFixed(2)), Number(spawn[1].toFixed(2))] };
    else reasons.push("단지 안에 걸을 수 있는 빈 공간을 찾지 못함");
  }
  if (!world || (reasons.length > 0 && !flag("force")))
    return { status: "skipped", name: row.name, reasons };
  const entry: WorldEntry = {
    id,
    name: row.name,
    district: row.district,
    address: row.address.replace(/^서울특별시\s*/, ""),
    households: row.households,
    buildings: row.buildings,
    approved: row.approved,
    basis: "open",
    coreBuildings: draft.quality.coreBuildings,
    catalogId: row.id,
    checked: today,
    near: pickNear(draft.near),
  };
  if (flag("dry-run")) return { status: "dry-run", entry, quality: draft.quality };
  await writeFile(new URL(`${id}.json`, WORLDS), `${JSON.stringify(world)}\n`);
  ledger.worlds[id] = {
    catalogId: row.id,
    name: row.name,
    built: today,
    boundary: osmUrl(boundary.element),
    osmBase,
    quality: draft.quality,
    raw: records.sort((a, b) => a.file.localeCompare(b.file)),
  };
  return { status: "built", entry, quality: draft.quality };
}

const pickNear = (near: NearPlaces): WorldEntry["near"] => ({
  station: near.station,
  school: near.school,
  park: near.park,
  mart: near.mart,
});
// Fetches the named places around an original world so its "near" columns are measured
// the same way as a generated world's. Run with --reference-places; cached like the rest.
async function referencePlaces(id: string, ledger: Ledger): Promise<void> {
  const world = parseSpatial(await Bun.file(new URL(`${id}.json`, WORLDS)).json()),
    origin: LonLat = [world.origin.longitude, world.origin.latitude],
    reach = `around:${NEAR_METRES},${origin[1]},${origin[0]}`,
    records: RawRecord[] = [];
  const query = `[out:json][timeout:60];(nwr["amenity"="school"]["name"](${reach});nwr["shop"~"^(supermarket|mall)$"]["name"](${reach});nwr["leisure"~"^(park|garden|playground)$"]["name"](${reach});nwr["railway"="station"]["name"](${reach});nwr["station"="subway"]["name"](${reach}););out geom tags;`;
  const answer = overpassOf(
    await cached(
      `${id}-places.json`,
      "Overpass API: named places around the world origin",
      records,
      () => overpass(query),
    ),
  );
  ledger.referencePlaces[id] = {
    osmBase: answer.osm3s?.timestamp_osm_base ?? "unknown",
    near: pickNear(nearPlaces(answer.elements, origin)),
    raw: records,
  };
}
async function writeIndex(
  fresh: readonly WorldEntry[],
  catalog: readonly CatalogRow[],
  ledger: Ledger,
): Promise<number> {
  const file = Bun.file(new URL("index.json", WORLDS));
  const previous = (await file.exists()) ? worldIndexSchema.parse(await file.json()).worlds : [];
  const entries = new Map<string, WorldEntry>();
  for (const reference of REFERENCE) {
    const world = parseSpatial(await Bun.file(new URL(`${reference.id}.json`, WORLDS)).json()),
      row = catalog.find((candidate) => candidate.id === reference.catalogId);
    if (!row) throw new RangeError(`Missing catalog row: ${reference.catalogId}`);
    entries.set(reference.id, {
      id: reference.id,
      name: reference.name,
      district: row.district,
      address: row.address.replace(/^서울특별시\s*/, ""),
      households: row.households,
      buildings: row.buildings,
      approved: row.approved,
      basis: "reference",
      coreBuildings: world.buildings.filter((b) => b.kind === "core").length,
      catalogId: row.id,
      checked: world.sources[0]?.checked ?? today,
      near: ledger.referencePlaces[reference.id]?.near ?? {},
    });
  }
  for (const entry of [...previous, ...fresh])
    if (entry.basis === "open" && (await Bun.file(new URL(`${entry.id}.json`, WORLDS)).exists()))
      entries.set(entry.id, entry);
  // Reference worlds keep their original order; generated worlds follow by district and name.
  const rank = (entry: WorldEntry): string => {
    const reference = REFERENCE.findIndex((candidate) => candidate.id === entry.id);
    return reference >= 0 ? `0${reference}` : `1${entry.district}${entry.name}`;
  };
  const worlds = [...entries.values()].sort((a, b) => rank(a).localeCompare(rank(b), "ko"));
  await writeFile(
    new URL("index.json", WORLDS),
    `${JSON.stringify(worldIndexSchema.parse({ updated: today, worlds }), null, 2)}\n`,
  );
  return worlds.length;
}

await mkdir(RAW, { recursive: true });
const ledgerFile = Bun.file(LEDGER);
const ledger: Ledger = ledgerSchema.parse(
  (await ledgerFile.exists())
    ? await ledgerFile.json()
    : { generator: "scripts/build-world.ts", worlds: {} },
);
const catalog: CatalogRow[] = catalogSchema
  .parse(await Bun.file(new URL("public/data/seoul-complexes.json", ROOT)).json())
  .rows.flatMap((row) => {
    const parsed = catalogRow.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
const built: WorldEntry[] = [];
if (flag("reference-places"))
  for (const reference of REFERENCE) {
    await referencePlaces(reference.id, ledger);
    console.info(
      `✓ ${reference.name}: 가까운 장소 ${JSON.stringify(ledger.referencePlaces[reference.id]?.near)}`,
    );
    if (!flag("reuse")) await pause(2_000);
  }
else if (!flag("index")) {
  const codes = (option("apt") ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);
  if (codes.length === 0)
    throw new RangeError("Pass --apt <OA-15818 code>[,<code>…], --reference-places or --index");
  for (const [index, code] of codes.entries()) {
    const row = catalog.find((candidate) => candidate.id === code);
    if (!row) {
      console.info(`✗ ${code}: 서울시 공동주택 목록에 없는 코드`);
      continue;
    }
    if (index > 0 && !flag("reuse")) await pause(3_000);
    let outcome: Outcome;
    try {
      outcome = await build(row, ledger);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      // One unreachable source must not stop the rest of the batch.
      outcome = {
        status: "skipped",
        name: row.name,
        reasons: [`원자료를 받지 못함: ${error.message}`],
      };
    }
    if (outcome.status === "skipped")
      console.info(`✗ ${code} ${outcome.name}: ${outcome.reasons.join(" · ")}`);
    else {
      const q = outcome.quality;
      console.info(
        `${outcome.status === "built" ? "✓" : "·"} ${code} ${outcome.entry.name}: 주거동 ${q.coreBuildings}(공식 ${q.officialBuildings}) · 동 번호 ${q.named} · 높이 자료 ${q.heightTagged} · 경계 "${q.boundaryName}" ${q.siteArea.toLocaleString()}㎡`,
      );
      if (outcome.status === "built") built.push(outcome.entry);
    }
  }
}
if (!flag("dry-run")) {
  await writeFile(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`);
  console.info(`index.json: ${await writeIndex(built, catalog, ledger)} worlds`);
}
