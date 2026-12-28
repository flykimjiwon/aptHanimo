import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Vector3,
} from "three";
import type { PeopleLibrary, Person } from "./models";
import type { Member } from "./parties";

export type PartyFrame = {
  readonly delta: number;
  // Metres walked since the last frame, and whether that counts as walking.
  readonly moved: number;
  readonly moving: boolean;
  readonly reduced: boolean;
};
const RINGS = 9,
  SIDES = 4,
  LEASH_RADIUS = 0.009;

// A slack cord between a hand and a collar, rebuilt in place each frame.
class Leash {
  readonly mesh: Mesh;
  private readonly positions = new Float32Array(RINGS * SIDES * 3);
  constructor() {
    const geometry = new BufferGeometry(),
      index: number[] = [];
    geometry.setAttribute("position", new BufferAttribute(this.positions, 3));
    for (let i = 0; i < RINGS - 1; i++)
      for (let j = 0; j < SIDES; j++) {
        const a = i * SIDES + j,
          b = i * SIDES + ((j + 1) % SIDES);
        index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    geometry.setIndex(index);
    this.mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({ color: "#3d5a66", roughness: 0.8, side: 2 }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }
  stretch(a: Vector3, b: Vector3): void {
    const sag = 0.16;
    for (let i = 0; i < RINGS; i++) {
      const t = i / (RINGS - 1),
        x = a.x + (b.x - a.x) * t,
        y = a.y + (b.y - a.y) * t - Math.sin(Math.PI * t) * sag,
        z = a.z + (b.z - a.z) * t;
      for (let j = 0; j < SIDES; j++) {
        const turn = (j / SIDES) * Math.PI * 2;
        this.positions.set(
          [x + Math.cos(turn) * LEASH_RADIUS, y + Math.sin(turn) * LEASH_RADIUS, z],
          (i * SIDES + j) * 3,
        );
      }
    }
    const attribute = this.mesh.geometry.getAttribute("position");
    attribute.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshStandardMaterial).dispose();
  }
}

// People who walk together: one group, placed and turned by whoever owns it.
export class PartyView {
  readonly group = new Group();
  private readonly people: readonly Person[];
  private readonly spots: readonly Object3D[];
  private readonly leashes: readonly { leash: Leash; owner: Person; dog: Person; spot: Object3D }[];
  private readonly cycles: number[];
  // Hand in hand means in step: these people share one stride.
  private readonly shared: number | null;
  private time = 0;
  private readonly hand = new Vector3();
  private readonly collar = new Vector3();
  constructor(
    library: PeopleLibrary,
    private readonly members: readonly Member[],
  ) {
    this.group.name = "party";
    this.people = members.map((member) => library.spawn(member));
    const holding = this.people.filter((_, i) => members[i]?.gait.startsWith("hold"));
    this.shared = holding.length
      ? holding.reduce((sum, person) => sum + person.stride, 0) / holding.length
      : null;
    // Everyone else starts at a different point of the cycle, so nobody marches in step.
    this.cycles = members.map((member, i) => (member.gait.startsWith("hold") ? 0 : (i * 0.37) % 1));
    const leashes: { leash: Leash; owner: Person; dog: Person; spot: Object3D }[] = [],
      wide = library.spacing;
    this.spots = this.people.map((person, i) => {
      const member = members[i],
        spot = new Object3D();
      if (!member) return spot;
      spot.add(person.object);
      const owner = member.tied ? members[member.tied.to] : undefined,
        offset = person.info.offset;
      if (member.tied?.by === "handle" && owner && offset)
        spot.position.set(owner.x * wide + offset[0], offset[1], owner.z * wide + offset[2]);
      else spot.position.set(member.x * wide, 0, member.z * wide);
      const holder = member.tied ? this.people[member.tied.to] : undefined;
      if (member.tied?.by === "leash" && holder) {
        const leash = new Leash();
        this.group.add(leash.mesh);
        leashes.push({ leash, owner: holder, dog: person, spot });
      }
      this.group.add(spot);
      return spot;
    });
    this.leashes = leashes;
    this.animate({ delta: 0, moved: 0, moving: false, reduced: false });
  }
  animate(frame: PartyFrame): void {
    this.time += frame.reduced ? 0 : frame.delta;
    const blend = frame.delta === 0 ? 1 : 1 - Math.exp(-frame.delta * 7);
    this.people.forEach((person, i) => {
      const member = this.members[i],
        stride = member?.gait.startsWith("hold") && this.shared ? this.shared : person.stride;
      if (!frame.reduced) this.cycles[i] = (this.cycles[i] ?? 0) + frame.moved / stride;
      person.animate(
        this.cycles[i] ?? 0,
        this.time + i * 1.7,
        frame.moving && !frame.reduced ? 1 : 0,
        blend,
      );
    });
    for (const { leash, owner, dog, spot } of this.leashes) {
      const hand = owner.bone("hand_r"),
        neck = dog.info.collar;
      if (!hand || !neck) continue;
      this.group.updateWorldMatrix(true, true);
      this.group.worldToLocal(hand.getWorldPosition(this.hand));
      this.collar.set(...neck).applyMatrix4(spot.matrix);
      leash.stretch(this.hand, this.collar);
    }
  }
  get tallest(): number {
    return Math.max(...this.people.map((person) => person.info.height));
  }
  dispose(): void {
    for (const person of this.people) person.dispose();
    for (const { leash } of this.leashes) leash.dispose();
    this.spots.forEach((spot) => {
      spot.clear();
    });
    this.group.clear();
  }
}
