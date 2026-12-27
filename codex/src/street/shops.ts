import { insideRing, ringClearance } from "../island/site";
import { type FacadeEdge, facadeEdges } from "../scene/facade-geometry";
import { pointSegmentDistance } from "../scene/segment-clearance";
import type { SpatialWorld } from "../spatial/types";
import type { ShopKind, Street } from "./data";
import type { RoadMap } from "./roads";

// Same width as the ground-floor bays that the wall shader draws.
const BAY = 4.4;
export const bays = (length: number): number => Math.max(1, Math.round(length / BAY));
export type ShopSign = {
  readonly id: string;
  readonly kind: ShopKind;
  readonly edge: FacadeEdge;
  // Middle of the sign in metres from the edge's left end (seen from outside), and the floor.
  readonly along: number;
  readonly floor: number;
};
// Kinds people usually find upstairs in a Korean street building. Which floor a shop is on is
// mostly missing from the map, so it is staging.
const UPSTAIRS: ReadonlySet<ShopKind> = new Set<ShopKind>([
  "병원",
  "치과",
  "학원",
  "미용실",
  "피부·네일",
  "호프",
  "상점",
]);
const REACH = 9;

// Hangs each mapped shop on the wall it is most likely entered from: close to the mapped point
// and towards a street. Shops with no building beside them are left out.
export function hangSigns(
  world: SpatialWorld,
  street: Street,
  roads: RoadMap,
): ReadonlyMap<string, readonly ShopSign[]> {
  const buildings = world.buildings
      .filter((b) => b.kind !== "core" && b.ring.length >= 3)
      .map((b) => ({
        b,
        minX: Math.min(...b.ring.map((p) => p[0])),
        maxX: Math.max(...b.ring.map((p) => p[0])),
        minZ: Math.min(...b.ring.map((p) => p[1])),
        maxZ: Math.max(...b.ring.map((p) => p[1])),
      })),
    out = new Map<string, ShopSign[]>(),
    edges = new Map<string, { readonly edge: FacadeEdge; readonly road: number }[]>(),
    used = new Set<string>();
  // Ground-floor kinds choose first.
  const order = [...street.shops].sort(
    (a, b) => Number(UPSTAIRS.has(a.kind)) - Number(UPSTAIRS.has(b.kind)),
  );
  for (const { id, kind, position: p } of order) {
    let home: (typeof buildings)[number]["b"] | null = null,
      least = REACH;
    for (const { b, minX, maxX, minZ, maxZ } of buildings) {
      if (p[0] < minX - REACH || p[0] > maxX + REACH || p[1] < minZ - REACH || p[1] > maxZ + REACH)
        continue;
      const metres = insideRing(p, b.ring) ? 0 : ringClearance(p, b.ring);
      if (metres < least) {
        least = metres;
        home = b;
      }
    }
    if (!home) continue;
    let walls = edges.get(home.id);
    if (!walls) {
      walls = facadeEdges(home.ring)
        .filter((edge) => edge.length >= 3)
        .map((edge) => ({ edge, road: Math.max(0, roads.edge(edge.center)) }));
      edges.set(home.id, walls);
    }
    const ranked = walls
        .map((wall) => ({
          ...wall,
          cost: pointSegmentDistance(p, wall.edge.start, wall.edge.end) + wall.road * 1.6,
        }))
        .sort((a, b) => a.cost - b.cost),
      floors = Math.max(1, Math.min(4, Math.round(home.height / 3.2)));
    search: for (const { edge, road } of ranked.slice(0, 2)) {
      if (road > 20) continue;
      const slots = bays(edge.length),
        width = edge.length / slots,
        right = [edge.normal[1], -edge.normal[0]] as const,
        from =
          (edge.end[0] - edge.start[0]) * right[0] + (edge.end[1] - edge.start[1]) * right[1] > 0
            ? edge.start
            : edge.end,
        u = (p[0] - from[0]) * right[0] + (p[1] - from[1]) * right[1],
        wanted = Math.max(0, Math.min(slots - 1, Math.floor(u / width)));
      for (let floor = UPSTAIRS.has(kind) && floors > 1 ? 1 : 0; floor < floors; floor++)
        for (let step = 0; step < slots; step++)
          for (const slot of step === 0 ? [wanted] : [wanted - step, wanted + step]) {
            const key = `${home.id}:${edge.index}:${floor}:${slot}`;
            if (slot < 0 || slot >= slots || used.has(key)) continue;
            used.add(key);
            const signs = out.get(home.id) ?? [];
            signs.push({ id, kind, edge, along: (slot + 0.5) * width, floor });
            out.set(home.id, signs);
            break search;
          }
    }
  }
  return out;
}
