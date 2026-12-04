import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { parseSpatial } from "../spatial/load";
import {
  buildingHeight,
  buildOpenWorld,
  type CatalogRow,
  chooseBoundary,
  clipPolyline,
  dongName,
  elementRings,
  type LonLat,
  localize,
  nameSimilarity,
  type OsmElement,
  qualityProblems,
  siteFrame,
} from "./open-world";
import { decodeRgbPng, elevationGrid } from "./terrarium";

const ORIGIN: LonLat = [127.03, 37.56];
const METRE_LAT = 1 / 111_320,
  METRE_LON = 1 / (111_320 * Math.cos((37.56 * Math.PI) / 180));
// A closed square in metres around a local centre, expressed as OSM geometry.
function square(x: number, z: number, half: number): { lon: number; lat: number }[] {
  const corner = (dx: number, dz: number) => ({
    lon: ORIGIN[0] + (x + dx) * METRE_LON,
    lat: ORIGIN[1] - (z + dz) * METRE_LAT,
  });
  return [
    corner(-half, -half),
    corner(half, -half),
    corner(half, half),
    corner(-half, half),
    corner(-half, -half),
  ];
}
const way = (
  id: number,
  geometry: { lon: number; lat: number }[],
  tags: Record<string, string>,
): OsmElement => ({ type: "way", id, geometry, tags });
const row: CatalogRow = {
  id: "A00000001",
  name: "한바퀴마을아파트",
  district: "성동구",
  dong: "행당동",
  address: "서울특별시 성동구 시험로 1",
  households: 400,
  buildings: 3,
  approved: "2010-05-01",
  longitude: ORIGIN[0],
  latitude: ORIGIN[1],
  url: "https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do",
};

