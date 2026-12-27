import { ShapeUtils, Vector2 } from "three";
import type { XY } from "../spatial/types";
import { cutSide } from "./outline";

// The drawn ground is a lattice of flat triangles. Anything painted on it is cut along the same
// triangles, so that it lies exactly on the ground on every slope and never dips under it.
export type GroundGrid = {
  readonly minX: number;
  readonly minZ: number;
  readonly stepX: number;
  readonly stepZ: number;
  readonly nx: number;
  readonly nz: number;
  // Heights of the (nx + 1) × (nz + 1) lattice points, row by row along x.
  readonly heights: Float32Array;
};
type Box = {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
};

export function groundGrid(box: Box, step: number, heightAt: (p: XY) => number): GroundGrid {
  const nx = Math.max(1, Math.ceil((box.maxX - box.minX) / step)),
    nz = Math.max(1, Math.ceil((box.maxZ - box.minZ) / step)),
    stepX = (box.maxX - box.minX) / nx,
    stepZ = (box.maxZ - box.minZ) / nz,
    heights = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++)
      heights[j * (nx + 1) + i] = heightAt([box.minX + stepX * i, box.minZ + stepZ * j]);
  return { minX: box.minX, minZ: box.minZ, stepX, stepZ, nx, nz, heights };
}
// The same lattice with `cells` more cells on every side. Out there the ground keeps the height
// it has at the edge, and the lines of the two lattices fall on one another.
export function widerGrid(grid: GroundGrid, cells: number): GroundGrid {
  const nx = grid.nx + cells * 2,
    nz = grid.nz + cells * 2,
    heights = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++)
      heights[j * (nx + 1) + i] = latticeHeight(
        grid,
        Math.max(0, Math.min(grid.nx, i - cells)),
        Math.max(0, Math.min(grid.nz, j - cells)),
      );
  return {
    minX: grid.minX - grid.stepX * cells,
    minZ: grid.minZ - grid.stepZ * cells,
    stepX: grid.stepX,
    stepZ: grid.stepZ,
    nx,
    nz,
    heights,
  };
}
export function latticeHeight(grid: GroundGrid, i: number, j: number): number {
  return grid.heights[j * (grid.nx + 1) + i] ?? 0;
}
// Height of the drawn ground at a point: on its triangles, not on the smooth terrain under them.
export function groundHeight(grid: GroundGrid, p: XY): number {
  const i = Math.max(0, Math.min(grid.nx - 1, Math.floor((p[0] - grid.minX) / grid.stepX))),
    j = Math.max(0, Math.min(grid.nz - 1, Math.floor((p[1] - grid.minZ) / grid.stepZ)));
  return facet(grid, i, j, p)(p);
}
// Each cell is two triangles, split from its far-x corner to its far-z corner.
function facet(grid: GroundGrid, i: number, j: number, inside: XY): (p: XY) => number {
  const x0 = grid.minX + grid.stepX * i,
    z0 = grid.minZ + grid.stepZ * j,
    a = latticeHeight(grid, i, j),
    b = latticeHeight(grid, i + 1, j),
    c = latticeHeight(grid, i + 1, j + 1),
    d = latticeHeight(grid, i, j + 1),
    u = (p: XY) => (p[0] - x0) / grid.stepX,
    v = (p: XY) => (p[1] - z0) / grid.stepZ;
  return u(inside) + v(inside) <= 1
    ? (p) => a + (b - a) * u(p) + (d - a) * v(p)
    : (p) => c + (d - c) * (1 - u(p)) + (b - c) * (1 - v(p));
}
const SLIVER = 1e-4;
// A flat outline laid on the ground, `lift` metres above it, as triangles (x, y, z each).
// Parts outside the lattice are left out. Returns the area laid, in square metres.
export function drape(
  grid: GroundGrid,
  ring: readonly XY[],
  holes: readonly (readonly XY[])[],
  lift: number,
  out: number[],
): number {
  const points = [...ring, ...holes.flat()],
    faces = ShapeUtils.triangulateShape(
      ring.map((p) => new Vector2(p[0], p[1])),
      holes.map((hole) => hole.map((p) => new Vector2(p[0], p[1]))),
    );
  let laid = 0;
  const emit = (part: readonly XY[], height: (p: XY) => number): void => {
    const first = part[0];
    if (!first) return;
    for (let k = 1; k + 1 < part.length; k++) {
      const q = part[k],
        r = part[k + 1];
      if (!q || !r) continue;
      const turn = (q[1] - first[1]) * (r[0] - first[0]) - (q[0] - first[0]) * (r[1] - first[1]);
      if (Math.abs(turn) < SLIVER) continue;
      laid += Math.abs(turn) / 2;
      // Facing up, whichever way round the outline was drawn.
      for (const p of turn > 0 ? [first, q, r] : [first, r, q])
        out.push(p[0], height(p) + lift, p[1]);
    }
  };
  for (const face of faces) {
    const triangle = face.flatMap((index) => {
      const p = points[index];
      return p ? [p] : [];
    });
    if (triangle.length < 3) continue;
    const xs = triangle.map((p) => p[0]),
      column = (x: number) =>
        Math.max(0, Math.min(grid.nx - 1, Math.floor((x - grid.minX) / grid.stepX))),
      row = (z: number) =>
        Math.max(0, Math.min(grid.nz - 1, Math.floor((z - grid.minZ) / grid.stepZ)));
    for (let i = column(Math.min(...xs)); i <= column(Math.max(...xs)); i++) {
      const x0 = grid.minX + grid.stepX * i,
        x1 = x0 + grid.stepX,
        strip = cutSide(
          cutSide(triangle, (p) => p[0] - x0),
          (p) => x1 - p[0],
        );
      if (strip.length < 3) continue;
      const zs = strip.map((p) => p[1]);
      for (let j = row(Math.min(...zs)); j <= row(Math.max(...zs)); j++) {
        const z0 = grid.minZ + grid.stepZ * j,
          z1 = z0 + grid.stepZ,
          cell = cutSide(
            cutSide(strip, (p) => p[1] - z0),
            (p) => z1 - p[1],
          );
        if (cell.length < 3) continue;
        const near = (p: XY) => 1 - (p[0] - x0) / grid.stepX - (p[1] - z0) / grid.stepZ;
        emit(cutSide(cell, near), facet(grid, i, j, [x0, z0]));
        emit(
          cutSide(cell, (p) => -near(p)),
          facet(grid, i, j, [x1, z1]),
        );
      }
    }
  }
  return laid;
}
// A line of the given width, as one four-cornered outline per piece of it.
export function ribbon(points: readonly XY[], width: number): XY[][] {
  const out: XY[][] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (!a || !b) continue;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.05) continue;
    const x = ((b[0] - a[0]) / length) * (width / 2),
      z = ((b[1] - a[1]) / length) * (width / 2);
    // Half a width longer at both ends, so that a bend leaves no notch.
    out.push([
      [a[0] - x * 0.5 - z, a[1] - z * 0.5 + x],
      [b[0] + x * 0.5 - z, b[1] + z * 0.5 + x],
      [b[0] + x * 0.5 + z, b[1] + z * 0.5 - x],
      [a[0] - x * 0.5 + z, a[1] - z * 0.5 - x],
    ]);
  }
  return out;
}
