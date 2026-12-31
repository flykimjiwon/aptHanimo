import { type BufferGeometry, type Group, Mesh, type Object3D } from "three";

// The camera has no perspective, so everything on screen has the same scale and one number,
// pixels per metre, decides how much detail is worth drawing.
export const FAR = 5;
// A large complex seen whole: a parked car is five pixels long and a bench two.
export const TINY = 1.1;

type Shape = { readonly below: number; readonly geometry: BufferGeometry };
function shapes(object: Object3D): Shape[] {
  const list: unknown = object.userData.shapes;
  return Array.isArray(list) ? list : [];
}
// Gives a mesh a lighter shape for when a metre is fewer than `below` pixels wide. A mesh can
// have several: the one made for the widest view that applies is drawn.
export function addFar(mesh: Mesh, far: BufferGeometry, below = FAR): void {
  mesh.userData.near ??= mesh.geometry;
  mesh.userData.shapes = [...shapes(mesh), { below, geometry: far }].sort(
    (a, b) => a.below - b.below,
  );
}
// Leaves a small thing out once a metre is fewer than `pixels` wide.
export function hideBelow(object: Object3D, pixels: number): void {
  object.userData.hideBelow = pixels;
}
// The opposite: only drawn once a metre is fewer than `pixels` wide. With both, it is drawn in
// between.
export function showBelow(object: Object3D, pixels: number): void {
  object.userData.showBelow = pixels;
  object.visible = false;
}

// Returns whether anything is drawn differently from before.
export function applyLevels(root: Object3D, pixelsPerMetre: number): boolean {
  let changed = false;
  root.traverse((object) => {
    const { hideBelow: least, showBelow: most, near } = object.userData,
      shown = object.visible;
    if (typeof least === "number" || typeof most === "number")
      object.visible =
        (typeof least !== "number" || pixelsPerMetre >= least) &&
        (typeof most !== "number" || pixelsPerMetre < most);
    changed ||= object.visible !== shown;
    if (object instanceof Mesh && near) {
      const shape = shapes(object).find((s) => pixelsPerMetre < s.below)?.geometry ?? near;
      changed ||= object.geometry !== shape;
      object.geometry = shape;
    }
  });
  return changed;
}
// Both shapes of every mesh, so neither is left behind on the graphics card.
export function levelGeometries(root: Group): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh && object.userData.near)
      out.push(object.userData.near, ...shapes(object).map((shape) => shape.geometry));
  });
  return out;
}
