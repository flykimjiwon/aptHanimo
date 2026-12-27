import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { addDetail, type DetailKind } from "../island/detail";
import { plainCrown, streetCrown } from "../island/foliage";
import { scatter } from "../island/kit";
import type { IslandPalette } from "../island/palettes";
import { insideRing, ringClearance } from "../island/site";
import { pointSegmentDistance } from "../scene/segment-clearance";
import type { SpatialWorld, XY } from "../spatial/types";
import type { RoadMap } from "../street/roads";
import type { Land, LandArea, LandKind, Surface } from "./data";
import { drape, type GroundGrid, groundHeight, ribbon, widerGrid } from "./drape";
import { BIG_WATER } from "./nearby";
import { cutRing, ringArea } from "./outline";

// Parks, woods, water, pitches and school grounds on the town's ground, and the footpaths the
// map draws outside the complex. Outlines are mapped; colours, the white line round a pitch and
// every tree are staging. Each kind is its own layer, so another can be added beside them.
export type CoverSetting = {
  readonly world: SpatialWorld;
  readonly palette: IslandPalette;
  readonly site: readonly XY[];
  readonly grid: GroundGrid;
  readonly roads: RoadMap;
  readonly land: Land;
};
type Look = { readonly color: Color; readonly detail: DetailKind; readonly lift: number };
const tone = (a: string, b: string, t: number): Color => new Color(a).lerp(new Color(b), t);

