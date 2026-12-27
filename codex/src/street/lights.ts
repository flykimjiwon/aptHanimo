import type { XY } from "../spatial/types";
import type { Crossing, SignalPost } from "./crossings";
import { type RoadPiece, seeded } from "./roads";

export type WalkLight = "red" | "green" | "ending";
export type CarLight = "red" | "amber" | "green";
// Seconds in which people step off the kerb, before the seconds needed to walk across.
const STEP_OFF = 7,
  CLEAR = 4,
  AMBER = 3,
  JUNCTION = 45,
  WITHOUT_CROSSING = 11;
type Phase = {
  readonly start: number;
  readonly green: number;
  readonly cycle: number;
  readonly offset: number;
};

// Traffic lights that change together. The real timing of a junction is not in the map data:
// this follows the usual rule of a few seconds to step off plus one second per metre, and lets
// people cross one road while the cars on it have red.
export class Lights {
  private readonly crossings = new Map<string, Phase>();
  private readonly roads: readonly Phase[];
  private readonly junctions: {
    readonly offset: number;
    readonly along: XY;
    readonly green: [number, number];
  }[] = [];
  private time = 0;
  constructor(crossings: readonly Crossing[], posts: readonly SignalPost[]) {
    const lit = crossings.filter((crossing) => crossing.signals),
      spots = [
        ...lit.map(({ center, road, reach }) => ({
          position: center,
          road,
          span: reach ? reach[0] + reach[1] : road.width,
        })),
        ...posts.map(({ position, road }) => ({ position, road, span: 0 })),
      ],
      group = spots.map((_, i) => i),
      root = (i: number): number => {
        const up = group[i] ?? i;
        return up === i ? i : root(up);
      };
    spots.forEach((a, i) => {
      for (let j = 0; j < i; j++) {
        const b = spots[j];
        if (
          b &&
          Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]) < JUNCTION
        )
          group[root(i)] = root(j);
      }
    });
    const known = new Map<number, number>(),
      placed = spots.map(({ position, road, span }, i) => {
        const top = root(i);
        let junction = known.get(top);
        if (junction === undefined) {
          junction = this.junctions.length;
          known.set(top, junction);
          this.junctions.push({
            offset: seeded(...position) * 60,
            along: road.along,
            green: [STEP_OFF + WITHOUT_CROSSING, STEP_OFF + WITHOUT_CROSSING],
          });
        }
        const at = this.junctions[junction];
        if (at && span > 0) {
          const axis = this.axis(junction, road);
          at.green[axis] = Math.max(at.green[axis], STEP_OFF + Math.ceil(span + 3));
        }
        return { junction, road };
      }),
      phases = placed.map(({ junction, road }) => this.phase(junction, road));
    lit.forEach(({ id }, i) => {
      const phase = phases[i];
      if (phase) this.crossings.set(id, phase);
    });
    this.roads = phases.slice(lit.length);
  }
  private axis(junction: number, road: RoadPiece): 0 | 1 {
    const along = this.junctions[junction]?.along ?? road.along;
    return Math.abs(along[0] * road.along[0] + along[1] * road.along[1]) > Math.SQRT1_2 ? 0 : 1;
  }
  private phase(junction: number, road: RoadPiece): Phase {
    const { offset = 0, green = [18, 18] } = this.junctions[junction] ?? {},
      axis = this.axis(junction, road);
    return {
      start: axis === 0 ? 0 : green[0] + CLEAR,
      green: green[axis] ?? 18,
      cycle: green[0] + green[1] + CLEAR * 2,
      offset,
    };
  }
  // `seconds` run at the speed people are watched at, so a wait takes as long as their steps say.
  advance(seconds: number): void {
    this.time += seconds;
  }
  private since({ start, cycle, offset }: Phase): number {
    return (((this.time + offset - start) % cycle) + cycle) % cycle;
  }
  walk(crossing: string): WalkLight {
    const phase = this.crossings.get(crossing);
    if (!phase) return "green";
    const since = this.since(phase);
    if (since >= phase.green) return "red";
    return since < STEP_OFF ? "green" : "ending";
  }
  // Seconds until people may start to cross; 0 when they may now.
  wait(crossing: string, needed: number): number {
    const phase = this.crossings.get(crossing);
    if (!phase) return 0;
    const since = this.since(phase);
    // Whoever is slower than the light allows sets off right at the start.
    return since < 2 || since + needed <= phase.green ? 0 : phase.cycle - since;
  }
  readonly mayCross = (crossing: string, needed: number): boolean =>
    this.wait(crossing, needed) === 0;
  // What drivers see at a road post, by its number: red from just before people start to cross
  // their road until just after they are over.
  car(post: number): CarLight {
    const phase = this.roads[post];
    if (!phase) return "red";
    const since = this.since(phase);
    if (since < phase.green + 1 || since >= phase.cycle - 1) return "red";
    return since >= phase.cycle - 1 - AMBER ? "amber" : "green";
  }
}
