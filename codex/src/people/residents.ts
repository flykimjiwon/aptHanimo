import { Group } from "three";
import type { XY } from "../spatial/types";
import type { PeopleLibrary } from "./models";
import { PARTIES, PASSERS } from "./parties";
import { PartyView } from "./party";
import type { StreetGraph } from "./streets";
import type { MayCross, Trail } from "./trail";

type Passer = {
  readonly view: PartyView;
  readonly models: ReadonlySet<string>;
  readonly speed: number;
  trail: Trail;
  progress: number;
  heading: number;
  end: number;
  waiting: boolean;
  // Sideways step out of the way of others, in metres to the right.
  dodge: number;
};
export type ResidentsPlace = {
  readonly heightAt: (point: XY) => number;
  // Whether a point is on the part of the town that is drawn.
  readonly drawn: (point: XY) => boolean;
  readonly mayCross: MayCross;
};

function randomFrom(seed: string): () => number {
  let state = 2166136261;
  for (const letter of seed) state = Math.imul(state ^ letter.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Passers-by on the mapped streets. They keep near the place being looked at, so a long walk
// to the station is not empty, and their number stays fixed.
export class Residents {
  readonly group = new Group();
  private readonly passers: Passer[] = [];
  private readonly random: () => number;
  private guest: XY | null = null;
  constructor(
    library: PeopleLibrary,
    private readonly graph: StreetGraph,
    private readonly place: ResidentsPlace,
    options: { readonly count: number; readonly focus: XY; readonly radius: number },
  ) {
    this.group.name = "residents";
    this.random = randomFrom(graph.world.id);
    for (let i = 0; i < options.count; i++) {
      const members = PASSERS[i % PASSERS.length];
      if (!members || !library.has(members)) continue;
      const seat = this.seat(options.focus, 0, options.radius);
      if (!seat) break;
      const party = Object.values(PARTIES).find(
        (p) => (p.members as readonly unknown[]) === members,
      );
      const passer: Passer = {
        view: new PartyView(library, members),
        models: new Set(members.map((member) => member.model)),
        speed: ((party?.speed ?? 66) / 60) * (0.92 + this.random() * 0.16),
        ...seat,
        progress: this.random() * seat.trail.length * 0.6,
        heading: Number.NaN,
        dodge: 0,
        waiting: false,
      };
      this.passers.push(passer);
      this.group.add(passer.view.group);
      this.put(passer, 0, 0, false);
    }
  }
  get count(): number {
    return this.passers.length;
  }
  get positions(): readonly XY[] {
    return this.passers.map(({ view }) => [view.group.position.x, view.group.position.z]);
  }
  // A wandering line over connected streets, without turning straight back.
  private seat(focus: XY, inner: number, outer: number): { trail: Trail; end: number } | null {
    const nodes = this.graph
      .near(focus, outer)
      .filter(
        ([id, metres]) => metres >= inner && this.place.drawn(this.graph.nodes[id] ?? [1e9, 0]),
      );
    for (let tries = 0; tries < 12 && nodes.length; tries++) {
      const node = nodes[Math.floor(this.random() * nodes.length)]?.[0];
      if (node === undefined) return null;
      const walk = this.wander(node);
      if (walk) return walk;
    }
    return null;
  }
  // A walk to somewhere else in the neighbourhood, over crossings where the road is wide.
  private wander(
    start: number,
    heading: number | null = null,
  ): { trail: Trail; end: number } | null {
    const reach = this.graph.reach([{ node: start, points: [], metres: 0 }], false, 260, "careful"),
      ends: number[] = [];
    reach.cost.forEach((cost, node) => {
      if (cost >= 90 && Number.isFinite(cost)) ends.push(node);
    });
    for (let tries = 0; tries < 8 && ends.length; tries++) {
      const end = ends[Math.floor(this.random() * ends.length)] ?? start,
        nodes = reach.nodesTo(end);
      if (nodes.some((node) => !this.place.drawn(this.graph.nodes[node] ?? [1e9, 0]))) continue;
      const a = this.graph.nodes[start],
        b = this.graph.nodes[nodes[2] ?? end];
      // Nobody turns straight back unless there is no other way.
      if (heading !== null && a && b && tries < 6) {
        const ahead = (b[0] - a[0]) * Math.sin(heading) + (b[1] - a[1]) * Math.cos(heading);
        if (ahead < 0) continue;
      }
      return { trail: this.graph.trail(this.graph.line(nodes)), end };
    }
    return null;
  }
  private put(passer: Passer, delta: number, moved: number, reduced: boolean): void {
    const p = passer.trail.at(passer.progress);
    passer.heading = Number.isNaN(passer.heading)
      ? p.heading
      : turnTowards(passer.heading, p.heading, delta * 3.2);
    // Everyone steps aside to their own right, so two groups meeting pass each other.
    // Waiting at a kerb they line up beside each other.
    let wanted = 0;
    for (const [x, z] of this.others(passer)) {
      const push = Math.max(0, 1.5 * (1 - Math.hypot(x - p.x, z - p.z) / 4.5));
      wanted = passer.waiting ? Math.min(3.2, wanted + push) : Math.max(wanted, push);
    }
    passer.dodge += (wanted - passer.dodge) * (delta === 0 ? 1 : 1 - Math.exp(-delta * 2.5));
    const at: XY = [
      p.x - Math.cos(p.heading) * passer.dodge,
      p.z + Math.sin(p.heading) * passer.dodge,
    ];
    passer.view.group.position.set(at[0], this.place.heightAt(at), at[1]);
    passer.view.group.rotation.y = passer.heading;
    passer.view.animate({ delta, moved, moving: moved > 0, reduced });
  }
  private *others(passer: Passer): Generator<XY> {
    if (this.guest) yield this.guest;
    for (const other of this.passers) {
      if (other === passer) return;
      if (!other.view.group.visible) continue;
      yield [other.view.group.position.x, other.view.group.position.z];
    }
  }
  // Leaves out groups with someone who is already walking with the visitor.
  without(models: ReadonlySet<string>): void {
    for (const { view, models: own } of this.passers)
      view.group.visible = ![...own].some((model) => models.has(model));
  }
  scale(value: number): void {
    for (const { view } of this.passers) view.group.scale.setScalar(value);
  }
  // `guest` is the group the visitor walks with; it never has to make room.
  update(delta: number, focus: XY, radius: number, guest: XY | null = null): void {
    this.guest = guest;
    for (const passer of this.passers) {
      if (!passer.view.group.visible) continue;
      const { x, z } = passer.view.group.position;
      if (Math.hypot(x - focus[0], z - focus[1]) > radius * 1.5) {
        const seat = this.seat(focus, radius * 0.4, radius);
        if (seat) Object.assign(passer, seat, { progress: 0, heading: Number.NaN, waiting: false });
      }
      const step = passer.trail.advance(
          passer.progress,
          passer.speed * delta,
          passer.speed,
          this.place.mayCross,
        ),
        moved = step.progress - passer.progress;
      passer.progress = step.progress;
      passer.waiting = step.waiting;
      if (passer.progress >= passer.trail.length) {
        const next =
          this.wander(passer.end, passer.heading) ?? this.seat(focus, radius * 0.4, radius);
        if (next) Object.assign(passer, next, { progress: 0 });
        else passer.progress = 0;
      }
      this.put(passer, delta, moved, false);
    }
  }
  dispose(): void {
    for (const { view } of this.passers) view.dispose();
    this.group.clear();
  }
}

export function turnTowards(from: number, to: number, limit: number): number {
  const gap = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-limit, Math.min(limit, gap));
}
