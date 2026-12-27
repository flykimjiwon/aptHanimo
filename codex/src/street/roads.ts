import { pointSegmentDistance, projectOnSegment } from "../scene/segment-clearance";
import type { SpatialWorld, XY } from "../spatial/types";

// One straight piece of a mapped road, with the direction it was drawn in.
export type RoadPiece = {
  readonly way: string;
  readonly a: XY;
  readonly b: XY;
  readonly width: number;
  readonly length: number;
  readonly along: XY;
  // To the right of someone facing `along`; traffic keeps to this side in Korea.
  readonly right: XY;
};
const CELL = 24;
// Finer grid for the many "is this asphalt" questions: one lookup answers each of them.
const TILE = 8;
const tile = (x: number, z: number): number =>
  (Math.floor(x / TILE) + 4096) * 8192 + Math.floor(z / TILE) + 4096;

export const wayOf = (id: string): string => id.replace(/-\d+$/, "");
export const seeded = (x: number, z: number): number => {
  const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

// Mapped roads with a lookup grid. Widths are the estimates already used to draw them.
export class RoadMap {
  readonly pieces: readonly RoadPiece[];
  private readonly cells = new Map<string, RoadPiece[]>();
  private readonly tiles = new Map<number, RoadPiece[]>();
  constructor(world: SpatialWorld) {
    const pieces: RoadPiece[] = [];
    for (const path of world.paths) {
      if (path.kind !== "road") continue;
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1],
          b = path.points[i];
        if (!a || !b) continue;
        const dx = b[0] - a[0],
          dz = b[1] - a[1],
          length = Math.hypot(dx, dz);
        if (length < 0.05) continue;
        const piece: RoadPiece = {
          way: wayOf(path.id),
          a,
          b,
          width: path.width,
          length,
          along: [dx / length, dz / length],
          right: [-dz / length, dx / length],
        };
        pieces.push(piece);
        this.pave(piece);
        const steps = Math.ceil(length / (CELL / 2)),
          seen = new Set<string>();
        for (let j = 0; j <= steps; j++) {
          const key = `${Math.floor((a[0] + (dx * j) / steps) / CELL)}:${Math.floor((a[1] + (dz * j) / steps) / CELL)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const cell = this.cells.get(key);
          if (cell) cell.push(piece);
          else this.cells.set(key, [piece]);
        }
      }
    }
    this.pieces = pieces;
  }
  private pave(piece: RoadPiece): void {
    const { a, along, right, width, length } = piece,
      seen = new Set<number>();
    for (let s = 0; ; s = Math.min(length, s + TILE / 2)) {
      for (let w = -width / 2; ; w = Math.min(width / 2, w + TILE / 2)) {
        const key = tile(a[0] + along[0] * s + right[0] * w, a[1] + along[1] * s + right[1] * w);
        if (!seen.has(key)) {
          seen.add(key);
          const list = this.tiles.get(key);
          if (list) list.push(piece);
          else this.tiles.set(key, [piece]);
        }
        if (w >= width / 2) break;
      }
      if (s >= length) break;
    }
  }
  // Width of the widest road whose asphalt lies under the point, 0 on open ground. `except`
  // leaves out one way, `inset` ignores that much at the edges.
  widthAt(p: XY, except = "", inset = 0.05): number {
    let widest = 0;
    for (const { way, a, along, right, width, length } of this.tiles.get(tile(p[0], p[1])) ?? []) {
      if (width <= widest || way === except) continue;
      const x = p[0] - a[0],
        z = p[1] - a[1],
        s = x * along[0] + z * along[1];
      if (s < 0 || s > length) continue;
      if (Math.abs(x * right[0] + z * right[1]) < width / 2 - inset) widest = width;
    }
    return widest;
  }
  // Roads that may pass within one cell (24 m) of the point.
  around(p: XY): ReadonlySet<RoadPiece> {
    const out = new Set<RoadPiece>(),
      cx = Math.floor(p[0] / CELL),
      cz = Math.floor(p[1] / CELL);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let z = cz - 1; z <= cz + 1; z++)
        for (const piece of this.cells.get(`${x}:${z}`) ?? []) out.add(piece);
    return out;
  }
  nearest(
    p: XY,
    reach: number,
    minWidth = 0,
  ): { readonly piece: RoadPiece; readonly at: XY } | null {
    let best: RoadPiece | null = null,
      least = reach;
    for (const piece of this.around(p)) {
      if (piece.width < minWidth) continue;
      const metres = pointSegmentDistance(p, piece.a, piece.b);
      if (metres < least) {
        least = metres;
        best = piece;
      }
    }
    return best ? { piece: best, at: projectOnSegment(p, best.a, best.b) } : null;
  }
  // Metres from the point to the edge of the nearest road; negative on the road itself.
  edge(p: XY): number {
    let least = CELL;
    for (const piece of this.around(p))
      least = Math.min(least, pointSegmentDistance(p, piece.a, piece.b) - piece.width / 2);
    return least;
  }
  // Every piece whose asphalt lies under the point.
  under(p: XY): RoadPiece[] {
    return (this.tiles.get(tile(p[0], p[1])) ?? []).filter(({ a, along, right, width, length }) => {
      const x = p[0] - a[0],
        z = p[1] - a[1],
        s = x * along[0] + z * along[1];
      return s >= 0 && s <= length && Math.abs(x * right[0] + z * right[1]) < width / 2 - 0.05;
    });
  }
  // True on the asphalt of any road.
  paved(p: XY): boolean {
    return this.widthAt(p) > 0;
  }
  // True where a different road's surface already covers the point, as with two carriageways
  // that are mapped side by side.
  covered(p: XY, piece: RoadPiece): boolean {
    for (const other of this.around(p)) {
      if (other.way === piece.way) continue;
      const x = p[0] - other.a[0],
        z = p[1] - other.a[1],
        s = x * other.along[0] + z * other.along[1];
      if (s < 0.5 || s > other.length - 0.5) continue;
      if (Math.abs(x * other.right[0] + z * other.right[1]) < other.width / 2 - 0.35) return true;
    }
    return false;
  }
  // True where another road joins or crosses, so paint and parked cars keep clear of it.
  junction(p: XY, piece: RoadPiece, clear: number): boolean {
    for (const other of this.around(p)) {
      if (other === piece) continue;
      const turn = Math.abs(other.along[0] * piece.along[0] + other.along[1] * piece.along[1]);
      if (turn > 0.86) continue;
      if (pointSegmentDistance(p, other.a, other.b) < other.width / 2 + clear) return true;
    }
    return false;
  }
}
