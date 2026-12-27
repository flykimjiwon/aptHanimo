import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
} from "three";
import type { SpatialWorld, XY } from "../spatial/types";
import { cutBody } from "./cutaway";
import { addDetail, type DetailKind } from "./detail";
import { FacadeBuilder, seedOf } from "./facade";
import { neighbourStyle } from "./facade-style";
import { streetCrown } from "./foliage";
import { blocks } from "./kit";
import type { IslandPalette } from "./palettes";
import { HEIGHT_SCALE, type IslandSite, insideRing, islandHeight, ringClearance } from "./site";

// The neighbourhood around the complex: measured neighbour footprints, heights and roads.
// Window grids, lane marks, street trees are staging. Each layer is its own function so
// later passes (shop fronts, crossings, people) can be added without touching the others.
export const TOWN_MARGIN = 150;
const DROP = 0.5;

export type TownRect = { minX: number; maxX: number; minZ: number; maxZ: number };

export function townRect(
  world: SpatialWorld,
  site: IslandSite,
  reach: TownRect | null = null,
): TownRect {
  const near = {
    minX: Math.max(world.bounds.minX, site.bounds.minX - TOWN_MARGIN),
    maxX: Math.min(world.bounds.maxX, site.bounds.maxX + TOWN_MARGIN),
    minZ: Math.max(world.bounds.minZ, site.bounds.minZ - TOWN_MARGIN),
    maxZ: Math.min(world.bounds.maxZ, site.bounds.maxZ + TOWN_MARGIN),
  };
  // A walk to the station unfolds more of the measured town, never past the map data.
  return reach
    ? {
        minX: Math.max(world.bounds.minX, Math.min(near.minX, reach.minX)),
        maxX: Math.min(world.bounds.maxX, Math.max(near.maxX, reach.maxX)),
        minZ: Math.max(world.bounds.minZ, Math.min(near.minZ, reach.minZ)),
        maxZ: Math.min(world.bounds.maxZ, Math.max(near.maxZ, reach.maxZ)),
      }
    : near;
}
const within = (p: XY, r: TownRect, pad = 0): boolean =>
  p[0] >= r.minX + pad && p[0] <= r.maxX - pad && p[1] >= r.minZ + pad && p[1] <= r.maxZ - pad;

function mix(a: string, b: string, t: number): Color {
  return new Color(a).lerp(new Color(b), t);
}
function detailed(material: MeshStandardMaterial, kind: DetailKind): MeshStandardMaterial {
  addDetail(material, kind);
  return material;
}
function mesh(positions: number[], material: MeshStandardMaterial): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const out = new Mesh(geometry, material);
  out.receiveShadow = true;
  return out;
}

function ground(world: SpatialWorld, palette: IslandPalette, rect: TownRect): Mesh {
  // Fine enough to follow the elevation grid, so slopes never rise through the roads.
  const positions: number[] = [],
    step = 8;
  const nx = Math.ceil((rect.maxX - rect.minX) / step),
    nz = Math.ceil((rect.maxZ - rect.minZ) / step);
  const at = (i: number, j: number): [number, number, number] => {
    const x = rect.minX + ((rect.maxX - rect.minX) * i) / nx,
      z = rect.minZ + ((rect.maxZ - rect.minZ) * j) / nz;
    return [x, islandHeight(world, [x, z]) - DROP, z];
  };
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const a = at(i, j),
        b = at(i + 1, j),
        c = at(i + 1, j + 1),
        d = at(i, j + 1);
      positions.push(...a, ...d, ...b, ...b, ...d, ...c);
    }
  // Diorama base: a soil skirt so the plate reads as a cut model, not an endless plane.
  const skirt = (p: [number, number, number], q: [number, number, number]) => {
    positions.push(
      ...p,
      ...q,
      q[0],
      q[1] - 26,
      q[2],
      ...p,
      q[0],
      q[1] - 26,
      q[2],
      p[0],
      p[1] - 26,
      p[2],
    );
  };
  for (let i = 0; i < nx; i++) {
    skirt(at(i + 1, 0), at(i, 0));
    skirt(at(i, nz), at(i + 1, nz));
  }
  for (let j = 0; j < nz; j++) {
    skirt(at(0, j), at(0, j + 1));
    skirt(at(nx, j + 1), at(nx, j));
  }
  const out = mesh(
    positions,
    detailed(
      new MeshStandardMaterial({
        color: mix(palette.grass, palette.edge, 0.5).multiplyScalar(0.86),
        roughness: 1,
      }),
      "grass",
    ),
  );
  out.name = "town-ground";
  return out;
}

