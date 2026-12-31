import {
  BoxGeometry,
  ExtrudeGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { facadeEdges } from "../scene/facade-geometry";
import type { SpatialBuilding, SpatialWorld } from "../spatial/types";
import { type CutBody, cutBody } from "./cutaway";
import { FacadeBuilder, seedOf } from "./facade";
import { coreStyle, eraOf } from "./facade-style";
import { kitMaterials, type VillageKit } from "./kit";
import { footprintShape } from "./land";
import type { IslandPalette } from "./palettes";
import { buildingBase, buildingCenter, HEIGHT_SCALE } from "./site";

// A plain block with a grid of windows, for the pages that draw without the village kit.
export function islandBuilding(
  building: SpatialBuilding,
  world: SpatialWorld,
  palette: IslandPalette,
): Group {
  const group = new Group();
  group.name = building.id;
  group.userData.buildingId = building.id;
  group.position.y = buildingBase(world, building);
  const height = building.height * HEIGHT_SCALE;
  const shape = footprintShape(building.ring);
  const geometry = new ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.35,
    bevelSegments: 1,
    steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  const material = new MeshStandardMaterial({ color: palette.wall, roughness: 0.85 });
  const mass = new Mesh(geometry, material);
  mass.name = "island-building-mass";
  mass.castShadow = true;
  mass.receiveShadow = true;
  group.add(mass);
  const roofGeometry = new ExtrudeGeometry(shape, { depth: 1.3, bevelEnabled: false, steps: 1 });
  roofGeometry.rotateX(-Math.PI / 2);
  const roof = new Mesh(
    roofGeometry,
    new MeshStandardMaterial({ color: palette.roof, roughness: 0.8 }),
  );
  roof.position.y = height;
  roof.castShadow = true;
  group.add(roof);
  const transforms: Object3D[] = [],
    accents: Object3D[] = [];
  for (const edge of facadeEdges(building.ring)) {
    if (edge.length < 4.5) continue;
    const cols = Math.max(1, Math.floor(edge.length / 4.3)),
      rows = Math.max(2, Math.floor(height / 4.4));
    for (let col = 0; col < cols; col++)
      for (let row = 0; row < rows; row++) {
        const t = (col + 0.5) / cols,
          o = new Object3D();
        o.position.set(
          edge.start[0] + (edge.end[0] - edge.start[0]) * t + edge.normal[0] * 0.45,
          3 + (row * (height - 5)) / rows,
          edge.start[1] + (edge.end[1] - edge.start[1]) * t + edge.normal[1] * 0.45,
        );
        o.rotation.y = edge.angle;
        o.updateMatrix();
        transforms.push(o);
      }
    if (edge.length > 12) {
      const o = new Object3D();
      o.position.set(
        edge.start[0] + (edge.end[0] - edge.start[0]) * 0.13 + edge.normal[0] * 0.45,
        height / 2,
        edge.start[1] + (edge.end[1] - edge.start[1]) * 0.13 + edge.normal[1] * 0.45,
      );
      o.rotation.y = edge.angle;
      o.updateMatrix();
      accents.push(o);
    }
  }
  const windowMaterial = new MeshStandardMaterial({
    color: palette.glass,
    roughness: 0.55,
    emissive: palette.night ? palette.glass : "#000000",
    emissiveIntensity: palette.night ? 0.55 : 0,
  });
  const windows = new InstancedMesh(
    new BoxGeometry(1.7, 2.15, 0.28),
    windowMaterial,
    transforms.length,
  );
  transforms.forEach((t, i) => {
    windows.setMatrixAt(i, t.matrix);
  });
  group.add(windows);
  const stripes = new InstancedMesh(
    new BoxGeometry(1.2, height - 2, 0.35),
    new MeshStandardMaterial({ color: palette.accent, roughness: 0.9 }),
    accents.length,
  );
  accents.forEach((t, i) => {
    stripes.setMatrixAt(i, t.matrix);
  });
  group.add(stripes);
  return group;
}

// Where the entrance stands: the middle of the longest wall, if that wall is long enough.
function doorOf(building: SpatialBuilding, base: number): Matrix4 | null {
  const longest = [...facadeEdges(building.ring)].sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < 9) return null;
  const door = new Object3D();
  door.position.set(
    longest.center[0] + longest.normal[0] * 0.34,
    base,
    longest.center[1] + longest.normal[1] * 0.34,
  );
  door.rotation.y = Math.atan2(longest.normal[0], longest.normal[1]);
  door.updateMatrix();
  return door.matrix;
}
// The village version: walls with real floor counts, modelled piers and floor lines, a roof
// with a parapet, the building's own number and an entrance. Windows and colours are staging.
// Every building of the complex goes into the same handful of meshes: drawn one by one a
// building takes ten draw calls, and a large complex has more than eighty. Each vertex and each
// entrance knows its building, so they are still cut away one at a time while someone is
// followed, and an unseen block per building answers taps and gives the building's place.
export function islandBuildings(
  buildings: readonly SpatialBuilding[],
  world: SpatialWorld,
  palette: IslandPalette,
  kit: VillageKit,
  year: number | null,
): Group {
  const group = new Group(),
    builder = new FacadeBuilder(),
    unseen = new MeshBasicMaterial(),
    doors: { readonly matrix: Matrix4; readonly body: CutBody }[] = [];
  group.name = "island-buildings";
  for (const building of buildings) {
    const base = buildingBase(world, building),
      height = building.height * HEIGHT_SCALE,
      center = buildingCenter(building),
      body = cutBody(building.ring, base);
    builder.add({
      ring: building.ring,
      foot: base - 1.2,
      base,
      top: base + height,
      style: coreStyle(eraOf(year, height), palette),
      seed: seedOf(center[0], center[1]),
      name: building.name,
      body,
      own: true,
    });
    const geometry = new ExtrudeGeometry(footprintShape(building.ring), {
      depth: height,
      bevelEnabled: false,
      steps: 1,
    });
    geometry.rotateX(-Math.PI / 2);
    const block = new Mesh(geometry, unseen);
    block.name = building.id;
    block.userData.buildingId = building.id;
    block.position.y = base;
    block.visible = false;
    group.add(block);
    const matrix = doorOf(building, base);
    if (matrix) doors.push({ matrix, body });
  }
  const facade = builder.finish(palette, "facade");
  // The blocks answer taps, so a tap need not be tried against every wall of the complex.
  facade.traverse((object) => {
    if (object instanceof Mesh) object.raycast = () => undefined;
  });
  group.add(facade);
  const entrances = new Group(),
    materials = kitMaterials(palette);
  entrances.name = "kit-entrance";
  for (const piece of doors.length > 0 ? kit.pieces("entrance") : []) {
    const material = materials.get(piece.slot);
    if (!material) continue;
    const geometry = piece.geometry.clone();
    geometry.setAttribute(
      "cutBody",
      new InstancedBufferAttribute(new Float32Array(doors.flatMap((door) => door.body)), 4),
    );
    const mesh = new InstancedMesh(geometry, material, doors.length);
    doors.forEach((door, i) => {
      mesh.setMatrixAt(i, door.matrix);
    });
    mesh.castShadow = piece.slot !== "glass" && piece.slot !== "lamp";
    mesh.receiveShadow = true;
    mesh.raycast = () => undefined;
    entrances.add(mesh);
  }
  group.add(entrances);
  return group;
}
