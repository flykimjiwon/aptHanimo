import { heightAt } from "../spatial/height";
import type { SpatialPath, SpatialWorld, XY } from "../spatial/types";
import type { Crossing } from "../street/crossings";
import { RoadMap, wayOf } from "../street/roads";
import { type Gate, resample, rounded, Trail } from "./trail";
import { Walls } from "./walls";

type Edge = {
  readonly to: number;
  readonly metres: number;
  // Extra metres this step counts for when a way is chosen; never part of a stated distance.
  readonly extra: number;
  readonly steps: string;
  readonly crossing: Crossing | null;
  // Width of the road that is crossed here without a mapped crossing.
  readonly over: number;
};
export type StreetStart = {
  readonly node: number;
  readonly points: readonly XY[];
  readonly metres: number;
};
export type StreetWalk = {
  // The pavements, paths and crossings that are walked: this is what gets measured.
  readonly line: readonly XY[];
  readonly metres: number;
  readonly climb: number;
  readonly steps: number;
  // How far the last mapped way is from the destination point.
  readonly gap: number;
  readonly target: XY;
  // The same way with rounded corners, worked out when the walk is chosen.
  readonly trail: () => Trail;
};
// Metres from the edge of a road to the line people walk on, past the row of trees.
export const KERB = 1.8;
// Distance between the points that pavements and paths are made of.
const STATION = 6,
  STATION_PATH = 4;
// How far apart two pavements may be and still join, as around a corner.
const JOIN = 8;
// Steps count as a long detour for wheels, so they are used only when nothing else connects.
const STEPS_PENALTY = 40;
// The detour people accept to avoid walking over a road without a crossing. Alleys are simply
// walked over; main roads only where the map has no crossing anywhere near.
export const detour = (width: number): number =>
  width <= 0 ? 0 : width < 6 ? 6 : width < 8 ? 40 : width < 10 ? 120 : 300;
// Away from a corner people cross even an alley a little less readily.
const MID_BLOCK = 12;

class Heap {
  private readonly items: { readonly cost: number; readonly node: number }[] = [];
  push(cost: number, node: number): void {
    const items = this.items;
    items.push({ cost, node });
    let i = items.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1,
        a = items[up],
        b = items[i];
      if (!a || !b || a.cost <= b.cost) break;
      items[up] = b;
      items[i] = a;
      i = up;
    }
  }
  pop(): { readonly cost: number; readonly node: number } | undefined {
    const items = this.items,
      top = items[0],
      last = items.pop();
    if (!last || items.length === 0) return top;
    items[0] = last;
    let i = 0;
    for (;;) {
      let least = i;
      for (const child of [2 * i + 1, 2 * i + 2])
        if ((items[child]?.cost ?? Infinity) < (items[least]?.cost ?? Infinity)) least = child;
      if (least === i) return top;
      const a = items[i],
        b = items[least];
      if (!a || !b) return top;
      items[i] = b;
      items[least] = a;
      i = least;
    }
  }
}

// Total ascent along a line. The public elevation grid is coarse (about 20 m), so it is read
// every 20 m and averaged; the result is an estimate, not a survey.
export function climbAlong(world: SpatialWorld, line: readonly XY[]): number {
  if (line.length < 2) return 0;
  const raw = resample(line, 20).map((p) => heightAt(world, p[0], p[1])),
    smooth = raw.map((value, i) => ((raw[i - 1] ?? value) + value + (raw[i + 1] ?? value)) / 3);
  let climb = 0;
  for (let i = 1; i < smooth.length; i++)
    climb += Math.max(0, (smooth[i] ?? 0) - (smooth[i - 1] ?? 0));
  return climb;
}

