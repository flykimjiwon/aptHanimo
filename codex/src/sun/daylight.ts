import { heightAt } from "../spatial/height";
import type { SpatialBuilding, SpatialWorld, XY } from "../spatial/types";

// How long the sun reaches the main face of each building of a complex on the shortest day of
// the year, with the shadows of every building of the world and of the ground itself. Which
// walls make up that face is told at `faces`. It is an estimate: heights that
// the map does not give are assumed ones, buildings past the edge of the world cast no shadow
// here, and where windows are is not known.
export type Daylight = {
  readonly id: string;
  // Hours of direct sun between FROM and TO, a sixth, half and five sixths of the way up.
  readonly low: number;
  readonly middle: number;
  readonly high: number;
  // Which way the measured face looks. A block that runs north to south has two, east and west.
  readonly side: Side;
};
export type Side = "남" | "남동" | "동" | "북동" | "북" | "북서" | "서" | "남서" | "동·서";
export type DaylightReport = {
  readonly buildings: readonly Daylight[];
  // Hours looked at: the window below.
  readonly of: number;
  // How many buildings of the world could cast a shadow, and how many of those have a height
  // or a number of floors on the map rather than an assumed one.
  readonly around: number;
  readonly surveyed: number;
  // The same of the complex's own buildings.
  readonly own: number;
  readonly ownSurveyed: number;
};
// Solar time on the winter solstice. In Seoul the clock runs about half an hour ahead of it.
export const FROM = 9,
  TO = 15,
  STEP = 1 / 6;
const TILT = (-23.44 * Math.PI) / 180,
  // An outline this many times as long as it is deep is a slab block.
  SLAB = 2,
  FRONT = Math.cos((35 * Math.PI) / 180);

// Unit vector towards the sun (x east, y up, z south) at an hour of solar time.
export function sunDirection(
  latitude: number,
  hour: number,
  tilt = TILT,
): [number, number, number] {
  const phi = (latitude * Math.PI) / 180,
    angle = ((hour - 12) * 15 * Math.PI) / 180,
    up = Math.sin(phi) * Math.sin(tilt) + Math.cos(phi) * Math.cos(tilt) * Math.cos(angle),
    south = Math.cos(tilt) * Math.cos(angle) * Math.sin(phi) - Math.sin(tilt) * Math.cos(phi),
    west = Math.cos(tilt) * Math.sin(angle);
  return [-west, up, south];
}
// A height that the map states, as against one assumed for want of it.
export const surveyed = (building: SpatialBuilding): boolean =>
  /^OSM height tag|building:levels/.test(building.heightSource);

type Mass = {
  readonly ring: readonly XY[];
  readonly top: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
};
// Where a ray along the ground first enters an outline, in metres; Infinity when it never does.
export function entry(ring: readonly XY[], from: XY, dx: number, dz: number): number {
  let first = Infinity,
    crossings = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const ex = b[0] - a[0],
      ez = b[1] - a[1],
      cross = dx * ez - dz * ex;
    if (Math.abs(cross) < 1e-9) continue;
    const t = ((a[0] - from[0]) * ez - (a[1] - from[1]) * ex) / cross,
      s = ((a[0] - from[0]) * dz - (a[1] - from[1]) * dx) / cross;
    if (t < 0 || s < 0 || s >= 1) continue;
    crossings++;
    if (t < first) first = t;
  }
  // An odd number of walls ahead: the ray starts inside.
  return crossings % 2 === 1 ? 0 : first;
}

export type Wall = {
  readonly at: XY;
  readonly out: XY;
  readonly south: number;
  readonly length: number;
};
// The walls that are measured. A slab block looks out of its two long faces, so the one turned
// more to the south is taken, and both when it runs north to south: its short south end is a
// gable, not where its homes look out. A tower has homes all round, so its walls within sixty
// degrees of south are taken, or failing those the ones turned most to the south.
function faces(walls: readonly Wall[]): Wall[] {
  // How long the outline is against how deep, from the spread of its walls about their middle.
  const total = walls.reduce((sum, wall) => sum + wall.length, 0),
    cx = walls.reduce((sum, wall) => sum + wall.at[0] * wall.length, 0) / total,
    cz = walls.reduce((sum, wall) => sum + wall.at[1] * wall.length, 0) / total;
  let xx = 0,
    zz = 0,
    xz = 0;
  for (const wall of walls) {
    const dx = wall.at[0] - cx,
      dz = wall.at[1] - cz;
    xx += dx * dx * wall.length;
    zz += dz * dz * wall.length;
    xz += dx * dz * wall.length;
  }
  const half = Math.hypot((xx - zz) / 2, xz),
    long = (xx + zz) / 2 + half,
    deep = Math.max(1e-6, (xx + zz) / 2 - half);
  if (Math.sqrt(long / deep) >= SLAB) {
    // Across the long axis, to whichever side is more to the south.
    const turn = Math.atan2(2 * xz, xx - zz) / 2,
      across: XY = [-Math.sin(turn), Math.cos(turn)],
      side: XY = across[1] >= 0 ? across : [-across[0], -across[1]],
      both = side[1] < 0.17,
      front = walls.filter((wall) => {
        const along = wall.out[0] * side[0] + wall.out[1] * side[1];
        return (both ? Math.abs(along) : along) > FRONT;
      });
    if (front.length > 0) return front;
  }
  const most = Math.max(...walls.map((wall) => wall.south));
  return walls.filter((wall) => wall.south >= Math.min(0.5, most - 0.05));
}

