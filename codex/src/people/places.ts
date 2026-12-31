import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { XY } from "../spatial/types";
import { kerbside } from "../street/crossings";
import type { RoadMap } from "../street/roads";
import type { TransitPlace, WorldTransit } from "./transit";

// Bus stops and subway exits stand at their mapped positions. The sign and canopy shapes are
// staging: the data has no information about what each one looks like.
type Draw = (c: CanvasRenderingContext2D) => void;
// A board's two faces and what is written on them, on a canvas of 256 by `height`.
type Sign = { readonly faces: BufferGeometry; readonly height: number; readonly draw: Draw };
// Signs share one picture, each in a cell of this size.
const CELL = { width: 256, height: 512, most: 128 };

// The pieces of one stop or exit, sorted by material, around its own origin.
class Pieces {
  readonly metal: BufferGeometry[] = [];
  readonly dark: BufferGeometry[] = [];
  readonly glass: BufferGeometry[] = [];
  readonly signs: Sign[] = [];
  box(
    into: BufferGeometry[],
    size: readonly [number, number, number],
    at: readonly [number, number, number],
    tilt = 0,
  ): void {
    const geometry = new BoxGeometry(...size);
    if (tilt) geometry.rotateX(tilt);
    into.push(geometry.translate(...at));
  }
  // A board with metal edges, written on both sides.
  board(
    size: readonly [number, number, number],
    at: readonly [number, number, number],
    height: number,
    draw: Draw,
  ): void {
    const box = new BoxGeometry(...size).translate(...at),
      index = [...(box.index?.array ?? [])],
      // A box lists its faces as ±x, ±y, ±z, two triangles each.
      edges = box.clone().setIndex(index.slice(0, 24)),
      faces = box.clone().setIndex(index.slice(24));
    box.dispose();
    this.metal.push(edges);
    this.signs.push({ faces, height, draw });
  }
  move(matrix: Matrix4): void {
    for (const geometry of [...this.metal, ...this.dark, ...this.glass])
      geometry.applyMatrix4(matrix);
    for (const sign of this.signs) sign.faces.applyMatrix4(matrix);
  }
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
function busStop(place: TransitPlace): Pieces {
  const pieces = new Pieces();
  pieces.metal.push(new CylinderGeometry(0.045, 0.045, 2.7, 10).translate(0, 1.35, 0));
  pieces.board([0.62, 0.78, 0.05], [0, 2.3, 0], 320, (c) => {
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
  return pieces;
}
function subwayExit(place: TransitPlace): Pieces {
  const pieces = new Pieces(),
    { metal, dark, glass } = pieces;
  pieces.box(glass, [2.5, 0.1, 5], [0, 2.75, 0], -0.07);
  pieces.box(dark, [1.9, 0.04, 4.2], [0, 0.03, 0]);
  for (const x of [-1.15, 1.15]) {
    pieces.box(glass, [0.05, 1, 4.6], [x, 0.55, 0]);
    pieces.box(metal, [0.09, 0.07, 4.6], [x, 1.08, 0]);
    for (const z of [-2.2, 2.2]) pieces.box(metal, [0.09, 2.7, 0.09], [x, 1.35, z]);
  }
  pieces.board([0.75, 1.5, 0.16], [1.75, 2.35, 2.3], 512, (c) => {
    c.fillStyle = "#26333a";
    c.fillRect(0, 0, 256, 512);
    c.fillStyle = "#f2c230";
    c.fillRect(28, 28, 200, 200);
    c.fillStyle = "#1d2529";
    fitText(c, place.ref || "역", 128, 134, 180, 150);
    c.fillStyle = "#ffffff";
    fitText(c, place.name, 128, 320, 228, 72);
  });
  pieces.box(metal, [0.12, 1.7, 0.12], [1.75, 0.85, 2.3]);
  return pieces;
}
// Every sign drawn into one picture, and all their faces in one mesh that shows it.
function signFaces(signs: readonly Sign[]): Mesh | null {
  const columns = Math.min(16, Math.ceil(Math.sqrt(signs.length * 2))),
    rows = Math.ceil(signs.length / columns),
    canvas = document.createElement("canvas");
  canvas.width = CELL.width * columns;
  canvas.height = CELL.height * rows;
  const c = canvas.getContext("2d");
  if (!c) throw new TypeError("Sign canvas unavailable");
  c.textAlign = "center";
  c.textBaseline = "middle";
  signs.forEach((sign, i) => {
    const column = i % columns,
      row = Math.floor(i / columns),
      uv = sign.faces.getAttribute("uv");
    c.save();
    c.translate(CELL.width * column, CELL.height * row);
    // A short sign is stretched over its whole cell, so no cell has an empty strip that could
    // show as a dark line at the sign's edge from far away.
    c.scale(1, CELL.height / sign.height);
    sign.draw(c);
    c.restore();
    for (let k = 0; k < uv.count; k++)
      uv.setXY(k, (column + uv.getX(k)) / columns, 1 - (row + 1 - uv.getY(k)) / rows);
  });
  const faces = mergeGeometries(signs.map((sign) => sign.faces));
  for (const sign of signs) sign.faces.dispose();
  if (!faces) return null;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return new Mesh(faces, new MeshStandardMaterial({ map, roughness: 0.6 }));
}

export function transitPlaces(
  transit: WorldTransit,
  roads: RoadMap,
  heightAt: (point: XY) => number,
  drawn: (point: XY) => boolean,
): Group {
  const group = new Group(),
    all = new Pieces();
  group.name = "transit";
  const place = (item: TransitPlace, pieces: Pieces, kerb: boolean): void => {
    if (!drawn(item.position)) return;
    // The drawn road width is an estimate, so a stop is moved sideways onto the drawn kerb.
    const beside = kerb ? kerbside(roads, item.position) : null,
      road = beside?.road ?? roads.nearest(item.position, 23)?.piece,
      at = beside?.at ?? item.position,
      // Signs face along the street, so people walking towards them can read them.
      turn = road ? Math.atan2(road.along[0], road.along[1]) : 0;
    pieces.move(
      new Matrix4()
        .makeTranslation(at[0], heightAt(at), at[1])
        .multiply(new Matrix4().makeRotationY(turn)),
    );
    all.metal.push(...pieces.metal);
    all.dark.push(...pieces.dark);
    all.glass.push(...pieces.glass);
    all.signs.push(...pieces.signs);
  };
  for (const item of transit.bus) place(item, busStop(item), true);
  for (const item of transit.subway) place(item, subwayExit(item), false);
  // One mesh per material, however many stops there are: each used to be drawn piece by piece.
  const add = (name: string, mesh: Mesh | null): void => {
    if (!mesh) return;
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const merged = (
    parts: readonly BufferGeometry[],
    material: MeshStandardMaterial,
  ): Mesh | null => {
    const geometry = parts.length > 0 ? mergeGeometries([...parts]) : null;
    for (const part of parts) part.dispose();
    if (geometry) return new Mesh(geometry, material);
    material.dispose();
    return null;
  };
  add(
    "transit-metal",
    merged(all.metal, new MeshStandardMaterial({ color: "#7f8b90", roughness: 0.55 })),
  );
  add(
    "transit-dark",
    merged(all.dark, new MeshStandardMaterial({ color: "#20282b", roughness: 1 })),
  );
  add(
    "transit-glass",
    merged(
      all.glass,
      new MeshStandardMaterial({
        color: "#b9d2d6",
        roughness: 0.2,
        transparent: true,
        opacity: 0.55,
      }),
    ),
  );
  for (let from = 0; from < all.signs.length; from += CELL.most)
    add("transit-signs", signFaces(all.signs.slice(from, from + CELL.most)));
  return group;
}
