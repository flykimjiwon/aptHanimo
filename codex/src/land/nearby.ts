import { insideRing } from "../island/site";
import { pointSegmentDistance } from "../scene/segment-clearance";
import type { XY } from "../spatial/types";
import type { Land, LandArea } from "./data";
import { ringArea } from "./outline";

// What lies around a complex, read off the mapped outlines: the nearest parks and water, and how
// many playgrounds and pitches are close by. Distances are straight lines from the edge of the
// complex to the edge of the place, not walks. A place the map does not draw is not counted.
export type Box = {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
};
export type NearPlace = {
  readonly id: string;
  readonly kind: "park" | "water";
  // Null where the map gives the place no name.
  readonly name: string | null;
  readonly metres: number;
  // The part of the place towards the complex: its nearest point, and what to show of it.
  readonly at: XY;
  readonly box: Box;
  // False when the place lies past the edge of what can be drawn.
  readonly shown: boolean;
};
export type Nearby = {
  readonly parks: readonly NearPlace[];
  readonly water: NearPlace | null;
  readonly playgrounds: number;
  readonly pitches: number;
};
// Smaller patches of green without a name are planting, not somewhere to go.
const PARK = 1500,
  WATER = 150,
  // How far from the complex a playground or pitch still counts as close.
  CLOSE = 300,
  // How much of a long river is shown.
  SHOWN = 420;

// A river or a lake, as against a pond: the drawn town is taken as far as its bank.
export const BIG_WATER = 8000;
const SHORE = 400;

function apart(site: readonly XY[], ring: readonly XY[]): { metres: number; at: XY } {
  let metres = Infinity,
    at: XY = ring[0] ?? [0, 0];
  const edge = (from: readonly XY[], to: readonly XY[], keep: boolean): void => {
    for (const p of from)
      to.forEach((b, i) => {
        const a = to[(i + to.length - 1) % to.length];
        if (!a) return;
        const d = pointSegmentDistance(p, a, b);
        if (d >= metres) return;
        metres = d;
        if (keep) at = p;
        else {
          const x = b[0] - a[0],
            z = b[1] - a[1],
            length = x * x + z * z,
            t =
              length > 0
                ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / length))
                : 0;
          at = [a[0] + x * t, a[1] + z * t];
        }
      });
  };
  edge(ring, site, true);
  edge(site, ring, false);
  // One reaching into the other.
  if (ring.some((p) => insideRing(p, site)) || site.some((p) => insideRing(p, ring))) metres = 0;
  return { metres, at };
}
const middle = (ring: readonly XY[]): XY => [
  ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
  ring.reduce((sum, p) => sum + p[1], 0) / ring.length,
];

// `drawn` is how far the town can be drawn at all: places past it are told, not shown.
export function nearbyLand(site: readonly XY[], land: Land, drawn: Box | null = null): Nearby {
  const xs = site.map((p) => p[0]),
    zs = site.map((p) => p[1]),
    reach: Box = {
      minX: Math.min(...xs) - SHOWN,
      maxX: Math.max(...xs) + SHOWN,
      minZ: Math.min(...zs) - SHOWN,
      maxZ: Math.max(...zs) + SHOWN,
    },
    // What the complex has on its own ground is its landscaping, not the neighbourhood's.
    outside = land.areas.filter((area) => !insideRing(middle(area.ring), site)),
    places = new Map<string, { areas: LandArea[]; size: number }>();
  for (const area of outside) {
    if (area.kind !== "park" && area.kind !== "water") continue;
    // A park in several pieces, or a river in several outlines, is one place.
    const key = area.name ? `${area.kind}:${area.name}` : area.id,
      known = places.get(key) ?? { areas: [], size: 0 };
    known.areas.push(area);
    known.size += ringArea(area.ring);
    places.set(key, known);
  }
  const found: NearPlace[] = [];
  for (const { areas, size } of places.values()) {
    const first = areas[0];
    if (!first || (first.kind !== "park" && first.kind !== "water")) continue;
    if (size < (first.kind === "water" ? WATER : first.name ? WATER : PARK)) continue;
    let best = { metres: Infinity, at: [0, 0] as XY };
    for (const area of areas) {
      const next = apart(site, area.ring);
      if (next.metres < best.metres) best = next;
    }
    const points = areas.flatMap((area) => area.ring),
      px = points.map((p) => p[0]),
      pz = points.map((p) => p[1]);
    found.push({
      id: first.id,
      kind: first.kind,
      name: first.name ?? null,
      metres: best.metres,
      at: best.at,
      shown:
        !drawn ||
        (best.at[0] >= drawn.minX - 1 &&
          best.at[0] <= drawn.maxX + 1 &&
          best.at[1] >= drawn.minZ - 1 &&
          best.at[1] <= drawn.maxZ + 1),
      box: {
        minX: Math.max(reach.minX, Math.min(...px)),
        maxX: Math.min(reach.maxX, Math.max(...px)),
        minZ: Math.max(reach.minZ, Math.min(...pz)),
        maxZ: Math.min(reach.maxZ, Math.max(...pz)),
      },
    });
  }
  found.sort((a, b) => a.metres - b.metres || a.id.localeCompare(b.id));
  const close = (kind: LandArea["kind"]): number =>
    outside.filter((area) => area.kind === kind && apart(site, area.ring).metres <= CLOSE).length;
  return {
    parks: found.filter((place) => place.kind === "park").slice(0, 2),
    water: found.find((place) => place.kind === "water") ?? null,
    playgrounds: close("playground"),
    pitches: close("pitch"),
  };
}

// The stretch of bank of a river or lake close to the complex, or null when there is none.
export function shoreReach(site: readonly XY[], land: Land): Box | null {
  const near: XY[] = [];
  for (const area of land.areas) {
    if (area.kind !== "water" || ringArea(area.ring) < BIG_WATER) continue;
    const { metres } = apart(site, area.ring);
    if (metres > SHORE) continue;
    area.ring.forEach((b, i) => {
      const a = area.ring[(i + area.ring.length - 1) % area.ring.length];
      if (!a) return;
      const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
      for (let k = 0; k < count; k++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * k) / count, a[1] + ((b[1] - a[1]) * k) / count];
        let away = Infinity;
        site.forEach((q, j) => {
          const o = site[(j + site.length - 1) % site.length];
          if (o) away = Math.min(away, pointSegmentDistance(p, o, q));
        });
        if (away <= metres + 40) near.push(p);
      }
    });
  }
  if (near.length === 0) return null;
  const xs = near.map((p) => p[0]),
    zs = near.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
}
