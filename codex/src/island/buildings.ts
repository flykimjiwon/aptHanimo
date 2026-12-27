import {
  BoxGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { facadeEdges } from "../scene/facade-geometry";
import type { SpatialBuilding, SpatialWorld } from "../spatial/types";
import { FacadeBuilder, seedOf } from "./facade";
import { coreStyle, eraOf } from "./facade-style";
import { kitMaterials, type VillageKit } from "./kit";
import { footprintShape } from "./land";
import type { IslandPalette } from "./palettes";
import { buildingBase, buildingCenter, HEIGHT_SCALE } from "./site";

export function islandBuilding(
  building: SpatialBuilding,
  world: SpatialWorld,
  palette: IslandPalette,
  kit: VillageKit | null = null,
  year: number | null = null,
): Group {
  const group = new Group();
  group.name = building.id;
  group.userData.buildingId = building.id;
  group.position.y = buildingBase(world, building);
  if (kit) {
    facadeBuilding(group, building, palette, kit, year);
    return group;
  }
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

// The village version: walls with real floor counts, modelled piers and floor lines, a roof
// with a parapet, and the building's own number. Windows and colours are staging.
function facadeBuilding(
  group: Group,
  building: SpatialBuilding,
  palette: IslandPalette,
  kit: VillageKit,
  year: number | null,
): void {
  const height = building.height * HEIGHT_SCALE,
    builder = new FacadeBuilder(),
    center = buildingCenter(building);
  builder.add({
    ring: building.ring,
    foot: -1.2,
    base: 0,
    top: height,
    style: coreStyle(eraOf(year, height), palette),
    seed: seedOf(center[0], center[1]),
    name: building.name,
    body: null,
  });
  group.add(builder.finish(palette, "facade"));
  const longest = [...facadeEdges(building.ring)].sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < 9) return;
  const door = new Object3D();
  door.position.set(
    longest.center[0] + longest.normal[0] * 0.34,
    0,
    longest.center[1] + longest.normal[1] * 0.34,
  );
  door.rotation.y = Math.atan2(longest.normal[0], longest.normal[1]);
  door.updateMatrix();
  group.add(kit.instances("entrance", [door.matrix], kitMaterials(palette)));
}
