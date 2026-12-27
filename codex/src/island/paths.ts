import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from "three";
import type { SpatialWorld, XY } from "../spatial/types";
import { addDetail } from "./detail";
import type { IslandPalette } from "./palettes";
import { type IslandSegment, islandHeight } from "./site";

// How far a straight piece may leave the ground it runs over before it is split.
const LIFT = 0.05;
type Run = { readonly points: XY[]; readonly width: number };

// Joins the two-metre pieces of each mapped path back into lines, then drops the points a
// straight strip does not need.
export function pathRuns(
  segments: readonly IslandSegment[],
  heightAt: (point: XY) => number,
): readonly Run[] {
  const runs: Run[] = [];
  let run: Run | null = null;
  for (const { from, to, width } of segments) {
    const last = run?.points.at(-1);
    if (
      !run ||
      !last ||
      run.width !== width ||
      Math.hypot(last[0] - from[0], last[1] - from[1]) > 0.01
    ) {
      run = { points: [from], width };
      runs.push(run);
    }
    run.points.push(to);
  }
  return runs.map(({ points, width }) => {
    const heights = points.map(heightAt),
      keep: XY[] = [];
    const straight = (from: number, to: number): boolean => {
      const a = points[from],
        b = points[to];
      if (!a || !b) return false;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        ya = heights[from] ?? 0,
        yb = heights[to] ?? 0;
      for (let i = from + 1; i < to; i++) {
        const p = points[i];
        if (!p) return false;
        const t = Math.hypot(p[0] - a[0], p[1] - a[1]) / length,
          off = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / length;
        if (off > 0.04 || Math.abs((heights[i] ?? 0) - (ya + (yb - ya) * t)) > LIFT) return false;
      }
      return true;
    };
    let at = 0;
    while (at < points.length - 1) {
      const start = points[at];
      if (start) keep.push(start);
      let next = at + 1;
      while (next + 1 < points.length && next - at < 12 && straight(at, next + 1)) next++;
      at = next;
    }
    const end = points.at(-1);
    if (end) keep.push(end);
    return { points: keep, width };
  });
}

// Mapped garden paths as flat strips with a kerb: a top, and sides that reach into the lawn.
export function gardenPaths(
  world: SpatialWorld,
  palette: IslandPalette,
  segments: readonly IslandSegment[],
): Group {
  const group = new Group(),
    heightAt = (p: XY): number => islandHeight(world, p),
    kerb: number[] = [],
    paving: number[] = [],
    ends = new Map<string, { readonly p: XY; readonly half: number; count: number }>();
  group.name = "island-source-paths";
  const strip = (
    out: number[],
    points: readonly XY[],
    half: number,
    lift: number,
    depth: number,
  ): void => {
    const sides = points.map((p, i): readonly [XY, XY] => {
      const a = points[i - 1] ?? p,
        b = points[i + 1] ?? p,
        into = Math.atan2(p[0] - a[0], p[1] - a[1]),
        away = Math.atan2(b[0] - p[0], b[1] - p[1]),
        first = i === 0 ? away : into,
        turn =
          i === 0 || i === points.length - 1
            ? 0
            : Math.atan2(Math.sin(away - into), Math.cos(away - into)),
        yaw = first + turn / 2,
        // Mitred corner; very sharp ones are cut off instead of shooting out.
        reach = half / Math.max(0.55, Math.cos(turn / 2)),
        nx = Math.cos(yaw) * reach,
        nz = -Math.sin(yaw) * reach;
      return [
        [p[0] + nx, p[1] + nz],
        [p[0] - nx, p[1] - nz],
      ];
    });
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        from = sides[i - 1],
        to = sides[i];
      if (!a || !b || !from || !to) continue;
      const y1 = heightAt(a) + lift,
        y2 = heightAt(b) + lift,
        [al, ar] = from,
        [bl, br] = to;
      out.push(al[0], y1, al[1], ar[0], y1, ar[1], bl[0], y2, bl[1]);
      out.push(bl[0], y2, bl[1], ar[0], y1, ar[1], br[0], y2, br[1]);
      if (depth <= 0) continue;
      out.push(al[0], y1, al[1], bl[0], y2, bl[1], al[0], y1 - depth, al[1]);
      out.push(bl[0], y2, bl[1], bl[0], y2 - depth, bl[1], al[0], y1 - depth, al[1]);
      out.push(ar[0], y1, ar[1], ar[0], y1 - depth, ar[1], br[0], y2, br[1]);
      out.push(br[0], y2, br[1], ar[0], y1 - depth, ar[1], br[0], y2 - depth, br[1]);
    }
  };
  const runs = pathRuns(segments, heightAt);
  for (const { points, width } of runs) {
    strip(kerb, points, (width + 1.3) / 2, 0.28, 0.5);
    strip(paving, points, width / 2, 0.41, 0.13);
    for (const p of [points[0], points.at(-1)]) {
      if (!p) continue;
      const key = `${p[0].toFixed(1)}:${p[1].toFixed(1)}`,
        met = ends.get(key);
      if (!met) ends.set(key, { p, half: width / 2, count: 1 });
      else ends.set(key, { p, half: Math.min(met.half, width / 2), count: met.count + 1 });
    }
  }
  // Where separate paths meet, a round joint closes the wedge between them.
  for (const { p, half, count } of ends.values()) {
    if (count < 2) continue;
    const y = heightAt(p) + 0.412;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2,
        b = ((i + 1) / 10) * Math.PI * 2;
      paving.push(p[0], y, p[1]);
      paving.push(p[0] + Math.sin(a) * half, y, p[1] + Math.cos(a) * half);
      paving.push(p[0] + Math.sin(b) * half, y, p[1] + Math.cos(b) * half);
    }
  }
  for (const [positions, color] of [
    [kerb, palette.edge],
    [paving, palette.path],
  ] as const) {
    const geometry = new BufferGeometry(),
      material = new MeshStandardMaterial({ color, roughness: 0.9 });
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    addDetail(material, "paving");
    const mesh = new Mesh(geometry, material);
    // Ten centimetres above the lawn: its shadow would be thinner than one shadow pixel.
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

// Finds the nearest path without looking at every piece: a large complex has thousands.
const CELL = 12;
export class PathIndex {
  private readonly cells = new Map<string, IslandSegment[]>();
  constructor(segments: readonly IslandSegment[]) {
    for (const segment of segments) {
      const x = Math.floor((segment.from[0] + segment.to[0]) / 2 / CELL),
        z = Math.floor((segment.from[1] + segment.to[1]) / 2 / CELL),
        key = `${x}:${z}`,
        cell = this.cells.get(key);
      if (cell) cell.push(segment);
      else this.cells.set(key, [segment]);
    }
  }
  // Pieces that could be within `reach` metres of the point (at most one cell).
  around(point: XY): readonly IslandSegment[] {
    const cx = Math.floor(point[0] / CELL),
      cz = Math.floor(point[1] / CELL),
      out: IslandSegment[] = [];
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let z = cz - 1; z <= cz + 1; z++) out.push(...(this.cells.get(`${x}:${z}`) ?? []));
    return out;
  }
}
