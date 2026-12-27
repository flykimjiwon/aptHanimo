import { Vector3 } from "three";

// Direction towards the sun: from the south-west, about 39° up, so south walls catch light and
// shadows are long enough to read. One constant, shared by the lamp and the window shader.
// It is a fixed studio light, not the sun of a particular day.
export const SUN: Vector3 = new Vector3(-170, 215, 205).normalize();
