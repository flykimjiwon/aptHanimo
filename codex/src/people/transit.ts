import ky from "ky";
import { z } from "zod";

// Real bus stops and subway entrances from OpenStreetMap (scripts/build-transit.ts).
// `ref` is the stop number or the exit number as mapped; empty when the map has none.
const placeSchema = z.object({
  id: z.string().regex(/^node\/\d+$/),
  name: z.string().min(1),
  ref: z.string(),
  position: z.tuple([z.number().finite(), z.number().finite()]),
});
const worldTransitSchema = z.object({
  bus: z.array(placeSchema),
  subway: z.array(placeSchema),
});
export const transitSchema = z.object({
  source: z.url(),
  osmBase: z.string(),
  rawSha256: z.string().length(64),
  worlds: z.record(z.string(), worldTransitSchema),
});
export type TransitPlace = z.infer<typeof placeSchema>;
export type WorldTransit = z.infer<typeof worldTransitSchema>;
export const NO_TRANSIT: WorldTransit = { bus: [], subway: [] };

let pending: Promise<z.infer<typeof transitSchema>> | null = null;
export async function loadTransit(world: string): Promise<WorldTransit> {
  pending ??= ky
    .get("/worlds/transit.json", { retry: 1, timeout: 15_000 })
    .json<unknown>()
    .then((value) => transitSchema.parse(value));
  try {
    return (await pending).worlds[world] ?? NO_TRANSIT;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    pending = null;
    return NO_TRANSIT;
  }
}
