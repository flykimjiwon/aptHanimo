import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
} from "three";
import type { Outlook } from "../sun/outlook";

// The directions looked along from a floor, laid over the scene at eye level: one wedge between
// each two of them, as long as the view runs. Where a building stands in the way the wedge stops
// at it and is warm; where the view is open it is green; where it runs off the map it is grey.
const SHADE = { building: "#e0803c", ground: "#9a7a52", open: "#3f9b6b", edge: "#8f989c" } as const;

export function outlookFan(seen: Outlook, y: number): Group {
  const group = new Group(),
    positions: number[] = [],
    colors: number[] = [],
    { at, out } = seen.face,
    ends = seen.rays.map((ray) => {
      const angle = (ray.turn * Math.PI) / 180,
        dx = out[0] * Math.cos(angle) - out[1] * Math.sin(angle),
        dz = out[0] * Math.sin(angle) + out[1] * Math.cos(angle);
      return {
        x: at[0] + dx * ray.metres,
        z: at[1] + dz * ray.metres,
        color: new Color(SHADE[ray.ends]),
      };
    });
  group.name = "outlook-fan";
  for (let i = 1; i < ends.length; i++) {
    const a = ends[i - 1],
      b = ends[i];
    if (!a || !b) continue;
    positions.push(at[0], y, at[1], a.x, y, a.z, b.x, y, b.z);
    // Each wedge takes the colour of the direction that ends first: that is what is in the way.
    const first = (seen.rays[i - 1]?.metres ?? 0) <= (seen.rays[i]?.metres ?? 0) ? a : b;
    for (let k = 0; k < 3; k++) colors.push(first.color.r, first.color.g, first.color.b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const fan = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    }),
  );
  fan.name = "outlook-wedges";
  // The eye: where the look starts.
  const eye = new Mesh(
    new SphereGeometry(1.1, 16, 12),
    new MeshBasicMaterial({ color: "#20463a", toneMapped: false }),
  );
  eye.name = "outlook-eye";
  eye.position.set(at[0], y, at[1]);
  group.add(fan, eye);
  return group;
}