type Segment = { a: XY; b: XY; width: number; major: boolean };
function roadSegments(world: SpatialWorld, site: IslandSite, rect: TownRect): Segment[] {
  const out: Segment[] = [];
  for (const path of world.paths) {
    if (path.kind !== "road") continue;
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1],
        b = path.points[i];
      if (!a || !b) continue;
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
      for (let j = 0; j < steps; j++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * j) / steps, a[1] + ((b[1] - a[1]) * j) / steps],
          q: XY = [
            a[0] + ((b[0] - a[0]) * (j + 1)) / steps,
            a[1] + ((b[1] - a[1]) * (j + 1)) / steps,
          ];
        if (!within(p, rect, 2) || !within(q, rect, 2)) continue;
        if (insideRing(p, site.ring) && insideRing(q, site.ring)) continue;
        out.push({ a: p, b: q, width: path.width, major: path.width >= 10 });
      }
    }
  }
  return out;
}

function roads(world: SpatialWorld, palette: IslandPalette, segments: readonly Segment[]): Group {
  const group = new Group();
  group.name = "town-roads";
  const walk: number[] = [],
    asphalt: number[] = [],
    marks: number[] = [];
  const quad = (out: number[], s: Segment, half: number, lift: number, from = 0, to = 1) => {
    const dx = s.b[0] - s.a[0],
      dz = s.b[1] - s.a[1],
      l = Math.hypot(dx, dz) || 1,
      nx = (-dz / l) * half,
      nz = (dx / l) * half,
      // Slight overlap hides seams between consecutive pieces.
      e = from === 0 && to === 1 ? 0.6 / l : 0;
    const p: XY = [s.a[0] + dx * (from - e), s.a[1] + dz * (from - e)],
      q: XY = [s.a[0] + dx * (to + e), s.a[1] + dz * (to + e)];
    const y1 = islandHeight(world, p) - DROP + lift,
      y2 = islandHeight(world, q) - DROP + lift;
    out.push(
      p[0] + nx,
      y1,
      p[1] + nz,
      p[0] - nx,
      y1,
      p[1] - nz,
      q[0] + nx,
      y2,
      q[1] + nz,
      q[0] + nx,
      y2,
      q[1] + nz,
      p[0] - nx,
      y1,
      p[1] - nz,
      q[0] - nx,
      y2,
      q[1] - nz,
    );
  };
  segments.forEach((s, i) => {
    quad(walk, s, s.width / 2 + 2.9, 0.22);
    quad(asphalt, s, s.width / 2, 0.29);
    if (s.major && i % 2 === 0) quad(marks, s, 0.09, 0.32, 0.15, 0.7);
  });
  const dark = mix(palette.rock, "#4c5257", palette.night ? 0.75 : 0.55);
  group.add(
    mesh(
      walk,
      detailed(
        new MeshStandardMaterial({
          color: mix(palette.path, "#ffffff", 0.2),
          roughness: 1,
          side: 2,
        }),
        "paving",
      ),
    ),
    mesh(
      asphalt,
      detailed(new MeshStandardMaterial({ color: dark, roughness: 0.95, side: 2 }), "asphalt"),
    ),
    mesh(marks, new MeshStandardMaterial({ color: "#f4efe2", roughness: 1, side: 2 })),
  );
  return group;
}

