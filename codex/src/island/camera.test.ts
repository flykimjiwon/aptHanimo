import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { parseSpatial } from "../spatial/load";
import { siteFor } from "../village/sites";
import { IslandCamera } from "./camera";
import { buildingCenter, islandHeight, XI_SITE } from "./site";

const listener = { addEventListener() {}, removeEventListener() {} },
  canvas = {
    ...listener,
    getRootNode: () => listener,
    ownerDocument: listener,
    style: {},
  } as unknown as HTMLCanvasElement;

test("the first view moves up and out for a tower", () => {
  const [x, z] = XI_SITE.center,
    low = new Vector3(x, 60, z),
    roof = new Vector3(x, 260, z);
  for (const [width, height] of [
    [1440, 700],
    [390, 500],
  ] as const) {
    const plain = new IslandCamera(canvas, () => {}, XI_SITE, [low]),
      tall = new IslandCamera(canvas, () => {}, XI_SITE, [roof]);
    plain.resize(width, height);
    tall.resize(width, height);
    // Never further off than the usual first view.
    expect(plain.camera.zoom).toBeGreaterThanOrEqual(width > height ? 1.2 : 0.95);
    expect(plain.controls.target.y).toBeGreaterThanOrEqual(0);
    expect(tall.camera.zoom).toBeLessThan(plain.camera.zoom);
    expect(tall.controls.target.y).toBeGreaterThan(0);
    for (const rig of [plain, tall]) rig.camera.updateMatrixWorld();
    const top = roof.clone().project(tall.camera).y;
    expect(top).toBeGreaterThan(0.5);
    expect(top).toBeLessThan(0.95);
    // What lay at the lower edge of the screen before is still there.
    const edge = new Vector3(0, -1, 0).unproject(plain.camera).project(tall.camera).y;
    expect(edge).toBeGreaterThan(-1.01);
    // Resizing again does not move the view any further.
    const before = tall.controls.target.y;
    tall.resize(width, height);
    expect(tall.controls.target.y).toBeCloseTo(before, 6);
  }
});
test("a large, low complex is brought closer, and all of it stays on the screen", () => {
  const [cx, cz] = XI_SITE.center,
    wide = (factor: number) => ({
      ...XI_SITE,
      ring: XI_SITE.ring.map(([x, z]) => [cx + (x - cx) * factor, cz + (z - cz) * factor] as const),
      bounds: {
        minX: cx + (XI_SITE.bounds.minX - cx) * factor,
        maxX: cx + (XI_SITE.bounds.maxX - cx) * factor,
        minZ: cz + (XI_SITE.bounds.minZ - cz) * factor,
        maxZ: cz + (XI_SITE.bounds.maxZ - cz) * factor,
      },
    }),
    site = wide(4),
    roofs = site.ring.map(([x, z]) => new Vector3(x, 45, z));
  for (const [width, height] of [
    [1440, 540],
    [390, 444],
  ] as const) {
    const rig = new IslandCamera(canvas, () => {}, site, roofs);
    rig.resize(width, height);
    rig.camera.updateMatrixWorld();
    let left = 1,
      right = -1,
      bottom = 1,
      top = -1;
    for (const point of [...roofs, ...site.ring.map(([x, z]) => new Vector3(x, 0, z))]) {
      const seen = point.clone().project(rig.camera);
      left = Math.min(left, seen.x);
      right = Math.max(right, seen.x);
      bottom = Math.min(bottom, seen.y);
      top = Math.max(top, seen.y);
    }
    // Nothing of it is cut off, a badge above the highest roof included.
    for (const edge of [left, right, bottom, top]) expect(Math.abs(edge)).toBeLessThan(0.94);
    // It takes most of the height or of the width, as a small complex with towers does.
    expect(Math.max((right - left) / 2, (top - bottom) / 2)).toBeGreaterThan(0.5);
    // On a wide screen that is closer than the usual first view.
    if (width > height) expect(rig.camera.zoom).toBeGreaterThan(1.2);
    expect(rig.camera.zoom).toBeLessThanOrEqual(4);
    // Resizing again leaves it where it is.
    const before = rig.controls.target.y;
    rig.resize(width, height);
    expect(rig.controls.target.y).toBeCloseTo(before, 6);
  }
});
test("every complex is on the screen in its first view, and none is a patch in the middle of it", async () => {
  const { worlds } = (await Bun.file("public/worlds/index.json").json()) as {
    worlds: { id: string }[];
  };
  for (const { id } of worlds) {
    const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
      site = siteFor(world),
      tops = world.buildings
        .filter((building) => building.kind === "core")
        .map((building) => {
          const at = buildingCenter(building);
          return new Vector3(at[0], islandHeight(world, at) + building.height, at[1]);
        });
    for (const [width, height] of [
      [1440, 540],
      [390, 444],
    ] as const) {
      const rig = new IslandCamera(canvas, () => {}, site, tops);
      rig.resize(width, height);
      rig.camera.updateMatrixWorld();
      let wide = 0,
        top = -1,
        bottom = 1;
      for (const point of [...tops, ...site.ring.map(([x, z]) => new Vector3(x, 0, z))]) {
        const seen = point.clone().project(rig.camera);
        wide = Math.max(wide, Math.abs(seen.x));
        top = Math.max(top, seen.y);
        bottom = Math.min(bottom, seen.y);
      }
      expect(wide).toBeLessThan(0.97);
      expect(top).toBeLessThan(0.97);
      expect(bottom).toBeGreaterThan(-0.97);
      // The larger of its width and its height takes at least half of the screen.
      expect(Math.max(wide, (top - bottom) / 2)).toBeGreaterThan(0.5);
    }
    // 왕십리자이, which the first view was made for, keeps it.
    if (id === "xi") {
      const rig = new IslandCamera(canvas, () => {}, site, tops);
      rig.resize(1440, 540);
      expect(rig.camera.zoom).toBeCloseTo(1.183, 2);
    }
  }
});
