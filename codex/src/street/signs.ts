import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
} from "three";
import type { CutBody } from "../island/cutaway";
import type { IslandPalette } from "../island/palettes";
import { SHOP_KINDS, type ShopKind } from "./data";
import { bays, type ShopSign } from "./shops";

type Point = readonly [number, number, number];
type Look = readonly [board: string, text: string];
// Two boards per kind, so neighbours of one kind do not look copied. The words are only the
// kind of shop: business names are not collected, and no real sign is copied.
const LOOK: Readonly<Record<ShopKind, readonly [Look, Look]>> = {
  카페: [
    ["#3d2f28", "#f3e6d0"],
    ["#ece4d6", "#4a3729"],
  ],
  음식점: [
    ["#a8322a", "#fff4e2"],
    ["#f3ead8", "#8c2f22"],
  ],
  치킨·분식: [
    ["#d9772b", "#fff7e8"],
    ["#f6d24f", "#8a2a1c"],
  ],
  호프: [
    ["#2b2f3a", "#f2c566"],
    ["#7a4a22", "#ffe9b8"],
  ],
  편의점: [
    ["#1f6b57", "#ffffff"],
    ["#33588f", "#ffffff"],
  ],
  마트: [
    ["#c2452d", "#ffffff"],
    ["#f5f1e4", "#2f7a3d"],
  ],
  빵집: [
    ["#e9dcc3", "#5b3a22"],
    ["#7b5233", "#f8ecd6"],
  ],
  과일·식품: [
    ["#3c7a3f", "#ffffff"],
    ["#f4eecf", "#a5402a"],
  ],
  약국: [
    ["#ffffff", "#c02a2a"],
    ["#2b7a52", "#ffffff"],
  ],
  병원: [
    ["#f4f6f5", "#1f5f8b"],
    ["#2a6f95", "#ffffff"],
  ],
  치과: [
    ["#e8f2f4", "#24788c"],
    ["#3a8ea0", "#ffffff"],
  ],
  동물병원: [
    ["#f5efe2", "#3f7d5a"],
    ["#4f8c68", "#fffbee"],
  ],
  은행: [
    ["#1e4b86", "#ffffff"],
    ["#f2f4f5", "#205a45"],
  ],
  우체국: [
    ["#c8372d", "#ffffff"],
    ["#c8372d", "#ffffff"],
  ],
  학원: [
    ["#f0c33c", "#22303c"],
    ["#2f5d9b", "#ffffff"],
  ],
  어린이집: [
    ["#f7d774", "#3b6b4a"],
    ["#a9d3c1", "#38524a"],
  ],
  부동산: [
    ["#f5f2e6", "#1f4e8c"],
    ["#24528f", "#ffffff"],
  ],
  미용실: [
    ["#3a3836", "#f1efe9"],
    ["#e9e3da", "#5a3f4a"],
  ],
  피부·네일: [
    ["#ecd9d6", "#7d4452"],
    ["#8f6673", "#fff6f2"],
  ],
  화장품: [
    ["#dfe8d8", "#3c6b46"],
    ["#f4eef0", "#8a4660"],
  ],
  세탁소: [
    ["#2f7fb5", "#ffffff"],
    ["#eef4f7", "#23658f"],
  ],
  꽃집: [
    ["#f1e7e2", "#8d4a63"],
    ["#5f7f5a", "#fbf4e8"],
  ],
  문구·서점: [
    ["#33506b", "#f4efdf"],
    ["#efe7d2", "#3b4f5e"],
  ],
  옷가게: [
    ["#e6e1d6", "#2c2c2c"],
    ["#54504a", "#f3eee4"],
  ],
  안경: [
    ["#ffffff", "#22456e"],
    ["#22456e", "#ffffff"],
  ],
  휴대폰: [
    ["#4b3f9e", "#ffffff"],
    ["#f3f3f6", "#3d4a8f"],
  ],
  자전거: [
    ["#e4ebe3", "#2f6e4e"],
    ["#2f6e4e", "#f5f8ef"],
  ],
  "자동차 정비": [
    ["#22384f", "#f2c230"],
    ["#f2c230", "#22384f"],
  ],
  상점: [
    ["#5c6a63", "#f4f1e8"],
    ["#ebe6d8", "#4b5a55"],
  ],
};
const AWNING: ReadonlySet<ShopKind> = new Set<ShopKind>([
  "카페",
  "빵집",
  "과일·식품",
  "꽃집",
  "마트",
]);
const WIDTH = 1024,
  ROW = 64,
  // Atlas columns in pixels: the long board, the small projecting board, plain, awning cloth.
  LONG = [0, 560],
  SMALL = [568, 720],
  PLAIN = [736, 776],
  CLOTH = [792, 1016];