function looks(palette: IslandPalette): Readonly<Record<LandKind, Look>> {
  return {
    school: { color: tone(palette.path, palette.edge, 0.35), detail: "sand", lift: 0.02 },
    grass: { color: tone(palette.grass, palette.edge, 0.2), detail: "grass", lift: 0.03 },
    park: { color: tone(palette.grass, palette.leaf, 0.22), detail: "grass", lift: 0.04 },
    wood: { color: tone(palette.tree, palette.grass, 0.4), detail: "grass", lift: 0.05 },
    water: { color: new Color(palette.water), detail: "water", lift: 0.06 },
    playground: { color: tone(palette.accent, palette.path, 0.62), detail: "sand", lift: 0.07 },
    pitch: { color: tone(palette.path, palette.leaf, 0.3), detail: "sand", lift: 0.08 },
  };
}
// What a pitch is made of. Where the map does not say, it keeps the plain tone above.
function surfaces(palette: IslandPalette): Readonly<Record<Surface, Look>> {
  return {
    turf: { color: tone(palette.tree, palette.leaf, 0.55), detail: "grass", lift: 0.08 },
    sand: { color: tone(palette.path, palette.soil, 0.25), detail: "sand", lift: 0.08 },
    hard: { color: tone(palette.roof, palette.rock, 0.35), detail: "asphalt", lift: 0.08 },
  };
}
function layer(name: string, positions: number[], look: Look, smooth = false): Mesh | null {
  if (positions.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const material = new MeshStandardMaterial({
    color: look.color,
    roughness: smooth ? 0.42 : 1,
  });
  addDetail(material, look.detail);
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}
// The outline moved inwards by `by` metres. Only for the plain shapes pitches have.
function inset(ring: readonly XY[], by: number): XY[] | null {
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
    z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length,
    out: XY[] = [];
  for (const p of ring) {
    const away = Math.hypot(p[0] - x, p[1] - z);
    if (away < by * 3) return null;
    out.push([p[0] + ((x - p[0]) / away) * by, p[1] + ((z - p[1]) / away) * by]);
  }
  return out;
}
const hash = (x: number, z: number): number => {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return value - Math.floor(value);
};
const within = (p: XY, area: LandArea): boolean =>
  insideRing(p, area.ring) && !area.holes.some((hole) => insideRing(p, hole));

type Spot = { readonly at: XY; readonly wood: boolean };
// At most this many trees are planted; a larger wood is thinned evenly.
const MOST_TREES = 2600;
function treeSpots(setting: CoverSetting, lanes: readonly Lane[]): Spot[] {
  const { world, site, grid, roads, land } = setting,
    maxX = grid.minX + grid.stepX * grid.nx,
    maxZ = grid.minZ + grid.stepZ * grid.nz,
    bare = land.areas.filter((area) => ["water", "pitch", "playground"].includes(area.kind)),
    woods = land.areas.filter((area) => area.kind === "wood"),
    houses = world.buildings.map((building) => ({
      ring: building.ring,
      minX: Math.min(...building.ring.map((p) => p[0])) - 2.5,
      maxX: Math.max(...building.ring.map((p) => p[0])) + 2.5,
      minZ: Math.min(...building.ring.map((p) => p[1])) - 2.5,
      maxZ: Math.max(...building.ring.map((p) => p[1])) + 2.5,
    })),
    spots: Spot[] = [];
  for (const area of land.areas) {
    if (area.kind !== "park" && area.kind !== "wood") continue;
    const wood = area.kind === "wood",
      gap = wood ? 7.5 : 15,
      xs = area.ring.map((p) => p[0]),
      zs = area.ring.map((p) => p[1]);
    for (
      let x = Math.max(grid.minX, Math.min(...xs)) + gap / 2;
      x < Math.min(maxX, Math.max(...xs));
      x += gap
    )
      for (
        let z = Math.max(grid.minZ, Math.min(...zs)) + gap / 2;
        z < Math.min(maxZ, Math.max(...zs));
        z += gap
      ) {
        // A park is planted in loose groups, a wood all over.
        if (!wood && hash(Math.floor(x / 45), Math.floor(z / 45)) < 0.3 && hash(x, z) < 0.75)
          continue;
        const at: XY = [x + (hash(x, z) - 0.5) * gap * 0.8, z + (hash(z, x + 7) - 0.5) * gap * 0.8];
        if (at[0] < grid.minX + 2 || at[0] > maxX - 2 || at[1] < grid.minZ + 2 || at[1] > maxZ - 2)
          continue;
        if (!within(at, area)) continue;
        if (insideRing(at, site) || ringClearance(at, site) < 3) continue;
        if (!wood && woods.some((other) => within(at, other))) continue;
        if (bare.some((other) => within(at, other))) continue;
        if (roads.widthAt(at, "", -3.2) > 0) continue;
        if (lanes.some((lane) => lane.near(at, 1.6))) continue;
        if (
          houses.some(
            (house) =>
              at[0] > house.minX &&
              at[0] < house.maxX &&
              at[1] > house.minZ &&
              at[1] < house.maxZ &&
              (insideRing(at, house.ring) || ringClearance(at, house.ring) < 2.2),
          )
        )
          continue;
        spots.push({ at, wood });
      }
  }
  if (spots.length <= MOST_TREES) return spots;
  const keep = MOST_TREES / spots.length;
  return spots.filter(({ at }) => hash(at[1], at[0]) < keep);
}
function trees(setting: CoverSetting, spots: readonly Spot[]): Group {
  const { palette, grid } = setting,
    group = new Group(),
    trunks: Matrix4[] = [],
    crowns: Matrix4[] = [],
    tints: Color[] = [],
    o = new Object3D(),
    light = tone(palette.tree, palette.leaf, 0.55),
    dark = tone(palette.tree, palette.rock, 0.18);
  group.name = "land-trees";
  for (const { at, wood } of spots) {
    const seed = hash(at[0], at[1]),
      size = (wood ? 1.05 : 0.9) + seed * (wood ? 0.6 : 0.75),
      y = groundHeight(grid, at);
    o.position.set(at[0], y + 2.5 * size, at[1]);
    o.rotation.set(0, seed * 40, 0);
    o.scale.set(size, size, size);
    o.updateMatrix();
    trunks.push(o.matrix.clone());
    o.position.y = y + 5 * size + 0.3;
    o.scale.set(1.9 * size, (1.9 + seed * 0.6) * size, 1.9 * size);
    o.updateMatrix();
    crowns.push(o.matrix.clone());
    tints.push(light.clone().lerp(dark, wood ? 0.35 + seed * 0.55 : seed * 0.5));
  }
  if (spots.length === 0) return group;
  // Too thin to hide anyone, so the see-through effect leaves trunks whole.
  const bark = new MeshStandardMaterial({
    color: tone(palette.soil, "#5b4636", 0.4),
    roughness: 1,
  });
  bark.userData.whole = true;
  scatter(group, {
    geometry: new CylinderGeometry(0.1, 0.18, 5.4, 7, 1, true),
    material: bark,
    matrices: trunks,
    far: new CylinderGeometry(0.1, 0.18, 5.4, 3, 1, true),
    receiveShadow: false,
  });
  const leaves = new MeshStandardMaterial({ color: "#ffffff", roughness: 1 });
  addDetail(leaves, "leaves");
  // A wood is thousands of trees behind the complex: one mass each until a crown is a dozen
  // pixels wide, and fewer faces than a street tree has after that.
  scatter(group, {
    geometry: streetCrown(0),
    material: leaves,
    matrices: crowns,
    far: plainCrown(),
    below: SMALL,
    whole: SMALL,
    colors: tints,
    receiveShadow: false,
  });
  return group;
}

// A mapped footpath, cycleway or flight of steps outside the complex.
type Lane = {
  readonly points: readonly XY[];
  readonly width: number;
  near(p: XY, room: number): boolean;
};
function footLanes(setting: CoverSetting): Lane[] {
  const { world, site, grid } = setting,
    maxX = grid.minX + grid.stepX * grid.nx,
    maxZ = grid.minZ + grid.stepZ * grid.nz,
    out: Lane[] = [];
  for (const path of world.paths) {
    if (path.kind === "road") continue;
    let run: XY[] = [];
    const close = (): void => {
      if (run.length > 1) {
        const points = run,
          width = Math.max(1.6, Math.min(path.width, 4)),
          xs = points.map((p) => p[0]),
          zs = points.map((p) => p[1]),
          box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const;
        out.push({
          points,
          width,
          near: (p, room) =>
            p[0] > box[0] - width - room &&
            p[0] < box[1] + width + room &&
            p[1] > box[2] - width - room &&
            p[1] < box[3] + width + room &&
            points.some((b, i) => {
              const a = points[i - 1];
              return a !== undefined && pointSegmentDistance(p, a, b) < width / 2 + room;
            }),
        });
      }
      run = [];
    };
    path.points.forEach((p, i) => {
      const before = path.points[i - 1],
        drawn = p[0] > grid.minX && p[0] < maxX && p[1] > grid.minZ && p[1] < maxZ,
        // The complex lays its own paths on its own ground.
        own = insideRing(p, site) && (!before || insideRing(before, site));
      if (!drawn || own) close();
      else run.push(p);
    });
    close();
  }
  return out;
}

// A river goes on this far past the edge of the drawn town, as a block of water of its own.
// Land out there is not drawn: where the buildings end, so does what is known of it.
// Pixels per metre below which a tree of a park is drawn as one mass.
const SMALL = 2.6;
const APRON = 144,
  DEEP = 26,
  // A stream that leaves the drawn town is cut at its edge like the roads: a tail of water
  // hanging off the plate says nothing. Only a river or lake this broad is carried on.
  BROAD = 150;
// How broad a stretch of water is: twice its area over the length of its banks.
function breadth(ring: readonly XY[]): number {
  let banks = 0;
  ring.forEach((b, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    if (a) banks += Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  return (2 * ringArea(ring)) / Math.max(1, banks);
}
function apron(
  setting: CoverSetting,
  area: LandArea,
  lift: number,
  surface: number[],
  walls: number[],
): boolean {
  const { grid } = setting,
    plate: number[] = [];
  // Only water that the drawn ground itself reaches, and only a broad one.
  if (drape(grid, area.ring, area.holes, lift, plate) < 60 || breadth(area.ring) < BROAD) {
    surface.push(...plate);
    return false;
  }
  const wide = widerGrid(grid, Math.ceil(APRON / Math.min(grid.stepX, grid.stepZ))),
    maxX = grid.minX + grid.stepX * grid.nx,
    maxZ = grid.minZ + grid.stepZ * grid.nz,
    box = {
      minX: wide.minX,
      maxX: wide.minX + wide.stepX * wide.nx,
      minZ: wide.minZ,
      maxZ: wide.minZ + wide.stepZ * wide.nz,
    },
    edge = cutRing(area.ring, box);
  drape(wide, area.ring, area.holes, lift, surface);
  // The cut sides of the block, wherever its edge lies off the drawn ground.
  edge.forEach((b, i) => {
    const a = edge[(i + edge.length - 1) % edge.length];
    if (!a) return;
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8));
    for (let k = 0; k < count; k++) {
      const p: XY = [a[0] + ((b[0] - a[0]) * k) / count, a[1] + ((b[1] - a[1]) * k) / count],
        q: XY = [
          a[0] + ((b[0] - a[0]) * (k + 1)) / count,
          a[1] + ((b[1] - a[1]) * (k + 1)) / count,
        ],
        x = (p[0] + q[0]) / 2,
        z = (p[1] + q[1]) / 2;
      if (x > grid.minX + 0.05 && x < maxX - 0.05 && z > grid.minZ + 0.05 && z < maxZ - 0.05)
        continue;
      const top = groundHeight(wide, p) + lift,
        next = groundHeight(wide, q) + lift;
      walls.push(
        p[0],
        top,
        p[1],
        q[0],
        next,
        q[1],
        q[0],
        next - DEEP,
        q[1],
        p[0],
        top,
        p[1],
        q[0],
        next - DEEP,
        q[1],
        p[0],
        top - DEEP,
        p[1],
      );
    }
  });
  return true;
}

export function landCover(setting: CoverSetting): Group {
  const { palette, grid, land } = setting,
    group = new Group(),
    look = looks(palette),
    made = surfaces(palette),
    lanes = footLanes(setting);
  group.name = "land-cover";
  const positions = new Map<string, number[]>(),
    into = (key: string): number[] => {
      const known = positions.get(key);
      if (known) return known;
      const fresh: number[] = [];
      positions.set(key, fresh);
      return fresh;
    },
    lines: number[] = [],
    sides: number[] = [],
    area: Partial<Record<LandKind, number>> = {};
  let shores = 0;
  for (const item of land.areas) {
    const key = item.kind === "pitch" && item.surface ? `pitch-${item.surface}` : item.kind,
      lift = look[item.kind].lift;
    if (item.kind === "water" && ringArea(item.ring) >= BIG_WATER) {
      if (apron(setting, item, lift, into(key), sides)) shores++;
      continue;
    }
    const laid = drape(grid, item.ring, item.holes, lift, into(key));
    area[item.kind] = (area[item.kind] ?? 0) + laid;
    // A white line just inside the edge is what makes a pitch read as one.
    if (item.kind !== "pitch" || laid < 120 || item.ring.length > 8) continue;
    const outer = inset(item.ring, 0.5),
      inner = inset(item.ring, 0.64);
    if (outer && inner && ringArea(inner) > 60) drape(grid, outer, [inner], lift + 0.02, lines);
  }
  for (const stream of land.streams)
    for (const piece of ribbon(stream.points, stream.width))
      drape(grid, piece, [], look.water.lift, into("water"));
  const paved: number[] = [];
  for (const lane of lanes)
    for (const piece of ribbon(lane.points, lane.width)) drape(grid, piece, [], 0.16, paved);
  for (const [key, list] of positions) {
    const surface = key.startsWith("pitch-") ? made[key.slice(6) as Surface] : undefined,
      mesh = layer(`land-${key}`, list, surface ?? look[key as LandKind], key === "water");
    if (mesh) group.add(mesh);
  }
  const marks = layer("land-lines", lines, {
      color: new Color("#f4efe2"),
      detail: "sand",
      lift: 0,
    }),
    walks = layer("land-paths", paved, {
      color: tone(palette.path, "#ffffff", 0.12),
      detail: "paving",
      lift: 0,
    });
  if (marks) group.add(marks);
  if (walks) group.add(walks);
  if (sides.length > 0) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(sides, 3));
    geometry.computeVertexNormals();
    const block = new Mesh(
      geometry,
      new MeshStandardMaterial({
        color: new Color(palette.water).multiplyScalar(0.62),
        roughness: 1,
        side: 2,
      }),
    );
    block.name = "land-water-sides";
    group.add(block);
  }
  group.userData.shores = shores;
  const spots = treeSpots(setting, lanes),
    planted = trees(setting, spots);
  group.add(planted);
  group.userData.trees = spots.length;
  group.userData.area = area;
  group.userData.paths = lanes.length;
  return group;
}
