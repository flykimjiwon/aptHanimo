// What a building is called on screen.
export type BuildingLabel = {
  // Short text for the badge on its roof; empty when the map gives the building no name.
  readonly badge: string;
  readonly full: string;
  readonly kind: "number" | "name" | "none";
};

// Buildings that the map leaves unnamed were numbered in the order they were read. That order
// is not a building number, so it is never shown as one.
export function buildingLabel(name: string): BuildingLabel {
  const unnamed = /^건물 (\d+)$/.exec(name);
  if (unnamed) return { badge: "", full: `번호 없는 동 (${unnamed[1]})`, kind: "none" };
  const numbered = /^(\d+[A-Za-z]?)동?(?: \(\d+\))?$/.exec(name);
  if (numbered?.[1]) return { badge: numbered[1], full: `${numbered[1]}동`, kind: "number" };
  return { badge: name, full: name, kind: "name" };
}
