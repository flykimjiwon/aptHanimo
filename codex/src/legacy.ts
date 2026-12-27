// Address parameters of the older life-zone map. A link with any of them still opens that map,
// so the village must never write these names into its own address.
export const LEGACY_KEYS = [
  "character",
  "building",
  "map",
  "view",
  "mode",
  "party",
  "layer",
  "room",
  "legacy",
] as const;
export const isLegacy = (query: URLSearchParams): boolean =>
  LEGACY_KEYS.some((key) => query.has(key));
