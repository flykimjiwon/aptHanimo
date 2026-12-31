import { expect, test } from "bun:test";
import {
  BoxGeometry,
  type BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { pointSegmentDistance } from "../scene/segment-clearance";
import { parseSpatial } from "../spatial/load";
import { siteFor } from "../village/sites";
import { islandGarden } from "./garden";
import { scatter } from "./kit";
import { addFar, applyLevels, hideBelow, levelGeometries, showBelow, TINY } from "./levels";
import { PALETTES } from "./palettes";
import { gardenPaths, pathRuns } from "./paths";
import { insideRing, islandHeight, islandPaths } from "./site";

const load = async (id: string) =>
  parseSpatial(await Bun.file(`${import.meta.dir}/../../public/worlds/${id}.json`).json());

test("paths of the largest complex stay light and still reach every mapped piece", async () => {
  const index = await Bun.file(`${import.meta.dir}/../../public/worlds/index.json`).json(),
    ids: string[] = index.worlds.map((world: { id: string }) => world.id);
  let most = { id: "", count: 0 };
  for (const id of ids.slice(0, 12)) {
    const world = await load(id),
      count = islandPaths(world, siteFor(world)).length;
    if (count > most.count) most = { id, count };
  }
  const world = await load(most.id),
    segments = islandPaths(world, siteFor(world)),
    group = gardenPaths(world, PALETTES.garden, segments);
  let triangles = 0;
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry: BufferGeometry = object.geometry;
    triangles += (geometry.index?.count ?? geometry.getAttribute("position").count) / 3;
  });
  expect(triangles).toBeGreaterThan(segments.length);
  expect(triangles).toBeLessThan(segments.length * 8 + 200);
  const runs = pathRuns(segments, (p) => islandHeight(world, p)),
    lines = runs.flatMap(({ points }) =>
      points.slice(1).map((b, i) => [points[i] ?? b, b] as const),
    );
  for (const { from, to } of segments)
    for (const p of [from, to])
      expect(lines.some(([a, b]) => pointSegmentDistance(p, a, b) < 0.06)).toBe(true);
});
test("far shapes replace near ones when small on screen and are thrown away with them", () => {
  const near = new BoxGeometry(),
    far = new BoxGeometry(),
    mesh = new Mesh(near),
    small = new Mesh(new BoxGeometry()),
    root = new Group().add(mesh, small);
  addFar(mesh, far, 10);
  hideBelow(small, 4);
  applyLevels(root, 3);
  expect(mesh.geometry).toBe(far);
  expect(small.visible).toBe(false);
  applyLevels(root, 20);
  expect(mesh.geometry).toBe(near);
  expect(small.visible).toBe(true);
  expect(levelGeometries(root).map((shape) => shape.uuid)).toEqual([near.uuid, far.uuid]);
});
test("a mesh with several lighter shapes shows the one made for the widest view that applies", () => {
  const near = new BoxGeometry(),
    far = new BoxGeometry(),
    tiny = new BoxGeometry(),
    mesh = new Mesh(near);
  addFar(mesh, tiny, TINY);
  addFar(mesh, far, 10);
  expect(applyLevels(mesh, 40)).toBe(false);
  expect(mesh.geometry).toBe(near);
  expect(applyLevels(mesh, 3)).toBe(true);
  expect(mesh.geometry).toBe(far);
  expect(applyLevels(mesh, 2)).toBe(false);
  expect(applyLevels(mesh, 0.6)).toBe(true);
  expect(mesh.geometry).toBe(tiny);
  expect(levelGeometries(new Group().add(mesh))).toEqual([near, tiny, far]);
});
test("something shown only between two scales is hidden on either side", () => {
  const mesh = new Mesh(new BoxGeometry());
  showBelow(mesh, 5);
  hideBelow(mesh, TINY);
  const shown = (scale: number): boolean => {
    applyLevels(mesh, scale);
    return mesh.visible;
  };
  expect([8, 3, 0.6].map(shown)).toEqual([false, true, false]);
});
test("a large complex seen whole gets the lightest shape in one batch, or nothing", () => {
  const matrices = Array.from({ length: 30 }, (_, i) =>
      new Matrix4().makeTranslation(i * 20, 0, 0),
    ),
    shapes = { geometry: new BoxGeometry(), far: new BoxGeometry(), tiny: new BoxGeometry() },
    kept = new Group(),
    dropped = new Group();
  scatter(kept, { ...shapes, material: new MeshStandardMaterial(), matrices });
  // No lightest shape: the slot is left out where the others show theirs.
  scatter(dropped, {
    geometry: shapes.geometry,
    far: shapes.far,
    gone: TINY,
    material: new MeshStandardMaterial(),
    matrices,
  });
  const drawn = (group: Group, scale: number): InstancedMesh[] => {
    applyLevels(group, scale);
    return group.children.filter(
      (child): child is InstancedMesh => child.visible && child instanceof InstancedMesh,
    );
  };
  expect(drawn(kept, 0.6).map((mesh) => [mesh.count, mesh.geometry])).toEqual([[30, shapes.tiny]]);
  expect(drawn(kept, 3).map((mesh) => [mesh.count, mesh.geometry])).toEqual([[30, shapes.far]]);
  expect(drawn(dropped, 0.6)).toEqual([]);
  expect(drawn(dropped, 3).map((mesh) => [mesh.count, mesh.geometry])).toEqual([[30, shapes.far]]);
  expect(drawn(dropped, 40).reduce((sum, mesh) => sum + mesh.count, 0)).toBe(30);
});
test("copies are drawn block by block up close and all at once from afar", () => {
  const group = new Group(),
    near = new BoxGeometry(),
    far = new BoxGeometry(),
    matrices = Array.from({ length: 30 }, (_, i) => new Matrix4().makeTranslation(i * 20, 0, 0));
  scatter(group, { geometry: near, far, material: new MeshStandardMaterial(), matrices });
  const shown = () =>
    group.children.filter((child) => child.visible && child instanceof InstancedMesh);
  for (const [scale, shape] of [
    [40, near],
    [2, far],
  ] as const) {
    applyLevels(group, scale);
    const meshes = shown().map((child) => child as InstancedMesh);
    expect(meshes.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(30);
    expect(meshes.every((mesh) => mesh.geometry === shape)).toBe(true);
    expect(meshes.length === 1).toBe(scale === 2);
  }
});
test("nothing is planted through a building that stands inside a complex", async () => {
  // This complex has shops and schools within its outline.
  const world = await load("a13527203"),
    garden = islandGarden(world, PALETTES.garden, siteFor(world), null),
    matrix = new Matrix4();
  let trees = 0;
  garden.traverse((object) => {
    if (!(object instanceof InstancedMesh)) return;
    for (let i = 0; i < object.count; i++) {
      object.getMatrixAt(i, matrix);
      const p = [matrix.elements[12], matrix.elements[14]] as const;
      trees++;
      expect(world.buildings.some((b) => insideRing(p, b.ring))).toBe(false);
    }
  });
  expect(trees).toBeGreaterThan(100);
});
