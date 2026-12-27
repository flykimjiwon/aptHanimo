import { Vector3 } from "three";

// The studio light: from the south-west, about 39° up, so south walls catch light and shadows
// are long enough to read. It is not the sun of a particular day.
const STUDIO = new Vector3(-170, 215, 205).normalize();

// Direction towards the sun the scene is lit from. One vector, shared by the lamp and the window
// shader: the studio light, unless the sun of a given day and hour is being looked at.
export const SUN: Vector3 = STUDIO.clone();
export function setSun(direction: Vector3 | null): void {
  SUN.copy(direction ?? STUDIO).normalize();
}
