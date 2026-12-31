import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  ShapeUtils,
  Vector2,
} from "three";
import { addDetail } from "../island/detail";
import type { VillageKit } from "../island/kit";
import { hideBelow } from "../island/levels";
import type { IslandPalette } from "../island/palettes";
import { insideRing } from "../island/site";
import type { SpatialWorld, XY } from "../spatial/types";
import { beyond, type Crossing, layCrossings, signalPosts } from "./crossings";
import type { Street } from "./data";
import { gloss } from "./gloss";
import { SignalLamps } from "./lamps";
import { Lights } from "./lights";
import { type CarKind, layLot, type ParkedCar, parkAlong, wallsOf } from "./parking";
import { RoadMap, type RoadPiece, seeded } from "./roads";
import { hangSigns, type ShopSign } from "./shops";
import { spanScenery } from "./span-scenery";
import { Spans } from "./spans";

const LIFT = 0.03;

function streetMaterials(palette: IslandPalette): ReadonlyMap<string, MeshStandardMaterial> {
  const plain = (color: string, roughness = 0.8): MeshStandardMaterial =>
    new MeshStandardMaterial({ color, roughness });
  return new Map([
    ["paint", gloss(plain("#ffffff", 0.42), palette, 0.16)],
    ["glass", gloss(plain("#0f171b", 0.2), palette, 0.5)],
    ["dark", plain("#1a1d1f")],
    ["metal", plain("#9aa3a6", 0.5)],
    ["lamp", plain("#eef2f0", 0.3)],
    ["tail", plain("#8f1a18", 0.4)],
    ["plate", plain("#f3f3ee", 0.6)],
    ["yellow", plain("#e3ad2b")],
    ["wood", plain("#8f6a45")],
    ["board", plain("#25332f")],
    ["fruit", plain("#e08a2c")],
    ["leafy", plain("#5c8f3a")],
    ["apple", plain("#b23327")],
  ]);
}

// What does not change with the colours or the drawn area is worked out once per place.
export class Streets {
  readonly roads: RoadMap;
  // Footbridges and underpasses.
  readonly spans: Spans;
  readonly crossings: readonly Crossing[];
  readonly signs: ReadonlyMap<string, readonly ShopSign[]>;
  readonly posts: ReturnType<typeof signalPosts>;
  readonly lights: Lights;
  constructor(
    readonly world: SpatialWorld,
    readonly street: Street,
  ) {
    this.roads = new RoadMap(world);
    this.spans = new Spans(world, street, this.roads);
    this.crossings = layCrossings(street, this.roads);
    this.signs = hangSigns(world, street, this.roads);
    this.posts = signalPosts(this.crossings, street, this.roads);
    this.lights = new Lights(this.crossings, this.posts.road);
  }
}
export type StreetSetting = {
  readonly site: readonly XY[];
  readonly palette: IslandPalette;
  readonly heightAt: (p: XY) => number;
  readonly drawn: (p: XY) => boolean;
  // Bus stops and subway exits: nothing is parked in front of them.
  readonly stops: readonly XY[];
};

