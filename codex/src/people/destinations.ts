import type { IslandNavigation } from "../island/site";
import type { SpatialWorld, XY } from "../spatial/types";
import { kerbside } from "../street/crossings";
import type { RoadMap } from "../street/roads";
import type { StreetGraph, StreetReach, StreetStart, StreetWalk } from "./streets";
import { Trail } from "./trail";
import type { WorldTransit } from "./transit";

export const KINDS = {
  subway: "지하철",
  bus: "버스",
  school: "학교",
  park: "공원",
  mart: "마트",
} as const;
export type DestinationKind = keyof typeof KINDS;
// Room left in front of a stair or a stop sign.
const SHORT: Readonly<Partial<Record<DestinationKind, number>>> = { subway: 5.4, bus: 1 };
export type Destination = {
  readonly id: string;
  readonly kind: DestinationKind;
  readonly name: string;
  // True when the walk ends on the nearest mapped street, not at a door.
  readonly nearby: boolean;
  readonly walk: StreetWalk;
  // Metres of the walk if main roads were crossed at the nearest corner, given when the mapped
  // crossings lead a long way round: a crossing may be missing from the map.
  readonly shortcut: number | null;
};
// A way round this much longer than the way straight over is worth telling.
const ROUND = { metres: 100, share: 0.25 } as const;

// Links the place where people stand to the streets around it. Gates are not in the data, so
// the way out is the island's own walkable ground up to the nearest mapped ways.
export function streetStarts(
  graph: StreetGraph,
  navigation: IslandNavigation,
  position: XY,
): StreetStart[] {
  const starts: StreetStart[] = [],
    // Ways out that lead over a main road first, used only when there is no other.
    spare: StreetStart[] = [],
    tried: { readonly at: XY; readonly apart: number }[] = [];
  for (const [node, away] of graph.near(position, 260)) {
    const p = graph.nodes[node];
    if (!p || tried.some(({ at, apart }) => Math.hypot(p[0] - at[0], p[1] - at[1]) < apart))
      continue;
    if (away < 2) return [{ node, points: [position], metres: away }];
    const door = navigation.passable(p, "walk") ? p : navigation.nearestPassable(p, "walk", 16),
      // The last steps from the complex's ground to the street do not lead through a building.
      open = door !== null && !graph.walls.between(door, p),
      path = door && open ? navigation.path(position, door, "walk") : null;
    // Looking for a way is slow, so the surroundings of a place without one are left out too.
    if (!path) {
      if (door) tried.push({ at: p, apart: 20 });
      continue;
    }
    const points: XY[] = [...path, p].filter((point, i, all) => {
        const last = all[i - 1];
        return !last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.05;
      }),
      start = { node, points, metres: points.length > 1 ? new Trail(points).length : 0 },
      quiet = graph.over(points) < 8;
    tried.push({ at: p, apart: quiet ? 45 : 6 });
    (quiet ? starts : spare).push(start);
    if (starts.length >= 8 || starts.length + spare.length >= 14) break;
  }
  if (starts.length > 0) return starts;
  if (spare.length > 0) return spare;
  const nearest = graph.near(position, 400)[0];
  return nearest ? [{ node: nearest[0], points: [position], metres: nearest[1] }] : [];
}

function kindOf(id: string): DestinationKind | null {
  const base = id.split("-")[0] ?? "";
  if (base === "station" || base === "sang") return "subway";
  if (base === "park") return "park";
  if (base === "mart") return "mart";
  return base === "home" ? null : "school";
}

// `direct` are the ways of the same people if they walked straight over every road.
export function destinations(
  world: SpatialWorld,
  transit: WorldTransit,
  reach: StreetReach,
  roads: RoadMap,
  direct: StreetReach | null = null,
): Destination[] {
  const out: Destination[] = [];
  const add = (
    id: string,
    kind: DestinationKind,
    name: string,
    position: XY,
  ): Destination | null => {
    const beside = kind === "subway" || kind === "bus" ? 25 : 6,
      walk = reach.to(position, beside, SHORT[kind] ?? 0);
    // A walk that ends far from its destination would be misleading.
    if (!walk || walk.gap > 120) return null;
    const over = direct?.to(position, beside, SHORT[kind] ?? 0) ?? null,
      saved = over && over.gap <= walk.gap + 10 ? walk.metres - over.metres : 0;
    return {
      id,
      kind,
      name,
      nearby: walk.gap > 25 || (walk.gap > 6 && kind !== "subway" && kind !== "bus"),
      walk,
      shortcut:
        over && saved >= ROUND.metres && saved >= walk.metres * ROUND.share ? over.metres : null,
    };
  };
  const closest = (items: (Destination | null)[]): Destination[] =>
    items.filter((item) => item !== null).sort((a, b) => a.walk.metres - b.walk.metres);
  const exits = closest(
    transit.subway.map((exit) =>
      add(
        exit.id,
        "subway",
        `${exit.name}${exit.ref ? ` ${exit.ref}번 출구` : " 출입구"}`,
        exit.position,
      ),
    ),
  );
  // The closest exit of each station, for up to two stations.
  for (const exit of exits) {
    const station = exit.name.split(" ")[0];
    if (out.length < 2 && !out.some((d) => d.name.split(" ")[0] === station)) out.push(exit);
  }
  const stops = closest(
    transit.bus.map((stop) =>
      add(
        stop.id,
        "bus",
        `${stop.name} 정류장`,
        kerbside(roads, stop.position)?.at ?? stop.position,
      ),
    ),
  );
  for (const stop of stops)
    if (out.filter((d) => d.kind === "bus").length < 2 && !out.some((d) => d.name === stop.name))
      out.push(stop);
  for (const poi of world.pois) {
    const kind = kindOf(poi.id);
    // Private academies are sometimes mapped as schools; they are not where children enrol.
    if (kind === "school" && poi.name.endsWith("학원")) continue;
    if (!kind || (kind === "subway" && exits.length > 0)) continue;
    const name = kind === "subway" && !poi.name.endsWith("역") ? `${poi.name}역` : poi.name,
      item = add(poi.id, kind, name, poi.position);
    if (item) out.push(item);
  }
  return out.sort((a, b) => a.walk.metres - b.walk.metres);
}
