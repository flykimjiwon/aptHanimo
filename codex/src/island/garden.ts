import {
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { pointSegmentDistance } from "../scene/segment-clearance";
import type { SpatialWorld, XY } from "../spatial/types";
import { kitMaterials, type VillageKit } from "./kit";
import { TINY } from "./levels";
import type { IslandPalette } from "./palettes";
import { gardenPaths, PathIndex } from "./paths";
import {
  type IslandSite,
  insideRing,
  islandHeight,
  islandPaths,
  ringClearance,
  XI_SITE,
} from "./site";

export function islandGarden(
  world: SpatialWorld,
  palette: IslandPalette,
  site: IslandSite = XI_SITE,
  kit: VillageKit | null = null,
): Group {
  const group = new Group(),
    segments = islandPaths(world, site),
    paths = new PathIndex(segments);
  const core = world.buildings.filter((b) => b.kind === "core");
  // Shops, schools and other buildings inside the complex keep plants out as well.
  const boxes = world.buildings.map(({ ring }) => ({
    ring,
    minX: Math.min(...ring.map((p) => p[0])),
    maxX: Math.max(...ring.map((p) => p[0])),
    minZ: Math.min(...ring.map((p) => p[1])),
    maxZ: Math.max(...ring.map((p) => p[1])),
  }));
  const built = (p: XY, clearance: number): boolean =>
    boxes.some(
      (b) =>
        p[0] > b.minX - clearance &&
        p[0] < b.maxX + clearance &&
        p[1] > b.minZ - clearance &&
        p[1] < b.maxZ + clearance &&
        (insideRing(p, b.ring) || ringClearance(p, b.ring) < clearance),
    );
  group.add(gardenPaths(world, palette, segments));
  const trees: { readonly p: XY; readonly scale: number }[] = [];
  const random = (x: number, z: number): number => {
    const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let x = site.bounds.minX; x < site.bounds.maxX; x += 8)
    for (let z = site.bounds.minZ; z < site.bounds.maxZ; z += 8) {
      const p: XY = [x + (random(x, z) - 0.5) * 5, z + (random(z, x) - 0.5) * 5];
      if (!insideRing(p, site.ring) || ringClearance(p, site.ring) < 4.5 || random(x + 1, z) < 0.32)
        continue;
      if (Math.hypot(p[0] - site.spawn[0], p[1] - site.spawn[1]) < 12) continue;
      if (built(p, 4.5)) continue;
      if (paths.around(p).some((s) => pointSegmentDistance(p, s.from, s.to) < s.width / 2 + 2.5))
        continue;
      trees.push({ p, scale: 0.65 + random(x, z) * 0.5 });
    }
  group.userData.treeCount = trees.length;
  group.userData.pathSegments = segments.length;
  if (kit) {
    dressGarden(group, world, palette, site, kit, trees, segments, paths, core, built, random);
    return group;
  }
  const trunk = new InstancedMesh(
    new CylinderGeometry(0.42, 0.65, 4, 7),
    new MeshStandardMaterial({ color: palette.soil, roughness: 1 }),
    trees.length,
  );
  const foliage = new InstancedMesh(
    new IcosahedronGeometry(1, 1),
    new MeshStandardMaterial({ color: palette.tree, roughness: 1, flatShading: true }),
    trees.length,
  );
  const crowns = new InstancedMesh(
    new IcosahedronGeometry(1, 1),
    new MeshStandardMaterial({ color: palette.leaf, roughness: 1, flatShading: true }),
    trees.length,
  );
  trees.forEach(({ p, scale }, i) => {
    const h = islandHeight(world, p),
      o = new Object3D();
    o.position.set(p[0], h + 2 * scale, p[1]);
    o.scale.setScalar(scale);
    o.updateMatrix();
    trunk.setMatrixAt(i, o.matrix);
    o.position.y = h + 5 * scale;
    o.scale.set(3 * scale, 3.8 * scale, 2.8 * scale);
    o.updateMatrix();
    foliage.setMatrixAt(i, o.matrix);
    o.position.set(p[0] - 1.3 * scale, h + 6.4 * scale, p[1] + 0.5);
    o.scale.set(2.1 * scale, 2.5 * scale, 2.1 * scale);
    o.updateMatrix();
    crowns.setMatrixAt(i, o.matrix);
  });
  for (const mesh of [trunk, foliage, crowns]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

type Spot = { readonly p: XY; readonly scale: number };
// Blender-made planting and street furniture. Positions are staging: no survey of real trees or benches.
function dressGarden(
  group: Group,
  world: SpatialWorld,
  palette: IslandPalette,
  site: IslandSite,
  kit: VillageKit,
  trees: readonly Spot[],
  segments: ReturnType<typeof islandPaths>,
  paths: PathIndex,
  core: SpatialWorld["buildings"],
  built: (p: XY, clearance: number) => boolean,
  random: (x: number, z: number) => number,
): void {
  const materials = kitMaterials(palette);
  const at = (p: XY, yaw: number, scale = 1, lift = 0): Object3D => {
    const o = new Object3D();
    o.position.set(p[0], islandHeight(world, p) + lift, p[1]);
    o.rotation.y = yaw;
    o.scale.setScalar(scale);
    o.updateMatrix();
    return o;
  };
  const gap = (p: XY): number =>
    Math.min(Number.POSITIVE_INFINITY, ...core.map((b) => ringClearance(p, b.ring)));
  // Exact near a path; anything further than the lookup reaches counts as twelve metres.
  const road = (p: XY): number =>
    Math.min(
      12,
      ...paths.around(p).map((s) => pointSegmentDistance(p, s.from, s.to) - s.width / 2),
    );
  const free = (p: XY, edge: number, wall: number): boolean =>
    insideRing(p, site.ring) &&
    ringClearance(p, site.ring) > edge &&
    !built(p, wall) &&
    gap(p) > wall;
  // Two open lawns for the playground and the pavilion, farthest from walls first.
  const lawns: { readonly p: XY; readonly room: number }[] = [];
  for (let x = site.bounds.minX; x < site.bounds.maxX; x += 5)
    for (let z = site.bounds.minZ; z < site.bounds.maxZ; z += 5) {
      const p: XY = [x, z];
      if (!free(p, 8, 8) || road(p) < 5.5) continue;
      if (Math.hypot(p[0] - site.spawn[0], p[1] - site.spawn[1]) < 14) continue;
      lawns.push({ p, room: Math.min(gap(p), ringClearance(p, site.ring), road(p) * 2) });
    }
  lawns.sort((a, b) => b.room - a.room);
  const features: { readonly name: string; readonly p: XY; readonly radius: number }[] = [];
  const first = lawns[0];
  if (first) features.push({ name: "playground", p: first.p, radius: 7.5 });
  const second = lawns.find(
    (l) => first && Math.hypot(l.p[0] - first.p[0], l.p[1] - first.p[1]) > 26,
  );
  if (second) features.push({ name: "pavilion", p: second.p, radius: 6 });
  for (const feature of features)
    group.add(
      kit.instances(
        feature.name,
        [at(feature.p, random(feature.p[0], feature.p[1]) * 6.28, 0.8, 0.25).matrix],
        materials,
      ),
    );
  const clear = (p: XY): boolean =>
    features.every((f) => Math.hypot(p[0] - f.p[0], p[1] - f.p[1]) > f.radius);
  const species = ["tree_zelkova", "tree_zelkova", "tree_pine", "tree_cherry"] as const;
  const groves = new Map<string, Object3D[]>();
  for (const { p, scale } of trees) {
    if (!clear(p)) continue;
    const name = species[Math.floor(random(p[1], p[0] + 3) * species.length)] ?? "tree_zelkova";
    const list = groves.get(name) ?? [];
    list.push(at(p, random(p[0], p[1] + 9) * 6.28, scale * 1.2));
    groves.set(name, list);
  }
  for (const [name, list] of groves)
    group.add(
      kit.instances(
        name,
        list.map((o) => o.matrix),
        materials,
      ),
    );
  // Shrubs hug the building feet where trees were kept away.
  const shrubs: Object3D[] = [];
  for (let x = site.bounds.minX; x < site.bounds.maxX; x += 4.5)
    for (let z = site.bounds.minZ; z < site.bounds.maxZ; z += 4.5) {
      const p: XY = [x + (random(x, z + 2) - 0.5) * 3, z + (random(z, x + 2) - 0.5) * 3];
      const wall = gap(p);
      if (!free(p, 2.5, 1.6) || wall > 4.2 || road(p) < 1.6 || !clear(p)) continue;
      if (random(x + 5, z) < 0.35) continue;
      shrubs.push(at(p, random(x, z) * 6.28, 0.8 + random(z, x) * 0.6));
    }
  group.add(
    kit.instances(
      "shrub",
      shrubs.map((o) => o.matrix),
      materials,
    ),
  );
  // Lamps and benches step along the mapped paths, just off the paving.
  const lamps: Object3D[] = [],
    benches: Object3D[] = [];
  let walked = 0,
    side = 1,
    lastLamp = -99,
    lastBench = -99;
  const placedLamps: XY[] = [];
  for (const s of segments) {
    const dx = s.to[0] - s.from[0],
      dz = s.to[1] - s.from[1],
      length = Math.hypot(dx, dz);
    walked += length;
    if (length < 0.5) continue;
    const nx = -dz / length,
      nz = dx / length;
    if (walked - lastLamp > 24) {
      const offset = s.width / 2 + 1.1,
        p: XY = [s.from[0] + nx * offset * side, s.from[1] + nz * offset * side];
      if (
        free(p, 1.5, 1.5) &&
        clear(p) &&
        road(p) > 0.5 &&
        placedLamps.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 15)
      ) {
        lamps.push(at(p, Math.atan2(nz * side, -nx * side), 1));
        placedLamps.push(p);
        lastLamp = walked;
        side = -side;
      }
    }
    if (walked - lastBench > 40) {
      const offset = s.width / 2 + 1.3,
        p: XY = [s.from[0] - nx * offset * side, s.from[1] - nz * offset * side];
      if (free(p, 1.5, 2) && clear(p) && road(p) > 0.6) {
        benches.push(at(p, Math.atan2(-nx * side, -nz * side), 1.15));
        lastBench = walked;
      }
    }
  }
  group.add(
    kit.instances(
      "lamp",
      lamps.map((o) => o.matrix),
      materials,
    ),
    // A bench is two pixels long once a large complex is seen whole.
    kit.instances(
      "bench",
      benches.map((o) => o.matrix),
      materials,
      [],
      TINY,
    ),
  );
  group.userData.props = {
    lamps: lamps.length,
    benches: benches.length,
    shrubs: shrubs.length,
    features: features.map((f) => f.name),
  };
}
