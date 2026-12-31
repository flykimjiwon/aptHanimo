import { expect, test } from "bun:test";
import { Box3, type Mesh } from "three";
import { applyLevels } from "../island/levels";
import { PALETTES } from "../island/palettes";
import { parseSpatial } from "../spatial/load";
import type { SpatialWorld, XY } from "../spatial/types";
import { NO_STREET, spanKind, streetSchema } from "./data";
import { RoadMap, wayOf } from "./roads";
import { spanScenery } from "./span-scenery";
import { LOW, OVER_ROAD, Spans } from "./spans";

const root = `${import.meta.dir}/../../public`,
  xi = parseSpatial(await Bun.file(`${root}/worlds/xi.json`).json()),
  like = xi.paths[0] as SpatialWorld["paths"][number],
  path = (
    id: string,
    kind: SpatialWorld["paths"][number]["kind"],
    points: readonly XY[],
    width = 3,
  ): SpatialWorld["paths"][number] => ({ ...like, id: `${id}-0`, kind, width, points }),
  // A 12 m road from west to east. Way 2 crosses it from south to north, way 3 keeps beside it,
  // way 4 passes under it further east.
  road = path(
    "way/1",
    "road",
    [
      [-80, 0],
      [80, 0],
    ],
    12,
  ),
  over = path("way/2", "footpath", [
    [0, -20],
    [0, 20],
  ]),
  beside = path("way/3", "footpath", [
    [-60, 8],
    [-20, 8],
  ]),
  under = path("way/4", "footpath", [
    [50, -15],
    [50, 15],
  ]),
  flat = (): number => 0,
  world = (...paths: SpatialWorld["paths"][number][]): SpatialWorld => ({
    ...xi,
    buildings: [],
    paths: [road, ...paths],
  }),
  spansOf = (
    data: SpatialWorld,
    bridges: readonly string[],
    tunnels: readonly string[] = [],
  ): Spans => new Spans(data, { bridges: [...bridges], tunnels: [...tunnels] }, new RoadMap(data));

test("only a way mapped over or under something is a footbridge or an underpass", () => {
  expect(spanKind({ highway: "footway", bridge: "yes" })).toBe("bridge");
  expect(spanKind({ highway: "footway", bridge: "viaduct" })).toBe("bridge");
  expect(spanKind({ highway: "footway", tunnel: "yes" })).toBe("tunnel");
  // A boardwalk lies on the ground and a passage through a building is not below ground.
  expect(spanKind({ highway: "footway", bridge: "boardwalk" })).toBeNull();
  expect(spanKind({ highway: "footway", tunnel: "building_passage" })).toBeNull();
  expect(spanKind({ highway: "footway", bridge: "no", tunnel: "no" })).toBeNull();
  expect(spanKind({ highway: "footway" })).toBeNull();
  // A street file written before these were collected still reads.
  const { bridges, tunnels, spansBase, ...old } = NO_STREET;
  expect(streetSchema.parse(old)).toMatchObject({ bridges: [], tunnels: [], spansBase: "" });
  expect([bridges, tunnels, spansBase]).toEqual([[], [], ""]);
});

test("a bridge that crosses a road is high and comes down by stairs at both ends", () => {
  const [deck] = spansOf(world(over), ["way/2"]).pieces;
  expect(deck).toMatchObject({ kind: "deck", top: OVER_ROAD, rise: [0, 0] });
  if (!deck) throw new RangeError("Missing deck");
  expect(deck.ramp[0]).toBeGreaterThan(5);
  expect(deck.ramp[0]).toBeLessThanOrEqual(12);
  expect(Spans.rise(deck, 0)).toBe(0);
  expect(Spans.rise(deck, deck.length)).toBe(0);
  // Level over the whole road, kerb to kerb.
  for (const along of [14, 20, 26]) expect(Spans.rise(deck, along)).toBe(OVER_ROAD);
  expect(Spans.rise(deck, deck.ramp[0] / 2)).toBeCloseTo(OVER_ROAD / 2, 5);
});

