import { z } from "zod";
import type { Outfit } from "./looks";

// Who is walking. `x` is metres to the left of the group, `z` metres ahead.
export type Gait = "walk" | "push" | "hold_l" | "hold_r";
export type Member = {
  readonly model: string;
  readonly x: number;
  readonly z: number;
  readonly gait: Gait;
  // Follows another member: the stroller at the handle, the dog on the leash.
  readonly tied?: { readonly to: number; readonly by: "handle" | "leash" };
  // Clothes in another colour, where the model has them; left out for what it comes with.
  readonly outfit?: Outfit;
};
export type Party = {
  readonly label: string;
  // Metres per minute on the flat. These are planning assumptions, not measurements.
  readonly speed: number;
  readonly wheels: boolean;
  readonly members: readonly Member[];
};
const at = (model: string, x: number, z = 0, gait: Gait = "walk"): Member => ({
  model,
  x,
  z,
  gait,
});

export const PARTIES = {
  couple: {
    label: "커플",
    speed: 72,
    wheels: false,
    members: [at("man", 0.27, 0, "hold_r"), at("woman", -0.27, 0, "hold_l")],
  },
  baby: {
    label: "유모차 부부",
    speed: 50,
    wheels: true,
    members: [
      at("mom", -0.4, 0, "push"),
      { ...at("stroller", 0), tied: { to: 0, by: "handle" } },
      at("dad", 0.45, 0.05),
    ],
  },
  family: {
    label: "아이 둘 가족",
    speed: 55,
    wheels: false,
    members: [
      at("mom", 0, 0, "hold_l"),
      at("girl", 0.54, 0, "hold_r"),
      at("man", -0.85, -0.1),
      at("boy", -0.35, 1.05),
    ],
  },
  elders: {
    label: "노부부",
    speed: 48,
    wheels: false,
    members: [at("grandma", 0.36, 0.05), at("grandpa", -0.32)],
  },
  dog: {
    label: "강아지 산책",
    speed: 65,
    wheels: false,
    members: [at("walker", 0), { ...at("dog", -0.55, 1.15), tied: { to: 0, by: "leash" } }],
  },
  worker: { label: "혼자 출근", speed: 80, wheels: false, members: [at("worker", 0)] },
  student: { label: "혼자 통학", speed: 72, wheels: false, members: [at("student", 0)] },
} as const satisfies Record<string, Party>;
export type PeopleId = keyof typeof PARTIES;
export type PartyId = PeopleId | "buddy";
export const PARTY_IDS = [
  "couple",
  "baby",
  "family",
  "elders",
  "dog",
  "worker",
  "student",
  "buddy",
] as const satisfies readonly PartyId[];
export const partySchema = z.enum(PARTY_IDS);
export const BUDDY_LABEL = "작은 친구";
export const BUDDY_SPEED = 72;
export const partyLabel = (id: PartyId): string =>
  id === "buddy" ? BUDDY_LABEL : PARTIES[id].label;
export const partySpeed = (id: PartyId): number =>
  id === "buddy" ? BUDDY_SPEED : PARTIES[id].speed;
export const partyWheels = (id: PartyId): boolean => id !== "buddy" && PARTIES[id].wheels;

// Passers-by. The mix is staging, not a statistic about who lives here. In one round no person
// appears twice: two copies of one face in the same street would give the scene away.
export const PASSERS: readonly (readonly Member[])[] = [
  PARTIES.elders.members,
  [at("worker", 0)],
  PARTIES.couple.members,
  [at("student", 0)],
  PARTIES.baby.members,
  [at("walker", 0), { ...at("puppy", -0.5, 0.8), tied: { to: 0, by: "leash" } }],
  [at("girl", 0.35), at("boy", -0.35, 0.2)],
];
const WEAR: readonly Outfit[] = ["a", "b", "c"];
// The same group in other clothes.
export const dressed = (members: readonly Member[], outfit: Outfit): readonly Member[] =>
  outfit === "a" ? members : members.map((member) => ({ ...member, outfit }));
export type PasserGroup = { readonly members: readonly Member[]; readonly speed: number };
// Passers-by for one place. Which clothes each group wears follows from the place's name, so a
// complex looks the same on every visit and not like the next one. A large complex gets a second
// round of the same people, and nobody there wears what their first copy wears.
export function passers(seed: string, count: number): PasserGroup[] {
  return Array.from({ length: Math.min(count, PASSERS.length * WEAR.length) }, (_, i) => {
    const group = i % PASSERS.length,
      round = Math.floor(i / PASSERS.length),
      members = PASSERS[group] ?? [];
    let state = 2166136261;
    for (const letter of `${seed}:${group}`)
      state = Math.imul(state ^ letter.charCodeAt(0), 16777619);
    return {
      members: dressed(members, WEAR[((state >>> 8) + round) % WEAR.length] ?? "a"),
      speed:
        Object.values(PARTIES).find((p) => (p.members as readonly unknown[]) === members)?.speed ??
        66,
    };
  });
}
// How many groups pass by: one round everywhere, more where the grounds are wide. `area` is the
// rectangle around the complex in square metres.
export const passerGroups = (area: number): number =>
  Math.min(12, PASSERS.length + Math.floor(area / 80000));

// Metres each member covers in one walk cycle. People hand in hand share one stride, so they
// stay in step; when every one of them brings a stride made for holding hands, each keeps their
// own: partners were then given the same one, and a parent and a small child, who cannot share
// one without their feet sliding, each take their own steps.
export function strides(
  members: readonly {
    readonly stride: number;
    readonly paced: boolean;
    readonly holding: boolean;
  }[],
): number[] {
  const holding = members.filter((member) => member.holding),
    shared =
      holding.length && !holding.every((member) => member.paced)
        ? holding.reduce((sum, member) => sum + member.stride, 0) / holding.length
        : null;
  return members.map((member) => (member.holding && shared !== null ? shared : member.stride));
}

// Time = distance ÷ assumed speed + one minute per 10 m climbed (Naismith's rule of thumb).
export function walkMinutes(metres: number, climb: number, speed: number): number {
  return Math.max(1, Math.ceil(metres / speed + climb / 10));
}
