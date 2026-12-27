import { expect, test } from "bun:test";
import { insideRing } from "../island/site";
import { parseSpatial } from "../spatial/load";
import type { SpatialWorld, XY } from "../spatial/types";
import { siteFor } from "../village/sites";
import { layCrossings, signalPosts } from "./crossings";
import { NO_STREET, type Street, shopKind, streetSchema } from "./data";
import { Lights } from "./lights";
import { layLot, parkAlong, wallsOf } from "./parking";
import { RoadMap } from "./roads";
import { bays, hangSigns } from "./shops";

const root = `${import.meta.dir}/../../public`,
  load = async (id: string): Promise<SpatialWorld> =>
    parseSpatial(await Bun.file(`${root}/worlds/${id}.json`).json()),
  loadStreets = async (id: string): Promise<Street> =>
    streetSchema.parse(await Bun.file(`${root}/street/${id}.json`).json());
const xi = await load("xi"),
  xiStreet = await loadStreets("xi"),
  roads = new RoadMap(xi);
// One straight 12 m road from west to east, crossed by a 6 m road.
const plain: SpatialWorld = {
  ...xi,
  buildings: [],
  paths: [
    {
      ...(xi.paths[0] as SpatialWorld["paths"][number]),
      id: "way/1-0",
      kind: "road",
      width: 12,
      points: [
        [-60, 0],
        [60, 0],
      ],
    },
    {
      ...(xi.paths[0] as SpatialWorld["paths"][number]),
      id: "way/2-0",
      kind: "road",
      width: 6,
      points: [
        [40, -60],
        [40, 60],
      ],
    },
  ],
};
const at = (x: number, z: number, signals = true): Street => ({
  ...NO_STREET,
  crossings: [{ id: "node/1", position: [x, z], signals }],
});

