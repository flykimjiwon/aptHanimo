import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
} from "three";
import type { XY } from "../spatial/types";
import type { StreetGraph } from "./streets";
import type { TransitPlace, WorldTransit } from "./transit";

// Bus stops and subway exits stand at their mapped positions. The sign and canopy shapes are
// staging: the data has no information about what each one looks like.
function sign(
  width: number,
  height: number,
  draw: (c: CanvasRenderingContext2D) => void,
): MeshStandardMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d");
  if (!c) throw new TypeError("Sign canvas unavailable");
  c.textAlign = "center";
  c.textBaseline = "middle";
  draw(c);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return new MeshStandardMaterial({ map, roughness: 0.6 });
}
function fitText(
  c: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  size: number,
): void {
  let px = size;
  do c.font = `700 ${px}px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  while (c.measureText(text).width > width && --px > 14);
  c.fillText(text, x, y);
}
const box = (
  w: number,
  h: number,
  d: number,
  material: MeshStandardMaterial | MeshStandardMaterial[],
  y: number,
): Mesh => {
  const mesh = new Mesh(new BoxGeometry(w, h, d), material);
  mesh.position.y = y;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
function busStop(place: TransitPlace, metal: MeshStandardMaterial): Group {
  const group = new Group(),
    face = sign(256, 320, (c) => {
      c.fillStyle = "#2f6db3";
      c.fillRect(0, 0, 256, 320);
      c.fillStyle = "#ffffff";
      c.fillRect(0, 132, 256, 128);
      fitText(c, "버스", 128, 68, 220, 72);
      c.fillStyle = "#1d2b33";
      fitText(c, place.name, 128, 198, 236, 52);
      c.fillStyle = "#ffffff";
      fitText(c, place.ref, 128, 292, 220, 36);
    });
  const pole = new Mesh(new CylinderGeometry(0.045, 0.045, 2.7, 10), metal);
  pole.position.y = 1.35;
  pole.castShadow = true;
  group.add(pole, box(0.62, 0.78, 0.05, [metal, metal, metal, metal, face, face], 2.3));
  return group;
}
function subwayExit(
  place: TransitPlace,
  metal: MeshStandardMaterial,
  dark: MeshStandardMaterial,
): Group {
  const group = new Group(),
    face = sign(256, 512, (c) => {
      c.fillStyle = "#26333a";
      c.fillRect(0, 0, 256, 512);
      c.fillStyle = "#f2c230";
      c.fillRect(28, 28, 200, 200);
      c.fillStyle = "#1d2529";
      fitText(c, place.ref || "역", 128, 134, 180, 150);
      c.fillStyle = "#ffffff";
      fitText(c, place.name, 128, 320, 228, 72);
    });
  const glass = new MeshStandardMaterial({
    color: "#b9d2d6",
    roughness: 0.2,
    transparent: true,
    opacity: 0.55,
  });
  const roof = box(2.5, 0.1, 5, glass, 2.75);
  roof.rotation.x = -0.07;
  const well = box(1.9, 0.04, 4.2, dark, 0.03);
  group.add(roof, well);
  for (const x of [-1.15, 1.15]) {
    const wall = box(0.05, 1, 4.6, glass, 0.55),
      rail = box(0.09, 0.07, 4.6, metal, 1.08);
    wall.position.x = rail.position.x = x;
    group.add(wall, rail);
    for (const z of [-2.2, 2.2]) {
      const post = box(0.09, 2.7, 0.09, metal, 1.35);
      post.position.x = x;
      post.position.z = z;
      group.add(post);
    }
  }
  const pylon = box(0.75, 1.5, 0.16, [metal, metal, metal, metal, face, face], 2.35);
  pylon.position.x = 1.75;
  pylon.position.z = 2.3;
  const foot = box(0.12, 1.7, 0.12, metal, 0.85);
  foot.position.x = 1.75;
  foot.position.z = 2.3;
  group.add(pylon, foot);
  return group;
}

export function transitPlaces(
  transit: WorldTransit,
  graph: StreetGraph,
  heightAt: (point: XY) => number,
  drawn: (point: XY) => boolean,
): Group {
  const group = new Group(),
    metal = new MeshStandardMaterial({ color: "#7f8b90", roughness: 0.55 }),
    dark = new MeshStandardMaterial({ color: "#20282b", roughness: 1 });
  group.name = "transit";
  const place = (item: TransitPlace, build: () => Group, kerb: boolean): void => {
    if (!drawn(item.position)) return;
    const object = build(),
      [x, z] = item.position,
      near = graph.near(item.position, 60)[0],
      edge = near ? graph.exits(near[0])[0] : undefined,
      a = near ? graph.nodes[near[0]] : undefined,
      b = edge ? graph.nodes[edge.to] : undefined;
    // Signs face along the street, so people walking towards them can read them.
    if (a && b) object.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
    let at: XY = [x, z];
    if (a && b && edge?.path.kind === "road" && kerb) {
      // The drawn road width is an estimate, so a stop is moved sideways onto the drawn kerb.
      const dx = b[0] - a[0],
        dz = b[1] - a[1],
        length = Math.hypot(dx, dz) || 1,
        across = ((x - a[0]) * -dz + (z - a[1]) * dx) / length,
        shift = Math.sign(across || 1) * (edge.path.width / 2 + 0.7) - across;
      if (Math.abs(shift) < 14) at = [x + (-dz / length) * shift, z + (dx / length) * shift];
    }
    object.position.set(at[0], heightAt(at), at[1]);
    object.userData.transit = item.id;
    group.add(object);
  };
  for (const item of transit.bus) place(item, () => busStop(item, metal), true);
  for (const item of transit.subway) place(item, () => subwayExit(item, metal, dark), false);
  return group;
}
