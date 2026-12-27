import { Color } from "three";
import type { SpatialBuilding } from "../spatial/types";
import type { IslandPalette } from "./palettes";

// Which wall drawing an edge gets. The numbers are read by the shader in facade-shader.ts.
export const LAYOUT = {
  plain: 0,
  living: 1,
  back: 2,
  gable: 3,
  villa: 4,
  ribbon: 5,
  school: 6,
  curtain: 7,
} as const;
export type Layout = (typeof LAYOUT)[keyof typeof LAYOUT];
// What the lowest floors look like.
export const FOOT = { none: 0, stone: 1, shops: 2, open: 3 } as const;

export type FacadeStyle = {
  readonly wall: Color;
  // Crown band, stripes and the painted number.
  readonly tone: Color;
  readonly trim: Color;
  readonly roof: Color;
  readonly accent: Color | null;
  readonly foot: number;
  readonly crown: number;
  // Metres the piers and floor lines stand out from the wall; 0 leaves them out.
  readonly relief: number;
  readonly frame: boolean;
  readonly front: Layout;
  readonly rear: Layout;
  readonly side: Layout;
};
export type Era = "painted" | "panel" | "modern" | "tower";

// The approval year and the height are real. What they look like is staging: a typical Seoul
// facade of that time, not a survey of this building.
export function eraOf(year: number | null, height: number): Era {
  if (height >= 120) return "tower";
  if (year === null || year >= 2010) return "modern";
  return year < 1996 ? "painted" : "panel";
}

function tint(palette: IslandPalette, color: string, keep = 0.78): Color {
  const out = new Color(palette.wall).lerp(new Color(color), keep);
  return palette.night ? out.multiplyScalar(0.62) : out;
}

export function coreStyle(era: Era, palette: IslandPalette): FacadeStyle {
  const shared = { front: LAYOUT.living, rear: LAYOUT.back, side: LAYOUT.gable } as const;
  switch (era) {
    case "painted":
      return {
        ...shared,
        wall: tint(palette, "#e9dfc6"),
        tone: tint(palette, "#6f94a8"),
        trim: tint(palette, "#f3ecda"),
        roof: tint(palette, "#5f9478"),
        accent: null,
        foot: FOOT.none,
        crown: 0,
        relief: 0.16,
        frame: false,
      };
    case "panel":
      return {
        ...shared,
        wall: tint(palette, "#e4d8c2"),
        tone: tint(palette, "#9a6b50"),
        trim: tint(palette, "#f1ebde"),
        roof: tint(palette, "#8f9a8f"),
        accent: tint(palette, "#a86a4a"),
        foot: FOOT.stone,
        crown: 1,
        relief: 0.24,
        frame: false,
      };
    case "tower":
      return {
        wall: tint(palette, "#aeb8bd"),
        tone: tint(palette, "#3f4c55"),
        trim: tint(palette, "#d6dbdc"),
        roof: tint(palette, "#8d9598"),
        accent: null,
        foot: FOOT.stone,
        crown: 1,
        relief: 0.3,
        frame: true,
        front: LAYOUT.curtain,
        rear: LAYOUT.curtain,
        side: LAYOUT.curtain,
      };
    default:
      return {
        ...shared,
        wall: tint(palette, "#f3f0e8", 0.9),
        tone: tint(palette, "#454d52"),
        trim: tint(palette, "#fffdf8", 0.95),
        roof: tint(palette, "#a9aca7"),
        accent: tint(palette, "#c4683c"),
        foot: FOOT.stone,
        crown: 1,
        relief: 0.34,
        frame: true,
      };
  }
}

const HOMES: ReadonlySet<string> = new Set(["house", "residential", "dormitory", "annex", "yes"]);
const SCHOOLS: ReadonlySet<string> = new Set(["school", "kindergarten", "university"]);
const TRADE: ReadonlySet<string> = new Set([
  "commercial",
  "retail",
  "office",
  "officetel",
  "hotel",
  "hospital",
  "public",
]);
const VILLA_WALLS = ["#a8654b", "#c9b18f", "#b98768", "#d8cdb8", "#9d7862", "#c3bfb4"];
const FLAT_WALLS = ["#dcd2bd", "#c8ccca", "#d9c2a4", "#e4e0d5", "#cfc6b4"];
const TRADE_WALLS = ["#b9beb9", "#c9bda8", "#a9b3b8", "#d3cec2", "#a56a52"];
const pick = (list: readonly string[], seed: number): string =>
  list[Math.floor(seed * list.length) % list.length] ?? "#d8cdb8";

// The mapped use of a building (OSM) and its height choose the family; the colour is staging.
export function neighbourStyle(
  building: SpatialBuilding,
  palette: IslandPalette,
  seed: number,
): FacadeStyle {
  const { kind, height } = building,
    base = {
      tone: tint(palette, "#8a6a55"),
      trim: tint(palette, "#ece6d8"),
      accent: null,
      crown: 0,
      frame: false,
    };
  if (SCHOOLS.has(kind))
    return {
      ...base,
      wall: tint(palette, seed > 0.5 ? "#d9b48c" : "#e2d6bd"),
      roof: tint(palette, "#6b9a80"),
      foot: FOOT.none,
      relief: 0.22,
      front: LAYOUT.school,
      rear: LAYOUT.school,
      side: LAYOUT.plain,
    };
  if (kind === "apartments" || (HOMES.has(kind) && height > 24)) {
    if (height >= 120) return coreStyle("tower", palette);
    if (height <= 16)
      return {
        ...base,
        wall: tint(palette, pick(VILLA_WALLS, seed)),
        roof: tint(palette, "#5f9478"),
        foot: FOOT.none,
        relief: 0,
        front: LAYOUT.villa,
        rear: LAYOUT.villa,
        side: LAYOUT.villa,
      };
    return {
      ...base,
      wall: tint(palette, pick(FLAT_WALLS, seed)),
      roof: tint(palette, seed > 0.6 ? "#5f9478" : "#a3a79f"),
      foot: FOOT.none,
      relief: 0.24,
      front: LAYOUT.living,
      rear: LAYOUT.back,
      side: LAYOUT.gable,
    };
  }
  if (TRADE.has(kind))
    return {
      ...base,
      wall: tint(palette, pick(TRADE_WALLS, seed)),
      roof: tint(palette, "#9fa39c"),
      foot: FOOT.shops,
      relief: 0,
      front: height > 45 ? LAYOUT.curtain : LAYOUT.ribbon,
      rear: LAYOUT.villa,
      side: height > 45 ? LAYOUT.curtain : LAYOUT.ribbon,
    };
  return {
    ...base,
    wall: tint(palette, pick(VILLA_WALLS, seed)),
    roof: tint(palette, seed > 0.35 ? "#5f9478" : "#a3a79f"),
    foot: FOOT.none,
    relief: 0,
    front: LAYOUT.villa,
    rear: LAYOUT.villa,
    side: LAYOUT.villa,
  };
}
