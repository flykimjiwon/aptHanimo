import type { Group } from "three";
import type { Outfit } from "../people/looks";
import type { PeopleLibrary } from "../people/models";
import { dressed, PARTIES, type PeopleId } from "../people/parties";
import { PartyView } from "../people/party";
import { Buddy } from "./buddy";
import type { Pose, Preferences } from "./options";

export type CompanionFrame = {
  readonly pose: Pose;
  readonly time: number;
  readonly delta: number;
  readonly distance: number;
  readonly moved: number;
  readonly moving: boolean;
  readonly reduced: boolean;
};
// Whoever walks through the model: the small friend or real-sized people.
export type Companion = {
  readonly group: Group;
  // Metres per second at real speed. Null keeps the small friend's own model speed.
  readonly pace: number | null;
  readonly height: number;
  animate(frame: CompanionFrame): void;
  dispose(): void;
};

export function buddyCompanion(preferences: Preferences): Companion {
  const buddy = new Buddy(preferences.buddy, preferences.species);
  return {
    group: buddy.group,
    pace: null,
    height: 4,
    animate: (frame) => buddy.animate(frame),
    dispose: () => buddy.dispose(),
  };
}
export function peopleCompanion(
  library: PeopleLibrary,
  id: PeopleId,
  outfit: Outfit = "a",
): Companion {
  const view = new PartyView(library, dressed(PARTIES[id].members, outfit));
  return {
    group: view.group,
    pace: PARTIES[id].speed / 60,
    height: view.tallest,
    animate: (frame) => view.animate(frame),
    dispose: () => view.dispose(),
  };
}
