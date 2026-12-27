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
  // Metres from the centre to the pavement on the right and on the left. More than half the road
  // where two carriageways lie side by side and are crossed in one go; null when no pavement
  // can be reached because another road is in the way.
  readonly reach: readonly [right: number, left: number] | null;
};
// How far a crossing may be moved along its road, off the drawn asphalt of a junction. The map
// has the spot; how wide the roads around it are drawn is an estimate.
const SLIDE = 10,
  // Wider islands between two carriageways are a place to wait of their own.
  ISLAND = 6,
  FURTHEST = 45;
type Spot = { readonly center: XY; readonly road: RoadPiece };
const parallel = (a: RoadPiece, b: RoadPiece, least = 0.8): boolean =>
  a.way === b.way || Math.abs(a.along[0] * b.along[0] + a.along[1] * b.along[1]) > least;
// Carriageways side by side. A turning lane leaves at an angle and is crossed on its own.
const ALONGSIDE = 0.96;

// Metres from the centre of a crossing to the pavement on one side.
function pavement(
  spot: Spot,
  side: 1 | -1,
  roads: RoadMap,
  others: readonly Spot[],
): number | null {
  const { center, road } = spot,
    { along, right } = road;
  let off = road.width / 2;
  while (off < FURTHEST) {
    // The next carriageway has a crossing in line with this one.
    const next = others.find((other) => {
      const x = other.center[0] - center[0],
        z = other.center[1] - center[1],
        out = (x * right[0] + z * right[1]) * side;
      return (
        other !== spot &&
        out + other.road.width / 2 > off + 0.01 &&
        out - other.road.width / 2 - off < ISLAND &&
        Math.abs(x * along[0] + z * along[1]) < 4 &&
        parallel(road, other.road, ALONGSIDE)
      );
    });
    if (next) {
      const x = next.center[0] - center[0],
        z = next.center[1] - center[1];
      off = (x * right[0] + z * right[1]) * side + next.road.width / 2;
      continue;
    }
    const under = roads.under([
      center[0] + right[0] * side * (off + 0.5),
      center[1] + right[1] * side * (off + 0.5),
    ]);
    if (under.length === 0) return off;
    if (!under.every((piece) => parallel(road, piece))) return null;
    off += 0.5;
  }
  return null;
}
// The spot on the road closest to where the crossing is mapped that has a pavement on both sides.
function settle(at: XY, road: RoadPiece, roads: RoadMap): Spot {
  const spots: { readonly spot: Spot; readonly moved: number }[] = [];
  for (const piece of roads.around(at)) {
    if (piece.way !== road.way) continue;
    const from = (at[0] - piece.a[0]) * piece.along[0] + (at[1] - piece.a[1]) * piece.along[1];
    for (let shift = -SLIDE; shift <= SLIDE; shift++) {
      const s = from + shift;
      if (s < 0 || s > piece.length) continue;
      const center: XY = [piece.a[0] + piece.along[0] * s, piece.a[1] + piece.along[1] * s],
        moved = Math.hypot(center[0] - at[0], center[1] - at[1]);
      if (moved <= SLIDE) spots.push({ spot: { center, road: piece }, moved });
    }
  }
  spots.sort((a, b) => a.moved - b.moved);
  // Best with the whole width of the stripes clear of other roads, else at least their middle.
  const free = [road.width >= 8 ? 2 : 1.5, 0].flatMap(
    (half) =>
      spots.find(({ spot: { center, road: piece } }) =>
        [-half, half].every((aside) => {
          const line: Spot = {
            center: [center[0] + piece.along[0] * aside, center[1] + piece.along[1] * aside],
            road: piece,
          };
          return ([1, -1] as const).every((side) => pavement(line, side, roads, []) !== null);
        }),
      ) ?? [],
  )[0];
  return free?.spot ?? { center: at, road };
}

