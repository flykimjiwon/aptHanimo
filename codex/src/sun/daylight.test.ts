import { expect, test } from "bun:test";
import { parseSpatial } from "../spatial/load";
import { daylight, FROM, sideOf, sunDirection, TO } from "./daylight";

const xi = parseSpatial(await Bun.file("public/worlds/xi.json").json()),
  flat = { ...xi.elevation, values: xi.elevation.values.map(() => 0) },
  block = (
    id: string,
    x: number,
    z: number,
    wide: number,
    deep: number,
    height: number,
    core = true,
  ) => ({
    ...(xi.buildings[0] as (typeof xi.buildings)[number]),
    id,
    name: id,
    kind: core ? "core" : "context",
    height,
    heightSource: "OSM height tag",
    ring: [
      [x, z],
      [x + wide, z],
      [x + wide, z + deep],
      [x, z + deep],
    ] as const,
  });

test("the winter sun over Seoul is low, in the south at noon, and symmetric about it", () => {
  const noon = sunDirection(37.56, 12),
    morning = sunDirection(37.56, 9),
    evening = sunDirection(37.56, 15);
  // 90° − 37.56° − 23.44° = 29°
  expect((Math.asin(noon[1]) * 180) / Math.PI).toBeCloseTo(29, 1);
  expect(noon[0]).toBeCloseTo(0, 9);
  expect(noon[2]).toBeGreaterThan(0.8);
  // In the east before noon, in the west after it.
  expect(morning[0]).toBeGreaterThan(0.5);
  expect(evening[0]).toBeCloseTo(-morning[0], 9);
  expect(morning[1]).toBeCloseTo(evening[1], 9);
  expect((Math.asin(morning[1]) * 180) / Math.PI).toBeGreaterThan(8);
  expect((Math.asin(morning[1]) * 180) / Math.PI).toBeLessThan(18);
  // On the longest day it stands high.
  expect(sunDirection(37.56, 12, (23.44 * Math.PI) / 180)[1]).toBeGreaterThan(0.95);
});
test("a building alone has the sun all day, and one behind a tower loses it", () => {
  const alone = daylight({ ...xi, elevation: flat, buildings: [block("a", 0, 0, 60, 12, 45)] });
  expect(alone.of).toBe(TO - FROM);
  expect(alone.buildings).toHaveLength(1);
  expect(alone.buildings[0]).toMatchObject({ low: 6, middle: 6, high: 6, side: "남" });
  // A slab that runs north to south looks east and west. Its short south end is not what its
  // homes look out of, so the long faces are measured: each has the sun for half the day.
  const [slab] = daylight({
    ...xi,
    elevation: flat,
    buildings: [block("a", 0, 0, 12, 60, 45)],
  }).buildings;
  expect(slab?.side).toBe("동·서");
  expect(slab?.low).toBeCloseTo(3, 0);
  // Turned a little, the face that looks more to the south is the one measured.
  const turned = daylight({
    ...xi,
    elevation: flat,
    buildings: [
      {
        ...block("a", 0, 0, 12, 60, 45),
        ring: [
          [0, 0],
          [9, 8],
          [-31, 53],
          [-40, 45],
        ],
      },
    ],
  }).buildings[0];
  expect(turned?.side).toBe("남동");
  expect(sideOf(0)).toBe("남");
  expect(sideOf(44)).toBe("남동");
  expect(sideOf(-90)).toBe("서");
  expect(sideOf(180)).toBe("북");
  // A tower of 90 m, 40 m to the south: at noon its shadow is 160 m long.
  const behind = daylight({
      ...xi,
      elevation: flat,
      buildings: [block("a", 0, 0, 60, 12, 45), block("tower", -40, 52, 140, 20, 90, false)],
    }),
    [a] = behind.buildings;
  expect(behind.buildings).toHaveLength(1);
  expect(a?.low).toBe(0);
  expect(a?.high).toBeLessThan(2);
  // A lower building in front takes the morning and evening sun from the lower floors only: at
  // noon the sun clears a roof of 25 m from 40 m away, at nine it does not.
  const low = daylight({
      ...xi,
      elevation: flat,
      buildings: [block("a", 0, 0, 60, 12, 45), block("shop", -40, 52, 140, 20, 25, false)],
    }),
    [b] = low.buildings;
  expect(b?.high).toBe(6);
  expect(b?.middle).toBe(6);
  expect(b?.low).toBeLessThan(6);
  // To the north it takes nothing.
  const north = daylight({
    ...xi,
    elevation: flat,
    buildings: [block("a", 0, 0, 60, 12, 45), block("tower", -40, -60, 140, 20, 90, false)],
  });
  expect(north.buildings[0]).toMatchObject({ low: 6, middle: 6, high: 6 });
});
test("a hill to the south takes the low sun", () => {
  const { columns, rows } = xi.elevation,
    // Rising to the south by half a metre per metre: steeper than the noon sun.
    slope = {
      ...xi.elevation,
      values: xi.elevation.values.map((_, i) => {
        const z =
          xi.bounds.minZ +
          ((xi.bounds.maxZ - xi.bounds.minZ) * Math.floor(i / columns)) / (rows - 1);
        return Math.max(0, z - 40) * 0.6;
      }),
    },
    shaded = daylight({ ...xi, elevation: slope, buildings: [block("a", 0, 0, 60, 12, 30)] });
  expect(shaded.buildings[0]?.low).toBeLessThan(1);
});
test("every complex gets hours for its buildings, more of them higher up", async () => {
  const { worlds } = (await Bun.file("public/worlds/index.json").json()) as {
    worlds: { id: string }[];
  };
  let rows = 0,
    slowest = 0;
  for (const { id } of worlds) {
    const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
      began = performance.now(),
      report = daylight(world);
    slowest = Math.max(slowest, performance.now() - began);
    expect(report.buildings.length).toBeGreaterThan(0);
    expect(report.buildings.length).toBeLessThanOrEqual(
      world.buildings.filter((b) => b.kind === "core").length,
    );
    expect(report.surveyed).toBeLessThanOrEqual(report.around);
    for (const row of report.buildings) {
      for (const hours of [row.low, row.middle, row.high]) {
        expect(hours).toBeGreaterThanOrEqual(0);
        expect(hours).toBeLessThanOrEqual(report.of);
      }
      rows++;
    }
    // Higher floors see over more roofs: on the whole of a complex, never fewer hours.
    const sum = (key: "low" | "middle" | "high") =>
      report.buildings.reduce((total, row) => total + row[key], 0);
    expect(sum("high")).toBeGreaterThanOrEqual(sum("middle") - 0.05 * report.buildings.length);
    expect(sum("middle")).toBeGreaterThanOrEqual(sum("low") - 0.05 * report.buildings.length);
  }
  expect(rows).toBeGreaterThan(500);
  // Quick enough to be worked out when the list is opened.
  expect(slowest).toBeLessThan(1500);
});
