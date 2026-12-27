import { insideRing } from "../island/site";
import { pointSegmentDistance, projectOnSegment } from "../scene/segment-clearance";
import type { SpatialWorld, XY } from "../spatial/types";

const CELL = 16;
const key = (x: number, z: number): number =>
  (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048;

// Building outlines with a lookup grid, for keeping people out of walls. Exact up to one metre
// away from a wall.
export class Walls {
  private readonly cells = new Map<number, (readonly XY[])[]>();
  constructor(world: SpatialWorld) {
    for (const { ring } of world.buildings) {
      const xs = ring.map((p) => p[0]),
        zs = ring.map((p) => p[1]);
      for (let x = Math.min(...xs) - 1; ; x += CELL) {
        x = Math.min(x, Math.max(...xs) + 1);
        for (let z = Math.min(...zs) - 1; ; z += CELL) {
          z = Math.min(z, Math.max(...zs) + 1);
          const cell = key(x, z),
            rings = this.cells.get(cell);
          if (!rings) this.cells.set(cell, [ring]);
          else if (!rings.includes(ring)) rings.push(ring);
          if (z >= Math.max(...zs) + 1) break;
        }
        if (x >= Math.max(...xs) + 1) break;
      }
    }
  }
  private nearest(
    p: XY,
  ): { readonly on: XY; readonly metres: number; readonly inside: boolean } | null {
    let on: XY | null = null,
      metres = Infinity,
      inside = false;
    for (const ring of this.cells.get(key(p[0], p[1])) ?? []) {
      const within = insideRing(p, ring);
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length] ?? a,
          away = pointSegmentDistance(p, a, b);
        // A wall one stands inside of counts before any other.
        if (inside && !within) return;
        if (away < metres || (within && !inside)) {
          metres = away;
          on = projectOnSegment(p, a, b);
          inside = within;
        }
      });
    }
    return on ? { on, metres, inside } : null;
  }
  blocked(p: XY, clearance = 0.45): boolean {
    const wall = this.nearest(p);
    return wall !== null && (wall.inside || wall.metres < clearance);
  }
  // True when a building stands on the straight line between two points.
  between(a: XY, b: XY): boolean {
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let i = 0; i <= count; i++)
      if (this.blocked([a[0] + ((b[0] - a[0]) * i) / count, a[1] + ((b[1] - a[1]) * i) / count], 0))
        return true;
    return false;
  }
  // The point itself, or the closest place beside the wall that is in its way.
  clear(p: XY, clearance = 0.5): XY {
    const wall = this.nearest(p);
    if (!wall || (!wall.inside && wall.metres >= clearance)) return p;
    const turn = wall.inside ? -1 : 1,
      x = (p[0] - wall.on[0]) * turn,
      z = (p[1] - wall.on[1]) * turn,
      length = Math.hypot(x, z);
    if (length < 1e-6) return p;
    return [wall.on[0] + (x / length) * clearance, wall.on[1] + (z / length) * clearance];
  }
}
