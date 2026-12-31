import type { SpatialWorld, XY } from "../spatial/types";
import type { Street } from "./data";
import { type RoadMap, wayOf } from "./roads";

// Footbridges and underpasses. The map says which ways for people on foot pass over a road or
// under it, and where they run; it does not say how high. The heights and the stairs here are
// staging, chosen so that the picture cannot be mistaken for a level crossing.

// A footbridge that crosses a road has to clear lorries. Any other bridge (over a stream, or the
// pavement of a road bridge, which runs along the road and never crosses it) is drawn as a low
// deck with railings: nothing says it is high, and the ground here is drawn without the dip.
export const OVER_ROAD = 5.2,
  LOW = 0.35;
// Length of the stairs drawn at an end of a bridge where the map shows no stairs of its own.
const STAIRS = 9;
// How far from the mapped line someone still counts as walking on it.
const NEAR = 0.7;

export type SpanPiece = {
  readonly kind: "deck" | "stairs" | "underpass";
  // Pieces that hang together share a number: one bridge, however many mapped ways it is made of.
  readonly span: number;
  readonly way: string;
  readonly line: readonly XY[];
  // Metres along the line at each of its points.
  readonly marks: readonly number[];
  readonly length: number;
  readonly width: number;
  // Height of the walking surface above the ground at the first and the last point.
  readonly rise: readonly [number, number];
  // A deck comes down to the ground inside its own length where nothing holds its end up:
  // metres of stairs at the first and at the last point.
  readonly ramp: readonly [number, number];
  // Height of the bridge this piece belongs to.
  readonly top: number;
};
export type SpanWalk = {
  // How many footbridges over a road and underpasses the walked line leads over and through. A
  // low bridge is walked like any path and is not counted.
  readonly bridges: number;
  readonly tunnels: number;
  // Metres climbed on the stairs of those bridges.
  readonly climb: number;
  // Height of the walking surface where the line runs on a bridge, by metres walked; null on
  // the ground.
  readonly level: (progress: number) => number | null;
};
const NO_WALK: SpanWalk = { bridges: 0, tunnels: 0, climb: 0, level: () => null };

const spot = (p: XY): string => `${Math.round(p[0] * 5)}:${Math.round(p[1] * 5)}`;
function marksOf(line: readonly XY[]): number[] {
  const marks = [0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] ?? [0, 0],
      b = line[i] ?? a;
    marks.push((marks[i - 1] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return marks;
}
// The point `along` metres down a line, and the direction the line runs in there.
export function pointAt(
  line: readonly XY[],
  marks: readonly number[],
  along: number,
): { readonly at: XY; readonly dir: XY } {
  let i = 1;
  while (i < line.length - 1 && (marks[i] ?? 0) < along) i++;
  const a = line[i - 1] ?? [0, 0],
    b = line[i] ?? a,
    from = marks[i - 1] ?? 0,
    span = (marks[i] ?? 0) - from,
    t = span > 0 ? Math.min(1, Math.max(0, (along - from) / span)) : 0,
    length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return {
    at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length],
  };
}
// How far a point is from a line, and how many metres down the line the nearest place is.
function project(
  line: readonly XY[],
  marks: readonly number[],
  p: XY,
): { readonly away: number; readonly along: number } {
  let away = Infinity,
    along = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] ?? [0, 0],
      b = line[i] ?? a,
      dx = b[0] - a[0],
      dz = b[1] - a[1],
      square = dx * dx + dz * dz,
      t =
        square > 0
          ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / square))
          : 0,
      d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < away) {
      away = d;
      along = (marks[i - 1] ?? 0) + Math.sqrt(square) * t;
    }
  }
  return { away, along };
}