// The walls of a building that its homes are taken to look out of, in pieces of at most a third
// of a long wall, each a step outside the outline.
export function wallsOf(building: SpatialBuilding): Wall[] {
  const { ring } = building,
    turn = ring.reduce((sum, a, i) => {
      const b = ring[(i + 1) % ring.length] ?? a;
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0),
    walls: Wall[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (!b) return;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 4) return;
    // Outward, whichever way round the outline was drawn.
    const side = turn > 0 ? 1 : -1,
      out: XY = [((b[1] - a[1]) / length) * side, (-(b[0] - a[0]) / length) * side];
    for (const share of length > 24 ? [0.25, 0.5, 0.75] : [0.5])
      walls.push({
        at: [
          a[0] + (b[0] - a[0]) * share + out[0] * 0.3,
          a[1] + (b[1] - a[1]) * share + out[1] * 0.3,
        ],
        out,
        south: out[1],
        length: length / (length > 24 ? 3 : 1),
      });
  });
  return walls.length === 0 ? [] : faces(walls);
}

export function daylight(world: SpatialWorld): DaylightReport {
  const base = (ring: readonly XY[]): number =>
      Math.max(...ring.map((p) => heightAt(world, p[0], p[1]))),
    masses: Mass[] = world.buildings.map((building) => {
      const xs = building.ring.map((p) => p[0]),
        zs = building.ring.map((p) => p[1]);
      return {
        ring: building.ring,
        top: base(building.ring) + building.height,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
    }),
    highest = Math.max(...masses.map((mass) => mass.top)),
    // The highest ground of the world: past where a ray clears it, no hill can stand in its way.
    peak = world.elevation.values.reduce((most, value) => Math.max(most, value), -Infinity),
    suns: [number, number, number][] = [];
  for (let hour = FROM + STEP / 2; hour < TO; hour += STEP)
    suns.push(sunDirection(world.origin.latitude, hour));
  const { minX, maxX, minZ, maxZ } = world.bounds;
  // True when nothing stands between a point and the sun.
  const lit = (from: XY, y: number, sun: readonly [number, number, number]): boolean => {
    const flat = Math.hypot(sun[0], sun[2]);
    if (sun[1] <= 0.01 || flat < 1e-6) return false;
    const dx = sun[0] / flat,
      dz = sun[2] / flat,
      rise = sun[1] / flat,
      // Past this distance the ray is above every roof.
      reach = (highest - y) / rise,
      endX = from[0] + dx * reach,
      endZ = from[1] + dz * reach,
      loX = Math.min(from[0], endX),
      hiX = Math.max(from[0], endX),
      loZ = Math.min(from[1], endZ),
      hiZ = Math.max(from[1], endZ);
    for (const mass of masses) {
      if (mass.maxX < loX || mass.minX > hiX || mass.maxZ < loZ || mass.minZ > hiZ) continue;
      if (mass.top <= y) continue;
      const at = entry(mass.ring, from, dx, dz);
      if (at <= reach && mass.top > y + at * rise) return false;
    }
    // The ground itself: a hill to the south takes the low winter sun.
    const over = (peak - y) / rise;
    for (let at = 20; at < over; at += 20) {
      const x = from[0] + dx * at,
        z = from[1] + dz * at;
      if (x < minX || x > maxX || z < minZ || z > maxZ) break;
      if (heightAt(world, x, z) > y + at * rise) return false;
    }
    return true;
  };
  const buildings: Daylight[] = [];
  for (const building of world.buildings) {
    if (building.kind !== "core") continue;
    const { ring } = building,
      facing = wallsOf(building);
    if (facing.length === 0) continue;
    const foot = base(ring),
      total = facing.reduce((sum, wall) => sum + wall.length, 0),
      hours = (share: number): number => {
        const y = foot + building.height * share;
        let sum = 0;
        for (const wall of facing) {
          let steps = 0;
          for (const sun of suns)
            if (sun[0] * wall.out[0] + sun[2] * wall.out[1] > 0.02 && lit(wall.at, y, sun)) steps++;
          sum += steps * STEP * wall.length;
        }
        return Number((sum / total).toFixed(1));
      };
    const east = facing.reduce((sum, wall) => sum + wall.out[0] * wall.length, 0) / total,
      south = facing.reduce((sum, wall) => sum + wall.out[1] * wall.length, 0) / total;
    buildings.push({
      id: building.id,
      low: hours(1 / 6),
      middle: hours(0.5),
      high: hours(5 / 6),
      // Two faces back to back cancel one another out.
      side:
        Math.hypot(east, south) < 0.4
          ? "동·서"
          : sideOf(Math.round((Math.atan2(east, south) * 180) / Math.PI)),
    });
  }
  const own = world.buildings.filter((building) => building.kind === "core");
  return {
    buildings,
    of: TO - FROM,
    around: world.buildings.length - own.length,
    surveyed: world.buildings.filter(surveyed).length - own.filter(surveyed).length,
    own: own.length,
    ownSurveyed: own.filter(surveyed).length,
  };
}
// The side of a building by its bearing from south (east positive), in eight parts of the compass.
export function sideOf(bearing: number): Exclude<Side, "동·서"> {
  const sides = ["남", "남동", "동", "북동", "북", "북서", "서", "남서"] as const;
  return sides[((Math.round(bearing / 45) % 8) + 8) % 8] ?? "남";
}
