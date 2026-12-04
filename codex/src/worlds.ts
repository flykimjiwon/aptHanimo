import ky from "ky";
import { z } from "zod";

// One id for every walkable world. The three reference complexes keep their short ids;
// worlds generated from open data use the lower-cased Seoul OA-15818 complex code.
export const worldIdSchema = z.string().regex(/^(xi|haiver|cherbo|a\d{8})$/);
export type WorldId = z.infer<typeof worldIdSchema>;
export const REFERENCE_WORLD_IDS: readonly WorldId[] = ["xi", "haiver", "cherbo"];
const nearSchema = z
  .object({ name: z.string().min(1), metres: z.number().int().nonnegative() })
  .optional();
export const worldEntrySchema = z.object({
  id: worldIdSchema,
  name: z.string().min(1),
  district: z.string().min(1),
  address: z.string().min(1),
  households: z.number().int().nonnegative(),
  buildings: z.number().int().nonnegative(),
  approved: z.string(),
  // reference: boundary checked against a third-party map during the October research.
  // open: generated from OpenStreetMap and Seoul open data only, not checked on site.
  basis: z.enum(["reference", "open"]),
  coreBuildings: z.number().int().positive(),
  catalogId: z.string().min(1),
  checked: z.iso.date(),
  // Straight-line metres from the complex centre to the nearest named place in the world
  // data. Not a walking distance, and a school listed here is not the assigned school.
  near: z.object({ station: nearSchema, school: nearSchema, park: nearSchema, mart: nearSchema }),
});
export const worldIndexSchema = z.object({
  updated: z.iso.date(),
  worlds: z.array(worldEntrySchema).min(1),
});
export type WorldEntry = z.infer<typeof worldEntrySchema>;
export type WorldIndex = z.infer<typeof worldIndexSchema>;

export async function loadWorldIndex(): Promise<WorldIndex> {
  return worldIndexSchema.parse(
    await ky.get("/worlds/index.json", { retry: 2, timeout: 15_000 }).json<unknown>(),
  );
}
export function worldFacts(entry: WorldEntry): string {
  const year = /^\d{4}/.exec(entry.approved)?.[0];
  return [
    entry.district,
    entry.households > 0 ? `${entry.households.toLocaleString("ko-KR")}세대` : "",
    entry.buildings > 0 ? `${entry.buildings}개 동` : "",
    year ? `${year}년 사용승인` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
