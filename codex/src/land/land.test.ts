import { expect, test } from "bun:test";
import type { Mesh } from "three";
import { PALETTES } from "../island/palettes";
import { insideRing, islandHeight } from "../island/site";
import { townRect } from "../island/town";
import { parseSpatial } from "../spatial/load";
import { RoadMap } from "../street/roads";
import { siteFor } from "../village/sites";
import { landCover } from "./cover";
import { LAND_KINDS, landKind, landSchema, surfaceOf, WATER_PAD } from "./data";
import { drape, groundGrid, groundHeight, ribbon } from "./drape";
import { nearbyLand, shoreReach } from "./nearby";
import { cutRing, ringArea, thinRing } from "./outline";

const flat = groundGrid({ minX: 0, maxX: 80, minZ: 0, maxZ: 40 }, 8, () => 0),
  // A hill with creases: the lattice has a different slope in every cell.
  hilly = groundGrid(
    { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
    8,
    ([x, z]) => Math.sin(x * 0.13) * 4 + Math.cos(z * 0.21) * 3 + x * 0.1,
  );
const laid = (positions: readonly number[]): number => {
  let area = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const [ax = 0, , az = 0, bx = 0, , bz = 0, cx = 0, , cz = 0] = positions.slice(i, i + 9);
    area += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
  }
  return area;
};

