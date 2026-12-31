import { z } from "zod";

// How people are drawn. Each look is a complete set of models with the same names, bones and
// clips, so a group does not care which one it is made of. Another look is another entry here
// and another folder of models.
export const LOOKS = {
  // Three heads tall. The heads are wide, so people who walk together stand further apart.
  // `fill` is light of their own, as a share of full daylight: a big round face turned away
  // from the sun would otherwise go dull.
  chibi: { label: "3등신", root: "/models/people/chibi/", spacing: 1.25, fill: 0.16, outfits: 3 },
  real: { label: "실제 비율", root: "/models/people/", spacing: 1, fill: 0, outfits: 1 },
} as const;
export type Look = keyof typeof LOOKS;
export const lookSchema = z.enum(["chibi", "real"]);
export const DEFAULT_LOOK: Look = "chibi";

// The same people in clothes of other colours: one more picture laid over the same model, so
// faces, shapes and steps stay what they are. "a" is what the models come with; which people
// have the others is written in the look's people.json.
export const OUTFITS = { a: "기본 옷", b: "다른 색 1", c: "다른 색 2" } as const;
export type Outfit = keyof typeof OUTFITS;
export const outfitSchema = z.enum(["a", "b", "c"]);
export const DEFAULT_OUTFIT: Outfit = "a";
