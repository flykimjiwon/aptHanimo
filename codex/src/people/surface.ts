import { type Group, InstancedMesh, Mesh, Vector3 } from "three";
import type { XY } from "../spatial/types";

const CELL = 8;
// Drawn surfaces people can stand on.
const FLOORS: ReadonlySet<string> = new Set([
  "island-ground",
  "island-source-paths",
  "town-ground",
  "town-roads",
]);

// Height of what is actually drawn at a point. The elevation grid alone is not enough: paths,
// kerbs and the triangulated ground sit a few centimetres to decimetres away from it.
export class SurfaceIndex {
  private readonly triangles: number[] = [];
  private readonly cells = new Map<number, number[]>();
  constructor(root: Group) {
    root.updateMatrixWorld(true);
    const floors: Mesh[] = [];
    root.traverse((object) => {
      if (!FLOORS.has(object.name)) return;
      object.traverse((child) => {
        if (child instanceof Mesh && !(child instanceof InstancedMesh)) floors.push(child);
      });
    });
    const v = [new Vector3(), new Vector3(), new Vector3()] as const;
    for (const mesh of floors) {
      const position = mesh.geometry.getAttribute("position"),
        index = mesh.geometry.getIndex(),
        count = index ? index.count : position.count;
      for (let i = 0; i < count; i += 3) {
        v.forEach((corner, k) => {
          corner
            .fromBufferAttribute(position, index ? index.getX(i + k) : i + k)
            .applyMatrix4(mesh.matrixWorld);
        });
        const [a, b, c] = v,
          area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
        if (Math.abs(area) < 1e-4) continue;
        const id = this.triangles.length;
        this.triangles.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        const x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL),
          z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
        for (let x = Math.floor(Math.min(a.x, b.x, c.x) / CELL); x <= x1; x++)
          for (let z = Math.floor(Math.min(a.z, b.z, c.z) / CELL); z <= z1; z++) {
            const key = (x + 4096) * 8192 + z + 4096,
              cell = this.cells.get(key);
            if (cell) cell.push(id);
            else this.cells.set(key, [id]);
          }
      }
    }
  }
  heightAt(point: XY): number | null {
    const [x, z] = point,
      t = this.triangles;
    let best: number | null = null;
    for (const i of this.cells.get(
      (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096,
    ) ?? []) {
      const ax = t[i] ?? 0,
        ay = t[i + 1] ?? 0,
        az = t[i + 2] ?? 0,
        bx = (t[i + 3] ?? 0) - ax,
        bz = (t[i + 5] ?? 0) - az,
        cx = (t[i + 6] ?? 0) - ax,
        cz = (t[i + 8] ?? 0) - az,
        area = bx * cz - cx * bz,
        u = ((x - ax) * cz - cx * (z - az)) / area,
        w = (bx * (z - az) - (x - ax) * bz) / area;
      if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const y = ay + u * ((t[i + 4] ?? 0) - ay) + w * ((t[i + 7] ?? 0) - ay);
      if (best === null || y > best) best = y;
    }
    return best;
  }
}
