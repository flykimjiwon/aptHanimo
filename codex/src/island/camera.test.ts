import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { IslandCamera } from "./camera";
import { XI_SITE } from "./site";

const listener = { addEventListener() {}, removeEventListener() {} },
  canvas = {
    ...listener,
    getRootNode: () => listener,
    style: {},
  } as unknown as HTMLCanvasElement;

test("the first view moves up and out for a tower, and stays as it was without one", () => {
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
    expect(plain.camera.zoom).toBe(width > height ? 1.2 : 0.95);
    expect(plain.controls.target.y).toBe(0);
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
