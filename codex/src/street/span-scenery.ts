import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { hideBelow } from "../island/levels";
import type { IslandPalette } from "../island/palettes";
import type { XY } from "../spatial/types";
import { pointAt, type SpanPiece, Spans } from "./spans";

// Footbridges with their stairs, railings and piers, and a mark on the ground where an underpass
// runs. Where they are comes from the map; every shape and height is staging.

type P3 = readonly [number, number, number];
// A slab is this thick, a railing this high, and a tread of the stairs this deep.
// Railings show from this many pixels per metre.
const RAILS = 2.5;
const SLAB = 0.4,
  RAIL = 1.1,
  TREAD = 0.32,
  FLAT = 1.5;

class Solid {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  // Corners go round the face.
  quad(a: P3, b: P3, c: P3, d: P3, color: Color): void {
    this.positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) this.colors.push(color.r, color.g, color.b);
  }
  // An upright box on a rectangle that lies along `dir`.
  box(at: XY, dir: XY, long: number, wide: number, low: number, high: number, color: Color): void {
    const corner = (l: number, w: number, y: number): P3 => [
        at[0] + (dir[0] * l * long) / 2 - (dir[1] * w * wide) / 2,
        y,
        at[1] + (dir[1] * l * long) / 2 + (dir[0] * w * wide) / 2,
      ],
      ring = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const;
    ring.forEach(([l, w], i) => {
      const [nl, nw] = ring[(i + 1) % 4] ?? [l, w];
      this.quad(
        corner(l, w, low),
        corner(nl, nw, low),
        corner(nl, nw, high),
        corner(l, w, high),
        color,
      );
    });
    this.quad(
      corner(-1, -1, high),
      corner(1, -1, high),
      corner(1, 1, high),
      corner(-1, 1, high),
      color,
    );
  }
  get empty(): boolean {
    return this.positions.length === 0;
  }
  mesh(name: string, material: MeshStandardMaterial): Mesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

type Station = {
  readonly along: number;
  readonly at: XY;
  // Across the walking direction, scaled so that a bend keeps its width.
  readonly side: XY;
  readonly dir: XY;
  readonly y: number;
  readonly sloped: boolean;
};
// Cross-sections of a piece: close together on stairs, further apart on the level.
function stations(piece: SpanPiece, ground: (p: XY) => number): Station[] {
  const { length, ramp, line, marks } = piece,
    breaks = [...new Set([0, ramp[0], length - ramp[1], length, ...marks])]
      .filter((value) => value >= 0 && value <= length)
      .sort((a, b) => a - b),
    alongs: { readonly along: number; readonly sloped: boolean }[] = [];
  for (let i = 1; i < breaks.length; i++) {
    const from = breaks[i - 1] ?? 0,
      to = breaks[i] ?? from;
    if (to - from < 0.02) continue;
    const mid = (from + to) / 2,
      // Stairs up to a high deck; a low deck just slopes down to the path.
      sloped =
        piece.top > 1 &&
        Math.abs(Spans.rise(piece, mid + 0.05) - Spans.rise(piece, mid - 0.05)) > 0.004,
      count = Math.max(1, Math.ceil((to - from) / (sloped ? TREAD : FLAT)));
    for (let k = i === 1 ? 0 : 1; k <= count; k++)
      alongs.push({ along: from + ((to - from) * k) / count, sloped });
  }
  return alongs.map(({ along, sloped }) => {
    const before = pointAt(line, marks, Math.max(0, along - 0.02)).dir,
      after = pointAt(line, marks, Math.min(length, along + 0.02)).dir,
      sum: XY = [before[0] + after[0], before[1] + after[1]],
      size = Math.hypot(sum[0], sum[1]) || 1,
      dir: XY = [sum[0] / size, sum[1] / size],
      // Half the angle of the bend: the outline is pushed out so both arms keep their width.
      mitre = Math.min(2, 1 / Math.max(0.5, before[0] * dir[0] + before[1] * dir[1]));
    return {
      along,
      at: pointAt(line, marks, along).at,
      side: [-dir[1] * mitre, dir[0] * mitre],
      dir,
      y: Spans.height(piece, along, ground),
      sloped,
    };
  });
}

