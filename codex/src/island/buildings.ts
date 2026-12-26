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
import { type KitMaterials, kitMaterials, type VillageKit } from "./kit";
import { footprintShape } from "./land";
import type { IslandPalette } from "./palettes";
import { buildingBase, buildingCenter, HEIGHT_SCALE, insideRing, ringClearance } from "./site";

export function islandBuilding(
  building: SpatialBuilding,
  world: SpatialWorld,
  palette: IslandPalette,
  kit: VillageKit | null = null,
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
  if (kit) {
    detailBuilding(group, building, height, kit, kitMaterials(palette));
    return group;
  }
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

function hash(a: number, b: number): number {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return v - Math.floor(v);
}
// Dresses the measured footprint with Blender-made bays. Window layout is staging, not survey data.
function detailBuilding(
  group: Group,
  building: SpatialBuilding,
  height: number,
  kit: VillageKit,
  materials: KitMaterials,
): void {
  const edges = facadeEdges(building.ring),
    longest = [...edges].sort((a, b) => b.length - a.length)[0];
  const windows: Object3D[] = [],
    balconies: Object3D[] = [],
    units: Object3D[] = [],
    accents: Object3D[] = [];
  const rows = Math.max(2, Math.floor(height / 4.4)),
    pitch = (height - 5) / rows;
  const place = (edge: (typeof edges)[number], t: number, y: number, out = 0.34): Object3D => {
    const o = new Object3D();
    o.position.set(
      edge.start[0] + (edge.end[0] - edge.start[0]) * t + edge.normal[0] * out,
      y,
      edge.start[1] + (edge.end[1] - edge.start[1]) * t + edge.normal[1] * out,
    );
    o.rotation.y = Math.atan2(edge.normal[0], edge.normal[1]);
    o.updateMatrix();
    return o;
  };
  for (const edge of edges) {
    if (edge.length < 4.5) continue;
    const wide = edge.length >= 13,
      cols = Math.max(1, Math.floor(edge.length / (wide ? 4.6 : 4.3)));
    for (let col = 0; col < cols; col++) {
      const t = (col + 0.5) / cols,
        door = edge === longest && Math.abs(t - 0.5) * edge.length < 4.6;
      for (let row = 0; row < rows; row++) {
        if (door && row === 0) continue;
        const y = 3 + row * pitch;
        (wide ? balconies : windows).push(place(edge, t, y));
        if (!wide && hash(edge.index * 7 + col, row * 3 + building.height) < 0.22)
          units.push(place(edge, t + 0.9 / edge.length, y - 1.95));
      }
    }
    if (edge.length > 12) accents.push(place(edge, 0.5 / cols / 4, height / 2, 0.45));
  }
  group.add(
    kit.instances(
      "bay_window",
      windows.map((o) => o.matrix),
      materials,
    ),
    kit.instances(
      "bay_balcony",
      balconies.map((o) => o.matrix),
      materials,
    ),
    kit.instances(
      "ac_unit",
      units.map((o) => o.matrix),
      materials,
    ),
  );
  if (longest && longest.length >= 9)
    group.add(kit.instances("entrance", [place(longest, 0.5, 0).matrix], materials));
  const stripes = new InstancedMesh(
    new BoxGeometry(0.9, height - 2, 0.3),
    materials.get("accent") ?? new MeshStandardMaterial({ roughness: 0.9 }),
    accents.length,
  );
  accents.forEach((o, i) => {
    stripes.setMatrixAt(i, o.matrix);
  });
  group.add(stripes);
  // The centroid of an L or bar footprint is often outside or near a wall: take the roomiest roof spot.
  let spot = buildingCenter(building),
    room = insideRing(spot, building.ring) ? ringClearance(spot, building.ring) : 0;
  const xs = building.ring.map((p) => p[0]),
    zs = building.ring.map((p) => p[1]);
  for (let x = Math.min(...xs) + 1; x < Math.max(...xs); x += 1.5)
    for (let z = Math.min(...zs) + 1; z < Math.max(...zs); z += 1.5) {
      if (!insideRing([x, z], building.ring)) continue;
      const clearance = ringClearance([x, z], building.ring);
      if (clearance > room + 0.2) {
        spot = [x, z];
        room = clearance;
      }
    }
  if (longest && room > 1.8) {
    const o = new Object3D();
    o.position.set(spot[0], height + 1.3, spot[1]);
    o.rotation.y = longest.angle;
    o.scale.setScalar(Math.min(1, room / 3.1));
    o.updateMatrix();
    group.add(kit.instances("roof_core", [o.matrix], materials));
  }
}
