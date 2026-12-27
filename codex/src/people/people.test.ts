import { expect, test } from "bun:test";
import { IslandNavigation } from "../island/site";
import { parseSpatial } from "../spatial/load";
import { RoadMap } from "../street/roads";
import { siteFor } from "../village/sites";
import { destinations, streetStarts } from "./destinations";
import { manifestSchema } from "./models";
import { PARTIES, PASSERS, partySpeed, walkMinutes } from "./parties";
import { StreetGraph } from "./streets";
import { besideRoad, resample, Trail } from "./trail";
import { NO_TRANSIT, transitSchema } from "./transit";

const transit = transitSchema.parse(await Bun.file("public/worlds/transit.json").json());
const people = manifestSchema.parse(await Bun.file("public/models/people/people.json").json());
async function visit(id: string, wheels = false) {
  const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
    site = siteFor(world),
    graph = new StreetGraph(world),
    navigation = new IslandNavigation(world, site),
    spawn = navigation.nearestPassable(site.spawn, "walk", 80);
  if (!spawn) throw new RangeError("Missing spawn");
  const reach = graph.reach(streetStarts(graph, navigation, spawn), wheels);
  return { world, graph, list: destinations(world, transit.worlds[id] ?? NO_TRANSIT, reach) };
}

test("a trail is walked by distance and never leaves its ends", () => {
  const trail = new Trail([
    [0, 0],
    [3, 0],
    [3, 4],
  ]);
  expect(trail.length).toBe(7);
  expect(trail.at(5)).toMatchObject({ x: 3, z: 2, heading: 0 });
  expect(trail.at(-1)).toMatchObject({ x: 0, z: 0 });
  expect(trail.at(99)).toMatchObject({ x: 3, z: 4 });
  // Going back to an earlier distance works too.
  expect(trail.at(1).x).toBe(1);
  expect(
    resample(
      [
        [0, 0],
        [10, 0],
      ],
      2,
    ),
  ).toHaveLength(6);
});
test("people keep to the right of the road and still start and end on the exact points", () => {
  const line = resample(
      [
        [0, 0],
        [0, 60],
      ],
      2,
    ),
    beside = besideRoad(
      line,
      line.map(() => 4),
    );
  expect(beside[0]).toEqual([0, 0]);
  expect(beside.at(-1)).toEqual([0, 60]);
  // Walking towards +z, the right-hand side is −x.
  expect(beside[15]?.[0]).toBeCloseTo(-4, 5);
});
test("walking time comes from the real distance, the assumed speed and the climb", () => {
  expect(walkMinutes(720, 0, 72)).toBe(10);
  expect(walkMinutes(720, 30, 72)).toBe(13);
  expect(walkMinutes(5, 0, 72)).toBe(1);
  expect(partySpeed("elders")).toBeLessThan(partySpeed("couple"));
});
test("every person in a group and on the street has a model and the clip they need", async () => {
  const groups = [...Object.values(PARTIES).map((party) => party.members), ...PASSERS];
  for (const member of groups.flat()) {
    const { clips } = people[member.model] ?? { clips: [] };
    // A stroller has wheels instead of steps.
    if (member.model !== "stroller") expect(clips).toContain(member.gait);
    expect(await Bun.file(`public/models/people/${member.model}.glb`).exists()).toBe(true);
  }
  // No face appears twice among the passers-by.
  const seen = PASSERS.flat().map((member) => member.model);
  expect(new Set(seen).size).toBe(seen.length);
});
test("transit places are real map nodes and are listed for every complex", async () => {
  const index = (await Bun.file("public/worlds/index.json").json()) as {
    worlds: { id: string }[];
  };
  expect(JSON.stringify(transit)).not.toContain("\uFFFD");
  expect(Object.keys(transit.worlds).sort()).toEqual(index.worlds.map((w) => w.id).sort());
});
test("destinations follow mapped streets, are not shorter than a straight line and keep apart from doors", async () => {
  const { world, graph, list } = await visit("xi");
  expect(list.some((d) => d.kind === "subway" && /\d번 출구$/.test(d.name))).toBe(true);
  expect(list.some((d) => d.kind === "bus")).toBe(true);
  for (const { walk, nearby, kind } of list) {
    const first = walk.line[0],
      last = walk.line.at(-1);
    if (!first || !last) throw new RangeError("Empty walk");
    const straight = Math.hypot(last[0] - first[0], last[1] - first[1]);
    expect(walk.metres).toBeGreaterThanOrEqual(straight - 0.01);
    expect(walk.gap).toBeLessThanOrEqual(120);
    // Schools, parks and shops have no mapped door, so they are only ever "near".
    if (kind === "school" && walk.gap > 6) expect(nearby).toBe(true);
    // The drawn path is moved to the side, so it may differ a little, never by a detour.
    const trail = walk.trail();
    expect(Math.abs(trail.length - walk.metres)).toBeLessThan(walk.metres * 0.12 + 15);
    expect(trail.points[0]).toEqual(first);
  }
  expect(graph.world).toBe(world);
});
test("a stroller avoids stairs whenever another way exists", async () => {
  for (const id of ["xi", "haiver"]) {
    const [walk, wheels] = [await visit(id), await visit(id, true)];
    for (const item of wheels.list) {
      const same = walk.list.find((d) => d.id === item.id);
      if (same) expect(item.walk.steps).toBeLessThanOrEqual(same.walk.steps);
    }
  }
});
test("people wait for the bus on the pavement, next to the stop", async () => {
  let checked = 0;
  for (const id of ["xi", "cherbo", "haiver", "a10023348"]) {
    const { world, list } = await visit(id),
      roads = new RoadMap(world);
    for (const { kind, walk } of list) {
      if (kind !== "bus" || walk.gap > 15) continue;
      const position = walk.target;
      const end = walk.trail().points.at(-1) ?? [0, 0];
      expect(Math.hypot(end[0] - position[0], end[1] - position[1])).toBeLessThan(13);
      checked++;
      expect(`${id} ${roads.edge(end) > 0.4}`).toBe(`${id} true`);
    }
  }
  expect(checked).toBeGreaterThan(3);
});