class Paint {
  readonly positions: number[] = [];
  constructor(private readonly heightAt: (p: XY) => number) {}
  // A flat bar on the ground around `center`, `long` metres along `dir` and `wide` across it.
  bar(center: XY, dir: XY, long: number, wide: number, lift = LIFT): void {
    const parts = Math.max(1, Math.ceil(long / 3)),
      nx = -dir[1] * (wide / 2),
      nz = dir[0] * (wide / 2),
      at = (t: number, side: number): readonly [number, number, number] => {
        const p: XY = [center[0] + dir[0] * t + nx * side, center[1] + dir[1] * t + nz * side];
        return [p[0], this.heightAt(p) + lift, p[1]];
      };
    for (let i = 0; i < parts; i++) {
      const t0 = -long / 2 + (long * i) / parts,
        t1 = -long / 2 + (long * (i + 1)) / parts,
        a = at(t0, 1),
        b = at(t0, -1),
        c = at(t1, -1),
        d = at(t1, 1);
      this.positions.push(...a, ...d, ...b, ...b, ...d, ...c);
    }
  }
  mesh(color: string, name: string): Mesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.computeVertexNormals();
    const mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({
        color,
        roughness: 0.9,
        side: 2,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
}

// True where another crossing already has its stripes, or paints them on over the next lanes.
const painted = (p: XY, own: Crossing, crossings: readonly Crossing[]): boolean => {
  const first = crossings.indexOf(own);
  return crossings.some(({ center, road, depth, reach }, i) => {
    if (i === first) return false;
    const x = p[0] - center[0],
      z = p[1] - center[1],
      off = x * road.right[0] + z * road.right[1],
      [right, left] = (i < first && reach) || [road.width / 2, road.width / 2];
    return (
      off < right + 0.2 &&
      off > -left - 0.2 &&
      Math.abs(x * road.along[0] + z * road.along[1]) < depth / 2 + own.depth / 2
    );
  });
};

// Lane lines follow the drawn width and whether the map says the road is one-way.
function lanes(
  piece: RoadPiece,
  streets: Streets,
  oneway: ReadonlySet<string>,
  white: Paint,
  yellow: Paint,
  setting: StreetSetting,
): void {
  if (piece.width < 8) return;
  const { along, right, width } = piece,
    parts = Math.max(1, Math.round(piece.length / 6)),
    span = piece.length / parts,
    single = oneway.has(piece.way),
    count = Math.max(single ? 1 : 2, Math.floor(width / 3.1));
  for (let i = 0; i < parts; i++) {
    const s = (i + 0.5) * span,
      p: XY = [piece.a[0] + along[0] * s, piece.a[1] + along[1] * s];
    if (!setting.drawn(p) || insideRing(p, setting.site)) continue;
    if (streets.roads.junction(p, piece, 1.5)) continue;
    if (
      streets.crossings.some(
        (c) => c.road.way === piece.way && Math.hypot(c.center[0] - p[0], c.center[1] - p[1]) < 7,
      )
    )
      continue;
    const line = (paint: Paint, off: number, long: number, wide: number): void => {
      const at: XY = [p[0] + right[0] * off, p[1] + right[1] * off];
      if (!streets.roads.covered(at, piece)) paint.bar(at, along, long, wide);
    };
    // Without map data it is unknown which roads are one-way, so no centre line is claimed.
    if (!single && streets.street.osmBase) {
      if (width >= 10) for (const off of [-0.13, 0.13]) line(yellow, off, span + 0.1, 0.12);
      else line(yellow, 0, span + 0.1, 0.13);
    }
    for (let k = 1; k < count; k++) {
      const off = -width / 2 + (width * k) / count;
      if (!single && Math.abs(off) < 1) continue;
      line(white, off, span * 0.5, 0.13);
    }
    if (width >= 10)
      for (const side of [-1, 1]) line(white, side * (width / 2 - 0.3), span + 0.1, 0.12);
  }
}

function lot(ring: readonly XY[], heightAt: (p: XY) => number, out: number[]): void {
  const split = (a: XY, b: XY, c: XY, depth: number): void => {
    const long = Math.max(
      Math.hypot(a[0] - b[0], a[1] - b[1]),
      Math.hypot(b[0] - c[0], b[1] - c[1]),
      Math.hypot(c[0] - a[0], c[1] - a[1]),
    );
    if (long > 5 && depth < 6) {
      const ab: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        bc: XY = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2],
        ca: XY = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
      split(a, ab, ca, depth + 1);
      split(ab, b, bc, depth + 1);
      split(ca, bc, c, depth + 1);
      split(ab, bc, ca, depth + 1);
      return;
    }
    for (const p of [a, b, c]) out.push(p[0], heightAt(p) + 0.07, p[1]);
  };
  const points = ring.map((p) => new Vector2(p[0], p[1]));
  for (const [i, j, k] of ShapeUtils.triangulateShape(points, [])) {
    const a = ring[i ?? -1],
      b = ring[j ?? -1],
      c = ring[k ?? -1];
    if (!a || !b || !c) continue;
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) >= 0;
    if (up) split(a, b, c, 0);
    else split(a, c, b, 0);
  }
}

