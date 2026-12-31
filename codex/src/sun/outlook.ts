import { heightAt } from "../spatial/height";
import type { SpatialBuilding, SpatialWorld, XY } from "../spatial/types";
import { entry, type Side, sideOf, surveyed, wallsOf } from "./daylight";

// What stands in front of a floor of a building: looking straight out of its main face, how far
// the eye gets before another building rises above eye level. Like the hours of sun, this is an
// estimate from outlines and heights alone. It knows nothing of trees, of hills and buildings
// past the edge of the map, of which way a home's windows look, or of what the view is of.

// A storey, as the worlds are built: where the map gives no height, floors × 3 m is what was
// assumed, so the same number turns a height back into floors.
export const STOREY = 3;
// Eye level above the floor.
const EYE = 1.5;
// Half the angle looked across, and the step between two directions, in degrees.
export const HALF = 60,
  STEP = 5;
// Looking further than this is called open; no direction is followed past it.
export const OPEN = 300;

export type OutlookRay = {
  // Degrees to the right of straight ahead, seen from inside.
  readonly turn: number;
  // Metres to what stands in the way, at most OPEN.
  readonly metres: number;
  // The building in the way; null where the view is open, runs off the map or meets a hill.
  readonly blocker: string | null;
  readonly ends: "building" | "ground" | "edge" | "open";
};
export type OutlookFace = {
  readonly side: Exclude<Side, "동·서">;
  // The middle of the face, a step outside the wall, and the way it looks.
  readonly at: XY;
  readonly out: XY;
};
export type Outlook = {
  readonly id: string;
  readonly floor: number;
  readonly floors: number;
  // Eye level above the ground at the foot of the building, and above the sea.
  readonly eye: number;
  readonly y: number;
  readonly face: OutlookFace;
  readonly rays: readonly OutlookRay[];
  // Share of the directions that are open for OPEN metres or to the edge of the map.
  readonly open: number;
  // Share of those that stop at the edge of the map first: nothing is known past it.
  readonly unknown: number;
  // Mean distance over all directions, each counted up to OPEN.
  readonly mean: number;
  // The nearest building above eye level in any of the directions.
  readonly nearest: { readonly id: string; readonly metres: number; readonly turn: number } | null;
};

// Floors of a building by its height.
export const floorsOf = (building: SpatialBuilding): number =>
  Math.max(1, Math.round(building.height / STOREY));

