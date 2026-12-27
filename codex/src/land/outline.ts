import type { XY } from "../spatial/types";

// Plain outline arithmetic, shared by the script that collects land and by what draws it.
type Box = {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
};

export function ringArea(ring: readonly XY[]): number {
  let sum = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (b) sum += a[0] * b[1] - b[0] * a[1];
  });
  return Math.abs(sum) / 2;
}
// What is left of a convex or concave outline on one side of a straight line. `keep` says how
// far a point is on the wanted side (negative: cut away).
export function cutSide(ring: readonly XY[], keep: (p: XY) => number): XY[] {
  const out: XY[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (!b) return;
    const da = keep(a),
      db = keep(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return out;
}
// An outline cut at the four edges of a box. Where the box cuts a concave outline in two, the
// parts stay joined by a seam of no width along the edge.
export function cutRing(ring: readonly XY[], box: Box): XY[] {
  let out: XY[] = [...ring];
  for (const keep of [
    (p: XY) => p[0] - box.minX,
    (p: XY) => box.maxX - p[0],
    (p: XY) => p[1] - box.minZ,
    (p: XY) => box.maxZ - p[1],
  ]) {
    if (out.length < 3) return [];
    out = cutSide(out, keep);
  }
  return out;
}
const away = (p: XY, a: XY, b: XY): number => {
  const x = b[0] - a[0],
    z = b[1] - a[1],
    length = x * x + z * z,
    t = length > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / length)) : 0;
  return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - z * t);
};
const round = (p: XY): XY => [Number(p[0].toFixed(1)), Number(p[1].toFixed(1))];
// A line with the points left out that lie within `slack` metres of the line without them.
export function thinLine(line: readonly XY[], slack: number): XY[] {
  if (line.length < 3) return line.map(round);
  const keep = new Set([0, line.length - 1]),
    spans: [number, number][] = [[0, line.length - 1]];
  for (let span = spans.pop(); span !== undefined; span = spans.pop()) {
    const [from, to] = span,
      a = line[from],
      b = line[to];
    if (!a || !b) continue;
    let far = -1,
      most = slack;
    for (let i = from + 1; i < to; i++) {
      const p = line[i],
        d = p ? away(p, a, b) : 0;
      if (d > most) {
        most = d;
        far = i;
      }
    }
    if (far < 0) continue;
    keep.add(far);
    spans.push([from, far], [far, to]);
  }
  return line.filter((_, i) => keep.has(i)).map(round);
}
// The same for a closed outline (given without its closing point).
export function thinRing(ring: readonly XY[], slack: number): XY[] {
  if (ring.length < 4) return ring.map(round);
  // Split at the two points farthest apart, so that neither half collapses.
  const first = ring[0] ?? [0, 0];
  let far = 0,
    most = 0;
  ring.forEach((p, i) => {
    const d = Math.hypot(p[0] - first[0], p[1] - first[1]);
    if (d > most) {
      most = d;
      far = i;
    }
  });
  const out = [
    ...thinLine(ring.slice(0, far + 1), slack).slice(0, -1),
    ...thinLine([...ring.slice(far), first], slack).slice(0, -1),
  ];
  return out.filter((p, i) => {
    const before = out[(i + out.length - 1) % out.length];
    return !before || before[0] !== p[0] || before[1] !== p[1];
  });
}