export function streetscape(
  streets: Streets,
  kit: VillageKit | null,
  setting: StreetSetting,
): Group {
  const group = new Group(),
    { world, street, roads, crossings } = streets,
    { palette, heightAt, drawn, site } = setting,
    white = new Paint(heightAt),
    yellow = new Paint(heightAt),
    blocks = new Paint(heightAt),
    oneway = new Set(street.oneway),
    near = world.buildings.filter((b) => b.ring.some(drawn)),
    walls = wallsOf(near);
  group.name = "streetscape";
  for (const piece of roads.pieces) lanes(piece, streets, oneway, white, yellow, setting);
  const shown = crossings.filter((c) => drawn(c.center));
  for (const crossing of shown) {
    const { center, road, depth, reach } = crossing,
      { along, right, width } = road,
      bars = Math.max(3, Math.floor((width - 0.5) / 0.95)),
      gap = (width - 0.4) / bars,
      across = (off: number): XY => [center[0] + right[0] * off, center[1] + right[1] * off];
    for (let i = 0; i < bars; i++)
      white.bar(across(-width / 2 + 0.2 + gap * (i + 0.5)), along, depth, gap * 0.52);
    for (const side of [1, -1]) {
      // On over the next carriageway, where that has no crossing of its own on the map.
      const end = reach?.[side > 0 ? 0 : 1] ?? width / 2;
      for (let off = width / 2 + 0.2 + gap / 2; off < end - 0.3; off += gap) {
        const p = across(off * side);
        if (roads.paved(p) && !painted(p, crossing, shown)) white.bar(p, along, depth, gap * 0.52);
      }
      // Raised yellow blocks that tell people who cannot see where the kerb is.
      for (const kerb of end > width / 2 + 0.5 ? [width / 2, end] : [width / 2]) {
        const p = across((kerb + 0.55) * side);
        if (roads.edge(p) > 0.3) blocks.bar(p, along, depth, 0.6);
      }
      if (width < 8 || (oneway.has(road.way) && side < 0)) continue;
      const half = oneway.has(road.way) ? width - 0.6 : width / 2 - 0.5,
        aside = oneway.has(road.way) ? 0 : (width / 4) * side,
        before = depth / 2 + 2.2,
        back = -before * side,
        stop: XY = [
          center[0] + along[0] * back + right[0] * aside,
          center[1] + along[1] * back + right[1] * aside,
        ];
      // Of two crossings side by side only the outer one has a stop line.
      if (beyond(center, road, side > 0 ? -1 : 1, before, crossings) === before)
        white.bar(stop, right, half, 0.4);
    }
  }
  const lots = street.parking
      .filter(({ ring }) => ring.every(drawn))
      .map(({ ring }) => layLot(ring, walls)),
    slabs: number[] = [];
  for (const { ring, lines } of lots) {
    lot(ring, heightAt, slabs);
    for (const [a, b] of lines) {
      const dx = b[0] - a[0],
        dz = b[1] - a[1],
        length = Math.hypot(dx, dz) || 1;
      white.bar(
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        [dx / length, dz / length],
        length,
        0.1,
        0.1,
      );
    }
  }
  const dim = palette.night ? 0.72 : 1,
    tone = (color: string): string => `#${new Color(color).multiplyScalar(dim).getHexString()}`;
  if (slabs.length > 0) {
    const geometry = new BufferGeometry(),
      material = new MeshStandardMaterial({
        color: new Color(palette.rock).lerp(new Color("#5a6064"), 0.6),
        roughness: 0.95,
      });
    geometry.setAttribute("position", new Float32BufferAttribute(slabs, 3));
    geometry.computeVertexNormals();
    addDetail(material, "asphalt");
    const mesh = new Mesh(geometry, material);
    mesh.name = "car-parks";
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const [paint, color, name] of [
    [white, "#f1efe8", "road-white"],
    [yellow, "#e6b23a", "road-yellow"],
    [blocks, "#dcae3c", "kerb-blocks"],
  ] as const)
    if (paint.positions.length > 0) group.add(paint.mesh(tone(color), name));
  const cars = [
    ...lots.flatMap((item) => item.cars),
    ...parkAlong(roads, shown, setting.stops, site, walls, drawn),
  ];
  const walkPosts = streets.posts.walk.filter((post) => drawn(post.position)),
    roadPosts = streets.posts.road
      .map((post, i) => ({ ...post, index: i }))
      .filter((post) => drawn(post.position));
  group.userData.counts = {
    crossings: shown.length,
    walkSignals: walkPosts.length,
    roadSignals: roadPosts.length,
    lots: lots.length,
    cars: cars.length,
    signs: [...streets.signs.values()].reduce((sum, list) => sum + list.length, 0),
  };
  if (streets.spans.pieces.length > 0)
    group.add(
      spanScenery(streets.spans, { palette, heightAt, drawn, paved: (p) => roads.paved(p) }),
    );
  if (!kit) return group;
  const materials = streetMaterials(palette),
    put = (position: XY, facing: XY, lift = 0): Matrix4 => {
      const o = new Object3D();
      o.position.set(position[0], heightAt(position) + lift, position[1]);
      o.rotation.y = Math.atan2(facing[0], facing[1]);
      o.updateMatrix();
      return o.matrix;
    };
  // A car stands on its four wheels, tilted with the street.
  const parked = ({ position: [x, z], facing: [fx, fz] }: ParkedCar): Matrix4 => {
    const o = new Object3D(),
      front = heightAt([x + fx * 1.4, z + fz * 1.4]),
      back = heightAt([x - fx * 1.4, z - fz * 1.4]);
    o.position.set(x, (front + back) / 2 + 0.01, z);
    o.rotation.order = "YXZ";
    o.rotation.set(-Math.atan2(front - back, 2.8), Math.atan2(fx, fz), 0);
    o.updateMatrix();
    return o.matrix;
  };
  const byKind = new Map<CarKind, ParkedCar[]>();
  for (const item of cars) byKind.set(item.kind, [...(byKind.get(item.kind) ?? []), item]);
  for (const [kind, list] of byKind)
    group.add(
      kit.instances(
        kind,
        list.map(parked),
        materials,
        list.map((item) => new Color(item.color)),
      ),
    );
  const lamps = new SignalLamps(kit),
    { lights } = streets,
    walkers = walkPosts.map((post) => ({
      matrix: put(post.position, post.facing),
      lit: (blink: boolean) => {
        const light = lights.walk(post.crossing ?? "");
        return light === "ending" ? (blink ? "green" : null) : light;
      },
    })),
    drivers = roadPosts.map((post) => ({
      matrix: put(post.position, post.facing),
      lit: () => lights.car(post.index),
    }));
  for (const [name, posts] of [
    ["walk_signal", walkers],
    ["road_signal", drivers],
  ] as const) {
    group.add(
      kit.instances(
        name,
        posts.map((post) => post.matrix),
        materials,
      ),
    );
    lamps.add(name, posts);
  }
  hideBelow(lamps.group, 4);
  lamps.update(true);
  group.add(lamps.group);
  group.userData.lamps = lamps;
  // Tables, boards and crates only where there is room between the shop and the street.
  const props = new Map<string, Matrix4[]>();
  for (const [id, signs] of streets.signs) {
    const home = near.find((b) => b.id === id);
    if (!home) continue;
    for (const { kind, edge, along, floor } of signs) {
      if (floor > 0) continue;
      const n = edge.normal,
        right: XY = [n[1], -n[0]],
        forward =
          (edge.end[0] - edge.start[0]) * right[0] + (edge.end[1] - edge.start[1]) * right[1] > 0,
        left = forward ? edge.start : edge.end,
        chance = seeded(left[0] + along, left[1]),
        name =
          kind === "카페" || kind === "호프"
            ? "cafe_table"
            : kind === "마트" || kind === "과일·식품"
              ? "produce"
              : chance < 0.45
                ? "sign_board"
                : null;
      if (!name) continue;
      const aside = name === "sign_board" ? 1.2 : 0,
        out = name === "sign_board" ? 0.8 : 0.95,
        p: XY = [
          left[0] + right[0] * (along + aside) + n[0] * out,
          left[1] + right[1] * (along + aside) + n[1] * out,
        ];
      // The line people walk on runs 1.8 m beside the road.
      if (!drawn(p) || roads.edge(p) < 2.7 || walls(p, 0.45)) continue;
      props.set(name, [...(props.get(name) ?? []), put(p, n)]);
    }
  }
  group.userData.counts.props = [...props.values()].reduce((sum, list) => sum + list.length, 0);
  for (const [name, matrices] of props) {
    const item = kit.instances(name, matrices, materials);
    hideBelow(item, 4);
    group.add(item);
  }
  return group;
}
