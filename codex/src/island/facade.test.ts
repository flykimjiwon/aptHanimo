import { expect, test } from "bun:test";
import { Box3, BufferAttribute, type Group, Mesh } from "three";
import { facadeEdges } from "../scene/facade-geometry";
import { parseSpatial } from "../spatial/load";
import type { SpatialBuilding, XY } from "../spatial/types";
import { area } from "../worldgen/open-world";
import { bayLines, FacadeBuilder, floorsOf, layoutOf } from "./facade";
import { coreStyle, eraOf, LAYOUT, neighbourStyle } from "./facade-style";
import { PALETTES } from "./palettes";

const palette = PALETTES.garden,
  L_SHAPE: readonly XY[] = [
    [0, 0],
    [40, 0],
    [40, 12],
    [12, 12],
    [12, 40],
    [0, 40],
  ];

function build(ring: readonly XY[], top: number, year: number | null = 2017): Group {
  const builder = new FacadeBuilder();
  builder.add({
    ring,
    foot: -1.2,
    base: 0,
    top,
    style: coreStyle(eraOf(year, top), palette),
    seed: 0.4,
    name: "",
    body: null,
    own: true,
  });
  return builder.finish(palette, "facade");
}
function mesh(group: Group, name: string): Mesh {
  const found = group.getObjectByName(name);
  if (!(found instanceof Mesh)) throw new Error(`missing ${name}`);
  return found;
}
// Area of the upward faces lying exactly on the roof plane.
function roofArea(group: Group, top: number): number {
  const { geometry } = mesh(group, "facade-trim"),
    position = geometry.getAttribute("position"),
    index = geometry.index;
  let total = 0;
  for (let i = 0; index && i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if ([a, b, c].some((v) => Math.abs(position.getY(v) - top - 0.02) > 1e-3)) continue;
    total +=
      ((position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a)) -
        (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a))) /
      2;
  }
  return total;
}

test("the approval year and height choose the facade family, and an unknown year stays modern", () => {
  expect(eraOf(1986, 40)).toBe("painted");
  expect(eraOf(1996, 60)).toBe("panel");
  expect(eraOf(2009, 60)).toBe("panel");
  expect(eraOf(2017, 80)).toBe("modern");
  expect(eraOf(null, 80)).toBe("modern");
  expect(eraOf(1990, 160)).toBe("tower");
});

test("a neighbour's mapped use decides its windows", () => {
  const of = (kind: string, height: number): number =>
    neighbourStyle(
      { id: "n", name: "", kind, height, ring: L_SHAPE, heightSource: "test", source: "test" },
      palette,
      0.3,
    ).front;
  expect(of("school", 16)).toBe(LAYOUT.school);
  expect(of("commercial", 18)).toBe(LAYOUT.ribbon);
  expect(of("office", 80)).toBe(LAYOUT.curtain);
  expect(of("house", 9)).toBe(LAYOUT.villa);
  expect(of("apartments", 45)).toBe(LAYOUT.living);
  expect(of("apartments", 12)).toBe(LAYOUT.villa);
});

test("floors follow the height and rooms fill the wall exactly", () => {
  expect(floorsOf(2.95 * 25)).toBe(25);
  expect(floorsOf(1)).toBe(1);
  for (const layout of [LAYOUT.living, LAYOUT.back])
    for (const length of [4, 8.9, 9, 13, 34, 62]) {
      const lines = bayLines(layout, length);
      expect(lines[0]).toBe(0);
      expect(lines.at(-1)).toBeCloseTo(length, 6);
      expect(lines.every((u, i) => i === 0 || u > (lines[i - 1] ?? 0))).toBe(true);
    }
});

test("living rooms face south and the short ends stay nearly blank", () => {
  const edges = facadeEdges([
      [0, 0],
      [50, 0],
      [50, 12],
      [0, 12],
    ]),
    main = edges.find((edge) => edge.length === 50);
  if (!main) throw new Error("missing main wall");
  for (const edge of edges) {
    const layout = layoutOf(edge, main, coreStyle("modern", palette));
    if (edge.length === 12) expect(layout).toBe(LAYOUT.gable);
    // z grows to the south.
    else expect(layout).toBe(edge.normal[1] > 0 ? LAYOUT.living : LAYOUT.back);
  }
});

test("an L-shaped roof covers the outline only, whichever way the outline was drawn", () => {
  for (const ring of [L_SHAPE, [...L_SHAPE].reverse()])
    expect(roofArea(build(ring, 30), 30)).toBeCloseTo(Math.abs(area(L_SHAPE)), 2);
});

test("every face points the way its normal says, so no wall is lit from the wrong side", () => {
  for (const year of [1986, 2003, 2017]) {
    const group = build([...L_SHAPE].reverse(), 44, year);
    for (const name of ["facade-walls", "facade-trim", "facade-relief"]) {
      const { geometry } = mesh(group, name),
        p = geometry.getAttribute("position"),
        n = geometry.getAttribute("normal"),
        index = geometry.index;
      if (!index) throw new Error("missing index");
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)],
          u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const,
          v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
        const dot =
          (u[1] * v[2] - u[2] * v[1]) * n.getX(a) +
          (u[2] * v[0] - u[0] * v[2]) * n.getY(a) +
          (u[0] * v[1] - u[1] * v[0]) * n.getZ(a);
        expect(dot).toBeGreaterThanOrEqual(-1e-6);
      }
    }
  }
});

test("published complexes keep their outline and height under the new facades", async () => {
  for (const id of ["xi", "a13202312", "a13585402"]) {
    const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json()),
      cores = world.buildings.filter((building: SpatialBuilding) => building.kind === "core"),
      before = JSON.stringify(cores);
    for (const building of cores.slice(0, 12)) {
      const group = build(building.ring, building.height),
        walls = mesh(group, "facade-walls"),
        box = new Box3().setFromObject(walls),
        xs = building.ring.map((p) => p[0]),
        zs = building.ring.map((p) => p[1]);
      expect(box.min.x).toBeCloseTo(Math.min(...xs), 3);
      expect(box.max.x).toBeCloseTo(Math.max(...xs), 3);
      expect(box.min.z).toBeCloseTo(Math.min(...zs), 3);
      expect(box.max.z).toBeCloseTo(Math.max(...zs), 3);
      // The wall goes on only as a parapet above the measured height.
      expect(box.max.y - building.height).toBeCloseTo(1.1, 3);
      for (const name of ["facade-walls", "facade-trim"]) {
        const position = mesh(group, name).geometry.getAttribute("position");
        if (!(position instanceof BufferAttribute)) throw new Error("unexpected attribute");
        expect(position.array.every(Number.isFinite)).toBe(true);
      }
    }
    expect(JSON.stringify(cores)).toBe(before);
  }
});
