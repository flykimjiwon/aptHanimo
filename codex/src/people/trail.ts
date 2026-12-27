import type { XY } from "../spatial/types";

export type TrailPoint = { readonly x: number; readonly z: number; readonly heading: number };

// A mapped crossing on the way: the kerbs it runs between, in metres from the start.
export type Gate = {
  readonly from: number;
  readonly to: number;
  readonly crossing: string;
  readonly signals: boolean;
};
// Whether someone who needs `seconds` to get across may step onto a crossing now.
export type MayCross = (crossing: string, seconds: number) => boolean;

// A polyline that can be walked by distance.
export class Trail {
  readonly length: number;
  readonly marks: number[] = [0];
  private cursor = 1;
  // `openings` are places where the way crosses a road without a mapped crossing.
  constructor(
    readonly points: readonly XY[],
    readonly gates: readonly Gate[] = [],
    readonly openings: readonly XY[] = [],
  ) {
    if (points.length < 2) throw new RangeError("A trail needs two points");
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (a && b) total += Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.marks.push(total);
    }
    this.length = total;
  }
  // Moves on by `step` metres (negative walks back), but no further than a kerb where people
  // have to wait.
  advance(
    progress: number,
    step: number,
    pace: number,
    mayCross: MayCross,
  ): { readonly progress: number; readonly waiting: boolean } {
    const next = progress + step;
    for (const { from, to, crossing, signals } of this.gates) {
      if (!signals) continue;
      const kerb = step > 0 ? from : to,
        reached = step > 0 ? progress <= kerb && next > kerb : progress >= kerb && next < kerb;
      if (reached && !mayCross(crossing, (to - from) / pace))
        return { progress: kerb, waiting: true };
    }
    return { progress: next, waiting: false };
  }
  at(distance: number): TrailPoint {
    const d = Math.min(this.length, Math.max(0, distance));
    if ((this.marks[this.cursor - 1] ?? 0) > d) this.cursor = 1;
    while (this.cursor < this.marks.length - 1 && (this.marks[this.cursor] ?? 0) < d) this.cursor++;
    const a = this.points[this.cursor - 1] ?? [0, 0],
      b = this.points[this.cursor] ?? a,
      from = this.marks[this.cursor - 1] ?? 0,
      span = (this.marks[this.cursor] ?? 0) - from,
      t = span > 0 ? (d - from) / span : 0;
    return {
      x: a[0] + (b[0] - a[0]) * t,
      z: a[1] + (b[1] - a[1]) * t,
      heading: Math.atan2(b[0] - a[0], b[1] - a[1]),
    };
  }
}

// Evenly spaced points including both ends.
export function resample(points: readonly XY[], step: number): XY[] {
  const trail = new Trail(points),
    count = Math.max(1, Math.round(trail.length / step)),
    out: XY[] = [];
  for (let i = 0; i <= count; i++) {
    const p = trail.at((trail.length * i) / count);
    out.push([p.x, p.z]);
  }
  return out;
}

// Rounds the corners of a line of evenly spaced points. Pinned points stay exactly where they
// are, and the closer to one the less a corner is rounded.
export function rounded(points: readonly XY[], pins: ReadonlySet<number>, reach = 4): XY[] {
  const free: number[] = points.map(() => reach);
  for (const pin of [0, points.length - 1, ...pins])
    for (let k = 0; k < reach; k++)
      for (const i of [pin - k, pin + k]) if (i in free) free[i] = Math.min(free[i] ?? 0, k);
  return points.map((_, i): XY => {
    const span = free[i] ?? 0;
    let x = 0,
      z = 0;
    for (let k = -span; k <= span; k++) {
      x += points[i + k]?.[0] ?? 0;
      z += points[i + k]?.[1] ?? 0;
    }
    return [x / (span * 2 + 1), z / (span * 2 + 1)];
  });
}
