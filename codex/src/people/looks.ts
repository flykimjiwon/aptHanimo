import { z } from "zod";

// How people are drawn. Each look is a complete set of models with the same names, bones and
// clips, so a group does not care which one it is made of. Another look is another entry here
// and another folder of models.
export const LOOKS = {
  // Three heads tall. The heads are wide, so people who walk together stand further apart.
  // `fill` is light of their own, as a share of full daylight: a big round face turned away
  // from the sun would otherwise go dull.
  chibi: { label: "3등신", root: "/models/people/chibi/", spacing: 1.25, fill: 0.16 },
  real: { label: "실제 비율", root: "/models/people/", spacing: 1, fill: 0 },
} as const;
export type Look = keyof typeof LOOKS;
export const lookSchema = z.enum(["chibi", "real"]);
export const DEFAULT_LOOK: Look = "chibi";
