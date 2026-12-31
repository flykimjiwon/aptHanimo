import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  Sphere,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import { type FacadeEdge, facadeEdges } from "../scene/facade-geometry";
import type { XY } from "../spatial/types";
import type { ShopSign } from "../street/shops";
import { SignBoards } from "../street/signs";
import type { CutBody } from "./cutaway";
import { facadeMaterial } from "./facade-shader";
import { type FacadeStyle, FOOT, LAYOUT, type Layout } from "./facade-style";
import { FAR, hideBelow, showBelow } from "./levels";
import type { IslandPalette } from "./palettes";
import { insideRing, ringClearance } from "./site";

export const FLOOR_HEIGHT = 2.95;
const PARAPET = 1.1;

export const floorsOf = (height: number): number => Math.max(1, Math.round(height / FLOOR_HEIGHT));
// A steady pseudo-random number per building, so it looks the same on every visit.
export function seedOf(x: number, z: number): number {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
}
// Living rooms face as close to south as the measured outline allows.
export function layoutOf(edge: FacadeEdge, main: FacadeEdge, style: FacadeStyle): Layout {
  if (edge.length < 2.2) return LAYOUT.plain;
  const longest = main.length,
    // End walls stand across the main front; a bent wing keeps its windows.
    across = Math.abs(edge.normal[0] * main.normal[0] + edge.normal[1] * main.normal[1]) < 0.55,
    south = edge.normal[1] * 0.94 + edge.normal[0] * 0.34;
  if (style.side === LAYOUT.gable && across && edge.length < 17 && edge.length * 1.75 < longest)
    return edge.length < 8 && south > 0.55 ? style.front : LAYOUT.gable;
  if (style.side === LAYOUT.plain && edge.length * 2.4 < longest) return LAYOUT.plain;
  return south > 0 ? style.front : style.rear;
}
// Distances along a wall where rooms meet; the shader divides its bays the same way.
export function bayLines(layout: Layout, length: number): number[] {
  if (layout !== LAYOUT.living && layout !== LAYOUT.back) return [0, length];
  if (length < 9) {
    const n = Math.max(1, Math.floor(length / 3.9 + 0.5));
    return Array.from({ length: n + 1 }, (_, i) => (length * i) / n);
  }
  const n = Math.max(1, Math.floor(length / 12.4 + 0.5)),
    unit = length / n;
  if (layout === LAYOUT.back) return Array.from({ length: n + 1 }, (_, i) => i * unit);
  return [
    ...Array.from({ length: n }, (_, i) => [i * unit, (i + 0.29) * unit, (i + 0.71) * unit]).flat(),
    length,
  ];
}

type Point = readonly [number, number, number];
class Quads {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];
  readonly body: number[] = [];
  get count(): number {
    return this.position.length / 3;
  }
  vertex(p: Point, n: Point, color: Color, body: CutBody | null): number {
    this.position.push(...p);
    this.normal.push(...n);
    this.color.push(color.r, color.g, color.b);
    if (body) this.body.push(...body);
    return this.count - 1;
  }
  // Corners go round the face; n is its outward direction.
  quad(a: Point, b: Point, c: Point, d: Point, n: Point, color: Color, body: CutBody | null): void {
    const i = this.vertex(a, n, color, body);
    this.vertex(b, n, color, body);
    this.vertex(c, n, color, body);
    this.vertex(d, n, color, body);
    // Wound to match n: a face seen from behind would be lit as if it looked the other way.
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
      out =
        (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] >= 0;
    if (out) this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else this.index.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.color, 3));
    if (this.body.length > 0)
      geometry.setAttribute("cutBody", new Float32BufferAttribute(this.body, 4));
    geometry.setIndex(this.index);
    return geometry;
  }
}

export type FacadeBody = {
  readonly ring: readonly XY[];
  // Where the wall starts, where floors are counted from, and the roof.
  readonly foot: number;
  readonly base: number;
  readonly top: number;
  readonly style: FacadeStyle;
  readonly seed: number;
  readonly name: string;
  // Given when many buildings share one mesh.
  readonly body: CutBody | null;
  // Shops the map has at this building.
  readonly signs?: readonly ShopSign[];
  // A building of the complex itself: its floor lines and room divisions are modelled, and it
  // gets a machine room for every stretch of its roof. A neighbour gets the plainer version.
  readonly own?: boolean;
};

