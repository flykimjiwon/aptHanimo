import { expect, test } from "bun:test";
import { ShadowUpdates } from "./shadows";

test("the first frame draws the shadows and a turning camera reuses them", () => {
  const shadows = new ShadowUpdates();
  expect(shadows.due(0, true)).toBe(true);
  for (let time = 16; time < 400; time += 16) expect(shadows.due(time, true)).toBe(false);
});

test("a change of the scene draws them once more", () => {
  const shadows = new ShadowUpdates();
  shadows.due(0, false);
  shadows.change();
  expect(shadows.due(16, false)).toBe(true);
  expect(shadows.due(32, false)).toBe(false);
});

test("close up every step gets its shadow", () => {
  const shadows = new ShadowUpdates();
  shadows.due(0, false);
  for (let time = 16; time < 200; time += 16) {
    shadows.step();
    expect(shadows.due(time, false)).toBe(true);
  }
});

test("with the whole complex in view steps share a shadow, and the last one is not lost", () => {
  const shadows = new ShadowUpdates();
  shadows.due(0, true);
  let drawn = 0;
  for (let time = 16; time <= 1000; time += 16) {
    shadows.step();
    if (shadows.due(time, true)) drawn++;
  }
  // 62 frames in a second, 15 shadow maps at most.
  expect(drawn).toBeGreaterThanOrEqual(12);
  expect(drawn).toBeLessThanOrEqual(15);
  // The walk ends between two shadow maps: frames go on until the last step has its shadow.
  shadows.step();
  expect(shadows.due(1001, true)).toBe(false);
  expect(shadows.pending).toBe(true);
  expect(shadows.due(1100, true)).toBe(true);
  expect(shadows.pending).toBe(false);
});