// Collects every sign of the neighbourhood into one mesh with one drawn picture.
export class SignBoards {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly body: number[] = [];
  private readonly index: number[] = [];
  private quad(
    corners: readonly [Point, Point, Point, Point],
    n: Point,
    row: number,
    column: readonly number[],
    body: CutBody,
  ): void {
    const first = this.position.length / 3,
      rows = SHOP_KINDS.length * 2,
      [x0 = 0, x1 = 0] = column,
      low = 1 - (row + 0.97) / rows,
      high = 1 - (row + 0.03) / rows;
    for (const p of corners) {
      this.position.push(...p);
      this.normal.push(...n);
      this.body.push(...body);
    }
    this.uv.push(x0 / WIDTH, low, x1 / WIDTH, low, x1 / WIDTH, high, x0 / WIDTH, high);
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  // `floor` is the storey height and `base` the level storeys are counted from.
  add(sign: ShopSign, base: number, floor: number, body: CutBody): void {
    const { edge, along, kind, floor: level } = sign,
      n = edge.normal,
      // The map's own number decides which of the two boards a shop gets.
      number = Number(sign.id.split("/")[1] ?? 0),
      row = SHOP_KINDS.indexOf(kind) * 2 + (Math.floor(number / 2) % 2),
      right = [n[1], -n[0]] as const,
      forward = (edge.end[0] - edge.start[0]) * right[0] + (edge.end[1] - edge.start[1]) * right[1],
      left = forward > 0 ? edge.start : edge.end,
      at = (u: number, out: number, y: number): Point => [
        left[0] + right[0] * u + n[0] * out,
        y,
        left[1] + right[1] * u + n[1] * out,
      ],
      slot = edge.length / bays(edge.length),
      half = Math.min(4.4, slot - 0.35) / 2,
      a = along - half,
      b = along + half,
      storey = base + level * floor,
      // Over the shop window downstairs, below the windows upstairs.
      y0 = level === 0 ? storey + floor - 0.88 : storey + 0.08,
      y1 = y0 + 0.68,
      out = 0.16,
      front: Point = [n[0], 0, n[1]],
      side: Point = [right[0], 0, right[1]],
      back: Point = [-right[0], 0, -right[1]];
    this.quad(
      [at(a, out, y0), at(b, out, y0), at(b, out, y1), at(a, out, y1)],
      front,
      row,
      LONG,
      body,
    );
    this.quad(
      [at(a, out, y1), at(b, out, y1), at(b, 0, y1), at(a, 0, y1)],
      [0, 1, 0],
      row,
      PLAIN,
      body,
    );
    this.quad([at(b, out, y0), at(b, 0, y0), at(b, 0, y1), at(b, out, y1)], side, row, PLAIN, body);
    this.quad([at(a, 0, y0), at(a, out, y0), at(a, out, y1), at(a, 0, y1)], back, row, PLAIN, body);
    if (number % 5 < 2) {
      const u = b - 0.05,
        h0 = storey + (level === 0 ? floor + 0.1 : 0.95),
        h1 = h0 + 0.62;
      for (const [offset, facing] of [
        [0.05, side],
        [-0.05, back],
      ] as const) {
        const near = offset > 0 ? 0.95 : 0.12,
          far = offset > 0 ? 0.12 : 0.95;
        // The lettering reads from left to right on both faces.
        this.quad(
          [
            at(u + offset, near, h0),
            at(u + offset, far, h0),
            at(u + offset, far, h1),
            at(u + offset, near, h1),
          ],
          facing,
          row,
          SMALL,
          body,
        );
      }
      this.quad(
        [
          at(u - 0.05, 0.95, h0),
          at(u + 0.05, 0.95, h0),
          at(u + 0.05, 0.95, h1),
          at(u - 0.05, 0.95, h1),
        ],
        front,
        row,
        PLAIN,
        body,
      );
      this.quad(
        [
          at(u - 0.05, 0.95, h1),
          at(u + 0.05, 0.95, h1),
          at(u + 0.05, 0.12, h1),
          at(u - 0.05, 0.12, h1),
        ],
        [0, 1, 0],
        row,
        PLAIN,
        body,
      );
    }
    if (level === 0 && AWNING.has(kind)) {
      const top = y0 - 0.03,
        low = top - 0.34,
        tilt: Point = [n[0] * 0.3, 0.95, n[1] * 0.3];
      this.quad(
        [at(a, 1.15, low), at(b, 1.15, low), at(b, 0.03, top), at(a, 0.03, top)],
        tilt,
        row,
        CLOTH,
        body,
      );
      this.quad(
        [at(a, 1.15, low - 0.16), at(b, 1.15, low - 0.16), at(b, 1.15, low), at(a, 1.15, low)],
        front,
        row,
        CLOTH,
        body,
      );
    }
  }
  finish(palette: IslandPalette): Mesh | null {
    if (this.index.length === 0 || typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = ROW * SHOP_KINDS.length * 2;
    const c = canvas.getContext("2d");
    if (!c) return null;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const write = (text: string, x: number, y: number, width: number, size: number): void => {
      let px = size;
      do c.font = `800 ${px}px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
      while (c.measureText(text).width > width && --px > 16);
      c.fillText(text, x, y);
    };
    SHOP_KINDS.forEach((kind, order) => {
      LOOK[kind].forEach(([board, text], look) => {
        const y = (order * 2 + look) * ROW;
        c.fillStyle = board;
        c.fillRect(0, y, WIDTH, ROW);
        c.fillStyle = text;
        write(kind, 280, y + ROW * 0.53, 440, 47);
        write(kind, 644, y + ROW * 0.53, 136, 40);
        c.fillStyle = "#f3efe4";
        for (let x = CLOTH[0] ?? 0; x < WIDTH; x += 28) c.fillRect(x, y, 14, ROW);
      });
    });
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute("cutBody", new Float32BufferAttribute(this.body, 4));
    geometry.setIndex(this.index);
    const mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({
        map,
        roughness: 0.6,
        side: 2,
        emissive: palette.night ? "#ffffff" : "#000000",
        emissiveMap: palette.night ? map : null,
        emissiveIntensity: palette.night ? 0.55 : 0,
      }),
    );
    mesh.name = "shop-signs";
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}