// The face, or the two faces back to back, that a building's homes are taken to look out of:
// the same walls the hours of sun are measured on.
export function outlookFaces(building: SpatialBuilding): OutlookFace[] {
  const facing = wallsOf(building);
  if (facing.length === 0) return [];
  const groups: (typeof facing)[] = [];
  // Walls that look more or less the same way belong to one face.
  for (const wall of facing) {
    const group = groups.find((walls) => {
      const first = walls[0];
      return first !== undefined && first.out[0] * wall.out[0] + first.out[1] * wall.out[1] > 0;
    });
    if (group) group.push(wall);
    else groups.push([wall]);
  }
  return groups
    .map((walls) => {
      const total = walls.reduce((sum, wall) => sum + wall.length, 0),
        mean = (pick: (wall: (typeof walls)[number]) => number): number =>
          walls.reduce((sum, wall) => sum + pick(wall) * wall.length, 0) / total,
        east = mean((wall) => wall.out[0]),
        south = mean((wall) => wall.out[1]),
        size = Math.hypot(east, south) || 1,
        out: XY = [east / size, south / size],
        middle: XY = [mean((wall) => wall.at[0]), mean((wall) => wall.at[1])],
        // The wall nearest the middle of the face: the eye stands at a real wall, not inside a
        // bend of the outline.
        nearest = walls.reduce((best, wall) =>
          Math.hypot(wall.at[0] - middle[0], wall.at[1] - middle[1]) <
          Math.hypot(best.at[0] - middle[0], best.at[1] - middle[1])
            ? wall
            : best,
        );
      return {
        side: sideOf(Math.round((Math.atan2(east, south) * 180) / Math.PI)),
        at: [nearest.at[0] + out[0] * 0.5, nearest.at[1] + out[1] * 0.5] as XY,
        out,
        total,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 2)
    .map(({ side, at, out }) => ({ side, at, out }));
}

export function outlook(
  world: SpatialWorld,
  id: string,
  floor: number,
  faceIndex = 0,
): Outlook | null {
  const building = world.buildings.find((item) => item.id === id);
  if (!building) return null;
  const face = outlookFaces(building)[faceIndex];
  if (!face) return null;
  const floors = floorsOf(building),
    level = Math.min(floors, Math.max(1, Math.round(floor))),
    foot = Math.max(...building.ring.map((p) => heightAt(world, p[0], p[1]))),
    eye = (level - 1) * (building.height / floors) + EYE,
    y = foot + eye,
    { minX, maxX, minZ, maxZ } = world.bounds,
    masses = world.buildings
      .filter((item) => item.id !== id)
      .map((item) => {
        const xs = item.ring.map((p) => p[0]),
          zs = item.ring.map((p) => p[1]);
        return {
          id: item.id,
          ring: item.ring,
          top: Math.max(...item.ring.map((p) => heightAt(world, p[0], p[1]))) + item.height,
          minX: Math.min(...xs),
          maxX: Math.max(...xs),
          minZ: Math.min(...zs),
          maxZ: Math.max(...zs),
        };
      })
      // Only what rises above the eye can stand in the way of a level look.
      .filter((mass) => mass.top > y),
    rays: OutlookRay[] = [];
  for (let turn = -HALF; turn <= HALF; turn += STEP) {
    // To the right, seen from inside looking out: clockwise from above, with z to the south.
    const angle = (turn * Math.PI) / 180,
      dx = face.out[0] * Math.cos(angle) - face.out[1] * Math.sin(angle),
      dz = face.out[0] * Math.sin(angle) + face.out[1] * Math.cos(angle),
      endX = face.at[0] + dx * OPEN,
      endZ = face.at[1] + dz * OPEN;
    let metres = OPEN,
      blocker: string | null = null,
      ends: OutlookRay["ends"] = "open";
    for (const mass of masses) {
      if (
        mass.maxX < Math.min(face.at[0], endX) ||
        mass.minX > Math.max(face.at[0], endX) ||
        mass.maxZ < Math.min(face.at[1], endZ) ||
        mass.minZ > Math.max(face.at[1], endZ)
      )
        continue;
      const at = entry(mass.ring, face.at, dx, dz);
      if (at < metres) {
        metres = at;
        blocker = mass.id;
        ends = "building";
      }
    }
    // The ground: a hill that rises above the eye, and the edge of what the map holds.
    for (let at = 10; at < metres; at += 10) {
      const x = face.at[0] + dx * at,
        z = face.at[1] + dz * at;
      if (x < minX || x > maxX || z < minZ || z > maxZ) {
        metres = at;
        blocker = null;
        ends = "edge";
        break;
      }
      if (heightAt(world, x, z) > y) {
        metres = at;
        blocker = null;
        ends = "ground";
        break;
      }
    }
    rays.push({ turn, metres: Math.round(metres), blocker, ends });
  }
  const free = rays.filter((ray) => ray.ends === "open" || ray.ends === "edge"),
    blocked = rays.filter((ray) => ray.blocker !== null),
    // Of two as near as each other, the one more nearly straight ahead.
    nearest = blocked.reduce<OutlookRay | null>(
      (best, ray) =>
        !best ||
        ray.metres < best.metres ||
        (ray.metres === best.metres && Math.abs(ray.turn) < Math.abs(best.turn))
          ? ray
          : best,
      null,
    );
  return {
    id,
    floor: level,
    floors,
    eye: Number(eye.toFixed(1)),
    y,
    face,
    rays,
    open: free.length / rays.length,
    unknown: rays.filter((ray) => ray.ends === "edge").length / rays.length,
    mean: Math.round(rays.reduce((sum, ray) => sum + ray.metres, 0) / rays.length),
    nearest:
      nearest?.blocker != null
        ? { id: nearest.blocker, metres: nearest.metres, turn: nearest.turn }
        : null,
  };
}
// The lowest floor from which at least `share` of the directions are open; null when even the
// top floor does not reach it.
export function clearFrom(
  world: SpatialWorld,
  id: string,
  share: number,
  faceIndex = 0,
): number | null {
  const building = world.buildings.find((item) => item.id === id);
  if (!building) return null;
  for (let floor = 1; floor <= floorsOf(building); floor++) {
    const seen = outlook(world, id, floor, faceIndex);
    if (seen && seen.open >= share) return floor;
  }
  return null;
}
export { surveyed };
