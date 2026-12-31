import { expect, test } from "bun:test";
import { IslandNavigation } from "../island/site";
import { parseSpatial } from "../spatial/load";
import { streetSchema } from "../street/data";
import { RoadMap } from "../street/roads";
import { Streets } from "../street/streetscape";
import { siteFor } from "../village/sites";
import { blink } from "./blink";
import { destinations, streetStarts } from "./destinations";
import { LOOKS } from "./looks";
import { manifestSchema } from "./models";
import {
  dressed,
  PARTIES,
  PASSERS,
  partySpeed,
  passerGroups,
  passers,
  strides,
  walkMinutes,
} from "./parties";
import { StreetGraph } from "./streets";
import { resample, rounded, Trail } from "./trail";
import { NO_TRANSIT, transitSchema } from "./transit";

const transit = transitSchema.parse(await Bun.file("public/worlds/transit.json").json());
const looks = await Promise.all(
  Object.entries(LOOKS).map(async ([look, { root }]) => ({
    look,
    folder: `public${root}`,
    people: manifestSchema.parse(await Bun.file(`public${root}people.json`).json()),
  })),
);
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
  const starts = streetStarts(graph, navigation, spawn);
  return {
    world,
    graph,
    crossings,
    list: destinations(
      world,
      transit.worlds[id] ?? NO_TRANSIT,
      graph.reach(starts, wheels),
      roads,
      graph.reach(starts, wheels, Infinity, "direct"),
    ),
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
test("every person in a group and on the street has a model and the clip they need, in every look", async () => {
  const groups = [...Object.values(PARTIES).map((party) => party.members), ...PASSERS];
  for (const { folder, people } of looks) {
    for (const member of groups.flat()) {
      const { clips } = people[member.model] ?? { clips: [] };
      // A stroller has wheels instead of steps.
      if (member.model !== "stroller") expect(clips).toContain(member.gait);
      expect(await Bun.file(`${folder}${member.model}.glb`).exists()).toBe(true);
    }
    // The stroller says where it stands against whoever pushes it, the dogs where the leash ends.
    expect(people.stroller?.offset).toHaveLength(3);
    expect(people.dog?.collar).toHaveLength(3);
    expect(people.puppy?.collar).toHaveLength(3);
    for (const id of Object.keys(PARTIES))
      expect(await Bun.file(`${folder}party-${id}.webp`).exists()).toBe(true);
  }
  // The looks are interchangeable: the same names with the same clips.
  const [first, ...rest] = looks;
  for (const other of rest)
    expect(
      Object.fromEntries(Object.entries(other.people).map(([name, info]) => [name, info.clips])),
    ).toEqual(
      Object.fromEntries(
        Object.entries(first?.people ?? {}).map(([name, info]) => [name, info.clips]),
      ),
    );
  // No face appears twice among the passers-by.
  const seen = PASSERS.flat().map((member) => member.model);
  expect(new Set(seen).size).toBe(seen.length);
});
test("eyes are open nearly all the time, shut fully in a blink, and no two people blink together", () => {
  const step = 1 / 120,
    run = (seed: number) => Array.from({ length: 120 * 60 }, (_, i) => blink(i * step, seed)),
    one = run(3),
    other = run(4);
  for (const value of one) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
  expect(one.filter((value) => value === 0).length / one.length).toBeGreaterThan(0.88);
  // Between 12 and 30 blinks a minute, each reaching a fully shut eye.
  const starts = one.filter((value, i) => value > 0 && one[i - 1] === 0).length;
  expect(starts).toBeGreaterThanOrEqual(12);
  expect(starts).toBeLessThanOrEqual(30);
  expect(Math.max(...one)).toBe(1);
  // Lids fall faster than they rise.
  const first = one.findIndex((value) => value > 0),
    top = one.indexOf(1, first),
    last = one.indexOf(0, top);
  expect(top - first).toBeLessThan(last - one.lastIndexOf(1, last));
  expect(one.some((value, i) => value > 0.5 !== (other[i] ?? 0) > 0.5)).toBe(true);
  // Time runs backwards for nobody, but a negative clock must not break anything.
  expect(blink(-12.3, 1)).toBeGreaterThanOrEqual(0);
});
test("people hand in hand share a stride unless each brings one made for it", () => {
  const walker = { stride: 1.2, paced: false, holding: false };
  // Made for real bodies: one averaged stride for the pair, the others keep theirs.
  expect(
    strides([
      { stride: 1.5, paced: false, holding: true },
      { stride: 1.1, paced: false, holding: true },
      walker,
    ]),
  ).toEqual([1.3, 1.3, 1.2]);
  // A parent and a small child each take their own steps.
  expect(
    strides([
      { stride: 0.98, paced: true, holding: true },
      { stride: 0.59, paced: true, holding: true },
      walker,
    ]),
  ).toEqual([0.98, 0.59, 1.2]);
  expect(strides([walker])).toEqual([1.2]);
});
test("three-heads-tall people can blink and step with their partners", () => {
  const people = looks.find(({ look }) => look === "chibi")?.people ?? {};
  // Eyes that are drawn smiling shut have no lids to close.
  for (const name of ["grandma", "grandpa", "stroller", "dog", "puppy"])
    expect(people[name]?.blink).toBeUndefined();
  for (const name of ["man", "woman", "mom", "dad", "girl", "boy", "student", "walker", "worker"]) {
    const [x, y, z] = people[name]?.blink ?? [0, 0, 0];
    expect([x, z]).toEqual([0, 0]);
    // The lids come forward (-Y inside the skeleton) by a few centimetres, never further than
    // the head is deep.
    expect(-y).toBeGreaterThan(0.03);
    expect(-y).toBeLessThan(0.12);
  }
  // The couple were given one stride for walking hand in hand; mother and child keep their own.
  expect(people.man?.paces?.hold_r).toBe(people.woman?.paces?.hold_l ?? 0);
  expect(people.mom?.paces?.hold_l).toBe(people.mom?.stride ?? 0);
  expect(people.girl?.paces?.hold_r).toBe(people.girl?.stride ?? 0);
  for (const member of [...PARTIES.couple.members, ...PARTIES.family.members])
    if (member.gait.startsWith("hold"))
      expect(people[member.model]?.paces?.[member.gait]).toBeGreaterThan(0);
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
          trail.openings.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 14) ||
          // A footpath that the map draws over the road: a bridge, a subway or its own stripes.
          graph.world.paths.some(
            (path) =>
              path.kind !== "road" &&
              path.points.some((q, i) => {
                const r = path.points[i + 1] ?? q,
                  length = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1,
                  t = Math.max(
                    0,
                    Math.min(
                      1,
                      ((p.x - q[0]) * (r[0] - q[0]) + (p.z - q[1]) * (r[1] - q[1])) / length ** 2,
                    ),
                  );
                return (
                  Math.hypot(q[0] + (r[0] - q[0]) * t - p.x, q[1] + (r[1] - q[1]) * t - p.z) < 3
                );
              }),
          );
        expect(`${id} ${p.x.toFixed()},${p.z.toFixed()} ${allowed}`).toBe(
          `${id} ${p.x.toFixed()},${p.z.toFixed()} true`,
        );
      }
    }
  }
  expect(gates).toBeGreaterThan(20);
});
test("a street is walked straight over, a main road at a corner or round by its crossing", async () => {
  const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
    way = (id: string, width: number, points: readonly (readonly [number, number])[]) => ({
      ...(xi.paths[0] as (typeof xi.paths)[number]),
      id,
      kind: "road" as const,
      width,
      points,
    }),
    side = way("way/2-0", 6, [
      [0, 0],
      [0, 80],
    ]),
    walk = (
      width: number,
      crossings: { id: string; position: [number, number]; signals: boolean }[],
    ) => {
      const road = way("way/1-0", width, [
          [-120, 0],
          [0, 0],
          [120, 0],
        ]),
        world = { ...xi, buildings: [], paths: [road, side] },
        streets = new Streets(world, streetSchema.parse({ ...EMPTY, crossings })),
        graph = new StreetGraph(world, streets.crossings, streets.roads),
        start = graph.near([-40, -width / 2 - 2], 5)[0]?.[0] ?? 0;
      return graph.reach([{ node: start, points: [], metres: 0 }], false).to([-40, width / 2 + 2]);
    };
  const street = walk(6, []),
    corner = walk(12, []),
    around = walk(12, [{ id: "node/1", position: [-100, 1], signals: true }]);
  expect(street?.metres).toBeLessThan(20);
  expect(street).toMatchObject({ crossings: 0, bare: 0 });
  expect(street?.trail().openings).toHaveLength(1);
  // To the corner of the side street and back, on the other side.
  expect(corner?.metres).toBeGreaterThan(50);
  expect(corner?.metres).toBeLessThan(110);
  expect(corner).toMatchObject({ crossings: 0, bare: 1 });
  expect(around?.metres).toBeGreaterThan(120);
  expect(around).toMatchObject({ crossings: 1, signals: 1, bare: 0 });
  const trail = around?.trail();
  expect(trail?.gates).toHaveLength(1);
  expect(trail?.gates[0]).toMatchObject({ crossing: "node/1", signals: true });
  expect(trail?.openings).toHaveLength(0);
});
test("ways are joined where the map joins them, and a loop is walked the short way round", async () => {
  const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
    way = (
      id: string,
      kind: "road" | "footpath",
      points: readonly (readonly [number, number])[],
    ) => ({
      ...(xi.paths[0] as (typeof xi.paths)[number]),
      id,
      kind,
      width: kind === "road" ? 6 : 2,
      points,
    }),
    graphOf = (paths: ReturnType<typeof way>[]) => {
      const world = { ...xi, buildings: [], paths },
        streets = new Streets(world, streetSchema.parse(EMPTY));
      return new StreetGraph(world, streets.crossings, streets.roads);
    },
    road = way("way/1-0", "road", [
      [-100, 0],
      [0, 0],
      [100, 0],
    ]);
  // A path that runs along a road without touching it may lie behind a wall or on a bridge.
  const apart = graphOf([
      road,
      way("way/2-0", "footpath", [
        [-60, 7],
        [60, 7],
      ]),
    ]),
    joined = graphOf([
      road,
      way("way/2-0", "footpath", [
        [-60, 7],
        [0, 7],
        [0, 0],
      ]),
    ]);
  expect(apart.near([-40, 7], 0.5)).toHaveLength(0);
  expect(joined.near([-40, 7], 0.5).length).toBeGreaterThan(0);
  const ring = graphOf([
      way("way/3-0", "footpath", [
        [0, 0],
        [60, 0],
        [60, 30],
        [0, 30],
        [0, 0],
      ]),
    ]),
    start = ring.near([0, 8], 3)[0]?.[0] ?? -1,
    walk = ring.reach([{ node: start, points: [], metres: 0 }], false).to([12, 0]);
  expect(start).toBeGreaterThanOrEqual(0);
  // Past the point where the loop closes, not all the way round.
  expect(walk?.metres).toBeLessThan(30);
});
test("a crossing that the map also draws as a path is taken as a crossing", async () => {
  const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
    base = xi.paths[0] as (typeof xi.paths)[number],
    road = {
      ...base,
      id: "way/1-0",
      kind: "road" as const,
      width: 12,
      points: [
        [-120, 0],
        [-40, 0],
        [120, 0],
      ] as const,
    },
    over = {
      ...base,
      id: "way/3-0",
      kind: "footpath" as const,
      width: 2,
      points: [
        [-40, -40],
        [-40, 0],
        [-40, 40],
      ] as const,
    },
    world = { ...xi, buildings: [], paths: [road, over] },
    walk = (crossings: { id: string; position: [number, number]; signals: boolean }[]) => {
      const streets = new Streets(world, streetSchema.parse({ ...EMPTY, crossings })),
        graph = new StreetGraph(world, streets.crossings, streets.roads),
        start = graph.near([-40, -30], 5)[0]?.[0] ?? 0;
      return graph.reach([{ node: start, points: [], metres: 0 }], false).to([-40, 30]);
    };
  // Nothing but the path is mapped: it is walked as it is.
  const path = walk([]);
  expect(path?.metres).toBeLessThan(70);
  expect(path).toMatchObject({ crossings: 0, signals: 0 });
  // The same place with its lights: people wait there.
  const lights = walk([{ id: "node/1", position: [-40, 0], signals: true }]);
  expect(lights?.metres).toBeLessThan(75);
  expect(lights).toMatchObject({ crossings: 1, signals: 1, bare: 0 });
  expect(lights?.trail().gates[0]).toMatchObject({ crossing: "node/1", signals: true });
});
test("the way out of a complex does not lead through a building", async () => {
  for (const id of ["a10026748", "a15805115", "a13379401", "a13704104"]) {
    const { graph, list } = await visit(id);
    expect(list.length).toBeGreaterThan(2);
    for (const { walk } of list) {
      // The first stretch is the complex's own ground, as far as the street.
      const trail = walk.trail();
      let inside = 0;
      for (let at = 0; at < Math.min(trail.length, 120); at += 1) {
        const { x, z } = trail.at(at);
        if (graph.walls.blocked([x, z], 0)) inside++;
      }
      expect(inside).toBeLessThan(4);
    }
  }
});
test("a walk tells its crossings, and where the map may lack one", async () => {
  let signals = 0,
    shortcuts = 0;
  for (const id of ["a10027118", "a13820201", "a13373301", "a15805115"]) {
    const { list } = await visit(id);
    for (const { walk, shortcut } of list) {
      const trail = walk.trail();
      expect(walk.crossings).toBe(trail.gates.length);
      expect(walk.signals).toBe(trail.gates.filter((gate) => gate.signals).length);
      expect(walk.bare).toBeLessThanOrEqual(trail.openings.length);
      signals += walk.signals;
      if (shortcut === null) continue;
      shortcuts++;
      // Only a way round that is clearly longer is told.
      expect(walk.metres - shortcut).toBeGreaterThanOrEqual(100);
      expect(shortcut).toBeGreaterThan(0);
    }
  }
  expect(signals).toBeGreaterThan(2);
  expect(shortcuts).toBeGreaterThan(0);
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

test("other clothes: the same people and steps, one more picture each", async () => {
  const chibi = looks.find((look) => look.look === "chibi"),
    real = looks.find((look) => look.look === "real");
  if (!chibi || !real) throw new RangeError("Missing look");
  // Every person of the 3-heads look has both, and nothing that is not a person has any.
  for (const [name, info] of Object.entries(chibi.people)) {
    const person = !["stroller", "dog", "puppy"].includes(name);
    expect(info.outfits ?? []).toEqual(person ? ["b", "c"] : []);
    for (const outfit of info.outfits ?? []) {
      const bytes = new Uint8Array(
        await Bun.file(`${chibi.folder}${name}.${outfit}.webp`).arrayBuffer(),
      );
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
      expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe("WEBP");
      // About what the model's own picture weighs.
      expect(bytes.length).toBeGreaterThan(20_000);
      expect(bytes.length).toBeLessThan(110_000);
    }
  }
  for (const info of Object.values(real.people)) expect(info.outfits).toBeUndefined();
  expect([LOOKS.chibi.outfits, LOOKS.real.outfits]).toEqual([3, 1]);
  // What the models come with needs no picture and changes nothing.
  expect(dressed(PARTIES.couple.members, "a")).toBe(PARTIES.couple.members);
  expect(dressed(PARTIES.couple.members, "c").map((member) => member.outfit)).toEqual(["c", "c"]);
  expect(dressed(PARTIES.couple.members, "c").map(({ outfit, ...rest }) => rest)).toEqual(
    PARTIES.couple.members.map((member) => ({ ...member })),
  );
});

test("passers-by: one round where nobody appears twice, and a second round in other clothes", () => {
  const first = passers("xi", PASSERS.length),
    models = first.flatMap((group) => group.members.map((member) => member.model));
  expect(new Set(models).size).toBe(models.length);
  expect(first.map((group) => group.speed)).toEqual([48, 66, 72, 66, 50, 66, 66]);
  // The same place gives the same clothes; another place does not.
  expect(passers("xi", PASSERS.length)).toEqual(first);
  const wear = (groups: typeof first): string =>
    groups.map((group) => group.members[0]?.outfit ?? "a").join("");
  expect(
    new Set(["xi", "haiver", "cherbo", "a10025850"].map((id) => wear(passers(id, 7)))).size,
  ).toBeGreaterThan(1);
  // Everyone in a group wears the same round of clothes, and all three rounds are used somewhere.
  for (const group of first)
    expect(new Set(group.members.map((member) => member.outfit)).size).toBe(1);
  const everywhere = ["xi", "haiver", "cherbo", "a10025850", "a13824006"].flatMap((id) => [
    ...wear(passers(id, 7)),
  ]);
  expect(new Set(everywhere)).toEqual(new Set(["a", "b", "c"]));
  // A second copy of somebody never wears what the first copy wears.
  const many = passers("a10025850", 14);
  expect(many).toHaveLength(14);
  for (let i = 0; i < PASSERS.length; i++) {
    expect(many[i + PASSERS.length]?.members.map((member) => member.model)).toEqual(
      many[i]?.members.map((member) => member.model),
    );
    expect(many[i + PASSERS.length]?.members[0]?.outfit ?? "a").not.toBe(
      many[i]?.members[0]?.outfit ?? "a",
    );
  }
  expect(passers("xi", 99)).toHaveLength(PASSERS.length * 3);
  // More groups on wider grounds, never fewer than one round and never a crowd.
  expect([0, 30_000, 90_000, 200_000, 2_000_000].map(passerGroups)).toEqual([7, 7, 8, 9, 12]);
});
