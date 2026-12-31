import ky from "ky";
import { z } from "zod";

// What stands along the streets, from OpenStreetMap (scripts/build-street.ts). Positions are
// mapped ones. Shops carry only their kind; no business names are kept or drawn.
export const SHOP_KINDS = [
  "카페",
  "음식점",
  "치킨·분식",
  "호프",
  "편의점",
  "마트",
  "빵집",
  "과일·식품",
  "약국",
  "병원",
  "치과",
  "동물병원",
  "은행",
  "우체국",
  "학원",
  "어린이집",
  "부동산",
  "미용실",
  "피부·네일",
  "화장품",
  "세탁소",
  "꽃집",
  "문구·서점",
  "옷가게",
  "안경",
  "휴대폰",
  "자전거",
  "자동차 정비",
  "상점",
] as const;
export type ShopKind = (typeof SHOP_KINDS)[number];

const point = z.tuple([z.number().finite(), z.number().finite()]),
  id = z.string().regex(/^(node|way)\/\d+$/);
export const streetSchema = z.object({
  source: z.url(),
  osmBase: z.string(),
  crossings: z.array(z.object({ id, position: point, signals: z.boolean() })),
  signals: z.array(z.object({ id, position: point })),
  parking: z.array(z.object({ id, ring: z.array(point).min(3) })),
  shops: z.array(z.object({ id, kind: z.enum(SHOP_KINDS), position: point })),
  oneway: z.array(z.string()),
  // Mapped ways for people on foot that pass over a road or under it, by the id of the way, and
  // the date of the map they were read from. Their heights are not in the map.
  bridges: z.array(z.string()).default([]),
  tunnels: z.array(z.string()).default([]),
  spansBase: z.string().default(""),
});
// Whether a mapped way passes over or under what it crosses. A boardwalk lies on the ground and
// a passage through a building is at street level, so neither counts.
export function spanKind(tags: Readonly<Record<string, string>>): "bridge" | "tunnel" | null {
  const { bridge, tunnel } = tags;
  if (tunnel && tunnel !== "no" && tunnel !== "building_passage") return "tunnel";
  if (bridge && bridge !== "no" && bridge !== "boardwalk") return "bridge";
  return null;
}
export type Street = z.infer<typeof streetSchema>;
export type StreetShop = Street["shops"][number];
export const NO_STREET: Street = {
  source: "https://www.openstreetmap.org/copyright",
  osmBase: "",
  crossings: [],
  signals: [],
  parking: [],
  shops: [],
  oneway: [],
  bridges: [],
  tunnels: [],
  spansBase: "",
};

const AMENITY: Readonly<Record<string, ShopKind>> = {
  cafe: "카페",
  restaurant: "음식점",
  fast_food: "치킨·분식",
  bar: "호프",
  pub: "호프",
  pharmacy: "약국",
  bank: "은행",
  clinic: "병원",
  doctors: "병원",
  dentist: "치과",
  veterinary: "동물병원",
  kindergarten: "어린이집",
  childcare: "어린이집",
  prep_school: "학원",
  language_school: "학원",
  music_school: "학원",
  post_office: "우체국",
};
const SHOP: Readonly<Record<string, ShopKind>> = {
  coffee: "카페",
  convenience: "편의점",
  supermarket: "마트",
  grocery: "마트",
  department_store: "마트",
  mall: "마트",
  bakery: "빵집",
  pastry: "빵집",
  confectionery: "빵집",
  greengrocer: "과일·식품",
  butcher: "과일·식품",
  seafood: "과일·식품",
  deli: "과일·식품",
  hairdresser: "미용실",
  beauty: "피부·네일",
  nail_salon: "피부·네일",
  cosmetics: "화장품",
  laundry: "세탁소",
  dry_cleaning: "세탁소",
  florist: "꽃집",
  stationery: "문구·서점",
  books: "문구·서점",
  clothes: "옷가게",
  shoes: "옷가게",
  tailor: "옷가게",
  optician: "안경",
  mobile_phone: "휴대폰",
  bicycle: "자전거",
  car_repair: "자동차 정비",
  tyres: "자동차 정비",
  car_parts: "자동차 정비",
};
// The kind written on a sign, or null for something that is not (or no longer) a shop.
export function shopKind(tags: Readonly<Record<string, string>>): ShopKind | null {
  if (tags.office === "estate_agent" || tags.shop === "estate_agent") return "부동산";
  if (tags.amenity) return AMENITY[tags.amenity] ?? null;
  if (!tags.shop || tags.shop === "no" || tags.shop === "vacant") return null;
  return SHOP[tags.shop] ?? "상점";
}

// Streets are drawn without these details when the file cannot be read.
export async function loadStreet(world: string): Promise<Street> {
  try {
    return streetSchema.parse(
      await ky.get(`/street/${world}.json`, { retry: 1, timeout: 15_000 }).json<unknown>(),
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return NO_STREET;
  }
}
