import { expect, test } from "bun:test";
import { z } from "zod";
import { insideRing, ringClearance } from "./island/site";
import { CommunityApi } from "./server/community-api";
import { CommunityStore } from "./server/community-store";
import { parseSpatial } from "./spatial/load";
import type { Preferences } from "./village/options";
import { readPreferences } from "./village/options";
import { siteFor } from "./village/sites";
import { VillageWalker } from "./village/walker";
import { middle } from "./worldgen/open-world";
import { REFERENCE_WORLD_IDS, worldFacts, worldIdSchema, worldIndexSchema } from "./worlds";

const index = worldIndexSchema.parse(await Bun.file("public/worlds/index.json").json());
const worlds = await Promise.all(
  index.worlds.map(async (entry) => ({
    entry,
    world: parseSpatial(await Bun.file(`public/worlds/${entry.id}.json`).json()),
  })),
);
const prefs: Preferences = {
  complex: "xi",
  theme: "garden",
  walkers: "buddy",
  look: "chibi",
  outfit: "a",
  buddy: "round",
  species: "cat",
};

test("the index lists the three reference worlds first and every id once", () => {
  const ids = index.worlds.map((world) => world.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(ids.slice(0, 3))).toEqual(new Set(REFERENCE_WORLD_IDS));
  for (const entry of index.worlds)
    expect(entry.basis).toBe(REFERENCE_WORLD_IDS.includes(entry.id) ? "reference" : "open");
});
test("every listed world loads, matches its entry and can be walked inside its boundary", () => {
  for (const { entry, world } of worlds) {
    expect(world.id).toBe(entry.id);
    expect(world.name).toBe(entry.name);
    const cores = world.buildings.filter((building) => building.kind === "core");
    expect(cores).toHaveLength(entry.coreBuildings);
    const site = siteFor(world);
    // Reference boundaries enclose every corner; an OSM boundary may clip a corner by a few
    // metres, so open worlds are held to the rule the builder uses: the footprint centre.
    for (const core of cores)
      expect(
        entry.basis === "reference"
          ? core.ring.every((p) => insideRing(p, site.ring) || ringClearance(p, site.ring) < 0.1)
          : insideRing(middle(core.ring), site.ring),
      ).toBe(true);
    const actor = new VillageWalker(world, site, prefs);
    actor.start();
    let distance = 0;
    for (let i = 0; i < 600; i++) {
      distance += actor.update(1 / 60, [0, 0], true);
      expect(actor.navigation.passable([actor.position.x, actor.position.z], "walk")).toBe(true);
    }
    expect(distance).toBeGreaterThan(30);
    actor.dispose();
  }
});
test("worlds generated from open data carry their own boundary and name every source", () => {
  const open = worlds.filter(({ entry }) => entry.basis === "open");
  expect(open.length).toBeGreaterThan(0);
  for (const { entry, world } of open) {
    expect(world.site?.source).toMatch(/^https:\/\/www\.openstreetmap\.org\/(way|relation)\/\d+$/);
    const text = JSON.stringify(world);
    expect(text).not.toContain("hogang");
    expect(text).toContain("ODbL");
    expect(text).toContain("OA-15818");
    expect(entry.catalogId.toLowerCase()).toBe(entry.id);
    for (const building of world.buildings)
      expect(building.source).toStartWith("https://www.openstreetmap.org/way/");
  }
});
test("world ids are the three reference ids or a lower-cased catalog code; anything else falls back", () => {
  for (const id of ["xi", "haiver", "cherbo", "a10027920"])
    expect(worldIdSchema.safeParse(id).success).toBe(true);
  for (const id of ["", "A10027920", "../xi", "xi.json", "other", "a1002792", "a100279200"])
    expect(worldIdSchema.safeParse(id).success).toBe(false);
  expect(readPreferences(new URL("http://localhost/?complex=a10027920")).complex).toBe("a10027920");
  expect(readPreferences(new URL("http://localhost/?complex=..%2Fsecret")).complex).toBe("xi");
});
test("every entry states exactly what the Seoul record states for its complex code", async () => {
  const catalog = z
    .object({
      rows: z.array(
        z.object({
          id: z.string(),
          district: z.string().nullable(),
          address: z.string().nullable(),
          households: z.number().nullable(),
          buildings: z.number().nullable(),
          approved: z.string().nullable(),
        }),
      ),
    })
    .parse(await Bun.file("public/data/seoul-complexes.json").json()).rows;
  for (const entry of index.worlds) {
    const row = catalog.find((candidate) => candidate.id === entry.catalogId);
    if (!row) throw new RangeError(`Missing catalog row: ${entry.catalogId}`);
    expect({
      district: entry.district,
      address: `서울특별시 ${entry.address}`,
      households: entry.households,
      buildings: entry.buildings,
      approved: entry.approved,
    }).toEqual({
      district: row.district ?? "",
      address: row.address ?? "",
      households: row.households ?? 0,
      buildings: row.buildings ?? 0,
      approved: row.approved ?? "",
    });
  }
});
test("the facts line leaves out what the record does not state", () => {
  const entry = index.worlds.find((world) => world.id === "haiver");
  if (!entry) throw new RangeError("Missing fixture");
  expect(worldFacts(entry)).toBe("중구 · 784세대 · 15개 동 · 2011년 사용승인");
  expect(worldFacts({ ...entry, households: 0, buildings: 0, approved: "" })).toBe("중구");
});
test("the community API only accepts posts for published worlds", async () => {
  const open = index.worlds.find((entry) => entry.basis === "open");
  if (!open) throw new RangeError("Missing fixture");
  const feed = (api: CommunityApi, complex: string) =>
    api.handle(new Request(`http://localhost/api/community/posts?complex=${complex}`), "a");
  const closed = new CommunityApi(new CommunityStore(":memory:"));
  expect((await feed(closed, "xi")).status).toBe(200);
  expect((await feed(closed, open.id)).status).toBe(400);
  const published = new CommunityApi(
    new CommunityStore(":memory:"),
    null,
    new Set(index.worlds.map((entry) => entry.id)),
  );
  expect((await feed(published, open.id)).status).toBe(200);
  expect((await feed(published, "a99999999")).status).toBe(400);
});
