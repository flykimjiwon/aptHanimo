import {
  type BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  type Material,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { addDetail } from "./detail";
import { softCrown } from "./foliage";
import { addFar, FAR, hideBelow, showBelow, TINY } from "./levels";
import type { IslandPalette } from "./palettes";

// Parts baked in Blender by art/blender/build_kit.py. Material names are palette slots. A part
// whose name ends in _far is the lighter shape of the part of that name, and one that ends in
// _tiny the shape for a large complex seen whole.
export const KIT_URL = "/models/village-kit.glb";
// Parked cars, signals and shopfront things, from art/blender/build_street.py.
export const STREET_KIT_URL = "/models/street.glb";
export type KitPiece = {
  readonly geometry: BufferGeometry;
  readonly slot: string;
};
const LEAFY: ReadonlySet<string> = new Set(["tree", "leaf", "blossom"]);
export type KitMaterials = ReadonlyMap<string, MeshStandardMaterial>;

function mix(a: string, b: string, t: number): Color {
  return new Color(a).lerp(new Color(b), t);
}
export function kitMaterials(palette: IslandPalette): KitMaterials {
  const glow = palette.night ? 1 : 0;
  const plain = (color: Color | string, roughness = 0.9): MeshStandardMaterial =>
    new MeshStandardMaterial({ color, roughness });
  const materials = new Map<string, MeshStandardMaterial>([
    ["wall", plain(palette.wall, 0.85)],
    ["trim", plain(mix(palette.wall, "#ffffff", 0.55), 0.7)],
    [
      "glass",
      new MeshStandardMaterial({
        color: palette.glass,
        roughness: 0.25,
        metalness: 0.15,
        emissive: palette.night ? palette.glass : "#000000",
        emissiveIntensity: 0.6 * glow,
      }),
    ],
    ["accent", plain(palette.accent)],
    ["roof", plain(palette.roof, 0.8)],
    ["metal", plain(mix(palette.wall, "#8d9aa0", 0.6), 0.5)],
    ["dark", plain(mix(palette.rock, "#20282b", 0.6), 0.7)],
    ["soil", plain(mix(palette.soil, "#5d4630", 0.55), 1)],
    ["tree", new MeshStandardMaterial({ color: palette.tree, roughness: 1 })],
    ["leaf", new MeshStandardMaterial({ color: palette.leaf, roughness: 1 })],
    [
      "blossom",
      new MeshStandardMaterial({
        color: mix("#f6c9d6", palette.leaf, palette.night ? 0.45 : 0.08),
        roughness: 1,
      }),
    ],
    ["wood", plain(mix(palette.soil, "#a8763f", 0.6))],
    [
      "lamp",
      new MeshStandardMaterial({
        color: "#fff3cf",
        roughness: 0.4,
        emissive: "#ffd98a",
        emissiveIntensity: 1.6 * glow,
      }),
    ],
    ["path", plain(palette.path)],
    ["play", plain(mix(palette.accent, palette.path, 0.55))],
  ]);
  for (const slot of LEAFY) {
    const material = materials.get(slot);
    if (material) addDetail(material, "leaves");
  }
  return materials;
}

// Instances are drawn in blocks of ground, so a close view skips everything out of sight.
const BLOCK = 70;
export function blocks(matrices: readonly Matrix4[]): number[][] {
  const cells = new Map<string, number[]>();
  matrices.forEach((matrix, index) => {
    const key = `${Math.floor((matrix.elements[12] ?? 0) / BLOCK)}:${Math.floor((matrix.elements[14] ?? 0) / BLOCK)}`,
      cell = cells.get(key);
    if (cell) cell.push(index);
    else cells.set(key, [index]);
  });
  return [...cells.values()];
}
type Scatter = {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  readonly matrices: readonly Matrix4[];
  // A lighter shape, used below `below` pixels per metre.
  readonly far?: BufferGeometry | undefined;
  readonly below?: number | undefined;
  // A lighter one still, for a large complex seen whole.
  readonly tiny?: BufferGeometry | undefined;
  // Drawn as one batch of the lighter shape below this many pixels per metre, in place of FAR.
  readonly whole?: number | undefined;
  // Left out altogether below this many pixels per metre.
  readonly gone?: number | undefined;
  readonly colors?: readonly Color[] | undefined;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
};
// Many copies of one shape. Seen from close by they are split into blocks, so that the ones off
// screen cost nothing; with the whole complex in view they are drawn together in one go.
export function scatter(group: Group, item: Scatter): void {
  const {
      geometry,
      material,
      matrices,
      far,
      tiny,
      colors,
      castShadow = true,
      receiveShadow = true,
    } = item,
    add = (shape: BufferGeometry, entries: readonly number[]): InstancedMesh => {
      const mesh = new InstancedMesh(shape, material, entries.length);
      entries.forEach((entry, i) => {
        const matrix = matrices[entry],
          color = colors?.[entry];
        if (matrix) mesh.setMatrixAt(i, matrix);
        if (color) mesh.setColorAt(i, color);
      });
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
      return mesh;
    },
    split = blocks(matrices);
  const whole = item.whole ?? FAR,
    gone = item.gone ?? 0;
  for (const block of split) {
    const mesh = add(geometry, block);
    if (far) addFar(mesh, far, item.below);
    if (tiny) addFar(mesh, tiny, TINY);
    hideBelow(mesh, Math.max(gone, split.length > 1 ? whole : 0));
  }
  if (split.length <= 1 || gone >= whole) return;
  const all = add(
    far ?? geometry,
    matrices.map((_, i) => i),
  );
  if (tiny) addFar(all, tiny, TINY);
  showBelow(all, whole);
  if (gone > 0) hideBelow(all, gone);
}
// A car is about 60 pixels long when its wheels and lights stop being worth drawing.
const SIMPLE = 13;

export class VillageKit {
  private readonly parts = new Map<string, KitPiece[]>();
  constructor(root: Group) {
    for (const node of root.children) {
      const pieces: KitPiece[] = [];
      node.traverse((child) => {
        if (!(child instanceof Mesh) || Array.isArray(child.material)) return;
        const slot: string = child.material.name;
        pieces.push({
          geometry: LEAFY.has(slot) ? softCrown(child.geometry) : child.geometry,
          slot,
        });
      });
      if (pieces.length > 0) this.parts.set(node.name, pieces);
    }
  }
  // The geometry of one slot of a part, for things that change while they are shown.
  shape(name: string, slot: string): BufferGeometry | null {
    return this.parts.get(name)?.find((piece) => piece.slot === slot)?.geometry ?? null;
  }
  has(name: string): boolean {
    return this.parts.has(name);
  }
  // The shapes of a part, one per material slot. They belong to the kit: clone before use.
  pieces(name: string): readonly KitPiece[] {
    return this.parts.get(name) ?? [];
  }
  // One instanced mesh per material of the part. Geometry is cloned so island disposal stays local.
  // `colors` paints the slot named "paint", one colour per instance. Below `least` pixels per
  // metre the part is left out.
  instances(
    name: string,
    matrices: readonly Matrix4[],
    materials: KitMaterials,
    colors: readonly Color[] = [],
    least = 0,
  ): Group {
    const group = new Group();
    group.name = `kit-${name}`;
    const pieces = this.parts.get(name),
      simple = this.parts.get(`${name}_far`),
      small = this.parts.get(`${name}_tiny`);
    if (!pieces || matrices.length === 0) return group;
    // Planted things keep their shape until the whole complex is in view.
    const below = simple && !pieces.some((piece) => LEAFY.has(piece.slot)) ? SIMPLE : undefined;
    for (const piece of pieces) {
      const material = materials.get(piece.slot);
      if (!material) continue;
      const far = simple?.find((other) => other.slot === piece.slot)?.geometry.clone(),
        tiny = small?.find((other) => other.slot === piece.slot)?.geometry.clone();
      scatter(group, {
        geometry: piece.geometry.clone(),
        material,
        matrices,
        far,
        below,
        tiny,
        // A slot that a lighter shape leaves out is not drawn where that shape is.
        gone: Math.max(least, simple && !far ? SIMPLE : small && !tiny ? TINY : 0),
        colors: piece.slot === "paint" ? colors : undefined,
        castShadow: piece.slot !== "glass" && piece.slot !== "lamp",
      });
    }
    return group;
  }
}

const pending = new Map<string, Promise<VillageKit | null>>();
// Resolves to null when the model cannot be loaded; callers then draw the plain shapes.
export function loadKit(url = KIT_URL): Promise<VillageKit | null> {
  const known = pending.get(url);
  if (known) return known;
  const next = new GLTFLoader()
    .loadAsync(url)
    .then((gltf) => new VillageKit(gltf.scene))
    .catch((error: unknown) => {
      if (!(error instanceof Error)) throw error;
      pending.delete(url);
      return null;
    });
  pending.set(url, next);
  return next;
}
