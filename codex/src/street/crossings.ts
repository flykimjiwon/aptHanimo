import type { XY } from "../spatial/types";
import type { Street } from "./data";
import type { RoadMap, RoadPiece } from "./roads";

export type Crossing = {
  readonly id: string;
  readonly center: XY;
  readonly road: RoadPiece;
  // Metres along the road that the stripes cover.
  readonly depth: number;
  readonly signals: boolean;
};
// Puts each mapped crossing on the drawn road it belongs to. A crossing without a road next to
// it (for example on a path that is not drawn) is left out.
export function layCrossings(street: Street, roads: RoadMap): readonly Crossing[] {
  const out: Crossing[] = [];
  for (const { id, position, signals } of street.crossings) {
    const found = roads.nearest(position, 6);
    if (!found) continue;
    const { piece, at } = found;
    // The same crossing mapped twice, as two points on one road.
    if (out.some((c) => Math.hypot(c.center[0] - at[0], c.center[1] - at[1]) < 3.5)) continue;
    out.push({ id, center: at, road: piece, depth: piece.width >= 8 ? 4 : 3, signals });
  }
  return out;
}
export type SignalPost = {
  readonly position: XY;
  // Direction the lights face.
  readonly facing: XY;
};
// People wait at both kerbs and look across; drivers see theirs past the stripes.
export function signalPosts(
  crossings: readonly Crossing[],
  street: Street,
  roads: RoadMap,
): { readonly walk: readonly SignalPost[]; readonly road: readonly SignalPost[] } {
  const walk: SignalPost[] = [],
    road: SignalPost[] = [],
    oneway = new Set(street.oneway);
  const drive = (center: XY, piece: RoadPiece, past: number): void => {
    for (const way of oneway.has(piece.way) ? [1] : [1, -1]) {
      const d: XY = [piece.along[0] * way, piece.along[1] * way],
        r: XY = [piece.right[0] * way, piece.right[1] * way],
        off = piece.width / 2 + 0.55,
        position: XY = [center[0] + d[0] * past + r[0] * off, center[1] + d[1] * past + r[1] * off];
      if (roads.edge(position) < 0.2) continue;
      if (
        road.some((o) => Math.hypot(o.position[0] - position[0], o.position[1] - position[1]) < 9)
      )
        continue;
      road.push({ position, facing: [-d[0], -d[1]] });
    }
  };
  for (const { center, road: piece, depth, signals } of crossings) {
    if (!signals) continue;
    for (const side of [1, -1]) {
      const r: XY = [piece.right[0] * side, piece.right[1] * side],
        off = piece.width / 2 + 0.7,
        aside = (depth / 2 + 0.45) * side,
        position: XY = [
          center[0] + r[0] * off + piece.along[0] * aside,
          center[1] + r[1] * off + piece.along[1] * aside,
        ];
      if (roads.edge(position) > 0.2) walk.push({ position, facing: [-r[0], -r[1]] });
    }
    if (piece.width >= 8) drive(center, piece, depth / 2 + 1.6);
  }
  for (const { position } of street.signals) {
    const found = roads.nearest(position, 8, 8);
    if (found) drive(found.at, found.piece, found.piece.width / 2 + 1);
  }
  return { walk, road };
}
