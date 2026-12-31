import { Group } from "three";
import { IslandNavigation, type IslandSite, islandPaths } from "../island/site";
import { turnTowards } from "../people/residents";
import type { MayCross, Trail } from "../people/trail";
import { type MotorPosition, MovementMotor } from "../scene/motor";
import type { SpatialWorld, XY } from "../spatial/types";
import { buddyCompanion, type Companion } from "./companion";
import type { Pose, Preferences } from "./options";

export class VillageWalker {
  readonly group = new Group();
  readonly navigation: IslandNavigation;
  private readonly motor: MovementMotor;
  private companion: Companion;
  // A walk outside the island follows a fixed line instead of the island's own navigation.
  private trail: Trail | null = null;
  // Height of a footbridge under the feet, by metres walked along the trail; null on the ground.
  private levels: ((progress: number) => number | null) | null = null;
  private progress = 0;
  private direction: 1 | -1 = 1;
  private heading = 0;
  // Height of the drawn ground, set once the scenery exists.
  ground: ((point: XY) => number | null) | null = null;
  // Asked at the kerb of a crossing with lights.
  mayCross: MayCross = () => true;
  waiting = false;
  // How many times faster than real walking people move. Never used for time estimates.
  rate = 1;
  private targets: XY[] = [];
  private readonly stops: readonly XY[];
  private stopIndex = 0;
  private time = 0;
  private distance = 0;
  private arrivalTime = 0;
  private intent: "stroll" | "destination" | "manual" = "stroll";
  active = false;
  pose: Pose = "auto";
  state: "idle" | "moving" | "paused" | "arrived" | "blocked" = "idle";
  routeVersion = 0;
  constructor(world: SpatialWorld, site: IslandSite, preferences: Preferences) {
    this.navigation = new IslandNavigation(world, site);
    const spawn = this.navigation.nearestPassable(site.spawn, "walk", 80);
    if (!spawn) throw new RangeError(`No walkable starting point: ${world.id}`);
    this.motor = new MovementMotor(this.navigation, "walk", spawn);
    this.companion = buddyCompanion(preferences);
    this.group.add(this.companion.group);
    const openGround: XY[] = [];
    for (let x = site.bounds.minX; x < site.bounds.maxX; x += 12)
      for (let z = site.bounds.minZ; z < site.bounds.maxZ; z += 12)
        if (this.navigation.passable([x, z], "walk")) openGround.push([x, z]);
    this.stops = [
      ...islandPaths(world, site)
        .filter((_, i) => i % 25 === 0)
        .map((s) => s.from),
      ...openGround,
    ].filter((p) => this.navigation.passable(p, "walk"));
    this.update(0, [0, 0], false);
  }
  get position(): MotorPosition {
    if (!this.trail) return this.motor.position;
    const p = this.trail.at(this.progress);
    return {
      x: p.x,
      y: this.levels?.(this.progress) ?? this.navigation.heightAt([p.x, p.z]),
      z: p.z,
      heading: this.direction > 0 ? p.heading : p.heading + Math.PI,
    };
  }
  get route(): readonly XY[] {
    return this.trail ? this.trail.points : this.targets;
  }
  // Share of the way to the destination that is still ahead, null when not on such a walk.
  get remaining(): number | null {
    if (!this.trail) return null;
    const done = this.progress / this.trail.length;
    return this.direction > 0 ? 1 - done : done;
  }
  get returning(): boolean {
    return this.trail !== null && this.direction < 0;
  }
  get height(): number {
    return this.companion.height;
  }
  get people(): boolean {
    return this.companion.pace !== null;
  }
  setBuddy(preferences: Preferences): void {
    this.setCompanion(buddyCompanion(preferences));
  }
  setCompanion(next: Companion): void {
    this.group.remove(this.companion.group);
    this.companion.dispose();
    this.companion = next;
    this.group.add(next.group);
    this.motor.setPace(null);
    this.update(0, [0, 0], false);
  }
  // Starts from where the group stands now; `leave` brings it back to that spot.
  travel(trail: Trail, levels: ((progress: number) => number | null) | null = null): void {
    this.leave();
    this.pause();
    this.targets = [];
    this.trail = trail;
    this.levels = levels;
    this.progress = 0;
    this.direction = 1;
    this.pose = "auto";
    this.arrivalTime = 0;
    this.active = true;
    this.state = "moving";
    this.routeVersion++;
  }
  leave(): void {
    if (!this.trail) return;
    this.trail = null;
    this.levels = null;
    this.waiting = false;
    this.active = false;
    this.state = "idle";
    this.arrivalTime = 0;
    this.routeVersion++;
  }
  setPose(pose: Pose): void {
    this.pause();
    this.targets = [];
    this.routeVersion++;
    this.pose = pose;
    this.arrivalTime = 0;
    this.state = "idle";
  }
  needsAnimation(reduced: boolean): boolean {
    return this.active || this.arrivalTime > 0 || (!reduced && this.pose !== "auto");
  }
  start(): void {
    this.pose = "auto";
    this.arrivalTime = 0;
    if (this.trail) {
      // After arriving, walking on means walking back the same way.
      if (this.state === "arrived") {
        this.direction = -1;
        this.routeVersion++;
      }
      this.active = true;
      this.state = "moving";
      return;
    }
    if (this.state === "paused" && this.targets.length) {
      this.active = true;
      this.state = "moving";
      return;
    }
    this.intent = "stroll";
    this.next();
  }
  pause(): void {
    this.active = false;
    this.waiting = false;
    this.motor.stop();
    if (this.state === "moving") this.state = "paused";
  }
  manual(): void {
    if (this.trail) return;
    this.intent = "manual";
    this.targets = [];
    this.routeVersion++;
    this.pose = "auto";
    this.arrivalTime = 0;
    this.active = true;
    this.state = "moving";
  }
  goTo(point: XY): boolean {
    if (this.trail || !this.navigation.passable(point, "walk")) return false;
    const path = this.navigation.path([this.position.x, this.position.z], point, "walk");
    if (!path) return false;
    this.intent = "destination";
    this.targets = [...path.slice(1)];
    this.routeVersion++;
    this.pose = "auto";
    this.arrivalTime = 0;
    this.active = true;
    this.state = "moving";
    return true;
  }
  private next(): void {
    for (let i = 0; i < this.stops.length; i++) {
      const p = this.stops[this.stopIndex++ % this.stops.length];
      if (p && Math.hypot(p[0] - this.position.x, p[1] - this.position.z) > 15 && this.goTo(p)) {
        this.intent = "stroll";
        return;
      }
    }
    this.pause();
    this.state = "blocked";
  }
  private follow(trail: Trail, delta: number): void {
    const pace = this.companion.pace ?? 1.2;
    const step = trail.advance(
      this.progress,
      pace * this.rate * delta * this.direction,
      pace,
      this.mayCross,
    );
    this.progress = step.progress;
    this.waiting = step.waiting;
    if (this.direction > 0 && this.progress >= trail.length) {
      this.progress = trail.length;
      this.active = false;
      this.state = "arrived";
      this.arrivalTime = 1.8;
    } else if (this.direction < 0 && this.progress <= 0) this.leave();
  }
  update(delta: number, input: XY, reduced: boolean): number {
    this.time += delta;
    this.arrivalTime = Math.max(0, this.arrivalTime - delta);
    const before = this.position,
      pace = this.companion.pace;
    if (this.trail && this.active) this.follow(this.trail, delta);
    this.motor.setPace(pace === null ? null : pace * this.rate);
    // The small friend crosses the model at four times its speed; people walk at theirs.
    for (let step = 0; step < (pace === null ? 4 : 1) && this.active && !this.trail; step++) {
      const manual = Math.hypot(...input) > 0.01;
      if (manual && this.intent !== "manual") this.manual();
      const p = this.position;
      let target = this.targets[0];
      if (target && Math.hypot(target[0] - p.x, target[1] - p.z) < 0.02) {
        this.targets.shift();
        target = this.targets[0];
      }
      if (!manual && !target) {
        this.motor.stop();
        switch (this.intent) {
          case "stroll":
            this.next();
            break;
          case "destination":
            this.pause();
            this.state = "arrived";
            this.arrivalTime = 1.8;
            this.routeVersion++;
            break;
          case "manual":
            this.pause();
            this.state = "idle";
            break;
        }
        continue;
      }
      const dx = target ? target[0] - p.x : 0,
        dz = target ? target[1] - p.z : 0,
        length = Math.hypot(dx, dz);
      this.motor.step(
        delta,
        manual ? input : length ? [dx / length, dz / length] : [0, 0],
        manual ? undefined : target,
      );
    }
    const p = this.position,
      moved = Math.hypot(p.x - before.x, p.z - before.z);
    this.distance += moved;
    this.heading =
      pace === null || delta === 0
        ? p.heading
        : turnTowards(this.heading, p.heading, delta * 5 * this.rate);
    const deck = this.trail ? this.levels?.(this.progress) : null;
    this.group.position.set(p.x, deck ?? this.ground?.([p.x, p.z]) ?? p.y + 0.35, p.z);
    this.group.rotation.y = this.heading;
    this.companion.animate({
      pose: this.arrivalTime > 0 ? "happy" : this.pose,
      time: this.time,
      delta,
      distance: this.distance,
      moved,
      moving: moved > 0.0005,
      reduced,
    });
    return moved;
  }
  dispose(): void {
    this.companion.dispose();
    this.group.clear();
  }
}