test("stairs the map shows hold the deck up and lead down from it", () => {
  const south = path("way/5", "steps", [
      [6, -26],
      [0, -20],
    ]),
    north = path("way/6", "steps", [
      [0, 20],
      [-6, 26],
    ]),
    pieces = spansOf(world(over, south, north), ["way/2"]).pieces,
    deck = pieces.find((piece) => piece.kind === "deck"),
    stairs = pieces.filter((piece) => piece.kind === "stairs");
  expect(deck).toMatchObject({ rise: [OVER_ROAD, OVER_ROAD], ramp: [0, 0] });
  expect(stairs.map((piece) => piece.rise)).toEqual([
    [0, OVER_ROAD],
    [OVER_ROAD, 0],
  ]);
  expect(new Set(pieces.map((piece) => piece.span)).size).toBe(1);
  // Steps that do not touch a bridge stay what they were.
  const apart = path("way/7", "steps", [
    [30, 30],
    [36, 36],
  ]);
  expect(spansOf(world(over, apart), ["way/2"]).pieces).toHaveLength(1);
});

test("the pavement of a road bridge, and a bridge over no road, stay low", () => {
  const [pavement] = spansOf(world(beside), ["way/3"]).pieces;
  expect(pavement).toMatchObject({ kind: "deck", top: LOW });
  const apart = path("way/8", "footpath", [
      [-40, 40],
      [-10, 60],
    ]),
    [park] = spansOf(world(apart), ["way/8"]).pieces;
  expect(park).toMatchObject({ kind: "deck", top: LOW });
  // A low pavement that meets a footbridge does not hold it up, and is not lifted by it.
  const bent = path("way/2", "footpath", [
      [0, -20],
      [0, 9],
      [0, 20],
    ]),
    joined = path("way/9", "footpath", [
      [-40, 9],
      [0, 9],
    ]),
    pieces = spansOf(world(bent, joined), ["way/2", "way/9"]).pieces;
  expect(pieces.find((piece) => piece.way === "way/9")?.top).toBe(LOW);
  expect(pieces.find((piece) => piece.way === "way/2")).toMatchObject({
    top: OVER_ROAD,
    rise: [0, 0],
  });
  // Another bridge way that carries on from its end is the same bridge: it stays up there and
  // comes down at its own far end.
  const onward = path("way/10", "footpath", [
      [0, 20],
      [-40, 30],
    ]),
    long = spansOf(world(over, onward), ["way/2", "way/10"]).pieces;
  expect(long.find((piece) => piece.way === "way/2")).toMatchObject({ rise: [0, OVER_ROAD] });
  expect(long.find((piece) => piece.way === "way/10")).toMatchObject({
    top: OVER_ROAD,
    rise: [OVER_ROAD, 0],
  });
});

test("walking over a bridge is a climb; passing under it is not", () => {
  const spans = spansOf(world(over, under), ["way/2"], ["way/4"]),
    across = spans.along(
      [
        [-10, -24],
        [0, -20],
        [0, 20],
        [10, 24],
      ],
      flat,
    );
  expect(across).toMatchObject({ bridges: 1, tunnels: 0 });
  expect(across.climb).toBeCloseTo(OVER_ROAD, 1);
  const start = Math.hypot(10, 4);
  expect(across.level(start + 20)).toBeCloseTo(OVER_ROAD, 2);
  expect(across.level(start + 2)).toBeGreaterThan(0.5);
  expect(across.level(start + 2)).toBeLessThan(OVER_ROAD);
  expect(across.level(2)).toBeNull();
  expect(across.level(start + 45)).toBeNull();
  // Along the pavement of the road, straight through under the deck.
  const beneath = spans.along(
    [
      [-30, 7],
      [30, 7],
    ],
    flat,
  );
  expect(beneath).toMatchObject({ bridges: 0, tunnels: 0, climb: 0 });
  expect(beneath.level(30)).toBeNull();
  // Through the underpass: counted, and people stay where the ground is drawn.
  const through = spans.along(
    [
      [50, -18],
      [50, 18],
    ],
    flat,
  );
  expect(through).toMatchObject({ bridges: 0, tunnels: 1, climb: 0 });
  expect(through.level(18)).toBeNull();
  // A low bridge is walked like any path.
  const low = spansOf(world(beside), ["way/3"]).along(
    [
      [-60, 8],
      [-20, 8],
    ],
    flat,
  );
  expect(low).toMatchObject({ bridges: 0, tunnels: 0 });
  expect(low.level(20)).toBeCloseTo(LOW, 2);
});

