import {
  type AnimationAction,
  AnimationClip,
  AnimationMixer,
  type Bone,
  type Group,
  LoopRepeat,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
  SkinnedMesh,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { z } from "zod";
import { blink } from "./blink";
import { LOOKS, type Look } from "./looks";
import type { Gait, Member } from "./parties";

// People made by art/blender/people (sources and licences: docs/PEOPLE_2026-12-27.md and
// docs/PEOPLE_2026-12-28.md).
const vector = z.tuple([z.number(), z.number(), z.number()]);
export const manifestSchema = z.record(
  z.string(),
  z.object({
    label: z.string().min(1),
    height: z.number().positive(),
    // Metres covered by one full walk cycle; null for things that do not walk.
    stride: z.number().positive().nullable(),
    clips: z.array(z.string()),
    offset: vector.optional(),
    collar: vector.optional(),
    // Metres covered by one cycle of a clip made for walking hand in hand. Two people who are
    // given the same number stay in step with their feet on the ground.
    paces: z.record(z.string(), z.number().positive()).optional(),
    // How far the `blink` bone moves, in its parent's axes, to bring the eyelids over the eyes.
    blink: vector.optional(),
    // Clothes in other colours: `<name>.<outfit>.webp` next to the model, laid over it as it is.
    outfits: z.array(z.string()).optional(),
  }),
);
export type PeopleManifest = z.infer<typeof manifestSchema>;
type ModelInfo = PeopleManifest[string];
type Model = {
  readonly info: ModelInfo;
  readonly scene: Group;
  readonly clips: ReadonlyMap<string, AnimationClip>;
};
const IDLE_SECONDS = 4;
// Bones that keep holding a hand or a handle while the rest of the body stands still.
const ARM: Readonly<Record<Gait, RegExp | null>> = {
  walk: null,
  push: /^(clavicle|upperarm|lowerarm|hand)_[lr]\./,
  hold_l: /^(clavicle|upperarm|lowerarm|hand)_l\./,
  hold_r: /^(clavicle|upperarm|lowerarm|hand)_r\./,
};

function restClip(
  idle: AnimationClip,
  gait: Gait,
  moving: AnimationClip | undefined,
): AnimationClip {
  const arm = ARM[gait];
  if (!arm || !moving) return idle;
  return new AnimationClip(`${idle.name}:${gait}`, idle.duration, [
    ...idle.tracks.filter((track) => !arm.test(track.name)),
    // Frozen at the first frame, so the grip does not swing while standing.
    ...moving.tracks
      .filter((track) => arm.test(track.name))
      .map((track) => track.clone().trim(0, 0.001)),
  ]);
}

let born = 0;

export class Person {
  readonly object: Object3D;
  private readonly mixer: AnimationMixer;
  private readonly walk: AnimationAction | null = null;
  private readonly idle: AnimationAction | null = null;
  private weight = 0;
  readonly stride: number;
  // True when the stride was made for this gait, so it must not be averaged with a partner's.
  readonly paced: boolean;
  // Eyelids wait inside the head on a bone of their own; blinking slides them out and back.
  private readonly lid: Bone | null;
  private readonly lidRest = new Vector3();
  private readonly seed = born++;
  constructor(
    readonly info: ModelInfo,
    model: Model,
    gait: Gait,
    // Other clothes: the model's material with another picture.
    wear: MeshStandardMaterial | null = null,
  ) {
    this.object = clone(model.scene);
    if (wear)
      this.object.traverse((child) => {
        if (child instanceof Mesh && (child.material as MeshStandardMaterial).map)
          child.material = wear;
      });
    this.mixer = new AnimationMixer(this.object);
    const pace = info.paces?.[gait];
    this.paced = pace !== undefined;
    this.stride = pace ?? info.stride ?? 1;
    this.lid = info.blink ? this.bone("blink") : null;
    if (this.lid) this.lidRest.copy(this.lid.position);
    const walk = model.clips.get(gait) ?? model.clips.get("walk"),
      idle = model.clips.get("idle");
    const ready = (clip: AnimationClip): AnimationAction => {
      const action = this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity).play();
      action.timeScale = 0;
      return action;
    };
    if (walk) this.walk = ready(walk);
    if (idle) this.idle = ready(restClip(idle, gait, model.clips.get(gait)));
    this.animate(0, 0, 0, 1);
  }
  bone(name: string): Bone | null {
    const found = this.object.getObjectByName(name);
    return found && "isBone" in found ? (found as Bone) : null;
  }
  // `cycle` counts walk cycles, so feet follow the ground whatever the speed is. `lively` is
  // false when the viewer asked for less motion: then nobody blinks.
  animate(cycle: number, time: number, moving: number, blend: number, lively = true): void {
    this.weight += (moving - this.weight) * blend;
    const w = this.idle ? this.weight : 1;
    if (this.walk) {
      this.walk.time = (((cycle % 1) + 1) % 1) * this.walk.getClip().duration;
      this.walk.setEffectiveWeight(w);
    }
    if (this.idle) {
      this.idle.time = ((time / IDLE_SECONDS) % 1) * this.idle.getClip().duration;
      this.idle.setEffectiveWeight(1 - w);
    }
    this.mixer.update(0);
    // After the mixer, which would put the bone back where the clip keeps it.
    if (this.lid && this.info.blink) {
      const shut = lively ? blink(time, this.seed) : 0,
        [x, y, z] = this.info.blink;
      this.lid.position.set(
        this.lidRest.x + x * shut,
        this.lidRest.y + y * shut,
        this.lidRest.z + z * shut,
      );
    }
  }
  dispose(): void {
    this.mixer.stopAllAction();
    this.object.traverse((child) => {
      if (child instanceof SkinnedMesh) child.skeleton.dispose();
    });
    this.object.removeFromParent();
  }
}