test("projection matches the reference worlds: east is +X, north is -Z, metres", () => {
  expect(localize(ORIGIN, ORIGIN)).toEqual([0, 0]);
  const [x, z] = localize([ORIGIN[0] + 100 * METRE_LON, ORIGIN[1] + 50 * METRE_LAT], ORIGIN);
  expect(x).toBeCloseTo(100, 1);
  expect(z).toBeCloseTo(-50, 1);
});
test("complex names match across spacing and the 아파트 suffix, not across different complexes", () => {
  expect(nameSimilarity("왕십리 자이 아파트", "왕십리자이")).toBe(1);
  expect(nameSimilarity("", "왕십리자이")).toBe(0);
  // OSM prefixes the redevelopment district; still the same complex.
  expect(nameSimilarity("텐즈힐1단지", "왕십리뉴타운1구역텐즈힐아파트")).toBeGreaterThanOrEqual(
    0.2,
  );
  // Different phase numbers are different complexes however similar the rest is.
  expect(nameSimilarity("텐즈힐1단지", "텐즈힐 2단지")).toBe(0);
  expect(nameSimilarity("신금호파크자이1단지", "신금호파크자이2단지")).toBe(0);
  // A brand-only name must not count as a full match for every complex of that brand.
  expect(nameSimilarity("래미안하이리버", "래미안")).toBeLessThan(0.75);
  expect(nameSimilarity("래미안옥수리버젠", "옥수파크힐스")).toBeLessThan(0.2);
});
test("the boundary containing the catalog coordinate wins; a far or unrelated area is never used", () => {
  const home = way(1, square(0, 0, 80), { landuse: "residential", name: "한바퀴마을" });
  // Same name, but its nearest edge is 320 m away.
  const neighbour = way(2, square(400, 0, 80), {
    landuse: "residential",
    name: "한바퀴마을아파트",
  });
  expect(chooseBoundary([neighbour, home], ORIGIN, row.name)?.element.id).toBe(1);
  // No containing polygon: only a similarly named one within 200 m qualifies.
  const near = way(3, square(150, 0, 60), { landuse: "residential", name: "한바퀴마을 아파트" });
  const other = way(4, square(150, 0, 60), { landuse: "residential", name: "다른단지" });
  expect(chooseBoundary([near], ORIGIN, row.name)?.basis).toBe("nearby-name");
  expect(chooseBoundary([other], ORIGIN, row.name)).toBeNull();
  expect(chooseBoundary([neighbour], ORIGIN, row.name)).toBeNull();
  // A whole-district polygon is not a complex boundary.
  expect(
    chooseBoundary([way(5, square(0, 0, 600), { landuse: "residential" })], ORIGIN, row.name),
  ).toBeNull();
});
test("building height states its basis and never passes a default off as a measurement", () => {
  expect(buildingHeight(way(1, [], { height: "45.5" }))[0]).toBe(45.5);
  const [levels, levelSource] = buildingHeight(way(2, [], { "building:levels": "20" }));
  expect(levels).toBe(60);
  expect(levelSource).toContain("estimate");
  const [fallback, fallbackSource] = buildingHeight(way(3, [], {}));
  expect(fallback).toBe(9);
  expect(fallbackSource).toContain("not surveyed");
});
test("building numbers become dong labels; unnamed footprints are not given invented numbers", () => {
  expect(dongName(way(1, [], { name: "101" }), 1)).toBe("101동");
  expect(dongName(way(2, [], { name: "106동" }), 2)).toBe("106동");
  expect(dongName(way(3, [], { name: "힐스테이트 203동" }), 3)).toBe("203동");
  expect(dongName(way(4, [], {}), 4)).toBe("건물 4");
  // The complex name in `name`, the number in `ref`.
  expect(dongName(way(5, [], { name: "왕십리자이", ref: "101" }), 5)).toBe("101동");
  expect(dongName(way(6, [], { name: "101-2" }), 6)).toBe("101-2동");
  expect(dongName(way(7, [], { name: "관리동" }), 7)).toBe("관리동");
});
test("a relation boundary yields every outer ring, joining outers split across ways", () => {
  const [a, b, c, d] = square(0, 0, 80);
  if (!a || !b || !c || !d) throw new RangeError("Missing fixture");
  const split: OsmElement = {
    type: "relation",
    id: 20,
    tags: { landuse: "residential", name: "한바퀴마을" },
    members: [
      { role: "outer", geometry: [a, b, c] },
      // Stored in the opposite direction, as OSM members often are.
      { role: "outer", geometry: [a, d, c] },
      { role: "outer", geometry: square(400, 0, 60) },
      { role: "inner", geometry: square(0, 0, 10) },
    ],
  };
  const rings = elementRings(split);
  expect(rings).toHaveLength(2);
  // The ring that contains the catalog coordinate is chosen, not the one with most vertices.
  const choice = chooseBoundary([split], ORIGIN, row.name);
  expect(choice?.basis).toBe("contains");
  expect(choice?.ring).toHaveLength(5);
  const lons = choice?.ring.map((p) => p[0]) ?? [];
  expect(Math.min(...lons)).toBeLessThan(ORIGIN[0]);
  expect(Math.max(...lons)).toBeGreaterThan(ORIGIN[0]);
});
test("paths are clipped to the world square", () => {
  const parts = clipPolyline(
    [
      [-500, 0],
      [0, 0],
      [500, 0],
    ],
    300,
  );
  expect(parts).toHaveLength(1);
  expect(parts[0]?.[0]).toEqual([-300, 0]);
  expect(parts[0]?.at(-1)).toEqual([300, 0]);
  expect(
    clipPolyline(
      [
        [400, 400],
        [500, 500],
      ],
      300,
    ),
  ).toHaveLength(0);
});
test("a world is assembled from boundary, footprints and paths, and passes the spatial schema", () => {
  const boundary = way(10, square(0, 0, 90), { landuse: "residential", name: "한바퀴마을아파트" });
  const elements: OsmElement[] = [
    way(11, square(-40, 0, 12), { building: "apartments", name: "101", "building:levels": "15" }),
    way(12, square(40, 0, 12), { building: "apartments", name: "102동" }),
    way(9, square(0, -50, 12), { building: "apartments", name: "한바퀴마을", ref: "103" }),
    way(13, square(0, 60, 4), { building: "yes", name: "관리사무소" }),
    way(14, square(200, 0, 15), { building: "retail" }),
    way(
      15,
      [
        { lon: ORIGIN[0] - 400 * METRE_LON, lat: ORIGIN[1] - 120 * METRE_LAT },
        { lon: ORIGIN[0] + 400 * METRE_LON, lat: ORIGIN[1] - 120 * METRE_LAT },
      ],
      { highway: "residential", name: "시험로" },
    ),
    {
      type: "node",
      id: 16,
      lon: ORIGIN[0] + 150 * METRE_LON,
      lat: ORIGIN[1],
      tags: { railway: "station", name: "시험역" },
    },
    {
      type: "node",
      id: 17,
      lon: ORIGIN[0],
      lat: ORIGIN[1] + 600 * METRE_LAT,
      tags: { amenity: "school", name: "시험초등학교" },
    },
    {
      type: "node",
      id: 19,
      lon: ORIGIN[0] + 60 * METRE_LON,
      lat: ORIGIN[1],
      tags: { public_transport: "station", amenity: "ferry_terminal", name: "시험선착장" },
    },
    {
      type: "node",
      id: 18,
      lon: ORIGIN[0],
      lat: ORIGIN[1] + 1400 * METRE_LAT,
      tags: { shop: "supermarket", name: "먼마트" },
    },
  ];
  const choice = chooseBoundary([boundary], ORIGIN, row.name);
  if (!choice) throw new RangeError("Missing boundary");
  const { origin, radius } = siteFrame(choice.ring);
  expect(radius).toBe(250);
  const { world, quality, near } = buildOpenWorld({
    id: "a00000001",
    row,
    boundary: choice,
    elements,
    radius,
    origin,
    checked: "2026-12-04",
    osmBase: "2026-12-04T00:00:00Z",
    elevation: {
      columns: 2,
      rows: 2,
      values: [10, 10, 10, 10],
      source: "test",
      resolution: "test",
      status: "test",
    },
  });
  const parsed = parseSpatial(world);
  // Cores come first, ordered by dong number rather than OSM id.
  expect(parsed.buildings.slice(0, 3).map((b) => `${b.kind} ${b.name}`)).toEqual([
    "core 101동",
    "core 102동",
    "core 103동",
  ]);
  expect(parsed.buildings.find((b) => b.id === "osm-way-13")?.kind).toBe("annex");
  expect(parsed.buildings.find((b) => b.id === "osm-way-14")?.kind).toBe("retail");
  expect(parsed.buildings.find((b) => b.id === "osm-way-11")?.height).toBe(45);
  expect(parsed.paths[0]?.points[0]?.[0]).toBe(-250);
  expect(parsed.pois.map((p) => p.id)).toEqual(["home", "station"]);
  // A school 600 m away is outside the 250 m world square: reported as near, not placed on the map.
  expect(near).toEqual({
    station: { name: "시험역", metres: 150 },
    school: { name: "시험초등학교", metres: 600 },
  });
  expect(parsed.site?.source).toBe("https://www.openstreetmap.org/way/10");
  expect(parsed.sources.map((s) => s.url).join(" ")).toContain("openstreetmap.org/copyright");
  expect(quality).toMatchObject({ coreBuildings: 3, named: 3, heightTagged: 1 });
  expect(qualityProblems(quality)).toEqual([]);
});
test("the quality gate refuses worlds where OSM disagrees with the official record", () => {
  const base = {
    officialBuildings: 10,
    coreBuildings: 10,
    named: 10,
    heightTagged: 10,
    boundaryName: "한바퀴마을",
    boundaryBasis: "contains" as const,
    nameScore: 1,
    siteArea: 30_000,
  };
  expect(qualityProblems(base)).toEqual([]);
  expect(qualityProblems({ ...base, coreBuildings: 0 })).toHaveLength(1);
  expect(qualityProblems({ ...base, coreBuildings: 4 })).toHaveLength(1);
  expect(qualityProblems({ ...base, coreBuildings: 20 })).toHaveLength(1);
  expect(qualityProblems({ ...base, nameScore: 0.1 })).toHaveLength(1);
});
test("elevation follows the tile's pixels: east-west and north-south gradients land where Web Mercator puts them", async () => {
  const SCALE = 2 ** 14 * 256,
    originX = ((ORIGIN[0] + 180) / 360) * SCALE - 0.5,
    originY = ((1 - Math.asinh(Math.tan((ORIGIN[1] * Math.PI) / 180)) / Math.PI) / 2) * SCALE - 0.5,
    baseX = Math.floor(originX / 256),
    baseY = Math.floor(originY / 256);
  // Each pixel encodes its own global column (or row) as metres: R*256 + G - 32768.
  const tile = (axis: "x" | "y") => async (tileX: number, tileY: number) => {
    const pixels = new Uint8Array(256 * 256 * 3);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        pixels[(y * 256 + x) * 3] = 128 + (axis === "x" ? tileX - baseX : tileY - baseY);
        pixels[(y * 256 + x) * 3 + 1] = axis === "x" ? x : y;
      }
    return { width: 256, pixels, provenance: axis };
  };
  const SIZE = 5,
    centre = Math.floor(SIZE / 2) * SIZE + Math.floor(SIZE / 2);
  const east = await elevationGrid(ORIGIN, 250, SIZE, tile("x"));
  expect(east.values[centre]).toBeCloseTo(originX - baseX * 256, 1);
  for (let row = 0; row < SIZE; row++) {
    for (let column = 1; column < SIZE; column++)
      expect(east.values[row * SIZE + column]).toBeGreaterThan(
        east.values[row * SIZE + column - 1] ?? Number.NaN,
      );
    expect(east.values[row * SIZE]).toBeCloseTo(east.values[0] ?? Number.NaN, 1);
  }
  // 500 m across at this latitude is about 66 pixels at zoom 14.
  expect((east.values[SIZE - 1] ?? 0) - (east.values[0] ?? 0)).toBeCloseTo(
    (500 / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)) / 360) * SCALE,
    0,
  );
  const south = await elevationGrid(ORIGIN, 250, SIZE, tile("y"));
  expect(south.values[centre]).toBeCloseTo(originY - baseY * 256, 1);
  // Rows run north to south, so the pixel row grows with the grid row.
  for (let row = 1; row < SIZE; row++)
    expect(south.values[row * SIZE]).toBeGreaterThan(south.values[(row - 1) * SIZE] ?? Number.NaN);
  expect(south.provenance).toEqual(["y"]);
});
test("Terrarium PNG rows are unfiltered correctly (None, Sub, Up, Average, Paeth)", () => {
  const width = 3,
    rows = [
      [10, 20, 30, 40, 50, 60, 70, 80, 90],
      [11, 22, 33, 44, 55, 66, 77, 88, 99],
      [200, 100, 0, 250, 5, 128, 1, 2, 3],
      [9, 8, 7, 6, 5, 4, 3, 2, 1],
      [255, 0, 255, 0, 255, 0, 17, 34, 51],
    ];
  // Encode each row with a different PNG filter type, the way an encoder would.
  const raw: number[] = [];
  rows.forEach((row, y) => {
    raw.push(y);
    row.forEach((value, x) => {
      const left = x >= 3 ? (row[x - 3] ?? 0) : 0,
        up = y > 0 ? (rows[y - 1]?.[x] ?? 0) : 0,
        corner = y > 0 && x >= 3 ? (rows[y - 1]?.[x - 3] ?? 0) : 0,
        base = left + up - corner,
        paeth =
          Math.abs(base - left) <= Math.abs(base - up) &&
          Math.abs(base - left) <= Math.abs(base - corner)
            ? left
            : Math.abs(base - up) <= Math.abs(base - corner)
              ? up
              : corner;
      raw.push((value - ([0, left, up, Math.floor((left + up) / 2), paeth][y] ?? 0)) & 255);
    });
  });
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, rows.length);
  header.set([8, 2, 0, 0, 0], 8);
  const packed = deflateSync(new Uint8Array(raw)),
    png = Buffer.concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      // Split across two IDAT chunks, as real tiles are.
      chunk("IDAT", packed.subarray(0, 5)),
      chunk("IDAT", packed.subarray(5)),
      chunk("IEND", new Uint8Array()),
    ]);
  const decoded = decodeRgbPng(png);
  expect(decoded.width).toBe(width);
  expect([...decoded.pixels]).toEqual(rows.flat());
});
