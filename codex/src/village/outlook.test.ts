import { expect, test } from "bun:test";
import type { Mesh } from "three";
import { parseSpatial } from "../spatial/load";
import { outlook } from "../sun/outlook";
import { outlookFan } from "./outlook-scene";
import { describeOutlook } from "./outlook-words";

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
  pair = {
    ...xi,
    elevation: flat,
    buildings: [block("a", 0, 0, 60, 12, 60), block("west", -40, 40, 30, 30, 90)],
  };

test("the outlook is told with the floor, the side, the share and what is in the way", () => {
  const seen = outlook(pair, "a", 3);
  if (!seen) throw new Error("no outlook");
  const text = describeOutlook(seen, "101동", "같은 단지 102동", 1);
  expect(text).toContain("101동 3층(높이로 어림한 20층 가운데, 눈높이 약 8m)에서 남쪽을 봤어요.");
  expect(text).toContain(
    `${Math.round(seen.open * 100)}%는 300m 안에 눈높이보다 높은 건물이 없어요.`,
  );
  expect(text).toContain(`오른쪽 ${seen.nearest?.metres}m 앞의 같은 단지 102동이에요.`);
  expect(text).toContain("1층부터 절반 넘게 트여 있어요.");
  // A building outside the complex has no name to give; a floor that never opens is said so.
  expect(describeOutlook(seen, "101동", null, null)).toContain("단지 밖 건물이에요. 맨 위층에서도");
  expect(describeOutlook(seen, "101동", null, 12)).toContain("12층부터 절반 넘게 트여요.");
  // Nothing in the way, and the map's edge is said where it is met.
  const alone = outlook(
    { ...pair, buildings: [pair.buildings[0] as (typeof pair.buildings)[0]] },
    "a",
    1,
  );
  if (!alone) throw new Error("no outlook");
  expect(describeOutlook(alone, "101동", null, 1)).toContain(
    "남쪽을 봤어요. 정면 좌우 60도 어느 방향에도 300m 안에 눈높이보다 높은 건물이 없어요. 1층부터",
  );
  // Shut in on every side, by a building or by a hill.
  expect(describeOutlook({ ...seen, open: 0 }, "101동", null, null)).toContain(
    "모든 방향에서 300m 안에 눈높이보다 높은 것이 가려요. 가장 가까이",
  );
  expect(describeOutlook({ ...seen, open: 0, nearest: null }, "101동", null, null)).toContain(
    "가리는 것은 건물이 아니라 눈높이보다 높은 언덕이에요.",
  );
  expect(describeOutlook({ ...alone, unknown: 0.4 }, "101동", null, 1)).toContain(
    "(40%는 지도 끝에 닿아 그 너머를 알 수 없어요)",
  );
});
test("the fan has a wedge between each two directions, at eye level, as far as the look runs", () => {
  const seen = outlook(pair, "a", 3);
  if (!seen) throw new Error("no outlook");
  const fan = outlookFan(seen, 7.5),
    wedges = fan.getObjectByName("outlook-wedges") as Mesh,
    positions = wedges.geometry.getAttribute("position"),
    colors = wedges.geometry.getAttribute("color");
  expect(positions.count).toBe((seen.rays.length - 1) * 3);
  expect(colors.count).toBe(positions.count);
  let far = 0;
  for (let i = 0; i < positions.count; i++) {
    expect(positions.getY(i)).toBe(7.5);
    far = Math.max(
      far,
      Math.hypot(positions.getX(i) - seen.face.at[0], positions.getZ(i) - seen.face.at[1]),
    );
  }
  expect(far).toBeCloseTo(300, 0);
  // Open to the left (east), blocked to the right: the first wedge is green, a later one warm.
  const green = [colors.getX(0), colors.getY(0), colors.getZ(0)],
    blocked = seen.rays.findIndex((ray) => ray.ends === "building"),
    warm = [colors.getX(blocked * 3), colors.getY(blocked * 3), colors.getZ(blocked * 3)];
  expect(green[1]).toBeGreaterThan(green[0] as number);
  expect(warm[0]).toBeGreaterThan(warm[1] as number);
  expect(fan.getObjectByName("outlook-eye")?.position.y).toBe(7.5);
});