export class PeopleLibrary {
  private readonly models = new Map<string, Model>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Pictures of other clothes by `name.outfit`, and the materials made from them.
  private readonly pictures = new Map<string, Texture>();
  private readonly wear = new Map<string, MeshStandardMaterial>();
  constructor(
    readonly manifest: PeopleManifest,
    readonly look: Look,
  ) {}
  // How far apart the members of a group stand, against the distances written for real bodies.
  get spacing(): number {
    return LOOKS[this.look].spacing;
  }
  has(members: readonly Member[]): boolean {
    return members.every((member) => this.models.has(member.model));
  }
  // The picture of other clothes a member asks for, where this look has it for that model.
  private outfitOf(member: Member): string | null {
    const { model, outfit } = member;
    return outfit && this.manifest[model]?.outfits?.includes(outfit) ? `${model}.${outfit}` : null;
  }
  async load(members: readonly Member[]): Promise<void> {
    const once = (key: string, start: () => Promise<void>): Promise<void> => {
      let job = this.loading.get(key);
      if (!job) {
        job = start().catch((error: unknown) => {
          this.loading.delete(key);
          throw error;
        });
        this.loading.set(key, job);
      }
      return job;
    };
    await Promise.all([
      ...[...new Set(members.map((member) => member.model))].map((name) =>
        once(name, () => this.fetch(name)),
      ),
      // Other clothes are an addition: without the picture the person wears what they came with.
      ...[...new Set(members.flatMap((member) => this.outfitOf(member) ?? []))].map((key) =>
        once(key, () => this.fetchOutfit(key)).catch((error: unknown) => {
          if (!(error instanceof Error)) throw error;
        }),
      ),
    ]);
  }
  private async fetchOutfit(key: string): Promise<void> {
    const picture = await new TextureLoader().loadAsync(`${LOOKS[this.look].root}${key}.webp`);
    // Read the way a model's own picture is read.
    picture.flipY = false;
    picture.colorSpace = SRGBColorSpace;
    picture.anisotropy = 4;
    this.pictures.set(key, picture);
  }
  private dress(member: Member, model: Model): MeshStandardMaterial | null {
    const key = this.outfitOf(member),
      picture = key ? this.pictures.get(key) : undefined;
    if (!key || !picture) return null;
    let material = this.wear.get(key);
    if (!material) {
      let base: MeshStandardMaterial | null = null;
      model.scene.traverse((child) => {
        if (!base && child instanceof Mesh && (child.material as MeshStandardMaterial).map)
          base = child.material as MeshStandardMaterial;
      });
      if (!base) return null;
      material = (base as MeshStandardMaterial).clone();
      material.map = picture;
      if (material.emissiveMap) material.emissiveMap = picture;
      this.wear.set(key, material);
    }
    return material;
  }
  private async fetch(name: string): Promise<void> {
    const info = this.manifest[name];
    if (!info) throw new RangeError(`Unknown person: ${name}`);
    const { root, fill } = LOOKS[this.look],
      gltf = await this.loader.loadAsync(`${root}${name}.glb`);
    gltf.scene.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      child.castShadow = child.receiveShadow = true;
      const material = child.material as MeshStandardMaterial;
      if (!material.map) return;
      material.map.anisotropy = 4;
      if (fill > 0) {
        material.emissive.setScalar(1);
        material.emissiveMap = material.map;
        material.emissiveIntensity = fill;
      }
    });
    this.models.set(name, {
      info,
      scene: gltf.scene,
      clips: new Map(gltf.animations.map((clip) => [clip.name, clip])),
    });
  }
  spawn(member: Member): Person {
    const model = this.models.get(member.model);
    if (!model) throw new RangeError(`Person not loaded: ${member.model}`);
    return new Person(model.info, model, member.gait, this.dress(member, model));
  }
  // Frees GPU copies made by a renderer that is going away. The parsed models stay, and the
  // next renderer uploads them again.
  release(): void {
    for (const model of this.models.values())
      model.scene.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        child.geometry.dispose();
        const material = child.material as MeshStandardMaterial;
        material.map?.dispose();
        material.dispose();
      });
    for (const material of this.wear.values()) material.dispose();
    for (const picture of this.pictures.values()) picture.dispose();
  }
}

const pending = new Map<Look, Promise<PeopleLibrary | null>>();
// Resolves to null when people cannot be loaded; the walk then continues with the small friend.
export function loadPeople(look: Look): Promise<PeopleLibrary | null> {
  let job = pending.get(look);
  if (!job) {
    job = fetch(`${LOOKS[look].root}people.json`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`People manifest ${response.status}`);
        return new PeopleLibrary(manifestSchema.parse(await response.json()), look);
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error)) throw error;
        pending.delete(look);
        return null;
      });
    pending.set(look, job);
  }
  return job;
}