// Puts each mapped crossing on the drawn road it belongs to. A crossing without a road next to
// it (for example on a path that is not drawn) is left out.
export function layCrossings(street: Street, roads: RoadMap): readonly Crossing[] {
  const spots: (Spot & { readonly id: string; readonly signals: boolean })[] = [];
  for (const { id, position, signals } of street.crossings) {
    const found = roads.nearest(position, 6);
    if (!found) continue;
    const spot = settle(found.at, found.piece, roads),
      { center } = spot;
    // The same crossing mapped twice, as two points on one road.
    if (spots.some((c) => Math.hypot(c.center[0] - center[0], c.center[1] - center[1]) < 3.5))
      continue;
    spots.push({ ...spot, id, signals });
  }
  return spots.map((spot): Crossing => {
    const { id, center, road } = spot,
      right = pavement(spot, 1, roads, spots),
      left = pavement(spot, -1, roads, spots),
      // Lights on one carriageway hold for the other: both are crossed in one go.
      signals = spots.some((other) => {
        const x = other.center[0] - center[0],
          z = other.center[1] - center[1],
          out = x * road.right[0] + z * road.right[1];
        return (
          other.signals &&
          (other === spot ||
            (Math.abs(x * road.along[0] + z * road.along[1]) < 4 &&
              out < (right ?? 0) &&
              out > -(left ?? 0) &&
              parallel(road, other.road, ALONGSIDE)))
        );
      });
    return {
      id,
      center,
      road,
      depth: road.width >= 8 ? 4 : 3,
      signals,
      reach: right === null || left === null ? null : [right, left],
    };
  });
}
// Metres to go from a spot, in the direction `way` along its road, to be clear of the stripes of
// every crossing there: two of them often lie side by side.
export function beyond(
  center: XY,
  road: RoadPiece,
  way: 1 | -1,
  past: number,
  crossings: readonly Crossing[],
): number {
  let metres = past;
  for (let moved = true; moved; ) {
    moved = false;
    for (const other of crossings) {
      const x = other.center[0] - center[0],
        z = other.center[1] - center[1],
        ahead = (x * road.along[0] + z * road.along[1]) * way,
        half = other.depth / 2 + 1.5;
      if (!parallel(road, other.road) || Math.abs(ahead - metres) >= half) continue;
      if (Math.abs(x * road.right[0] + z * road.right[1]) > road.width / 2) continue;
      metres = ahead + half + 0.1;
      moved = true;
    }
  }
  return metres;
}
export type SignalPost = {
  readonly position: XY;
  // Direction the lights face.
  readonly facing: XY;
  readonly road: RoadPiece;
  readonly crossing: string | null;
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
  const drive = (center: XY, piece: RoadPiece, clear: number, crossing: string | null): void => {
    for (const way of oneway.has(piece.way) ? ([1] as const) : ([1, -1] as const)) {
      const d: XY = [piece.along[0] * way, piece.along[1] * way],
        r: XY = [piece.right[0] * way, piece.right[1] * way],
        past = beyond(center, piece, way, clear, crossings),
        off = piece.width / 2 + 0.55,
        position: XY = [center[0] + d[0] * past + r[0] * off, center[1] + d[1] * past + r[1] * off];
      if (roads.edge(position) < 0.2) continue;
      if (
        road.some((o) => Math.hypot(o.position[0] - position[0], o.position[1] - position[1]) < 9)
      )
        continue;
      road.push({ position, facing: [-d[0], -d[1]], road: piece, crossing });
    }
  };
  for (const { id, center, road: piece, depth, signals, reach } of crossings) {
    if (!signals) continue;
    for (const side of [1, -1]) {
      const r: XY = [piece.right[0] * side, piece.right[1] * side],
        off = (reach?.[side > 0 ? 0 : 1] ?? piece.width / 2) + 0.7,
        aside = (depth / 2 + 0.45) * side,
        position: XY = [
          center[0] + r[0] * off + piece.along[0] * aside,
          center[1] + r[1] * off + piece.along[1] * aside,
        ];
      // Two carriageways crossed in one go share their posts.
      const known = walk.some(
        (o) =>
          Math.hypot(o.position[0] - position[0], o.position[1] - position[1]) < 4 &&
          o.facing[0] * r[0] + o.facing[1] * r[1] < -0.5,
      );
      if (roads.edge(position) > 0.2 && !known)
        walk.push({ position, facing: [-r[0], -r[1]], road: piece, crossing: id });
    }
    if (piece.width >= 8) drive(center, piece, depth / 2 + 1.6, id);
  }
  for (const { position } of street.signals) {
    const found = roads.nearest(position, 8, 8);
    if (found) drive(found.at, found.piece, found.piece.width / 2 + 1, null);
  }
  return { walk, road };
}

// Where a stop's sign stands: at the edge of the road it is mapped on or beside, on its own side.
export function kerbside(
  roads: RoadMap,
  position: XY,
  beyond = 0.7,
): { readonly at: XY; readonly road: RoadPiece } | null {
  const found = roads.nearest(position, 14);
  if (!found) return null;
  const { piece } = found,
    across =
      (position[0] - piece.a[0]) * piece.right[0] + (position[1] - piece.a[1]) * piece.right[1],
    shift = (across < 0 ? -1 : 1) * (piece.width / 2 + beyond) - across;
  return {
    at: [position[0] + piece.right[0] * shift, position[1] + piece.right[1] * shift],
    road: piece,
  };
}
