import { expect, test } from "bun:test";
import { parseSpatial } from "./load";
import { buildingLabel } from "./names";

test("a building number is shown as the map gives it, and never made up", () => {
  expect(buildingLabel("101동")).toEqual({ badge: "101", full: "101동", kind: "number" });
  expect(buildingLabel("210동 (2)")).toMatchObject({ badge: "210", full: "210동" });
  expect(buildingLabel("D TOWER")).toEqual({ badge: "D TOWER", full: "D TOWER", kind: "name" });
  // "건물 14" is the fourteenth building that was read, not building 14.
  expect(buildingLabel("건물 14")).toEqual({ badge: "", full: "번호 없는 동 (14)", kind: "none" });
});
test("every building of every complex gets a label", async () => {
  const { worlds } = (await Bun.file("public/worlds/index.json").json()) as {
    worlds: { id: string }[];
  };
  let unnamed = 0;
  for (const { id } of worlds) {
    const world = parseSpatial(await Bun.file(`public/worlds/${id}.json`).json());
    for (const building of world.buildings.filter((b) => b.kind === "core")) {
      const label = buildingLabel(building.name);
      expect(label.full.length).toBeGreaterThan(0);
      if (label.kind === "none") unnamed++;
      else expect(label.badge).not.toMatch(/^건물/);
    }
  }
  expect(unnamed).toBeGreaterThan(0);
});
