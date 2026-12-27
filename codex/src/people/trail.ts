import type { XY } from "../spatial/types";

export type TrailPoint = { readonly x: number; readonly z: number; readonly heading: number };

// A polyline that can be walked by distance.
export class Trail {
  readonly length: number;
  private readonly marks: number[] = [0];
  private cursor = 1;
  constructor(readonly points: readonly XY[]) {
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

// Evenly spaced points; `side` is how far to walk to the right of the centre line at each one.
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

// Rounds corners and slides the line to the right by a smoothed amount, so people keep to the
// side of a road instead of walking down its middle.
export function besideRoad(points: readonly XY[], side: readonly number[], reach = 3): XY[] {
  const mean = (values: readonly number[], i: number): number => {
    let sum = 0,
      count = 0;
    for (let k = -reach; k <= reach; k++) {
      const value = values[Math.min(values.length - 1, Math.max(0, i + k))];
      if (value === undefined) continue;
      sum += value;
      count++;
    }
    return sum / count;
  };
  const xs = points.map((p) => p[0]),
    zs = points.map((p) => p[1]);
  return points.map((p, i): XY => {
    if (i === 0 || i === points.length - 1) return p;
    const a = points[Math.max(0, i - reach)] ?? p,
      b = points[Math.min(points.length - 1, i + reach)] ?? p,
      length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      off = mean(side, i),
      // The first and last steps stay on the exact end points.
      ends = Math.min(1, i / reach, (points.length - 1 - i) / reach);
    const x = mean(xs, i) * ends + p[0] * (1 - ends),
      z = mean(zs, i) * ends + p[1] * (1 - ends);
    return [x - ((b[1] - a[1]) / length) * off * ends, z + ((b[0] - a[0]) / length) * off * ends];
  });
}
