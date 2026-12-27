import { expect, test } from "bun:test";
import { IslandNavigation } from "../island/site";
import { parseSpatial } from "../spatial/load";
import { streetSchema } from "../street/data";
import { RoadMap } from "../street/roads";
import { Streets } from "../street/streetscape";
import { siteFor } from "../village/sites";
import { destinations, streetStarts } from "./destinations";
import { manifestSchema } from "./models";
import { PARTIES, PASSERS, partySpeed, walkMinutes } from "./parties";
import { StreetGraph } from "./streets";
import { resample, rounded, Trail } from "./trail";
import { NO_TRANSIT, transitSchema } from "./transit";

const transit = transitSchema.parse(await Bun.file("public/worlds/transit.json").json());
const people = manifestSchema.parse(await Bun.file("public/models/people/people.json").json());
const EMPTY = {
  ...streetSchema.parse(await Bun.file("public/street/xi.json").json()),
  crossings: [],
  signals: [],
  shops: [],
  parking: [],
};
async function visit(id: string, wheels = false) {
  const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
    street = streetSchema.parse(await Bun.file(`public/street/${id}.json`).json()),
    { crossings, roads } = new Streets(world, street),
    site = siteFor(world),
    graph = new StreetGraph(world, crossings, roads),
    navigation = new IslandNavigation(world, site),
    spawn = navigation.nearestPassable(site.spawn, "walk", 80);
  if (!spawn) throw new RangeError("Missing spawn");
  const reach = graph.reach(streetStarts(graph, navigation, spawn), wheels);
  return {
    world,
    graph,
    crossings,
    list: destinations(world, transit.worlds[id] ?? NO_TRANSIT, reach, roads),
  };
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
test("corners are rounded, but the ends and the kerbs of a crossing stay where they are", () => {
  const line = resample(
      [
        [0, 0],
        [0, 30],
        [30, 30],
      ],
      1,
    ),
    round = rounded(line, new Set([45, 50]));
  expect(round[0]).toEqual([0, 0]);
  expect(round.at(-1)).toEqual([30, 30]);
  expect(round[45]).toEqual(line[45] as [number, number]);
  // The corner itself is cut on the inside.
  expect(round[30]?.[0]).toBeGreaterThan(0.5);
  expect(round[30]?.[1]).toBeLessThan(29.5);
});
test("people stop at the kerb of a red light, going and coming back, and nowhere else", () => {
  const trail = new Trail(
    [
      [0, 0],
      [0, 100],
    ],
    [
      { from: 20, to: 34, crossing: "a", signals: true },
      { from: 60, to: 70, crossing: "b", signals: false },
    ],
  );
  const red = () => false,
    green = () => true;
  expect(trail.advance(19, 5, 1.2, red)).toEqual({ progress: 20, waiting: true });
  expect(trail.advance(20, 1, 1.2, red)).toEqual({ progress: 20, waiting: true });
  expect(trail.advance(20, 1, 1.2, green)).toEqual({ progress: 21, waiting: false });
  // Whoever is already on the crossing walks on.
  expect(trail.advance(21, 1, 1.2, red)).toEqual({ progress: 22, waiting: false });
  expect(trail.advance(59, 5, 1.2, red)).toEqual({ progress: 64, waiting: false });
  expect(trail.advance(36, -5, 1.2, red)).toEqual({ progress: 34, waiting: true });
  expect(trail.advance(33, -5, 1.2, red)).toEqual({ progress: 28, waiting: false });
  const asked: number[] = [];
  trail.advance(19, 5, 2, (_, seconds) => asked.push(seconds) > 0);
  expect(asked).toEqual([7]);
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
test("main roads are crossed at mapped crossings, unless there is none on a sensible way", async () => {
  let gates = 0;
  for (const id of ["xi", "cherbo", "a15805115", "a13820201", "a13824006"]) {
    const { graph, crossings, list } = await visit(id);
    for (const { walk } of list) {
      const trail = walk.trail();
      gates += trail.gates.length;
      for (const { from, to, crossing } of trail.gates) {
        // Straight over the stripes, from pavement to pavement.
        const mapped = crossings.find((c) => c.id === crossing),
          [a, b] = [trail.at(from), trail.at(to)];
        if (!mapped) throw new RangeError("Unknown crossing");
        expect(graph.roads.paved([a.x, a.z])).toBe(false);
        expect(graph.roads.paved([b.x, b.z])).toBe(false);
        const { along } = mapped.road;
        for (const p of [a, b])
          expect(
            Math.abs((p.x - mapped.center[0]) * along[0] + (p.z - mapped.center[1]) * along[1]),
          ).toBeLessThan(0.1);
      }
      // The first stretch leads out of the complex over the island's own ground.
      const out = walk.line.findIndex((p) => graph.near(p, 0.01).length > 0),
        begin = out > 0 ? new Trail(walk.line.slice(0, out + 1)).length + 8 : 0;
      for (let at = begin; at < trail.length; at++) {
        const p = trail.at(at);
        if (graph.roads.widthAt([p.x, p.z], "", 0.3) < 8) continue;
        const allowed =
          trail.gates.some(({ from, to }) => at >= from - 1 && at <= to + 1) ||
          trail.openings.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 14);
        expect(`${id} ${p.x.toFixed()},${p.z.toFixed()} ${allowed}`).toBe(
          `${id} ${p.x.toFixed()},${p.z.toFixed()} true`,
        );
      }
    }
  }
  expect(gates).toBeGreaterThan(20);
});
test("a walk goes round by the crossing, and straight over where the map has none", async () => {
  const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
    road = {
      ...(xi.paths[0] as (typeof xi.paths)[number]),
      id: "way/1-0",
      kind: "road" as const,
      width: 12,
      points: [
        [-120, 0],
        [120, 0],
      ] as const,
    },
    world = { ...xi, buildings: [], paths: [road] },
    walk = (crossings: { id: string; position: [number, number]; signals: boolean }[]) => {
      const streets = new Streets(world, streetSchema.parse({ ...EMPTY, crossings })),
        graph = new StreetGraph(world, streets.crossings, streets.roads),
        start = graph.near([-40, -8], 5)[0]?.[0] ?? 0;
      return graph
        .reach([{ node: start, points: [], metres: 0 }], false)
        .to([-40, 8])
        ?.trail();
    };
  const without = walk([]),
    around = walk([{ id: "node/1", position: [30, 1], signals: true }]);
  expect(without?.length).toBeLessThan(20);
  expect(without?.gates).toHaveLength(0);
  expect(without?.openings).toHaveLength(1);
  expect(around?.length).toBeGreaterThan(140);
  expect(around?.gates).toHaveLength(1);
  expect(around?.gates[0]).toMatchObject({ crossing: "node/1", signals: true });
  expect(around?.openings).toHaveLength(0);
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