export class StreetReach {
  constructor(
    private readonly graph: StreetGraph,
    private readonly starts: ReadonlyMap<number, StreetStart>,
    readonly cost: Float64Array,
    private readonly from: Int32Array,
  ) {}
  nodesTo(node: number): number[] {
    const nodes = [node];
    for (let at = this.from[node] ?? -1; at >= 0; at = this.from[at] ?? -1) nodes.push(at);
    return nodes.reverse();
  }
  // Route to the mapped way closest to `target`, continued to the target itself when it is
  // right beside the street (a bus stop), and left at the street otherwise (a school gate is
  // not in the data).
  // `short` stops the group that many metres before the target, in front of it.
  to(target: XY, beside = 15, short = 0): StreetWalk | null {
    let best = -1,
      score = Infinity;
    const around = this.graph.near(target, 160),
      closest = around[0]?.[1] ?? 0,
      // Something at the kerb is only reached on its own side of the road.
      spread = closest <= JOIN ? 3 : 30;
    for (const [node, away] of around) {
      // Sorted by distance: streets clearly further away than the closest one are not "there".
      if (away > closest + spread) break;
      const total = (this.cost[node] ?? Infinity) + away * 3;
      if (total < score) {
        score = total;
        best = node;
      }
    }
    if (best < 0 || !Number.isFinite(score)) return null;
    const nodes = this.nodesTo(best),
      start = this.starts.get(nodes[0] ?? -1)?.points ?? [],
      end = this.graph.nodes[best] ?? target,
      gap = Math.hypot(end[0] - target[0], end[1] - target[1]),
      line = this.graph.line(nodes, start);
    if (gap <= beside && gap > 0.5) line.finish(target, short);
    if (line.points.length < 2) return null;
    return {
      line: line.points,
      metres: new Trail(line.points).length,
      climb: climbAlong(this.graph.world, line.points),
      steps: line.steps,
      gap,
      target,
      trail: () => this.graph.trail(line),
    };
  }
}

// A way through the graph as points, with the steps between them that cross a road.
class Line {
  readonly points: XY[] = [];
  readonly crossings: { readonly at: number; readonly crossing: Crossing }[] = [];
  readonly openings: XY[] = [];
  steps = 0;
  push(p: XY): void {
    const last = this.points.at(-1);
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 0.05) this.points.push(p);
  }
  // Walks on to a target beside the line. One right next to it is passed at the walkers' own
  // distance from the road; `short` is how far before it they stop.
  finish(target: XY, short: number): void {
    const end = this.points.at(-1),
      before = this.points.at(-2);
    if (!end) return;
    const length = before ? Math.hypot(end[0] - before[0], end[1] - before[1]) : 0;
    if (before && length > 0.05) {
      const d: XY = [(end[0] - before[0]) / length, (end[1] - before[1]) / length],
        along = (target[0] - end[0]) * d[0] + (target[1] - end[1]) * d[1],
        aside = Math.abs((target[1] - end[1]) * d[0] - (target[0] - end[0]) * d[1]);
      if (aside < 4) {
        const stop: XY = [end[0] + d[0] * (along - short), end[1] + d[1] * (along - short)],
          kept = (this.crossings.at(-1)?.at ?? 0) + 2;
        while (this.points.length > kept) {
          const p = this.points.at(-1);
          if (!p || (p[0] - stop[0]) * d[0] + (p[1] - stop[1]) * d[1] < -0.5) break;
          this.points.pop();
        }
        this.push(stop);
        return;
      }
    }
    const gap = Math.hypot(target[0] - end[0], target[1] - end[1]);
    if (gap <= short + 0.5) return;
    const t = 1 - short / gap;
    this.push([end[0] + (target[0] - end[0]) * t, end[1] + (target[1] - end[1]) * t]);
  }
}

type Chain = {
  readonly path: SpatialPath;
  readonly sides: (number | null)[][];
  readonly marks: number[];
};

