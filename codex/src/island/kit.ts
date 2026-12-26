import {
  type BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { IslandPalette } from "./palettes";

// Parts baked in Blender by art/blender/build_kit.py. Material names are palette slots.
export const KIT_URL = "/models/village-kit.glb";
type KitPiece = { readonly geometry: BufferGeometry; readonly slot: string };
export type KitMaterials = ReadonlyMap<string, MeshStandardMaterial>;

function mix(a: string, b: string, t: number): Color {
  return new Color(a).lerp(new Color(b), t);
}
export function kitMaterials(palette: IslandPalette): KitMaterials {
  const glow = palette.night ? 1 : 0;
  const plain = (color: Color | string, roughness = 0.9): MeshStandardMaterial =>
    new MeshStandardMaterial({ color, roughness });
  return new Map<string, MeshStandardMaterial>([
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
    ["tree", new MeshStandardMaterial({ color: palette.tree, roughness: 1, flatShading: true })],
    ["leaf", new MeshStandardMaterial({ color: palette.leaf, roughness: 1, flatShading: true })],
    [
      "blossom",
      new MeshStandardMaterial({
        color: mix("#f6c9d6", palette.leaf, palette.night ? 0.45 : 0.08),
        roughness: 1,
        flatShading: true,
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
}

export class VillageKit {
  private readonly parts = new Map<string, KitPiece[]>();
  constructor(root: Group) {
    for (const node of root.children) {
      const pieces: KitPiece[] = [];
      node.traverse((child) => {
        if (child instanceof Mesh && !Array.isArray(child.material))
          pieces.push({ geometry: child.geometry, slot: child.material.name });
      });
      if (pieces.length > 0) this.parts.set(node.name, pieces);
    }
  }
  has(name: string): boolean {
    return this.parts.has(name);
  }
  // One instanced mesh per material of the part. Geometry is cloned so island disposal stays local.
  instances(name: string, matrices: readonly Matrix4[], materials: KitMaterials): Group {
    const group = new Group();
    group.name = `kit-${name}`;
    const pieces = this.parts.get(name);
    if (!pieces || matrices.length === 0) return group;
    for (const piece of pieces) {
      const material = materials.get(piece.slot);
      if (!material) continue;
      const mesh = new InstancedMesh(piece.geometry.clone(), material, matrices.length);
      matrices.forEach((matrix, index) => {
        mesh.setMatrixAt(index, matrix);
      });
      mesh.castShadow = piece.slot !== "glass" && piece.slot !== "lamp";
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

let pending: Promise<VillageKit | null> | null = null;
// Resolves to null when the model cannot be loaded; callers then draw the plain shapes.
export function loadKit(): Promise<VillageKit | null> {
  pending ??= new GLTFLoader()
    .loadAsync(KIT_URL)
    .then((gltf) => new VillageKit(gltf.scene))
    .catch((error: unknown) => {
      if (!(error instanceof Error)) throw error;
      pending = null;
      return null;
    });
  return pending;
}
