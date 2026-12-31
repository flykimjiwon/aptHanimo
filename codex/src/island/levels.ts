import { type BufferGeometry, type Group, Mesh, type Object3D } from "three";

// The camera has no perspective, so everything on screen has the same scale and one number,
// pixels per metre, decides how much detail is worth drawing.
export const FAR = 5;

// Gives a mesh a lighter shape for when the whole complex is in view.
export function addFar(mesh: Mesh, far: BufferGeometry, below = FAR): void {
  mesh.userData.farBelow = below;
  mesh.userData.near = mesh.geometry;
  mesh.userData.far = far;
}
// Leaves a small thing out once a metre is fewer than `pixels` wide.
export function hideBelow(object: Object3D, pixels: number): void {
  object.userData.hideBelow = pixels;
}
// The opposite: only drawn once a metre is fewer than `pixels` wide.
export function showBelow(object: Object3D, pixels: number): void {
  object.userData.showBelow = pixels;
  object.visible = false;
}

// Returns whether anything is drawn differently from before.
export function applyLevels(root: Object3D, pixelsPerMetre: number): boolean {
  let changed = false;
  root.traverse((object) => {
    const { hideBelow: least, showBelow: most, near, far, farBelow } = object.userData,
      shown = object.visible;
    if (typeof least === "number") object.visible = pixelsPerMetre >= least;
    if (typeof most === "number") object.visible = pixelsPerMetre < most;
    changed ||= object.visible !== shown;
    if (object instanceof Mesh && near && far) {
      const shape = pixelsPerMetre < farBelow ? far : near;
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
    if (object instanceof Mesh && object.userData.far)
      out.push(object.userData.near, object.userData.far);
  });
  return out;
}
