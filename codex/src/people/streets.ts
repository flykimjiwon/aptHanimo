import { insideRing, ringClearance } from "../island/site";
import { heightAt } from "../spatial/height";
import type { SpatialPath, SpatialWorld, XY } from "../spatial/types";
import { besideRoad, resample, Trail } from "./trail";

type Edge = { readonly to: number; readonly metres: number; readonly path: SpatialPath };
export type StreetStart = {
  readonly node: number;
  readonly points: readonly XY[];
  readonly metres: number;
};
export type StreetWalk = {
  // Centre line of the mapped ways: this is what gets measured.
  readonly line: readonly XY[];
  readonly metres: number;
  readonly climb: number;
  readonly steps: number;
  // How far the last mapped way is from the destination point.
  readonly gap: number;
  readonly target: XY;
  // The line people walk, worked out when the walk is chosen.
  readonly trail: () => Trail;
};
// Metres from the edge of a road to the line people walk on, past the row of trees.
export const KERB = 1.8;
const SPACING = 12;
// Steps count as a long detour for wheels, so they are used only when nothing else connects.
const STEPS_PENALTY = 40;

class Heap {
  private readonly items: { readonly cost: number; readonly node: number }[] = [];
  get size(): number {
    return this.items.length;
  }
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
    private readonly cost: Float64Array,
    private readonly from: Int32Array,
  ) {}
  // Route to the mapped way closest to `target`, continued to the target itself when it is
  // right beside the street (a bus stop), and left at the street otherwise (a school gate is
  // not in the data).
  // `short` stops the group that many metres before the target, in front of it.
  to(target: XY, beside = 15, short = 0): StreetWalk | null {
    let best = -1,
      score = Infinity;
    const around = this.graph.near(target, 160),
      closest = around[0]?.[1] ?? 0;
    for (const [node, away] of around) {
      // Sorted by distance: streets clearly further away than the closest one are not "there".
      if (away > closest + 30) break;
      const total = (this.cost[node] ?? Infinity) + away * 3;
      if (total < score) {
        score = total;
        best = node;
      }
    }
    if (best < 0 || !Number.isFinite(score)) return null;
    const nodes = [best];
    for (let at = this.from[best] ?? -1; at >= 0; at = this.from[at] ?? -1) nodes.push(at);
    nodes.reverse();
    const start = this.starts.get(nodes[0] ?? -1),
      line: XY[] = [...(start?.points ?? [])],
      side: number[] = line.map(() => 0);
    let steps = 0,
      flight = "";
    nodes.forEach((node, i) => {
      const edge = i > 0 ? this.graph.edge(nodes[i - 1] ?? -1, node) : undefined;
      if (edge?.path.kind === "steps" && edge.path.id !== flight) steps++;
      flight = edge?.path.kind === "steps" ? edge.path.id : "";
      const p = this.graph.nodes[node];
      const last = line.at(-1);
      if (!p || (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < 0.05)) return;
      line.push(p);
      side.push(edge?.path.kind === "road" ? edge.path.width / 2 + KERB : 0);
    });
    const end = this.graph.nodes[best] ?? target,
      gap = Math.hypot(end[0] - target[0], end[1] - target[1]);
    const streetEnd = line.length,
      last = side.at(-1) ?? 0;
    if (gap <= beside && gap > short + 0.5) {
      const t = 1 - short / gap;
      line.push([end[0] + (target[0] - end[0]) * t, end[1] + (target[1] - end[1]) * t]);
      side.push(0);
    }
    if (line.length < 2) return null;
    const metres = new Trail(line).length;
    return {
      line,
      metres,
      climb: climbAlong(this.graph.world, line),
      steps,
      gap,
      target,
      trail: () =>
        last > 0 && streetEnd < line.length && streetEnd > 1
          ? this.graph.arriving(line.slice(0, streetEnd), side.slice(0, streetEnd), target, short)
          : this.graph.walkable(line, side),
    };
  }
}