test("a bridge is drawn with stairs, railings and piers, an underpass as a mark on the ground", () => {
  const data = world(over, under),
    roads = new RoadMap(data),
    spans = spansOf(data, ["way/2"], ["way/4"]),
    setting = {
      palette: PALETTES.garden,
      heightAt: flat,
      drawn: () => true,
      paved: (p: XY) => roads.paved(p),
    },
    group = spanScenery(spans, setting),
    named = (name: string): Mesh => group.getObjectByName(name) as Mesh,
    box = (name: string): Box3 => new Box3().setFromObject(named(name));
  expect(group.children.map((child) => child.name).sort()).toEqual([
    "span-marks",
    "span-rails",
    "span-solid",
  ]);
  // The deck is OVER_ROAD up, the gates of the underpass lower; railings stand on the deck.
  expect(box("span-solid").max.y).toBeCloseTo(OVER_ROAD, 2);
  expect(box("span-rails").max.y).toBeCloseTo(OVER_ROAD + 1.1, 1);
  expect(box("span-marks").max.y).toBeLessThan(0.2);
  // No pier stands on the asphalt.
  const solid = named("span-solid").geometry.getAttribute("position");
  for (let i = 0; i < solid.count; i++) {
    const p: XY = [solid.getX(i), solid.getZ(i)];
    if (solid.getY(i) < 0 && Math.abs(p[0]) < 2) expect(roads.paved(p)).toBe(false);
  }
  // Railings are left out from far away.
  applyLevels(group, 1);
  expect(named("span-rails").visible).toBe(false);
  applyLevels(group, 6);
  expect(named("span-rails").visible).toBe(true);
  // Outside the drawn ground nothing is built.
  expect(spanScenery(spans, { ...setting, drawn: () => false }).children).toHaveLength(0);
});

test("every collected footbridge and underpass is a walked way of its world", async () => {
  let bridges = 0,
    tunnels = 0;
  for await (const file of new Bun.Glob("*.json").scan(`${root}/street`)) {
    const street = streetSchema.parse(await Bun.file(`${root}/street/${file}`).json()),
      data = parseSpatial(await Bun.file(`${root}/worlds/${file}`).json()),
      walked = new Set(
        data.paths.filter((item) => item.kind !== "road").map((item) => wayOf(item.id)),
      );
    for (const id of [...street.bridges, ...street.tunnels]) expect(walked.has(id)).toBe(true);
    expect(street.bridges.filter((id) => street.tunnels.includes(id))).toEqual([]);
    expect(street.spansBase).toMatch(/^\d{4}-\d\d-\d\dT/);
    bridges += street.bridges.length;
    tunnels += street.tunnels.length;
  }
  expect(bridges).toBeGreaterThan(50);
  expect(tunnels).toBeGreaterThan(30);
  // The first complex: two footbridges over its own roads, each with mapped stairs.
  const street = streetSchema.parse(await Bun.file(`${root}/street/xi.json`).json()),
    pieces = new Spans(xi, street, new RoadMap(xi)).pieces;
  expect(pieces.filter((piece) => piece.kind === "deck" && piece.top === OVER_ROAD)).toHaveLength(
    2,
  );
  expect(pieces.filter((piece) => piece.kind === "stairs")).toHaveLength(2);
});