export class Spans {
  readonly pieces: readonly SpanPiece[];
  constructor(world: SpatialWorld, street: Pick<Street, "bridges" | "tunnels">, roads: RoadMap) {
    const bridges = new Set(street.bridges),
      tunnels = new Set(street.tunnels),
      walked = world.paths.filter((path) => path.kind !== "road" && path.points.length > 1),
      decks = walked.filter((path) => bridges.has(wayOf(path.id)) && path.kind !== "steps"),
      unders = walked.filter((path) => tunnels.has(wayOf(path.id))),
      group = [...decks, ...unders].map((_, i) => i),
      root = (i: number): number => {
        let at = i;
        while ((group[at] ?? at) !== at) at = group[at] ?? at;
        return at;
      },
      // Every point of every deck or underpass, with the pieces that pass through it.
      touching = new Map<string, number[]>();
    [...decks, ...unders].forEach((path, i) => {
      for (const p of path.points) {
        const here = touching.get(spot(p));
        if (here) here.push(i);
        else touching.set(spot(p), [i]);
      }
    });
    // Ways of the same sort that meet are one bridge, or one underpass.
    for (const here of touching.values())
      for (const i of here) {
        const first = here[0] ?? i;
        if (i < decks.length === first < decks.length) group[root(i)] = root(first);
      }
    // A bridge that crosses the middle of a road is high; so is everything that hangs together
    // with it. A way that keeps beside a road for most of its length is the pavement of a road
    // bridge instead: it stays low and does not hold anything else up.
    const high = new Set<number>(),
      beside = new Set<number>();
    decks.forEach((path, i) => {
      const marks = marksOf(path.points),
        length = marks.at(-1) ?? 0;
      let crossed = false,
        samples = 0,
        along = 0;
      for (let at = 0.5; at < length; at += 1) {
        const { at: p, dir } = pointAt(path.points, marks, at);
        samples++;
        let parallel = false;
        for (const piece of roads.around(p)) {
          const turn = Math.abs(dir[0] * piece.along[1] - dir[1] * piece.along[0]),
            x = p[0] - piece.a[0],
            z = p[1] - piece.a[1],
            s = x * piece.along[0] + z * piece.along[1],
            across = Math.abs(x * piece.right[0] + z * piece.right[1]);
          if (s < 0 || s > piece.length) continue;
          if (turn < 0.35 && across < piece.width / 2 + 5) parallel = true;
          if (turn > 0.5 && across < 1) crossed = true;
        }
        if (parallel) along++;
      }
      if (samples > 0 && along / samples > 0.6) beside.add(i);
      else if (crossed) high.add(root(i));
    });
    const top = (i: number): number => (high.has(root(i)) && !beside.has(i) ? OVER_ROAD : LOW),
      held = decks.map((): [boolean, boolean] => [false, false]),
      pieces: SpanPiece[] = [];
    // Stairs the map shows at a bridge: they come down from the deck to the ground.
    for (const path of walked) {
      if (path.kind !== "steps" || tunnels.has(wayOf(path.id))) continue;
      const first = path.points[0],
        last = path.points.at(-1);
      if (!first || !last) continue;
      const ends = [first, last].map((p) =>
          (touching.get(spot(p)) ?? []).find((i) => i < decks.length),
        ),
        [a, b] = ends;
      if (a === undefined && b === undefined) continue;
      const marks = marksOf(path.points),
        owner = a ?? b ?? 0;
      pieces.push({
        kind: "stairs",
        span: root(owner),
        way: wayOf(path.id),
        line: path.points,
        marks,
        length: marks.at(-1) ?? 0,
        width: Math.max(1.8, path.width),
        rise: [a === undefined ? 0 : top(a), b === undefined ? 0 : top(b)],
        ramp: [0, 0],
        top: top(owner),
      });
      // The end of a deck that stairs lead up to stays at its height.
      [first, last].forEach((p, k) => {
        const deck = ends[k];
        if (deck === undefined) return;
        const points = decks[deck]?.points ?? [],
          state = held[deck];
        if (state && spot(points[0] ?? [NaN, NaN]) === spot(p)) state[0] = true;
        if (state && spot(points.at(-1) ?? [NaN, NaN]) === spot(p)) state[1] = true;
      });
    }
    decks.forEach((path, i) => {
      const marks = marksOf(path.points),
        length = marks.at(-1) ?? 0,
        state = held[i] ?? [false, false],
        // An end is held up by stairs, or by another deck of the same height.
        ends = [path.points[0], path.points.at(-1)].map(
          (p, k) =>
            (state[k] ?? false) ||
            (p !== undefined &&
              (touching.get(spot(p)) ?? []).some(
                (other) => other !== i && other < decks.length && top(other) === top(i),
              )),
        ),
        open = ends.filter((end) => !end).length,
        height = top(i),
        run = Math.min(height < 1 ? 2.5 : STAIRS, length * (open > 1 ? 0.3 : 0.45));
      pieces.push({
        kind: "deck",
        span: root(i),
        way: wayOf(path.id),
        line: path.points,
        marks,
        length,
        width: Math.max(2.4, path.width),
        rise: [ends[0] ? height : 0, ends[1] ? height : 0],
        ramp: [ends[0] ? 0 : run, ends[1] ? 0 : run],
        top: height,
      });
    });
    unders.forEach((path, k) => {
      const marks = marksOf(path.points);
      pieces.push({
        kind: "underpass",
        span: root(decks.length + k),
        way: wayOf(path.id),
        line: path.points,
        marks,
        length: marks.at(-1) ?? 0,
        width: Math.max(2.4, path.width),
        rise: [0, 0],
        ramp: [0, 0],
        top: 0,
      });
    });
    this.pieces = pieces.filter((piece) => piece.length > 0.5);
  }
  // Height of the walking surface above the ground, `along` metres down a piece.
  static rise(piece: SpanPiece, along: number): number {
    const { length, rise, ramp, top } = piece,
      a = Math.min(length, Math.max(0, along));
    if (piece.kind === "underpass") return 0;
    if (piece.kind === "stairs") return rise[0] + ((rise[1] - rise[0]) * a) / length;
    return (
      top * Math.min(1, ramp[0] > 0 ? a / ramp[0] : 1, ramp[1] > 0 ? (length - a) / ramp[1] : 1)
    );
  }
  // The same as a height in the scene. A deck runs straight between its ends rather than
  // following every dip of the ground under it.
  static height(piece: SpanPiece, along: number, ground: (p: XY) => number): number {
    const first = piece.line[0] ?? [0, 0],
      last = piece.line.at(-1) ?? first,
      t = Math.min(1, Math.max(0, along / piece.length)),
      here = ground(pointAt(piece.line, piece.marks, along).at),
      level = ground(first) + (ground(last) - ground(first)) * t + Spans.rise(piece, along);
    return piece.kind === "underpass" ? here : Math.max(level, here);
  }
  // Which stretches of a walked line run on a bridge or through an underpass. Passing under a
  // bridge, or over an underpass, is not walking on it: only a stretch that follows the mapped
  // line for some metres counts.
  along(line: readonly XY[], ground: (p: XY) => number): SpanWalk {
    if (this.pieces.length === 0 || line.length < 2) return NO_WALK;
    const marks = marksOf(line),
      length = marks.at(-1) ?? 0,
      boxes = this.pieces.map((piece) => ({
        minX: Math.min(...piece.line.map((p) => p[0])) - NEAR,
        maxX: Math.max(...piece.line.map((p) => p[0])) + NEAR,
        minZ: Math.min(...piece.line.map((p) => p[1])) - NEAR,
        maxZ: Math.max(...piece.line.map((p) => p[1])) + NEAR,
      }));
    type Sample = { readonly at: number; readonly piece: SpanPiece; readonly along: number };
    const runs: Sample[][] = [];
    let run: Sample[] = [];
    for (let at = 0; at <= length; at += 0.5) {
      const p = pointAt(line, marks, at).at;
      let best: Sample | null = null,
        least = NEAR;
      for (const [i, piece] of this.pieces.entries()) {
        const box = boxes[i];
        if (!box || p[0] < box.minX || p[0] > box.maxX || p[1] < box.minZ || p[1] > box.maxZ)
          continue;
        const { away, along } = project(piece.line, piece.marks, p);
        // On equal terms, the piece already being walked.
        if (away < least - (run.at(-1)?.piece === piece ? 0 : 0.05)) {
          least = away;
          best = { at, piece, along };
        }
      }
      if (best && (run.length === 0 || run.at(-1)?.piece.span === best.piece.span)) run.push(best);
      else {
        if (run.length > 0) runs.push(run);
        run = best ? [best] : [];
      }
    }
    if (run.length > 0) runs.push(run);
    const walked = runs.filter((samples) => {
      const first = samples[0],
        last = samples.at(-1);
      return first && last && last.at - first.at >= Math.min(5, first.piece.length * 0.6);
    });
    if (walked.length === 0) return NO_WALK;
    const stretches = walked.map((samples) => {
        const from = samples[0]?.at ?? 0,
          to = samples.at(-1)?.at ?? from,
          levels = samples.map(({ at, piece, along }) => {
            const floor = ground(pointAt(line, marks, at).at),
              // Joining a bridge half way along is still a climb, not a jump.
              most = floor + 2 * Math.min(at - from, to - at);
            return Math.min(most, Spans.height(piece, along, ground));
          });
        return { from, to, samples, levels };
      }),
      crossed = (kind: "deck" | "underpass"): number =>
        new Set(
          walked
            .filter((samples) =>
              samples.some(
                ({ piece }) => piece.kind === kind && (kind !== "deck" || piece.top > 1),
              ),
            )
            .map((samples) => samples[0]?.piece.span),
        ).size;
    let climb = 0;
    for (const samples of walked)
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1],
          b = samples[i];
        if (a && b)
          climb += Math.max(0, Spans.rise(b.piece, b.along) - Spans.rise(a.piece, a.along));
      }
    return {
      bridges: crossed("deck"),
      tunnels: crossed("underpass"),
      climb,
      level: (progress) => {
        const stretch = stretches.find(({ from, to }) => progress >= from && progress <= to);
        if (!stretch || stretch.samples[0]?.piece.kind === "underpass") return null;
        const i = Math.min(stretch.levels.length - 2, Math.floor((progress - stretch.from) / 0.5)),
          t = (progress - stretch.from) / 0.5 - i,
          a = stretch.levels[i],
          b = stretch.levels[i + 1];
        return a === undefined ? null : b === undefined ? a : a + (b - a) * t;
      },
    };
  }
}