test("a crossing is drawn on the road it is mapped on, once, and not without a road", () => {
  const map = new RoadMap(plain);
  const [crossing] = layCrossings(at(10, 2), map);
  expect(crossing?.center).toEqual([10, 0]);
  expect(crossing?.road.way).toBe("way/1");
  expect(layCrossings(at(10, 30), map)).toHaveLength(0);
  const twice: Street = {
    ...NO_STREET,
    crossings: [
      { id: "node/1", position: [10, 1], signals: false },
      { id: "node/2", position: [11, -1], signals: false },
    ],
  };
  expect(layCrossings(twice, map)).toHaveLength(1);
});
test("signals stand off the road, and drivers have theirs on the right", () => {
  const map = new RoadMap(plain),
    street = at(0, 0),
    { walk, road } = signalPosts(layCrossings(street, map), street, map);
  expect(walk).toHaveLength(2);
  for (const post of [...walk, ...road]) expect(map.edge(post.position)).toBeGreaterThan(0.1);
  // Traffic heading east (+x) keeps to the south side (+z).
  const east = road.find((post) => post.facing[0] < 0);
  expect(east?.position[1]).toBeGreaterThan(6);
  expect(east?.position[0]).toBeGreaterThan(0);
  const single = signalPosts(layCrossings(street, map), { ...street, oneway: ["way/1"] }, map);
  expect(single.road).toHaveLength(1);
  const none = signalPosts(layCrossings(at(0, 0, false), map), at(0, 0, false), map);
  expect([...none.walk, ...none.road]).toHaveLength(0);
});
test("two carriageways are crossed in one go, clear of the asphalt of a junction", () => {
  const second = plain.paths[0] as SpatialWorld["paths"][number],
    dual = new RoadMap({
      ...plain,
      paths: [
        ...plain.paths,
        {
          ...second,
          id: "way/3-0",
          points: [
            [-60, 13],
            [60, 13],
          ],
        },
      ],
    }),
    both = layCrossings(
      {
        ...NO_STREET,
        crossings: [
          { id: "node/1", position: [0, 0], signals: true },
          { id: "node/2", position: [1, 13], signals: false },
        ],
      },
      dual,
    );
  // Right of a road drawn towards +x is +z.
  expect(both.map((c) => c.reach?.map(Math.round))).toEqual([
    [19, 6],
    [6, 19],
  ]);
  expect(both.map((c) => c.signals)).toEqual([true, true]);
  const { walk } = signalPosts(both, NO_STREET, dual);
  expect(walk).toHaveLength(2);
  for (const post of walk) expect(dual.edge(post.position)).toBeGreaterThan(0.1);
  // Mapped inside the drawn junction with the 6 m road, so it moves along its road.
  const [moved] = layCrossings(at(38, 0), new RoadMap(plain));
  expect(moved?.center[0]).toBeGreaterThan(30);
  expect(moved?.center[0]).toBeLessThan(35.1);
  expect(moved?.reach).toEqual([6, 6]);
});
test("most mapped crossings have a pavement at both ends", async () => {
  for (const id of ["xi", "cherbo", "a15805115", "a10025850"]) {
    const crossings = layCrossings(await loadStreets(id), new RoadMap(await load(id)));
    expect(crossings.length).toBeGreaterThan(40);
    expect(crossings.filter((c) => c.reach).length / crossings.length).toBeGreaterThan(0.95);
  }
});
test("cars have red whenever people may be on the road, and nobody waits forever", () => {
  const map = new RoadMap(plain),
    street: Street = {
      ...NO_STREET,
      crossings: [
        { id: "node/1", position: [25, 0], signals: true },
        { id: "node/2", position: [40, 16], signals: true },
      ],
    },
    crossings = layCrossings(street, map),
    { road } = signalPosts(crossings, street, map),
    lights = new Lights(crossings, road),
    seen = new Set<string>();
  expect(road.length).toBeGreaterThan(1);
  let waited = 0,
    crossing = 0,
    longest = 0;
  for (let t = 0; t < 400; t += 0.25) {
    lights.advance(0.25);
    const [a, b] = [lights.walk("node/1"), lights.walk("node/2")];
    seen.add(a);
    // People cross one road at a time.
    expect(a === "red" || b === "red").toBe(true);
    road.forEach((post, i) => {
      if (post.road.way !== "way/1") return;
      seen.add(`car ${lights.car(i)}`);
      if (a !== "red" || crossing > 0) expect(lights.car(i)).toBe("red");
    });
    // One slow group after another: 15.6 m at 0.8 m/s.
    crossing = Math.max(0, crossing - 0.25);
    if (crossing > 0) continue;
    if (lights.mayCross("node/1", 19.5)) {
      longest = Math.max(longest, waited);
      waited = 0;
      crossing = 19.5;
    } else waited += 0.25;
  }
  expect([...seen].sort()).toEqual(["car amber", "car green", "car red", "ending", "green", "red"]);
  expect(longest).toBeGreaterThan(5);
  expect(longest).toBeLessThan(75);
  // Without lights people simply cross.
  expect(lights.mayCross("node/9", 60)).toBe(true);
});
test("the poles of drivers' lights stand clear of a second crossing next to the first", () => {
  const map = new RoadMap(plain),
    street: Street = {
      ...NO_STREET,
      crossings: [
        { id: "node/1", position: [0, 0], signals: true },
        { id: "node/2", position: [5, 0], signals: true },
      ],
    },
    crossings = layCrossings(street, map),
    { road } = signalPosts(crossings, street, map);
  expect(crossings).toHaveLength(2);
  expect(road).toHaveLength(2);
  for (const { position } of road)
    for (const { center, depth } of crossings)
      expect(Math.abs(position[0] - center[0])).toBeGreaterThan(depth / 2 + 1);
});
test("parked cars leave crossings, junctions, stops, buildings and the complex free", () => {
  const site = siteFor(xi).ring,
    crossings = layCrossings(xiStreet, roads),
    stop: XY = [0, 0],
    walls = wallsOf(xi.buildings),
    cars = parkAlong(roads, crossings, [stop], site, walls, () => true);
  expect(cars.length).toBeGreaterThan(50);
  for (const { position: p } of cars) {
    expect(insideRing(p, site)).toBe(false);
    expect(crossings.some((c) => Math.hypot(c.center[0] - p[0], c.center[1] - p[1]) < 8)).toBe(
      false,
    );
    expect(Math.hypot(p[0] - stop[0], p[1] - stop[1])).toBeGreaterThan(10.9);
    expect(walls(p, 1.2)).toBe(false);
  }
  const again = parkAlong(roads, crossings, [stop], site, walls, () => true);
  expect(again).toEqual(cars);
});
test("a car park fills only bays that lie wholly inside its mapped outline", () => {
  const ring: XY[] = [
      [0, 0],
      [40, 0],
      [40, 17],
      [0, 17],
    ],
    lot = layLot(ring, () => false);
  expect(lot.cars.length).toBeGreaterThan(8);
  expect(lot.cars.length).toBeLessThan(lot.lines.length / 2);
  for (const { position } of lot.cars) expect(insideRing(position, ring)).toBe(true);
  expect(
    layLot(
      [
        [0, 0],
        [3, 0],
        [3, 3],
        [0, 3],
      ],
      () => false,
    ).cars,
  ).toHaveLength(0);
});
test("each mapped shop hangs at most one sign, in a bay of its own", () => {
  const signs = hangSigns(xi, xiStreet, roads),
    ids = [...signs.values()].flat().map((sign) => sign.id),
    places = new Set<string>();
  expect(ids.length).toBeGreaterThan(80);
  expect(new Set(ids).size).toBe(ids.length);
  for (const [building, list] of signs) {
    const height = xi.buildings.find((b) => b.id === building)?.height ?? 0;
    for (const { edge, along, floor } of list) {
      const key = `${building}:${edge.index}:${floor}:${Math.round(along * 10)}`;
      expect(places.has(key)).toBe(false);
      places.add(key);
      expect(along).toBeGreaterThan(0);
      expect(along).toBeLessThan(edge.length);
      expect(floor * 3).toBeLessThanOrEqual(height);
    }
  }
  expect(bays(3)).toBe(1);
  expect(bays(22)).toBe(5);
});
test("shop kinds come from map tags; closed and unknown places are not invented", () => {
  expect(shopKind({ shop: "hairdresser" })).toBe("미용실");
  expect(shopKind({ shop: "beauty" })).toBe("피부·네일");
  expect(shopKind({ amenity: "pharmacy", name: "x" })).toBe("약국");
  expect(shopKind({ shop: "vacant" })).toBeNull();
  expect(shopKind({ amenity: "bench" })).toBeNull();
});
test("street files hold positions and kinds only", async () => {
  const text = JSON.stringify(xiStreet);
  for (const key of ["name", "phone", "addr", "website"]) expect(text).not.toContain(`"${key}`);
});
