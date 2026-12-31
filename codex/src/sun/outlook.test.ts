import { expect, test } from "bun:test";
import { parseSpatial } from "../spatial/load";
import { clearFrom, floorsOf, HALF, OPEN, outlook, outlookFaces, STEP, STOREY } from "./outlook";

const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
  flat = { ...xi.elevation, values: xi.elevation.values.map(() => 0) },
  block = (id: string, x: number, z: number, wide: number, deep: number, height: number) => ({
    ...(xi.buildings[0] as (typeof xi.buildings)[number]),
    id,
    name: id,
    kind: "core",
    height,
    heightSource: "OSM height tag",
    ring: [
      [x, z],
      [x + wide, z],
      [x + wide, z + deep],
      [x, z + deep],
    ] as const,
  }),
  world = (...buildings: ReturnType<typeof block>[]) => ({ ...xi, elevation: flat, buildings });

test("floors come from the height, and a slab looks out of its long faces", () => {
  const south = block("a", 0, 0, 60, 12, 45);
  expect(floorsOf(south)).toBe(45 / STOREY);
  expect(floorsOf(block("low", 0, 0, 10, 10, 1))).toBe(1);
  const faces = outlookFaces(south);
  expect(faces).toHaveLength(1);
  expect(faces[0]?.side).toBe("남");
  // South is +z. The eye stands in the middle of the long south wall, just outside it.
  expect(faces[0]?.out[0]).toBeCloseTo(0, 9);
  expect(faces[0]?.out[1]).toBeCloseTo(1, 9);
  expect(faces[0]?.at[0]).toBeCloseTo(30, 6);
  expect(faces[0]?.at[1]).toBeGreaterThan(12);
  expect(faces[0]?.at[1]).toBeLessThan(13);
  // One that runs north to south has two faces, east and west.
  expect(
    outlookFaces(block("b", 0, 0, 12, 60, 45))
      .map((face) => face.side)
      .sort(),
  ).toEqual(["동", "서"]);
});
test("a building alone looks out freely on every floor", () => {
  const alone = world(block("a", 0, 0, 60, 12, 45)),
    seen = outlook(alone, "a", 1);
  expect(seen?.rays).toHaveLength((2 * HALF) / STEP + 1);
  expect(seen?.open).toBe(1);
  expect(seen?.unknown).toBe(0);
  expect(seen?.mean).toBe(OPEN);
  expect(seen?.nearest).toBeNull();
  expect(seen?.eye).toBe(1.5);
  expect(clearFrom(alone, "a", 0.5)).toBe(1);
  // A floor past the top is the top floor, and the eye is 1.5 m above that floor.
  const top = outlook(alone, "a", 99);
  expect(top?.floor).toBe(15);
  expect(top?.eye).toBe(14 * 3 + 1.5);
  expect(outlook(alone, "nobody", 1)).toBeNull();
});
test("a lower building in front blocks the floors below its roof only", () => {
  // 40 m south of the face stands a wide block 30 m high: ten floors.
  const pair = world(block("a", 0, 0, 60, 12, 60), block("front", -200, 52, 460, 12, 30)),
    low = outlook(pair, "a", 5),
    high = outlook(pair, "a", 11);
  expect(low?.open).toBe(0);
  expect(low?.nearest).toMatchObject({ id: "front", turn: 0 });
  // Straight ahead it is 40 m less the step the eye stands outside the wall.
  const ahead = low?.rays.find((ray) => ray.turn === 0);
  expect(ahead).toMatchObject({ blocker: "front", ends: "building" });
  expect(ahead?.metres).toBeGreaterThanOrEqual(39);
  expect(ahead?.metres).toBeLessThanOrEqual(40);
  // At 60° to either side the same wall is twice as far.
  expect(low?.rays.at(0)?.metres).toBeCloseTo(2 * (ahead?.metres ?? 0), -1);
  expect(low?.rays.at(-1)?.metres).toBe(low?.rays.at(0)?.metres as number);
  // The eleventh floor's eye, 31.5 m, is above the 30 m roof.
  expect(high?.open).toBe(1);
  expect(high?.nearest).toBeNull();
  expect(clearFrom(pair, "a", 0.5)).toBe(11);
});
test("left and right are as seen from inside, and a tower to one side blocks that side", () => {
  // Looking south (+z) from inside, the right hand is west (−x).
  const pair = world(block("a", 0, 0, 60, 12, 60), block("west", -40, 40, 30, 30, 90)),
    seen = outlook(pair, "a", 3);
  expect(seen?.nearest?.id).toBe("west");
  expect(seen?.nearest?.turn).toBeGreaterThan(0);
  expect(seen?.rays.filter((ray) => ray.turn < 0).every((ray) => ray.ends === "open")).toBe(true);
  expect(seen?.rays.some((ray) => ray.turn > 0 && ray.blocker === "west")).toBe(true);
  expect(seen?.open).toBeGreaterThan(0.5);
  expect(seen?.open).toBeLessThan(1);
  // Even the top floor is below the tower, so the share does not change with the floor.
  expect(outlook(pair, "a", 20)?.open).toBe(seen?.open as number);
});
test("the edge of the map is not called a view: it is counted apart", () => {
  const { maxZ } = xi.bounds,
    edge = world(block("a", 0, maxZ - 112, 60, 12, 45)),
    seen = outlook(edge, "a", 5);
  // Straight ahead the map ends 100 m out.
  expect(seen?.rays.find((ray) => ray.turn === 0)).toMatchObject({ ends: "edge", blocker: null });
  expect(seen?.rays.find((ray) => ray.turn === 0)?.metres).toBeLessThanOrEqual(100);
  expect(seen?.unknown).toBeGreaterThan(0.5);
  expect(seen?.nearest).toBeNull();
});
test("a hill higher than the eye stops the look, and the eye rises with the building's foot", () => {
  const { columns, rows, values } = xi.elevation,
    // Flat ground with a 50 m ridge across the south half of the map.
    ridge = {
      ...xi.elevation,
      values: values.map((_, i) => (Math.floor(i / columns) > rows * 0.62 ? 50 : 0)),
    },
    hill = { ...xi, elevation: ridge, buildings: [block("a", 0, 0, 60, 12, 90)] },
    low = outlook(hill, "a", 5),
    high = outlook(hill, "a", 25);
  expect(low?.rays.find((ray) => ray.turn === 0)?.ends).toBe("ground");
  expect(low?.open).toBeLessThan(0.5);
  // 24 floors up the eye is at 73.5 m, above the ridge.
  expect(high?.open).toBe(1);
});
test("every building of the real worlds gets an answer in a short time", async () => {
  const started = performance.now();
  let asked = 0;
  for (const id of ["xi", "a10025850"]) {
    const real = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json());
    for (const building of real.buildings.filter((b) => b.kind === "core")) {
      const faces = outlookFaces(building);
      expect(faces.length).toBeGreaterThan(0);
      for (let face = 0; face < faces.length; face++) {
        const seen = outlook(real, building.id, Math.ceil(floorsOf(building) / 2), face);
        asked++;
        expect(seen).not.toBeNull();
        expect(seen?.open).toBeGreaterThanOrEqual(0);
        expect(seen?.open).toBeLessThanOrEqual(1);
        expect(seen?.unknown).toBeLessThanOrEqual(seen?.open as number);
        for (const ray of seen?.rays ?? []) {
          expect(ray.metres).toBeGreaterThan(0);
          expect(ray.metres).toBeLessThanOrEqual(OPEN);
          expect(ray.ends === "building").toBe(ray.blocker !== null);
        }
      }
    }
  }
  expect(asked).toBeGreaterThan(60);
  expect(performance.now() - started).toBeLessThan(4000);
});
