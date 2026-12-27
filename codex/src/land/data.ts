import ky from "ky";
import { z } from "zod";

// What the ground around a complex is, from OpenStreetMap (scripts/build-land.ts): the outlines
// are mapped ones, cut at the edge of the world. How each kind is coloured and planted is staging.
export const LAND_KINDS = [
  "water",
  "park",
  "wood",
  "grass",
  "pitch",
  "playground",
  "school",
] as const;
export type LandKind = (typeof LAND_KINDS)[number];
// What a pitch is made of, when the map says so.
export const SURFACES = ["turf", "sand", "hard"] as const;
export type Surface = (typeof SURFACES)[number];

const point = z.tuple([z.number().finite(), z.number().finite()]),
  ring = z.array(point).min(3);
export const landSchema = z.object({
  source: z.url(),
  osmBase: z.string(),
  areas: z.array(
    z.object({
      id: z.string().regex(/^(way|relation)\/\d+(#\d+)?$/),
      kind: z.enum(LAND_KINDS),
      // Without a closing point.
      ring,
      holes: z.array(ring),
      name: z.string().min(1).optional(),
      surface: z.enum(SURFACES).nullable().optional(),
    }),
  ),
  // Water drawn as a line only. The map rarely says how wide it is: `width` is an assumed one.
  streams: z.array(
    z.object({
      id: z.string().regex(/^way\/\d+$/),
      points: z.array(point).min(2),
      width: z.number().positive(),
    }),
  ),
});
export type Land = z.infer<typeof landSchema>;
export type LandArea = Land["areas"][number];
export const NO_LAND: Land = {
  source: "https://www.openstreetmap.org/copyright",
  osmBase: "",
  areas: [],
  streams: [],
};
// Water is collected this many metres past the edge of the world: a river goes on.
export const WATER_PAD = 350;
// Assumed widths in metres, by what the map calls the line.
export const STREAM_WIDTH: Readonly<Record<string, number>> = { stream: 3, canal: 6, river: 10 };

export function landKind(tags: Readonly<Record<string, string>>): LandKind | null {
  const { natural, waterway, leisure, landuse, amenity } = tags;
  if (natural === "water" || waterway === "riverbank") return "water";
  if (landuse === "reservoir" || landuse === "basin") return "water";
  if (leisure === "pitch" || leisure === "track") return "pitch";
  if (leisure === "playground") return "playground";
  if (natural === "wood" || landuse === "forest") return "wood";
  if (leisure === "park" || leisure === "garden" || leisure === "nature_reserve") return "park";
  if (landuse === "recreation_ground" || landuse === "village_green") return "park";
  if (natural === "scrub" || natural === "grassland" || leisure === "golf_course") return "grass";
  if (landuse === "grass" || landuse === "meadow") return "grass";
  if (amenity && ["school", "kindergarten", "university", "college"].includes(amenity))
    return "school";
  return null;
}
const SURFACE: Readonly<Record<string, Surface>> = {
  grass: "turf",
  artificial_turf: "turf",
  sand: "sand",
  dirt: "sand",
  earth: "sand",
  ground: "sand",
  clay: "sand",
  fine_gravel: "sand",
  asphalt: "hard",
  concrete: "hard",
  paved: "hard",
  tartan: "hard",
  acrylic: "hard",
  rubber: "hard",
};
// Null when the map does not say, or says something this does not know.
export function surfaceOf(tags: Readonly<Record<string, string>>): Surface | null {
  for (const word of (tags.surface ?? "").split(/[/;,]/)) {
    const known = SURFACE[word.trim()];
    if (known) return known;
  }
  return null;
}

// The ground stays plain when the file cannot be read.
export async function loadLand(world: string): Promise<Land> {
  try {
    return landSchema.parse(
      await ky.get(`/land/${world}.json`, { retry: 1, timeout: 15_000 }).json<unknown>(),
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return NO_LAND;
  }
}