export class StreetGraph {
  readonly nodes: XY[] = [];
  private readonly edges: Edge[][] = [];
  private readonly cells = new Map<string, number[]>();
  private readonly main = new Set<number>();
  private readonly walls: readonly {
    readonly ring: readonly XY[];
    readonly box: readonly number[];
  }[];
  constructor(readonly world: SpatialWorld) {
    this.walls = world.buildings.map((b) => ({
      ring: b.ring,
      box: [
        Math.min(...b.ring.map((p) => p[0])) - 1,
        Math.max(...b.ring.map((p) => p[0])) + 1,
        Math.min(...b.ring.map((p) => p[1])) - 1,
        Math.max(...b.ring.map((p) => p[1])) + 1,
      ],
    }));
    const ids = new Map<string, number>();
    const node = (p: XY): number => {
      const key = `${p[0].toFixed(1)}:${p[1].toFixed(1)}`,
        known = ids.get(key);
      if (known !== undefined) return known;
      const id = this.nodes.push(p) - 1;
      ids.set(key, id);
      this.edges.push([]);
      const cell = this.cell(p);
      this.cells.set(cell, [...(this.cells.get(cell) ?? []), id]);
      return id;
    };
    for (const path of world.paths)
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1],
          b = path.points[i];
        if (!a || !b) continue;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
          parts = Math.max(1, Math.ceil(length / SPACING));
        let last = node(a);
        for (let j = 1; j <= parts; j++) {
          const next =
            j === parts
              ? node(b)
              : node([a[0] + ((b[0] - a[0]) * j) / parts, a[1] + ((b[1] - a[1]) * j) / parts]);
          if (next !== last) {
            this.edges[last]?.push({ to: next, metres: length / parts, path });
            this.edges[next]?.push({ to: last, metres: length / parts, path });
          }
          last = next;
        }
      }
    // Only the largest connected network is used; short pieces cut off by the map edge are not.
    const seen = new Set<number>();
    let largest: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      if (seen.has(i)) continue;
      const group = [i];
      seen.add(i);
      for (let k = 0; k < group.length; k++)
        for (const edge of this.edges[group[k] ?? -1] ?? [])
          if (!seen.has(edge.to)) {
            seen.add(edge.to);
            group.push(edge.to);
          }
      if (group.length > largest.length) largest = group;
    }
    for (const id of largest) this.main.add(id);
  }
  private cell(p: XY): string {
    return `${Math.floor(p[0] / 40)}:${Math.floor(p[1] / 40)}`;
  }
  // Connected nodes around a point, nearest first.
  near(point: XY, radius: number): [node: number, metres: number][] {
    const out: [number, number][] = [],
      span = Math.ceil(radius / 40),
      cx = Math.floor(point[0] / 40),
      cz = Math.floor(point[1] / 40);
    for (let x = cx - span; x <= cx + span; x++)
      for (let z = cz - span; z <= cz + span; z++)
        for (const id of this.cells.get(`${x}:${z}`) ?? []) {
          const p = this.nodes[id];
          if (!p || !this.main.has(id)) continue;
          const metres = Math.hypot(p[0] - point[0], p[1] - point[1]);
          if (metres <= radius) out.push([id, metres]);
        }
    return out.sort((a, b) => a[1] - b[1]);
  }
  edge(from: number, to: number): Edge | undefined {
    return this.edges[from]?.find((edge) => edge.to === to);
  }
  exits(node: number): readonly Edge[] {
    return this.edges[node] ?? [];
  }
  reach(starts: readonly StreetStart[], avoidSteps: boolean): StreetReach {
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
        const next =
          top.cost + edge.metres * (avoidSteps && edge.path.kind === "steps" ? STEPS_PENALTY : 1);
        if (next < (cost[edge.to] ?? 0)) {
          cost[edge.to] = next;
          from[edge.to] = top.node;
          heap.push(next, edge.to);
        }
      }
    }
    return new StreetReach(this, origins, cost, from);
  }
  blocked(p: XY, clearance = 0.5): boolean {
    return this.walls.some(
      ({ ring, box: [x0 = 0, x1 = 0, z0 = 0, z1 = 0] }) =>
        p[0] > x0 &&
        p[0] < x1 &&
        p[1] > z0 &&
        p[1] < z1 &&
        (insideRing(p, ring) || ringClearance(p, ring) < clearance),
    );
  }
  // Ends a walk along a road on the pavement next to `target`, `short` metres before it, so
  // nobody waits for the bus standing on the road.
  arriving(line: readonly XY[], side: readonly number[], target: XY, short: number): Trail {
    const end = line.at(-1) ?? target,
      before = line.at(-2) ?? end,
      length = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1,
      d: XY = [(end[0] - before[0]) / length, (end[1] - before[1]) / length],
      kerb = side.at(-1) ?? 0,
      // Metres to the right of the road's middle; people walk on the right-hand pavement.
      off = (p: XY): number => (p[1] - end[1]) * d[0] - (p[0] - end[0]) * d[1],
      // Some stops are mapped on the road itself; their signs stand at its edge.
      aside = off(target),
      push = Math.abs(aside) < kerb ? (aside < -0.5 ? -kerb : kerb) - aside : 0,
      stand: XY = [target[0] - d[0] * short - d[1] * push, target[1] - d[1] * short + d[0] * push],
      along = (p: XY): number => (p[0] - stand[0]) * d[0] + (p[1] - stand[1]) * d[1],
      // The last steps of a trail turn in to its end point, the middle of the road.
      points = this.walkable(line, side).points.slice(0, -4);
    while (points.length > 2 && along(points.at(-1) ?? stand) > -1.5) points.pop();
    if (points.length < 2) return new Trail([...line.slice(0, -1), stand]);
    // A stop on the other side is reached straight across, not diagonally.
    if (off(stand) < 0)
      points.push([stand[0] - d[1] * (kerb - off(stand)), stand[1] + d[0] * (kerb - off(stand))]);
    return new Trail(resample([...points, stand], 1.5));
  }
  // The line people actually walk: beside roads, corners rounded, pulled back from walls.
  walkable(line: readonly XY[], side: readonly number[]): Trail {
    const coarse = new Trail(line),
      points = resample(line, 1.5),
      marks: number[] = [0];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      marks.push((marks[i - 1] ?? 0) + (a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0));
    }
    let k = 1;
    const offsets = points.map((_, i) => {
      const d = (coarse.length * i) / (points.length - 1);
      while (k < marks.length - 1 && (marks[k] ?? 0) < d) k++;
      return side[k] ?? 0;
    });
    let out = besideRoad(points, offsets);
    for (let round = 0; round < 3; round++) {
      let hit = false;
      out.forEach((p, i) => {
        if (!this.blocked(p)) return;
        hit = true;
        for (let j = Math.max(0, i - 2); j <= Math.min(offsets.length - 1, i + 2); j++)
          offsets[j] = (offsets[j] ?? 0) * 0.45;
      });
      if (!hit) break;
      out = besideRoad(points, offsets);
    }
    return new Trail(out);
  }
}