function neighbours(world: SpatialWorld, palette: IslandPalette, rect: TownRect): Group {
  const builder = new FacadeBuilder();
  let count = 0;
  for (const b of world.buildings) {
    if (b.kind === "core" || b.ring.length < 3) continue;
    const cx = b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length,
      cz = b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length;
    if (!within([cx, cz], rect, 6) || !b.ring.every((p) => within(p, rect, 1))) continue;
    count++;
    const ground = b.ring.map((p) => islandHeight(world, p) - DROP),
      base = Math.max(...ground),
      seed = seedOf(cx, cz);
    builder.add({
      ring: b.ring,
      foot: Math.min(...ground) - 0.4,
      base,
      top: base + b.height * HEIGHT_SCALE,
      style: neighbourStyle(b, palette, seed),
      seed,
      name: "",
      // Every vertex knows its building, so one mesh can still be cut building by building.
      body: cutBody(b.ring, base),
    });
  }
  const group = builder.finish(palette, "town-buildings");
  group.userData.count = count;
  return group;
}

function streetTrees(
  world: SpatialWorld,
  palette: IslandPalette,
  site: IslandSite,
  segments: readonly Segment[],
): Group {
  const group = new Group();
  group.name = "town-trees";
  const spots: XY[] = [],
    blocked = world.buildings.map((b) => ({
      ring: b.ring,
      x: b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length,
      z: b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length,
    }));
  segments.forEach((s, i) => {
    if (i % 2) return;
    const dx = s.b[0] - s.a[0],
      dz = s.b[1] - s.a[1],
      l = Math.hypot(dx, dz) || 1,
      // In a strip at the kerb; people walk on the outer side of it.
      off = s.width / 2 + 0.6;
    for (const side of [1, -1]) {
      const p: XY = [s.a[0] + (-dz / l) * off * side, s.a[1] + (dx / l) * off * side];
      if (insideRing(p, site.ring)) continue;
      if (
        segments.some((o) => o !== s && Math.hypot(o.a[0] - p[0], o.a[1] - p[1]) < o.width / 2 + 1)
      )
        continue;
      if (
        blocked.some(
          (b) =>
            Math.hypot(b.x - p[0], b.z - p[1]) < 60 &&
            (insideRing(p, b.ring) || ringClearance(p, b.ring) < 1.6),
        )
      )
        continue;
      spots.push(p);
    }
  });
  const trunks: Matrix4[] = [],
    crowns: Matrix4[] = [],
    o = new Object3D();
  for (const p of spots) {
    const y = islandHeight(world, p) - DROP,
      k = 0.85 + (Math.abs(Math.sin(p[0] * 12.9 + p[1] * 78.2)) % 1) * 0.4;
    o.position.set(p[0], y + 2.7, p[1]);
    o.rotation.y = p[0] * 7 + p[1] * 13;
    o.scale.set(1, 1, 1);
    o.updateMatrix();
    trunks.push(o.matrix.clone());
    o.position.y = y + 5.1 * k + 0.4;
    o.scale.set(1.75 * k, 2.1 * k, 1.75 * k);
    o.updateMatrix();
    crowns.push(o.matrix.clone());
  }
  const plant = (
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
    matrices: readonly Matrix4[],
  ): void => {
    for (const block of blocks(matrices)) {
      const mesh = new InstancedMesh(geometry, material, block.length);
      block.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
      });
      mesh.castShadow = true;
      group.add(mesh);
    }
  };
  // Too thin to hide anyone, so the see-through effect leaves trunks whole.
  const bark = new MeshStandardMaterial({ color: mix(palette.soil, "#5b4636", 0.4), roughness: 1 });
  bark.userData.whole = true;
  plant(new CylinderGeometry(0.1, 0.17, 5.4, 8), bark, trunks);
  plant(
    streetCrown(),
    detailed(
      new MeshStandardMaterial({ color: mix(palette.tree, palette.leaf, 0.4), roughness: 1 }),
      "leaves",
    ),
    crowns,
  );
  group.userData.count = spots.length;
  return group;
}

export function islandTown(
  world: SpatialWorld,
  palette: IslandPalette,
  site: IslandSite,
  reach: TownRect | null = null,
): Group {
  const group = new Group();
  group.name = "town";
  const rect = townRect(world, site, reach),
    segments = roadSegments(world, site, rect),
    houses = neighbours(world, palette, rect),
    trees = streetTrees(world, palette, site, segments);
  group.add(ground(world, palette, rect), roads(world, palette, segments), houses, trees);
  group.userData.neighbours = houses.userData.count;
  group.userData.roadSegments = segments.length;
  group.userData.streetTrees = trees.userData.count;
  return group;
}