export type SpanSetting = {
  readonly palette: IslandPalette;
  readonly heightAt: (p: XY) => number;
  readonly drawn: (p: XY) => boolean;
  // True on a road's asphalt: no pier stands there.
  readonly paved: (p: XY) => boolean;
};
export function spanScenery(spans: Spans, setting: SpanSetting): Group {
  const group = new Group(),
    { palette, heightAt, drawn, paved } = setting,
    solid = new Solid(),
    // Railings are too thin to see from far away: they are drawn from close by only.
    rails = new Solid(),
    marks = new Solid(),
    concrete = new Color(palette.wall).lerp(new Color("#b4b1a8"), 0.65),
    under = concrete.clone().multiplyScalar(0.72),
    rail = new Color(palette.night ? "#8b9a97" : "#5b6b68"),
    band = new Color("#4f7186");
  group.name = "street-spans";
  for (const piece of spans.pieces) {
    if (!piece.line.every(drawn)) continue;
    const list = stations(piece, heightAt),
      half = piece.width / 2,
      edge = (s: Station, k: number, y: number): P3 => [
        s.at[0] + s.side[0] * half * k,
        y,
        s.at[1] + s.side[1] * half * k,
      ];
    if (piece.kind === "underpass") {
      // Dashes on the ground along the way that runs below it.
      for (let from = 0.6; from + 1.4 < piece.length; from += 2.4) {
        const a = pointAt(piece.line, piece.marks, from),
          b = pointAt(piece.line, piece.marks, from + 1.4),
          corner = (p: { readonly at: XY; readonly dir: XY }, k: number): P3 => {
            const at: XY = [
              p.at[0] - p.dir[1] * half * 0.8 * k,
              p.at[1] + p.dir[0] * half * 0.8 * k,
            ];
            return [at[0], heightAt(at) + 0.09, at[1]];
          };
        marks.quad(corner(a, 1), corner(b, 1), corner(b, -1), corner(a, -1), band);
      }
      // A gate at each end that leads nowhere else below ground: this is where people go down.
      for (const end of [0, piece.length]) {
        const { at, dir } = pointAt(piece.line, piece.marks, end),
          joined = spans.pieces.some(
            (other) =>
              other !== piece &&
              other.kind === "underpass" &&
              other.line.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) < 0.3),
          );
        if (joined) continue;
        const y = heightAt(at);
        for (const k of [-1, 1])
          solid.box(
            [at[0] - dir[1] * (half + 0.2) * k, at[1] + dir[0] * (half + 0.2) * k],
            dir,
            0.4,
            0.4,
            y - 0.2,
            y + 2.5,
            concrete,
          );
        solid.box(at, dir, 0.6, piece.width + 1.2, y + 2.5, y + 2.95, band);
      }
      continue;
    }
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1],
        b = list[i];
      if (!a || !b) continue;
      // Stairs: a level tread up to the higher end and a riser at the lower one.
      const stepped = b.sloped && Math.abs(b.y - a.y) > 0.01,
        high = Math.max(a.y, b.y),
        ta = stepped ? high : a.y,
        tb = stepped ? high : b.y;
      solid.quad(edge(a, 1, ta), edge(b, 1, tb), edge(b, -1, tb), edge(a, -1, ta), concrete);
      if (stepped) {
        const low = a.y < b.y ? a : b;
        solid.quad(
          edge(low, -1, low.y),
          edge(low, 1, low.y),
          edge(low, 1, high),
          edge(low, -1, high),
          under,
        );
      }
      for (const k of [-1, 1])
        solid.quad(
          edge(a, k, a.y - SLAB),
          edge(b, k, b.y - SLAB),
          edge(b, k, tb),
          edge(a, k, ta),
          under,
        );
      solid.quad(
        edge(a, -1, a.y - SLAB),
        edge(b, -1, b.y - SLAB),
        edge(b, 1, b.y - SLAB),
        edge(a, 1, a.y - SLAB),
        under,
      );
    }
    // Railings: posts with a top and a middle bar on both sides.
    let last: Station | null = null;
    for (const [i, s] of list.entries()) {
      const end = i === list.length - 1;
      if (last && !end && s.along - last.along < 1.4) continue;
      for (const k of [-1, 1]) {
        const inset = (half - 0.08) * k,
          foot: XY = [s.at[0] + s.side[0] * inset, s.at[1] + s.side[1] * inset];
        rails.box(foot, s.dir, 0.07, 0.07, s.y, s.y + RAIL, rail);
        if (!last) continue;
        const before: XY = [last.at[0] + last.side[0] * inset, last.at[1] + last.side[1] * inset];
        for (const up of [RAIL, RAIL * 0.5]) {
          const p = (at: XY, y: number, w: number, h: number): P3 => [
            at[0] + s.side[0] * w,
            y + h,
            at[1] + s.side[1] * w,
          ];
          for (const [w, h] of [
            [0.035, 0],
            [-0.035, 0],
          ] as const)
            rails.quad(
              p(before, last.y + up - 0.035, w, h),
              p(foot, s.y + up - 0.035, w, h),
              p(foot, s.y + up + 0.035, w, h),
              p(before, last.y + up + 0.035, w, h),
              rail,
            );
          rails.quad(
            p(before, last.y + up, -0.035, 0.035),
            p(foot, s.y + up, -0.035, 0.035),
            p(foot, s.y + up, 0.035, 0.035),
            p(before, last.y + up, 0.035, 0.035),
            rail,
          );
        }
      }
      last = s;
    }
    if (piece.kind !== "deck") continue;
    // Piers under the level part, where they do not stand in a lane.
    const from = piece.ramp[0],
      to = piece.length - piece.ramp[1],
      count = Math.max(1, Math.ceil((to - from) / 16));
    for (let k = 0; k <= count; k++) {
      const along = from + ((to - from) * k) / count,
        { at, dir } = pointAt(piece.line, piece.marks, along),
        top = Spans.height(piece, along, heightAt) - SLAB,
        floor = heightAt(at);
      if (top - floor < 1.6 || paved(at)) continue;
      solid.box(at, dir, 0.7, Math.min(1.3, piece.width * 0.45), floor - 0.4, top, under);
    }
  }
  if (!solid.empty) {
    const mesh = solid.mesh(
      "span-solid",
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: DoubleSide }),
    );
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (!rails.empty) {
    const mesh = rails.mesh(
      "span-rails",
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: DoubleSide }),
    );
    mesh.castShadow = true;
    hideBelow(mesh, RAILS);
    group.add(mesh);
  }
  if (!marks.empty) {
    const mesh = marks.mesh(
      "span-marks",
      new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.9,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