// Collects the walls, trims, roofs and numbers of one or many buildings into a few meshes.
export class FacadeBuilder {
  private readonly walls = new Quads();
  private readonly solid = new Quads();
  // Piers and floor lines: thinner than a shadow texel, so they only receive shadows.
  private readonly fine = new Quads();
  private readonly a: number[] = [];
  private readonly b: number[] = [];
  private readonly tone: number[] = [];
  private readonly boards = new SignBoards();
  // Which part of the piers and floor lines belongs to each building of the complex, and a
  // sphere around it. They are most of the triangles, so up close they are drawn building by
  // building and the ones off screen cost nothing.
  private readonly lots: { readonly from: number; readonly to: number; readonly around: Sphere }[] =
    [];
  private readonly signs: {
    readonly text: string;
    readonly corners: readonly Point[];
    readonly n: Point;
    readonly body: CutBody | null;
  }[] = [];

  add(building: FacadeBody): void {
    const { ring, style, top, base, body } = building,
      edges = facadeEdges(ring),
      main = [...edges].sort((a, b) => b.length - a.length)[0],
      floors = floorsOf(top - base),
      floor = (top - base) / floors;
    if (!main) return;
    const from = this.fine.index.length;
    for (const edge of edges) {
      const layout = layoutOf(edge, main, style);
      this.wall(building, edge, layout, floor);
      if (style.relief > 0) this.relief(building, edge, layout, floor, floors);
    }
    if (building.own && this.fine.index.length > from) {
      const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
        z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length,
        reach = Math.max(...ring.map((p) => Math.hypot(p[0] - x, p[1] - z))) + 1.5,
        half = (top - building.foot) / 2 + 1;
      this.lots.push({
        from,
        to: this.fine.index.length,
        around: new Sphere(new Vector3(x, building.foot + half, z), Math.hypot(reach, half)),
      });
    }
    if (body) for (const sign of building.signs ?? []) this.boards.add(sign, base, floor, body);
    this.coping(edges, top, style.trim, body);
    this.roof(ring, top, style.roof, body);
    this.rooftop(building, main);
    if (building.name && style.side === LAYOUT.gable) this.number(building, edges, main, floor);
  }
  // Left and right end of an edge as seen from outside.
  private ends(edge: FacadeEdge): readonly [XY, XY, XY] {
    const right: XY = [edge.normal[1], -edge.normal[0]],
      along =
        (edge.end[0] - edge.start[0]) * right[0] + (edge.end[1] - edge.start[1]) * right[1] > 0;
    return along ? [edge.start, edge.end, right] : [edge.end, edge.start, right];
  }
  private wall(building: FacadeBody, edge: FacadeEdge, layout: Layout, floor: number): void {
    const { foot, base, top, style, body, seed } = building,
      [left, right] = this.ends(edge),
      n: Point = [edge.normal[0], 0, edge.normal[1]],
      high = top + PARAPET;
    this.walls.quad(
      [left[0], foot, left[1]],
      [right[0], foot, right[1]],
      [right[0], high, right[1]],
      [left[0], high, left[1]],
      n,
      style.wall,
      body,
    );
    const { length } = edge,
      low = foot - base,
      // Glass fronts only on the walls that have a shop.
      ground = building.signs?.some((sign) => sign.floor === 0 && sign.edge.index === edge.index)
        ? FOOT.open
        : style.foot;
    for (const [u, v] of [
      [0, low],
      [length, low],
      [length, high - base],
      [0, high - base],
    ] as const) {
      this.a.push(u, v, length, top - base);
      this.b.push(layout, floor, seed, ground + 10 * style.crown);
      this.tone.push(style.tone.r, style.tone.g, style.tone.b);
    }
  }
  // An upright or level bar standing on the wall: front, both ends and top. Its back and
  // underside can never be seen from above.
  private bar(
    origin: XY,
    right: XY,
    normal: XY,
    from: number,
    to: number,
    y0: number,
    y1: number,
    out: number,
    color: Color,
    body: CutBody | null,
    ends = true,
  ): void {
    const at = (u: number, d: number, y: number): Point => [
        origin[0] + right[0] * u + normal[0] * d,
        y,
        origin[1] + right[1] * u + normal[1] * d,
      ],
      n: Point = [normal[0], 0, normal[1]];
    this.fine.quad(
      at(from, out, y0),
      at(to, out, y0),
      at(to, out, y1),
      at(from, out, y1),
      n,
      color,
      body,
    );
    this.fine.quad(
      at(from, out, y1),
      at(to, out, y1),
      at(to, 0, y1),
      at(from, 0, y1),
      [0, 1, 0],
      color,
      body,
    );
    if (!ends) return;
    this.fine.quad(
      at(from, 0, y0),
      at(from, out, y0),
      at(from, out, y1),
      at(from, 0, y1),
      [-right[0], 0, -right[1]],
      color,
      body,
    );
    this.fine.quad(
      at(to, out, y0),
      at(to, 0, y0),
      at(to, 0, y1),
      at(to, out, y1),
      [right[0], 0, right[1]],
      color,
      body,
    );
  }
  private relief(
    building: FacadeBody,
    edge: FacadeEdge,
    layout: Layout,
    floor: number,
    floors: number,
  ): void {
    const { foot, base, top, style, body } = building,
      [left, , right] = this.ends(edge),
      { relief } = style,
      detailed = building.own === true;
    if (edge.length < 1.6) return;
    const put = (
      from: number,
      to: number,
      y0: number,
      y1: number,
      out: number,
      color: Color,
      ends = true,
    ): void =>
      this.bar(
        left,
        right,
        edge.normal,
        Math.max(0, from),
        Math.min(edge.length, to),
        y0,
        y1,
        out,
        color,
        body,
        ends,
      );
    if (layout === LAYOUT.living || layout === LAYOUT.back) {
      const lines = bayLines(layout, edge.length),
        per = layout === LAYOUT.living && edge.length >= 9 ? 3 : 1;
      lines.forEach((u, i) => {
        const party = i % per === 0,
          half = party ? 0.3 : 0.17;
        if (!party && !detailed) return;
        // One coloured line per long front, as a landmark.
        const marked =
          style.accent &&
          layout === LAYOUT.living &&
          edge.length > 20 &&
          i === lines.length - 1 - per;
        put(
          u - half,
          u + half,
          foot,
          top + (party ? 0.5 : 0),
          relief * (party ? 1 : 0.72),
          marked && style.accent ? style.accent : style.trim,
        );
      });
    } else if (layout === LAYOUT.gable && edge.length > 6) {
      put(0, 0.32, foot, top, relief, style.trim);
      put(edge.length - 0.32, edge.length, foot, top, relief, style.trim);
    } else if (layout === LAYOUT.curtain) {
      const n = Math.max(1, Math.floor(edge.length / 6 + 0.5));
      for (let i = 0; i <= n; i++) {
        const u = (edge.length * i) / n;
        put(u - 0.14, u + 0.14, foot, top + 0.6, relief, style.trim);
      }
    } else if (layout === LAYOUT.school) {
      const n = Math.max(1, Math.floor(edge.length / 4.5 + 0.5));
      for (let i = 0; i <= n; i++) {
        const u = (edge.length * i) / n;
        put(u - 0.2, u + 0.2, foot, top, relief, style.trim);
      }
    }
    // Floor lines are modelled on the complex itself; further away the shader's line is enough.
    if (!detailed || edge.length < 5 || layout === LAYOUT.plain || layout === LAYOUT.gable) return;
    const step = layout === LAYOUT.curtain ? 2 : 1;
    for (let level = step; level <= floors; level += step) {
      const y = base + level * floor;
      put(0, edge.length, y - 0.17, y + 0.05, relief * 0.6, style.trim, false);
    }
  }
  private coping(
    edges: readonly FacadeEdge[],
    top: number,
    color: Color,
    body: CutBody | null,
  ): void {
    const y = top + PARAPET;
    for (const edge of edges) {
      const [left, , right] = this.ends(edge),
        n = edge.normal,
        at = (u: number, d: number): Point => [
          left[0] + right[0] * u + n[0] * d,
          y,
          left[1] + right[1] * u + n[1] * d,
        ];
      this.solid.quad(
        at(0, 0.06),
        at(edge.length, 0.06),
        at(edge.length, -0.28),
        at(0, -0.28),
        [0, 1, 0],
        color,
        body,
      );
      // Inner face, so the roof reads as sunk behind the parapet.
      const inner = (u: number, h: number): Point => [
        left[0] + right[0] * u - n[0] * 0.28,
        h,
        left[1] + right[1] * u - n[1] * 0.28,
      ];
      this.solid.quad(
        inner(0, top),
        inner(edge.length, top),
        inner(edge.length, y),
        inner(0, y),
        [-n[0], 0, -n[1]],
        color,
        body,
      );
    }
  }
  private roof(ring: readonly XY[], top: number, color: Color, body: CutBody | null): void {
    const points = ring.map((p) => new Vector2(p[0], p[1])),
      first = this.solid.count;
    for (const p of ring) this.solid.vertex([p[0], top + 0.02, p[1]], [0, 1, 0], color, body);
    for (const [a, b, c] of ShapeUtils.triangulateShape(points, [])) {
      const p = points[a ?? -1],
        q = points[b ?? -1],
        r = points[c ?? -1];
      if (a === undefined || b === undefined || c === undefined || !p || !q || !r) continue;
      const up = (q.y - p.y) * (r.x - p.x) - (q.x - p.x) * (r.y - p.y) >= 0;
      this.solid.index.push(first + a, first + (up ? b : c), first + (up ? c : b));
    }
  }
  box(
    center: XY,
    right: XY,
    size: readonly [number, number, number],
    y: number,
    color: Color,
    body: CutBody | null,
  ): void {
    const normal: XY = [-right[1], right[0]],
      [wide, high, deep] = size,
      at = (u: number, d: number, h: number): Point => [
        center[0] + right[0] * u + normal[0] * d,
        y + h,
        center[1] + right[1] * u + normal[1] * d,
      ],
      x = wide / 2,
      z = deep / 2;
    this.solid.quad(
      at(-x, z, 0),
      at(x, z, 0),
      at(x, z, high),
      at(-x, z, high),
      [normal[0], 0, normal[1]],
      color,
      body,
    );
    this.solid.quad(
      at(x, -z, 0),
      at(-x, -z, 0),
      at(-x, -z, high),
      at(x, -z, high),
      [-normal[0], 0, -normal[1]],
      color,
      body,
    );
    this.solid.quad(
      at(x, z, 0),
      at(x, -z, 0),
      at(x, -z, high),
      at(x, z, high),
      [right[0], 0, right[1]],
      color,
      body,
    );
    this.solid.quad(
      at(-x, -z, 0),
      at(-x, z, 0),
      at(-x, z, high),
      at(-x, -z, high),
      [-right[0], 0, -right[1]],
      color,
      body,
    );
    this.solid.quad(
      at(-x, z, high),
      at(x, z, high),
      at(x, -z, high),
      at(-x, -z, high),
      [0, 1, 0],
      color,
      body,
    );
  }
  // Lift houses, tanks and the open frame on newer roofs. All staging.
  private rooftop(building: FacadeBody, main: FacadeEdge): void {
    const { ring, top, style, body, seed } = building,
      right: XY = [main.normal[1], -main.normal[0]],
      height = top - building.base,
      want = building.own ? Math.max(1, Math.min(4, Math.round(main.length / 26))) : 1,
      spots: { readonly p: XY; readonly room: number }[] = [];
    const xs = ring.map((p) => p[0]),
      zs = ring.map((p) => p[1]),
      step = Math.max(
        1,
        Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 16,
      );
    const open: { readonly p: XY; readonly room: number }[] = [];
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step)
      for (let z = Math.min(...zs) + step / 2; z < Math.max(...zs); z += step) {
        const p: XY = [x, z];
        if (insideRing(p, ring)) open.push({ p, room: ringClearance(p, ring) });
      }
    open.sort((a, b) => b.room - a.room);
    for (const spot of open) {
      if (spots.length >= want || spot.room < 1.9) break;
      if (spots.every((o) => Math.hypot(o.p[0] - spot.p[0], o.p[1] - spot.p[1]) > 18))
        spots.push(spot);
    }
    const wall = style.wall.clone().lerp(style.trim, 0.4),
      cap = style.tone.clone().lerp(style.trim, 0.25);
    spots.forEach(({ p, room }, i) => {
      const s = Math.min(1, room / 4.2);
      if (height < 14) {
        this.box(p, right, [3.2 * s, 2.3, 2.6 * s], top, wall, body);
        this.box(p, right, [3.5 * s, 0.14, 2.9 * s], top + 2.3, cap, body);
        const tank: XY = [p[0] + right[0] * 2.7 * s, p[1] + right[1] * 2.7 * s];
        if (seed > 0.5 && insideRing(tank, ring) && ringClearance(tank, ring) > 0.9)
          this.box(
            tank,
            right,
            [1.3, 1.5, 1.3],
            top + 0.3,
            new Color("#4f7f9a").lerp(style.wall, 0.25),
            body,
          );
        return;
      }
      const wide = 7.4 * s,
        deep = 4.8 * s,
        high = style.frame ? 4.2 : 3.2;
      this.box(p, right, [wide, high, deep], top, wall, body);
      this.box(p, right, [wide + 0.7, 0.28, deep + 0.7], top + high, cap, body);
      if (!style.frame || i > 0) return;
      const normal: XY = [-right[1], right[0]],
        steel = style.trim.clone().multiplyScalar(0.86),
        at = (u: number, d: number): XY => [
          p[0] + right[0] * u + normal[0] * d,
          p[1] + right[1] * u + normal[1] * d,
        ],
        x = wide * 0.62,
        z = deep * 0.68,
        y = top + high;
      for (const u of [-x, x])
        for (const d of [-z, z]) this.box(at(u, d), right, [0.24, 2.9, 0.24], y, steel, body);
      for (const d of [-z, 0, z])
        this.box(at(0, d), right, [x * 2 + 0.24, 0.24, 0.24], y + 2.9, steel, body);
      for (const u of [-x, x]) this.box(at(u, 0), right, [0.24, 0.24, z * 2], y + 2.9, steel, body);
    });
  }
  // The building number is real data; painting it on the end walls is how Seoul complexes do it.
  private number(
    building: FacadeBody,
    edges: readonly FacadeEdge[],
    main: FacadeEdge,
    floor: number,
  ): void {
    const text = /^(\d{1,4}|[A-Z])(동)?$/.exec(building.name)?.[1];
    if (!text) return;
    // Widest end wall first, then one looking the other way.
    const walls = edges
        .filter((edge) => edge.length >= 7 && layoutOf(edge, main, building.style) === LAYOUT.gable)
        .sort((a, b) => b.length - a.length),
      first = walls[0];
    if (!first) return;
    const opposite = walls.find(
        (edge) => edge.normal[0] * first.normal[0] + edge.normal[1] * first.normal[1] < -0.6,
      ),
      ends = opposite ? [first, opposite] : [first];
    for (const edge of ends) {
      const [left, , right] = this.ends(edge),
        high = Math.min(4.4, edge.length * 0.34, (building.top - building.base) * 0.16),
        wide = high * 0.62 * text.length,
        y = building.top - floor * (building.style.crown + 0.7) - high,
        mid = edge.length / 2,
        out = 0.05,
        at = (u: number, h: number): Point => [
          left[0] + right[0] * u + edge.normal[0] * out,
          h,
          left[1] + right[1] * u + edge.normal[1] * out,
        ];
      this.signs.push({
        text,
        n: [edge.normal[0], 0, edge.normal[1]],
        body: building.body,
        corners: [
          at(mid - wide / 2, y),
          at(mid + wide / 2, y),
          at(mid + wide / 2, y + high),
          at(mid - wide / 2, y + high),
        ],
      });
    }
  }
  finish(palette: IslandPalette, name: string): Group {
    const group = new Group();
    group.name = name;
    const walls = this.walls.geometry();
    walls.setAttribute("facadeA", new Float32BufferAttribute(this.a, 4));
    walls.setAttribute("facadeB", new Float32BufferAttribute(this.b, 4));
    walls.setAttribute("facadeTone", new Float32BufferAttribute(this.tone, 3));
    const solid = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: 2 });
    for (const [part, geometry, material] of [
      ["facade-walls", walls, facadeMaterial(palette)],
      ["facade-trim", this.solid.geometry(), solid],
      ["facade-relief", this.fine.geometry(), solid],
    ] as const) {
      if (geometry.index?.count === 0) {
        geometry.dispose();
        continue;
      }
      const mesh = new Mesh(geometry, material);
      mesh.name = part;
      mesh.castShadow = part !== "facade-relief";
      mesh.receiveShadow = true;
      group.add(mesh);
      if (part !== "facade-relief" || this.lots.length < 2) continue;
      // The same vertices, drawn one building at a time while only a few are in view.
      showBelow(mesh, FAR);
      for (const lot of this.lots) {
        const own = new BufferGeometry();
        for (const [name, attribute] of Object.entries(geometry.attributes))
          own.setAttribute(name, attribute);
        own.setIndex(this.fine.index.slice(lot.from, lot.to));
        own.boundingSphere = lot.around;
        const near = new Mesh(own, material);
        near.name = part;
        near.receiveShadow = true;
        hideBelow(near, FAR);
        group.add(near);
      }
    }
    const signs = this.numbers(palette);
    if (signs) group.add(signs);
    const boards = this.boards.finish(palette);
    if (boards) group.add(boards);
    return group;
  }
  private numbers(palette: IslandPalette): Mesh | null {
    if (this.signs.length === 0 || typeof document === "undefined") return null;
    const texts = [...new Set(this.signs.map((sign) => sign.text))],
      canvas = document.createElement("canvas"),
      row = 96,
      wide = 256,
      // Names stand side by side once there are many: a picture cannot be taller than 4096.
      columns = Math.ceil(texts.length / 40),
      rows = Math.ceil(texts.length / columns);
    canvas.width = wide * columns;
    canvas.height = row * rows;
    const c = canvas.getContext("2d");
    if (!c) return null;
    c.fillStyle = "#ffffff";
    c.font = "700 92px 'Pretendard', 'Noto Sans KR', system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    texts.forEach((text, i) => {
      c.fillText(
        text,
        wide * ((i % columns) + 0.5),
        row * (Math.floor(i / columns) + 0.54),
        wide - 6,
      );
    });
    const quads = new Quads(),
      uv: number[] = [],
      white = new Color("#ffffff");
    for (const { text, corners, n, body } of this.signs) {
      const [a, b, d, e] = corners;
      if (!a || !b || !d || !e) continue;
      quads.quad(a, b, d, e, n, white, body);
      const i = texts.indexOf(text),
        line = Math.floor(i / columns),
        half = Math.min(0.5, (0.62 * text.length * row) / wide / 2 + 0.02),
        left = ((i % columns) + 0.5 - half) / columns,
        right = ((i % columns) + 0.5 + half) / columns,
        low = 1 - (row * (line + 0.92)) / canvas.height,
        high = 1 - (row * (line + 0.12)) / canvas.height;
      uv.push(left, low, right, low, right, high, left, high);
    }
    const geometry = quads.geometry();
    geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    const mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({
        color: palette.night ? "#dfe6e6" : "#4a5257",
        map: texture,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        roughness: 0.8,
      }),
    );
    mesh.name = "facade-numbers";
    mesh.receiveShadow = true;
    return mesh;
  }
}
