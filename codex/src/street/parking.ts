import { insideRing, ringClearance } from "../island/site";
import type { SpatialBuilding, XY } from "../spatial/types";
import type { Crossing } from "./crossings";
import { type RoadMap, seeded } from "./roads";

export const CAR_KINDS = ["sedan", "suv", "compact", "van", "truck"] as const;
export type CarKind = (typeof CAR_KINDS)[number];
export type ParkedCar = {
  readonly position: XY;
  readonly facing: XY;
  readonly kind: CarKind;
  readonly color: string;
};
// Mostly white, black and grey, as on Korean streets.
const PAINTS = [
  "#f2f3f1",
  "#f2f3f1",
  "#f2f3f1",
  "#1c1f22",
  "#1c1f22",
  "#6d7378",
  "#8f969a",
  "#b9bdbd",
  "#33404d",
  "#24406a",
  "#7c2323",
  "#d8d2c2",
] as const;
function car(position: XY, facing: XY): ParkedCar {
  const [x, z] = position,
    pick = seeded(x + 3, z),
    kind: CarKind =
      pick < 0.38
        ? "sedan"
        : pick < 0.72
          ? "suv"
          : pick < 0.88
            ? "compact"
            : pick < 0.95
              ? "van"
              : "truck",
    paint = PAINTS[Math.floor(seeded(z, x) * PAINTS.length)] ?? "#f2f3f1";
  return {
    position,
    facing,
    kind,
    color: kind === "truck" ? (pick > 0.975 ? "#3f6fa8" : "#f2f3f1") : paint,
  };
}
export type Walls = (p: XY, clearance: number) => boolean;
export function wallsOf(buildings: readonly SpatialBuilding[]): Walls {
  const boxes = buildings.map(({ ring }) => ({
    ring,
    minX: Math.min(...ring.map((p) => p[0])),
    maxX: Math.max(...ring.map((p) => p[0])),
    minZ: Math.min(...ring.map((p) => p[1])),
    maxZ: Math.max(...ring.map((p) => p[1])),
  }));
  return (p, clearance) =>
    boxes.some(
      (b) =>
        p[0] > b.minX - clearance &&
        p[0] < b.maxX + clearance &&
        p[1] > b.minZ - clearance &&
        p[1] < b.maxZ + clearance &&
        (insideRing(p, b.ring) || ringClearance(p, b.ring) < clearance),
    );
}

// Cars left along side streets outside the complex. Which streets really have parked cars is not
// in the map: this is staging, so none are put inside a complex or on main roads.
export function parkAlong(
  roads: RoadMap,
  crossings: readonly Crossing[],
  keepClear: readonly XY[],
  site: readonly XY[],
  walls: Walls,
  drawn: (p: XY) => boolean,
): ParkedCar[] {
  const out: ParkedCar[] = [],
    near = (p: XY, q: XY, metres: number): boolean =>
      Math.abs(p[0] - q[0]) < metres && Math.hypot(p[0] - q[0], p[1] - q[1]) < metres;
  for (const piece of roads.pieces) {
    if (piece.width < 4 || piece.width > 8 || piece.length < 14) continue;
    const mid: XY = [(piece.a[0] + piece.b[0]) / 2, (piece.a[1] + piece.b[1]) / 2];
    // Side streets take turns: some have a row on one side, some have none.
    const mood = seeded(Math.round(mid[0]), Math.round(mid[1]));
    if (mood < 0.3) continue;
    const side = mood > 0.65 ? 1 : -1,
      off = piece.width / 2 - (piece.width >= 6 ? 0.95 : 0.5);
    for (let s = 7; s < piece.length - 6; s += 5.9) {
      const p: XY = [
        piece.a[0] + piece.along[0] * s + piece.right[0] * off * side,
        piece.a[1] + piece.along[1] * s + piece.right[1] * off * side,
      ];
      if (seeded(p[0], p[1]) < 0.45 || !drawn(p) || insideRing(p, site)) continue;
      const on: XY = [piece.a[0] + piece.along[0] * s, piece.a[1] + piece.along[1] * s];
      if (roads.junction(on, piece, 5.5) || crossings.some((c) => near(c.center, p, 8))) continue;
      if (keepClear.some((q) => near(q, p, 11)) || out.some((o) => near(o.position, p, 5.2)))
        continue;
      const front: XY = [p[0] + piece.along[0] * 2, p[1] + piece.along[1] * 2],
        back: XY = [p[0] - piece.along[0] * 2, p[1] - piece.along[1] * 2];
      if ([p, front, back].some((q) => walls(q, 1.25))) continue;
      out.push(car(p, [piece.along[0] * side, piece.along[1] * side]));
    }
  }
  return out;
}

export type ParkingLot = {
  readonly ring: readonly XY[];
  readonly lines: readonly (readonly [XY, XY])[];
  readonly cars: readonly ParkedCar[];
};
const BAY = 2.5,
  DEPTH = 5,
  AISLE = 6;
// Surface car parks at their mapped outlines. Bays and how full they are is staging.
export function layLot(ring: readonly XY[], walls: Walls): ParkingLot {
  let longest = 0,
    along: XY = [1, 0];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (!b) return;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length > longest) {
      longest = length;
      along = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    }
  });
  const across: XY = [-along[1], along[0]],
    us = ring.map((p) => p[0] * along[0] + p[1] * along[1]),
    vs = ring.map((p) => p[0] * across[0] + p[1] * across[1]),
    at = (u: number, v: number): XY => [along[0] * u + across[0] * v, along[1] * u + across[1] * v],
    lines: (readonly [XY, XY])[] = [],
    cars: ParkedCar[] = [],
    maxU = Math.max(...us) - 0.4,
    maxV = Math.max(...vs) - 0.4;
  let v = Math.min(...vs) + 0.4;
  for (let row = 0; v + DEPTH <= maxV; row++) {
    for (let u = Math.min(...us) + 0.4; u + BAY <= maxU; u += BAY) {
      const corners = [at(u, v), at(u + BAY, v), at(u + BAY, v + DEPTH), at(u, v + DEPTH)] as const;
      if (corners.some((p) => !insideRing(p, ring)) || corners.some((p) => walls(p, 0.4))) continue;
      const [a, b, c, d] = corners;
      lines.push([a, d], [b, c]);
      // The closed end of a bay faces away from its aisle.
      lines.push(row % 2 === 0 ? [a, b] : [d, c]);
      const middle = at(u + BAY / 2, v + DEPTH / 2);
      if (seeded(middle[0], middle[1]) < 0.42) continue;
      const nose = seeded(middle[1], middle[0]) < 0.75 ? 1 : -1;
      cars.push(car(middle, [across[0] * nose, across[1] * nose]));
    }
    v += DEPTH + (row % 2 === 0 ? AISLE : 0);
  }
  return { ring, lines, cars };
}