test("map tags become kinds of ground, and nothing else does", () => {
  expect(landKind({ natural: "water", water: "river" })).toBe("water");
  expect(landKind({ waterway: "riverbank" })).toBe("water");
  expect(landKind({ leisure: "park" })).toBe("park");
  expect(landKind({ landuse: "forest" })).toBe("wood");
  expect(landKind({ leisure: "pitch", sport: "tennis" })).toBe("pitch");
  expect(landKind({ leisure: "playground" })).toBe("playground");
  expect(landKind({ amenity: "school" })).toBe("school");
  expect(landKind({ amenity: "cafe" })).toBeNull();
  expect(landKind({ building: "yes" })).toBeNull();
  // What a pitch is made of is told only when the map says so.
  expect(surfaceOf({ surface: "artificial_turf" })).toBe("turf");
  expect(surfaceOf({ surface: "dirt/sand" })).toBe("sand");
  expect(surfaceOf({ sport: "soccer" })).toBeNull();
  expect(surfaceOf({ surface: "something_new" })).toBeNull();
});
test("an outline is cut at the edge of the world and thinned without losing its shape", () => {
  const box = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 },
    square = cutRing(
      [
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
      ],
      box,
    );
  expect(ringArea(square)).toBeCloseTo(25, 6);
  expect(
    cutRing(
      [
        [20, 20],
        [30, 20],
        [30, 30],
      ],
      box,
    ),
  ).toHaveLength(0);
  // A circle of 360 points keeps its area within one percent at 0.4 m of slack.
  const circle = Array.from({ length: 360 }, (_, i): [number, number] => [
      Math.cos((i * Math.PI) / 180) * 50,
      Math.sin((i * Math.PI) / 180) * 50,
    ]),
    thin = thinRing(circle, 0.4);
  expect(thin.length).toBeLessThan(60);
  expect(thin.length).toBeGreaterThan(12);
  expect(Math.abs(ringArea(thin) - ringArea(circle)) / ringArea(circle)).toBeLessThan(0.01);
});
test("what is laid on the ground keeps its area and lies exactly on the drawn triangles", () => {
  const out: number[] = [],
    ring: [number, number][] = [
      [-30, -22],
      [25, -30],
      [33, 18],
      [2, 6],
      [-26, 31],
    ],
    hole: [number, number][] = [
      [-10, -10],
      [5, -12],
      [3, 0],
      [-9, 2],
    ],
    area = drape(hilly, ring, [hole], 0.05, out);
  expect(area).toBeCloseTo(ringArea(ring) - ringArea(hole), 3);
  expect(laid(out)).toBeCloseTo(area, 3);
  const at = (i: number): [number, number, number] => [
    out[i] ?? 0,
    out[i + 1] ?? 0,
    out[i + 2] ?? 0,
  ];
  for (let i = 0; i < out.length; i += 9) {
    const a = at(i),
      b = at(i + 3),
      c = at(i + 6);
    // Every corner is on the ground, and so is the middle: one piece never spans a crease.
    for (const [x, y, z] of [a, b, c])
      expect(Math.abs(y - 0.05 - groundHeight(hilly, [x, z]))).toBeLessThan(1e-3);
    const middle: [number, number] = [(a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3];
    expect(Math.abs((a[1] + b[1] + c[1]) / 3 - 0.05 - groundHeight(hilly, middle))).toBeLessThan(
      1e-3,
    );
    // Facing up.
    expect((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])).toBeGreaterThan(0);
  }
});
test("what reaches past the drawn ground is left out", () => {
  const out: number[] = [],
    area = drape(
      flat,
      [
        [60, -20],
        [120, -20],
        [120, 20],
        [60, 20],
      ],
      [],
      0,
      out,
    );
  expect(area).toBeCloseTo(20 * 20, 4);
  for (let i = 0; i < out.length; i += 3) {
    expect(out[i]).toBeLessThanOrEqual(80 + 1e-6);
    expect(out[i + 2]).toBeGreaterThanOrEqual(-1e-6);
  }
});
test("a line becomes a strip of its width", () => {
  const pieces = ribbon(
    [
      [0, 0],
      [10, 0],
      [10, 10],
    ],
    2,
  );
  expect(pieces).toHaveLength(2);
  // Each piece is its length plus one width long, so that bends close.
  expect(ringArea(pieces[0] ?? [])).toBeCloseTo((10 + 1) * 2, 6);
});
test("land is collected for every complex, inside its world and of known kinds", async () => {
  const { worlds } = (await Bun.file("public/worlds/index.json").json()) as {
    worlds: { id: string }[];
  };
  let areas = 0,
    water = 0;
  for (const { id } of worlds) {
    const file = Bun.file(`public/land/${id}.json`);
    expect(await file.exists()).toBe(true);
    const land = landSchema.parse(await file.json()),
      { bounds } = (await Bun.file(`public/worlds/${id}.json`).json()) as {
        bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
      };
    expect(land.osmBase).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    for (const area of land.areas) {
      expect(LAND_KINDS).toContain(area.kind);
      expect(ringArea(area.ring)).toBeGreaterThanOrEqual(11.5);
      // Only water is followed past the edge of the world.
      const pad = (area.kind === "water" ? WATER_PAD : 0) + 0.06;
      for (const [x, z] of [...area.ring, ...area.holes.flat()]) {
        expect(x).toBeGreaterThanOrEqual(bounds.minX - pad);
        expect(x).toBeLessThanOrEqual(bounds.maxX + pad);
        expect(z).toBeGreaterThanOrEqual(bounds.minZ - pad);
        expect(z).toBeLessThanOrEqual(bounds.maxZ + pad);
      }
      // Only public places carry a name.
      if (area.name) expect(["park", "water"]).toContain(area.kind);
      if (area.surface !== undefined) expect(area.kind).toBe("pitch");
      areas++;
      if (area.kind === "water") water++;
    }
  }
  expect(areas).toBeGreaterThan(300);
  expect(water).toBeGreaterThan(5);
});
test("the nearest parks and water are read off the outlines, by straight distance", () => {
  const square = (x: number, z: number, size: number): [number, number][] => [
      [x, z],
      [x + size, z],
      [x + size, z + size],
      [x, z + size],
    ],
    site = square(0, 0, 100),
    area = (
      id: string,
      kind: "park" | "water" | "playground" | "pitch" | "grass",
      ring: [number, number][],
      name?: string,
    ) => ({ id, kind, ring, holes: [], ...(name ? { name } : {}) }),
    near = nearbyLand(site, {
      source: "https://www.openstreetmap.org/copyright",
      osmBase: "2026-12-27T00:00:00Z",
      areas: [
        area("way/1", "park", square(150, 0, 60), "가까운공원"),
        area("way/2", "park", square(400, 0, 60), "먼공원"),
        area("way/3", "park", square(900, 0, 60), "더먼공원"),
        // Planting without a name, and the complex's own garden, are not places to go.
        area("way/4", "park", square(110, 110, 20)),
        area("way/5", "park", square(20, 20, 30), "단지 안 정원"),
        area("way/6", "water", square(-300, 0, 100), "강"),
        area("way/7", "water", square(-900, 0, 100), "강"),
        area("way/8", "playground", square(120, 40, 10)),
        area("way/9", "playground", square(700, 40, 10)),
        area("way/10", "pitch", square(40, 130, 20)),
        area("way/11", "playground", square(40, 40, 10)),
      ],
      streams: [],
    });
  expect(near.parks.map((park) => park.name)).toEqual(["가까운공원", "먼공원"]);
  expect(near.parks[0]?.metres).toBeCloseTo(50, 6);
  expect(near.parks[0]?.at[0]).toBeCloseTo(150, 6);
  expect(near.water?.name).toBe("강");
  expect(near.water?.metres).toBeCloseTo(200, 6);
  // A long river is shown as far as it is near.
  expect(near.water?.box.minX).toBeGreaterThanOrEqual(-420);
  expect(near.playgrounds).toBe(1);
  expect(near.pitches).toBe(1);
  expect(near.parks.every((park) => park.shown)).toBe(true);
  // A place past the edge of what can be drawn is told but not shown.
  const edge = nearbyLand(
    site,
    {
      source: "https://www.openstreetmap.org/copyright",
      osmBase: "",
      areas: [area("way/1", "water", square(500, 0, 100), "못")],
      streams: [],
    },
    { minX: -300, maxX: 300, minZ: -300, maxZ: 300 },
  );
  expect(edge.water?.shown).toBe(false);
  expect(
    nearbyLand(site, { source: "https://x.test", osmBase: "", areas: [], streams: [] }),
  ).toEqual({
    parks: [],
    water: null,
    playgrounds: 0,
    pitches: 0,
  });
});
const cover = async (id: string) => {
  const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
    land = landSchema.parse(await Bun.file(`public/land/${id}.json`).json()),
    site = siteFor(world),
    shore = shoreReach(site.ring, land),
    rect = townRect(world, site, null, shore),
    grid = groundGrid(rect, 8, (p) => islandHeight(world, p) - 0.5),
    roads = new RoadMap(world),
    group = landCover({ world, palette: PALETTES.garden, site: site.ring, grid, roads, land });
  return { world, land, site, shore, rect, grid, roads, group };
};
test("a park beside a complex is drawn with its water, pitches, paths and trees", async () => {
  const { world, land, site, grid, roads, group } = await cover("a13379401"),
    names = group.children.map((child) => child.name);
  for (const name of ["land-park", "land-water", "land-pitch", "land-paths", "land-trees"])
    expect(names).toContain(name);
  expect(group.userData.trees).toBeGreaterThan(200);
  expect(group.userData.trees).toBeLessThanOrEqual(2600);
  expect(group.userData.shores).toBe(0);
  // Every layer lies on the drawn ground, a few centimetres up.
  for (const name of ["land-park", "land-water", "land-paths"]) {
    const position = (group.getObjectByName(name) as Mesh).geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 7) {
      const lift = position.getY(i) - groundHeight(grid, [position.getX(i), position.getZ(i)]);
      expect(lift).toBeGreaterThan(0.01);
      expect(lift).toBeLessThan(0.2);
    }
  }
  // No tree in the water, on a pitch, on a road, in a building or on the complex's own ground.
  const trees = group.getObjectByName("land-trees"),
    bare = land.areas.filter((area) => ["water", "pitch", "playground"].includes(area.kind));
  let seen = 0;
  trees?.traverse((node) => {
    const mesh = node as Mesh & { count?: number; getMatrixAt?: (i: number, m: unknown) => void };
    if (!mesh.isMesh || mesh.count === undefined || !("instanceMatrix" in mesh)) return;
    const matrices = (mesh as unknown as { instanceMatrix: { array: ArrayLike<number> } })
      .instanceMatrix.array;
    for (let i = 0; i < mesh.count; i++) {
      const at: [number, number] = [matrices[i * 16 + 12] ?? 0, matrices[i * 16 + 14] ?? 0];
      seen++;
      expect(bare.some((area) => insideRing(at, area.ring))).toBe(false);
      expect(roads.widthAt(at)).toBe(0);
      expect(insideRing(at, site.ring)).toBe(false);
      expect(world.buildings.some((building) => insideRing(at, building.ring))).toBe(false);
    }
  });
  expect(seen).toBeGreaterThan(400);
});
test("a river near a complex is reached by the drawn town and carried on past its edge", async () => {
  const { world, site, shore, rect, grid, group } = await cover("a10027908");
  expect(shore).not.toBeNull();
  // The town is drawn as far as the bank, further than on its other sides, and never past the data.
  expect(rect.maxZ).toBeGreaterThan(site.bounds.maxZ + 180);
  expect(rect.maxZ).toBeLessThanOrEqual(world.bounds.maxZ);
  expect(rect.minZ).toBeCloseTo(site.bounds.minZ - 150, 6);
  expect(group.userData.shores).toBe(1);
  const water = (group.getObjectByName("land-water") as Mesh).geometry.getAttribute("position");
  let far = 0;
  for (let i = 0; i < water.count; i++) far = Math.max(far, water.getZ(i));
  const edge = grid.minZ + grid.stepZ * grid.nz;
  expect(far).toBeGreaterThan(edge + 100);
  expect(far).toBeLessThanOrEqual(edge + 152.01);
  expect(group.getObjectByName("land-water-sides")).toBeDefined();
});