// Where people can walk: both pavements of every mapped road, the mapped paths, and the mapped
// crossings between them. Pavements are not in the data for most streets; they are assumed
// beside the drawn road, and the way around a building that stands closer than that.
export class StreetGraph {
  readonly nodes: XY[] = [];
  readonly roads: RoadMap;
  readonly walls: Walls;
  private readonly edges: Edge[][] = [];
  private readonly chainOf: number[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly main = new Set<number>();
  private readonly group: number[] = [];
  private chains = 0;
  constructor(
    readonly world: SpatialWorld,
    crossings: readonly Crossing[] = [],
    roads: RoadMap | null = null,
  ) {
    this.roads = roads ?? new RoadMap(world);
    this.walls = new Walls(world);
    const chains = world.paths.flatMap((path) => this.lay(path) ?? []);
    for (const crossing of crossings) this.cross(crossing);
    this.join();
    this.repair(chains);
    // Only the largest connected network is used; short pieces cut off by the map edge are not.
    const sizes = new Map<number, number>();
    this.nodes.forEach((_, i) => {
      const root = this.root(i);
      sizes.set(root, (sizes.get(root) ?? 0) + 1);
    });
    const largest = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
    this.nodes.forEach((_, i) => {
      if (this.root(i) === largest) this.main.add(i);
    });
  }
  private root(i: number): number {
    let at = i;
    while ((this.group[at] ?? at) !== at) {
      const up = this.group[at] ?? at;
      this.group[at] = this.group[up] ?? up;
      at = this.group[at] ?? at;
    }
    return at;
  }
  private cell(x: number, z: number): number {
    return (Math.floor(x / 20) + 2048) * 4096 + Math.floor(z / 20) + 2048;
  }
  private node(p: XY, chain: number): number {
    const id = this.nodes.push(p) - 1,
      cell = this.cell(p[0], p[1]),
      known = this.cells.get(cell);
    this.edges.push([]);
    this.group.push(id);
    this.chainOf.push(chain);
    if (known) known.push(id);
    else this.cells.set(cell, [id]);
    return id;
  }
  private link(
    a: number,
    b: number,
    options: { extra?: number; steps?: string; crossing?: Crossing; over?: number } = {},
  ): void {
    const p = this.nodes[a],
      q = this.nodes[b];
    if (!p || !q || a === b) return;
    const { extra = 0, steps = "", crossing = null, over = 0 } = options,
      metres = Math.hypot(p[0] - q[0], p[1] - q[1]);
    this.edges[a]?.push({ to: b, metres, extra, steps, crossing, over });
    this.edges[b]?.push({ to: a, metres, extra, steps, crossing, over });
    this.group[this.root(a)] = this.root(b);
  }
  // Width of the widest road between two points.
  private between(a: XY, b: XY): number {
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    let widest = 0;
    for (let i = 1; i < count; i++)
      widest = Math.max(
        widest,
        this.roads.widthAt([
          a[0] + ((b[0] - a[0]) * i) / count,
          a[1] + ((b[1] - a[1]) * i) / count,
        ]),
      );
    return widest;
  }
  // Width of the widest road a line leads over.
  over(line: readonly XY[]): number {
    return line.reduce((widest, p, i) => Math.max(widest, this.between(line[i - 1] ?? p, p)), 0);
  }
  // The points of one mapped way: two pavements for a road, one line for anything else.
  private lay(path: SpatialPath): Chain | null {
    if (path.points.length < 2) return null;
    const trail = new Trail(path.points);
    if (trail.length < 0.5) return null;
    const road = path.kind === "road",
      way = wayOf(path.id),
      half = path.width / 2,
      count = Math.max(1, Math.ceil(trail.length / (road ? STATION : STATION_PATH))),
      steps = path.kind === "steps" ? path.id : "",
      sides: (number | null)[][] = road ? [[], []] : [[]],
      marks: number[] = [];
    // Beside the road, closer where a building leaves less room, and on its edge where one
    // leaves none: how wide roads are drawn is an estimate.
    const offsets = [KERB, 1.2, 0.7, -0.5, ...(half <= 3 ? [0.3 - half] : [])].map(
      (extra) => half + extra,
    );
    sides.forEach((side, k) => {
      const chain = this.chains++;
      for (let i = 0; i <= count; i++) {
        const { x, z, heading } = trail.at((trail.length * i) / count);
        if (k === 0) marks.push((trail.length * i) / count);
        let found: XY | null = null;
        if (!road) found = this.roads.widthAt([x, z]) > 0 ? null : [x, z];
        else
          for (const offset of offsets) {
            const out = k === 0 ? offset : -offset,
              p: XY = [x - Math.cos(heading) * out, z + Math.sin(heading) * out];
            if (this.walls.blocked(p)) continue;
            // On another road's asphalt, or cut off by a bend of this one.
            const covered = this.roads.widthAt(p, offset > half ? "" : way, 0.1) > 0;
            if (!covered) found = p;
            break;
          }
        side.push(found ? this.node(found, chain) : null);
      }
    });
    // A short link that lies on other roads' asphalt all along still connects what it connects.
    if (sides.every((side) => side.every((id) => id === null))) {
      const chain = this.chains++,
        only: (number | null)[] = sides[0] ?? [];
      for (const i of [0, count]) {
        const { x, z } = trail.at((trail.length * i) / count);
        only[i] = this.node([x, z], chain);
      }
    }
    for (const side of sides) {
      let last = -1;
      side.forEach((id, i) => {
        if (id === null) return;
        const before = last >= 0 ? side[last] : null;
        if (typeof before === "number") {
          const over =
            i - last > 1 ? this.between(this.nodes[before] ?? [0, 0], this.nodes[id] ?? [0, 0]) : 0;
          this.link(before, id, { steps, over, extra: detour(over) });
        }
        last = i;
      });
    }
    const [right = [], left = []] = sides;
    right.forEach((id, i) => {
      const other = left[i];
      if (typeof id === "number" && typeof other === "number")
        this.link(id, other, { over: path.width, extra: detour(path.width) + MID_BLOCK });
    });
    return { path, sides, marks };
  }
  // A mapped crossing, from kerb to kerb.
  private cross(crossing: Crossing): void {
    const { center, road, reach } = crossing;
    if (!reach) return;
    const kerbs = [reach[0], -reach[1]].map((edge): XY | null => {
        for (const extra of [KERB, 1.2, 0.8, 0.5]) {
          const off = edge + extra * Math.sign(edge),
            p: XY = [center[0] + road.right[0] * off, center[1] + road.right[1] * off];
          if (this.roads.widthAt(p) === 0 && !this.walls.blocked(p, 0.3)) return p;
        }
        return null;
      }),
      [a, b] = kerbs;
    if (!a || !b) return;
    const ids = [this.node(a, this.chains++), this.node(b, this.chains++)] as const;
    this.link(ids[0], ids[1], { crossing });
    for (const id of ids)
      for (const [other, metres] of this.within(this.nodes[id] ?? a, JOIN)) {
        if (metres < 0.01 || ids.includes(other)) continue;
        const over = this.between(this.nodes[id] ?? a, this.nodes[other] ?? b);
        if (over === 0) this.link(id, other);
      }
  }
  // Pavements and paths that come close to each other are walked across to one another.
  private join(): void {
    const seen = new Set<number>(),
      size = this.nodes.length;
    for (let a = 0; a < size; a++) {
      const p = this.nodes[a];
      if (!p) continue;
      const nearest = new Map<number, [node: number, metres: number]>();
      for (const [b, metres] of this.within(p, JOIN)) {
        const chain = this.chainOf[b] ?? -1;
        if (chain === this.chainOf[a]) continue;
        if (metres < (nearest.get(chain)?.[1] ?? Infinity)) nearest.set(chain, [b, metres]);
      }
      for (const [b] of nearest.values()) {
        const pair = Math.min(a, b) * size + Math.max(a, b),
          q = this.nodes[b];
        if (!q || seen.has(pair)) continue;
        seen.add(pair);
        if (this.walls.blocked([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 0.1)) continue;
        const over = this.between(p, q);
        this.link(a, b, { over, extra: detour(over) });
      }
    }
  }
  // Ways that share a point on the map stay connected, whatever happened to their pavements.
  private repair(chains: readonly Chain[]): void {
    const shared = new Map<string, number[]>();
    for (const { path, sides, marks } of chains) {
      let metres = 0;
      path.points.forEach((p, i) => {
        const last = path.points[i - 1];
        if (last) metres += Math.hypot(p[0] - last[0], p[1] - last[1]);
        const spot = Math.round((metres / (marks.at(-1) || 1)) * (marks.length - 1)),
          key = `${p[0].toFixed(1)}:${p[1].toFixed(1)}`,
          ids = shared.get(key) ?? [];
        for (const side of sides) {
          for (let k = 0; k < marks.length; k++) {
            const id = side[spot - k] ?? side[spot + k];
            if (typeof id !== "number") continue;
            ids.push(id);
            break;
          }
        }
        shared.set(key, ids);
      });
    }
    for (const ids of shared.values()) {
      const [first, ...rest] = ids;
      if (first === undefined) continue;
      for (const id of rest) {
        if (this.root(id) === this.root(first)) continue;
        const over = this.between(this.nodes[first] ?? [0, 0], this.nodes[id] ?? [0, 0]);
        this.link(first, id, { over, extra: detour(over) + MID_BLOCK });
      }
    }
  }
  private *within(point: XY, radius: number): Generator<[node: number, metres: number]> {
    const x0 = Math.floor((point[0] - radius) / 20),
      x1 = Math.floor((point[0] + radius) / 20),
      z0 = Math.floor((point[1] - radius) / 20),
      z1 = Math.floor((point[1] + radius) / 20);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++)
        for (const id of this.cells.get(this.cell(x * 20, z * 20)) ?? []) {
          const p = this.nodes[id];
          if (!p) continue;
          const metres = Math.hypot(p[0] - point[0], p[1] - point[1]);
          if (metres <= radius) yield [id, metres];
        }
  }
  // Connected nodes around a point, nearest first.
  near(point: XY, radius: number): [node: number, metres: number][] {
    return [...this.within(point, radius)]
      .filter(([id]) => this.main.has(id))
      .sort((a, b) => a[1] - b[1]);
  }
  exits(node: number): readonly Edge[] {
    return this.edges[node] ?? [];
  }
  // Ways to everything within `limit` metres. `careful` never walks over a wider road except on
  // a mapped crossing.
  reach(
    starts: readonly StreetStart[],
    avoidSteps: boolean,
    limit = Infinity,
    careful = false,
  ): StreetReach {
    const cost = new Float64Array(this.nodes.length).fill(Infinity),
      from = new Int32Array(this.nodes.length).fill(-1),
      heap = new Heap(),
      origins = new Map<number, StreetStart>();
    for (const start of starts)
      if (start.metres < (cost[start.node] ?? 0)) {
        cost[start.node] = start.metres;
        origins.set(start.node, start);
        heap.push(start.metres, start.node);
      }
    for (let top = heap.pop(); top; top = heap.pop()) {
      if (top.cost > (cost[top.node] ?? 0)) continue;
      for (const edge of this.edges[top.node] ?? []) {
        if (careful && edge.over >= 6) continue;
        const next =
          top.cost + edge.extra + edge.metres * (avoidSteps && edge.steps ? STEPS_PENALTY : 1);
        if (next < (cost[edge.to] ?? 0) && next <= limit) {
          cost[edge.to] = next;
          from[edge.to] = top.node;
          heap.push(next, edge.to);
        }
      }
    }
    return new StreetReach(this, origins, cost, from);
  }
  line(nodes: readonly number[], start: readonly XY[] = []): Line {
    const line = new Line();
    for (const p of start) line.push(p);
    let flight = "";
    nodes.forEach((node, i) => {
      const p = this.nodes[node],
        edge = i > 0 ? this.exits(nodes[i - 1] ?? -1).find((e) => e.to === node) : undefined,
        last = line.points.at(-1);
      if (!p) return;
      if (edge?.steps && edge.steps !== flight) line.steps++;
      flight = edge?.steps ?? "";
      if (edge?.crossing)
        line.crossings.push({ at: line.points.length - 1, crossing: edge.crossing });
      else if (edge && edge.over > 0 && last)
        line.openings.push([(last[0] + p[0]) / 2, (last[1] + p[1]) / 2]);
      line.push(p);
    });
    return line;
  }
  // The line people actually walk: corners rounded, beside walls, straight over crossings.
  trail(line: Line): Trail {
    const pins = [
        ...new Set([
          0,
          ...line.crossings.flatMap(({ at }) => [at, at + 1]),
          line.points.length - 1,
        ]),
      ].sort((a, b) => a - b),
      points: XY[] = [],
      index = new Map<number, number>();
    pins.forEach((pin, i) => {
      const next = pins[i + 1];
      index.set(pin, points.length);
      if (next !== undefined)
        points.push(...resample(line.points.slice(pin, next + 1), 1).slice(0, -1));
      else points.push(line.points[pin] ?? [0, 0]);
    });
    const fixed = new Set(index.values()),
      smooth = rounded(points, fixed).map((p, i) => {
        if (fixed.has(i)) return p;
        // Out of a wall, but not onto the road: a mapped passage under a building stays one.
        const beside = this.walls.clear(p);
        return this.roads.paved(beside) && !this.roads.paved(p) ? p : beside;
      }),
      marks = new Trail(smooth).marks,
      gates = line.crossings.map(
        ({ at, crossing }): Gate => ({
          from: marks[index.get(at) ?? 0] ?? 0,
          to: marks[index.get(at + 1) ?? 0] ?? 0,
          crossing: crossing.id,
          signals: crossing.signals,
        }),
      );
    return new Trail(smooth, gates, line.openings);
  }
}
