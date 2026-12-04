import type { SpatialBuilding, SpatialPath, SpatialPOI, SpatialWorld, XY } from "../spatial/types";

// Builds a SpatialWorld for one apartment complex from open data only:
// OpenStreetMap (ODbL) geometry + Seoul OA-15818 complex facts (KOGL type 1) + a DEM grid.
// Same projection contract as scripts/collect-spatial.mjs: east = +X, north = -Z, 1 unit = 1 m.
export const METRES_PER_LATITUDE_DEGREE = 111_320;
export type LonLat = readonly [number, number];
export type OsmPoint = { readonly lon: number; readonly lat: number };
export type OsmElement = {
  readonly type: "node" | "way" | "relation";
  readonly id: number;
  readonly lon?: number | undefined;
  readonly lat?: number | undefined;
  readonly geometry?: readonly OsmPoint[] | undefined;
  readonly members?:
    | readonly { readonly role: string; readonly geometry?: readonly OsmPoint[] | undefined }[]
    | undefined;
  readonly tags?: Readonly<Record<string, string>> | undefined;
};
export type CatalogRow = {
  readonly id: string;
  readonly name: string;
  readonly district: string;
  readonly dong: string;
  readonly address: string;
  readonly households: number;
  readonly buildings: number;
  readonly approved: string;
  readonly longitude: number;
  readonly latitude: number;
  readonly url: string;
};
export type BoundaryChoice = {
  readonly element: OsmElement;
  readonly ring: readonly LonLat[];
  readonly basis: "contains" | "nearby-name";
  readonly score: number;
};
export type WorldQuality = {
  readonly officialBuildings: number;
  readonly coreBuildings: number;
  readonly named: number;
  readonly heightTagged: number;
  readonly boundaryName: string;
  readonly boundaryBasis: BoundaryChoice["basis"];
  readonly nameScore: number;
  readonly siteArea: number;
};

const round = (value: number, digits = 2): number => Number(value.toFixed(digits));
export const osmUrl = (element: Pick<OsmElement, "type" | "id">): string =>
  `https://www.openstreetmap.org/${element.type}/${element.id}`;
export function localize([longitude, latitude]: LonLat, [originLon, originLat]: LonLat): XY {
  return [
    round(
      (longitude - originLon) * METRES_PER_LATITUDE_DEGREE * Math.cos((originLat * Math.PI) / 180),
    ),
    round(-(latitude - originLat) * METRES_PER_LATITUDE_DEGREE),
  ];
}
export function contains(point: XY, ring: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (!a || !b) continue;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
export function area(ring: readonly XY[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (a && b) sum += b[0] * a[1] - a[0] * b[1];
  }
  return Math.abs(sum) / 2;
}
export function middle(ring: readonly XY[]): XY {
  const open =
    ring.length > 1 && ring[0]?.[0] === ring.at(-1)?.[0] && ring[0]?.[1] === ring.at(-1)?.[1]
      ? ring.slice(0, -1)
      : ring;
  return open.reduce<XY>(
    (sum, p) => [sum[0] + p[0] / open.length, sum[1] + p[1] / open.length],
    [0, 0],
  );
}
function edgeDistance(point: XY, ring: readonly XY[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      length = dx * dx + dz * dz,
      t =
        length === 0
          ? 0
          : Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length));
    best = Math.min(best, Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dz * t));
  }
  return best;
}

// "왕십리 자이 아파트" and "왕십리자이아파트" are the same complex; "1단지"/"2단지" are not.
export function normalizeName(name: string): string {
  return name
    .replace(/\(.*?\)/g, "")
    .replace(/아파트|APT/gi, "")
    .replace(/[\s·.,-]/g, "")
    .toLowerCase();
}
export function nameSimilarity(a: string, b: string): number {
  const left = normalizeName(a),
    right = normalizeName(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  // "1단지" and "2단지" are different complexes however similar the rest is.
  const numbers = (value: string): string => (value.match(/\d+/g) ?? []).join(",");
  if (numbers(left) && numbers(right) && numbers(left) !== numbers(right)) return 0;
  const grams = (value: string): Map<string, number> => {
    const result = new Map<string, number>();
    for (let i = 0; i < value.length - 1; i++) {
      const gram = value.slice(i, i + 2);
      result.set(gram, (result.get(gram) ?? 0) + 1);
    }
    return result;
  };
  const x = grams(left),
    y = grams(right);
  let shared = 0;
  for (const [gram, count] of x) shared += Math.min(count, y.get(gram) ?? 0);
  // Mean of the overlap against the shorter and the longer name. The shorter side lets an
  // OSM name with a redevelopment prefix ("왕십리뉴타운1구역텐즈힐") match the public record
  // ("텐즈힐1단지"); the longer side keeps a brand-only name ("래미안") from matching fully.
  const short = Math.max(1, Math.min(left.length, right.length) - 1),
    long = Math.max(1, Math.max(left.length, right.length) - 1);
  return (shared / short + shared / long) / 2;
}

function closedRing(points: readonly OsmPoint[] | undefined): readonly LonLat[] | null {
  if (!points || points.length < 4) return null;
  const first = points[0],
    last = points.at(-1);
  if (!first || !last || first.lon !== last.lon || first.lat !== last.lat) return null;
  return points.map((p) => [p.lon, p.lat] as const);
}
// Every closed outer ring of an element. Relation outers split across several ways are
// joined end to end first, so a complex mapped as a multipolygon is not silently dropped.
export function elementRings(element: OsmElement): readonly (readonly LonLat[])[] {
  if (element.type === "way") {
    const ring = closedRing(element.geometry);
    return ring ? [ring] : [];
  }
  if (element.type !== "relation") return [];
  const rings: (readonly LonLat[])[] = [],
    open: LonLat[][] = [];
  for (const member of element.members ?? []) {
    if (member.role !== "outer" || !member.geometry) continue;
    const ring = closedRing(member.geometry);
    if (ring) rings.push(ring);
    else if (member.geometry.length > 1) open.push(member.geometry.map((p) => [p.lon, p.lat]));
  }
  const same = (a: LonLat | undefined, b: LonLat | undefined): boolean =>
    a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];
  while (open.length > 0) {
    const chain = open.shift() ?? [];
    for (let joined = true; joined && !same(chain[0], chain.at(-1)); ) {
      joined = false;
      for (const [index, part] of open.entries()) {
        const forward = same(chain.at(-1), part[0]),
          backward = same(chain.at(-1), part.at(-1));
        if (!forward && !backward) continue;
        chain.push(...(forward ? part : [...part].reverse()).slice(1));
        open.splice(index, 1);
        joined = true;
        break;
      }
    }
    if (chain.length >= 4 && same(chain[0], chain.at(-1))) rings.push(chain);
  }
  return rings;
}

// Picks the OSM residential area that is this complex. A polygon containing the catalog
// coordinate wins; otherwise a similarly named polygon within 200 m. No hull is invented.
export function chooseBoundary(
  elements: readonly OsmElement[],
  point: LonLat,
  name: string,
): BoundaryChoice | null {
  const candidates = elements.flatMap((element) => {
    if (element.tags?.landuse !== "residential") return [];
    const score = nameSimilarity(name, element.tags?.name ?? "");
    return elementRings(element).flatMap((ring) => {
      const local = ring.map((p) => localize(p, point)),
        size = area(local);
      if (size < 2_000 || size > 600_000) return [];
      return [
        {
          element,
          ring,
          size,
          score,
          inside: contains([0, 0], local),
          distance: edgeDistance([0, 0], local),
        },
      ];
    });
  });
  const containing = candidates
    .filter((c) => c.inside)
    .sort((a, b) => b.score - a.score || a.size - b.size)[0];
  if (containing)
    return {
      element: containing.element,
      ring: containing.ring,
      basis: "contains",
      score: round(containing.score),
    };
  const nearby = candidates
    .filter((c) => c.distance <= 200 && c.score >= 0.75)
    .sort((a, b) => b.score - a.score || a.distance - b.distance)[0];
  return nearby
    ? {
        element: nearby.element,
        ring: nearby.ring,
        basis: "nearby-name",
        score: round(nearby.score),
      }
    : null;
}

export function buildingHeight(element: OsmElement): readonly [number, string] {
  const explicit = Number.parseFloat(element.tags?.height ?? "");
  if (Number.isFinite(explicit) && explicit > 0)
    return [explicit, `OSM height tag · ${osmUrl(element)}`];
  const levels = Number.parseFloat(element.tags?.["building:levels"] ?? "");
  if (Number.isFinite(levels) && levels > 0)
    return [levels * 3, `render estimate: OSM building:levels × 3 m · ${osmUrl(element)}`];
  return [9, `render default 9 m; no OSM height/levels (not surveyed) · ${osmUrl(element)}`];
}
const DWELLING = new Set(["apartments", "residential", "dormitory"]);
function isDwelling(element: OsmElement): boolean {
  const kind = element.tags?.building ?? "";
  if (DWELLING.has(kind)) return true;
  return kind === "yes" && Number.parseFloat(element.tags?.["building:levels"] ?? "") >= 5;
}
// The building number OSM records, from `name` ("101", "106동", "힐스테이트 203동") or,
// when the name is the complex name, from `ref`. "101-2" stays "101-2".
export function dongNumber(element: OsmElement): string | null {
  for (const raw of [element.tags?.name, element.tags?.ref]) {
    const match = /(?:^|[^\d-])(\d{1,4}(?:-\d{1,3})?)\s*동?$/.exec((raw ?? "").trim());
    if (match?.[1]) return match[1];
  }
  return null;
}
export function dongName(element: OsmElement, fallback: number): string {
  const number = dongNumber(element);
  if (number) return `${number}동`;
  // No number in OSM: label it as an unnamed building instead of inventing a dong number.
  return element.tags?.name?.trim() || `건물 ${fallback}`;
}
const PATH_WIDTH: Readonly<Record<string, number>> = {
  motorway: 16,
  trunk: 14,
  primary: 12,
  secondary: 10,
  tertiary: 8,
  residential: 6,
  service: 4,
  footway: 2,
  pedestrian: 4,
  path: 1.5,
  steps: 2,
  cycleway: 2,
};
function pathKind(value: string): SpatialPath["kind"] {
  if (value === "footway" || value === "pedestrian" || value === "path") return "footpath";
  if (value === "steps") return "steps";
  if (value === "cycleway") return "cycleway";
  return "road";
}
function clipSegment(a: XY, b: XY, radius: number): readonly [XY, XY] | null {
  let t0 = 0,
    t1 = 1;
  const dx = b[0] - a[0],
    dz = b[1] - a[1];
  for (const [p, q] of [
    [-dx, a[0] + radius],
    [dx, radius - a[0]],
    [-dz, a[1] + radius],
    [dz, radius - a[1]],
  ] as const) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const ratio = q / p;
    if (p < 0) t0 = Math.max(t0, ratio);
    else t1 = Math.min(t1, ratio);
    if (t0 > t1) return null;
  }
  return [
    [round(a[0] + t0 * dx), round(a[1] + t0 * dz)],
    [round(a[0] + t1 * dx), round(a[1] + t1 * dz)],
  ];
}
export function clipPolyline(points: readonly XY[], radius: number): XY[][] {
  const parts: XY[][] = [];
  let part: XY[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (!a || !b) continue;
    const segment = clipSegment(a, b, radius);
    if (!segment) {
      if (part.length > 1) parts.push(part);
      part = [];
      continue;
    }
    const last = part.at(-1);
    if (last && Math.hypot(last[0] - segment[0][0], last[1] - segment[0][1]) > 0.1) {
      if (part.length > 1) parts.push(part);
      part = [];
    }
    if (part.length === 0) part.push(segment[0]);
    part.push(segment[1]);
  }
  if (part.length > 1) parts.push(part);
  return parts;
}

export function siteFrame(boundary: readonly LonLat[]): {
  readonly origin: LonLat;
  readonly radius: number;
} {
  const lons = boundary.map((p) => p[0]),
    lats = boundary.map((p) => p[1]),
    origin: LonLat = [
      (Math.min(...lons) + Math.max(...lons)) / 2,
      (Math.min(...lats) + Math.max(...lats)) / 2,
    ],
    reach = Math.max(...boundary.map((p) => Math.hypot(...localize(p, origin))));
  return { origin, radius: Math.min(650, Math.max(250, Math.ceil((reach + 120) / 50) * 50)) };
}

const POI_RULES: readonly {
  readonly id: string;
  readonly match: (tags: Readonly<Record<string, string>>) => boolean;
}[] = [
  // Rail and subway only: public_transport=station alone also covers ferry piers and bus terminals.
  { id: "station", match: (t) => t.railway === "station" || t.station === "subway" },
  { id: "school", match: (t) => t.amenity === "school" },
  {
    id: "park",
    match: (t) => t.leisure === "park" || t.leisure === "garden" || t.leisure === "playground",
  },
  { id: "mart", match: (t) => t.shop === "supermarket" || t.shop === "mall" },
];
function elementPoint(element: OsmElement): LonLat | null {
  if (element.lon !== undefined && element.lat !== undefined) return [element.lon, element.lat];
  const points = element.geometry ?? element.members?.flatMap((m) => m.geometry ?? []) ?? [];
  if (points.length === 0) return null;
  return [
    points.reduce((sum, p) => sum + p.lon, 0) / points.length,
    points.reduce((sum, p) => sum + p.lat, 0) / points.length,
  ];
}

type PoiRule = (typeof POI_RULES)[number];
function namedPlaces(elements: readonly OsmElement[], origin: LonLat, rule: PoiRule) {
  return elements
    .flatMap((element) => {
      const point = elementPoint(element);
      if (!element.tags?.name || !rule.match(element.tags) || !point) return [];
      const position = localize(point, origin);
      return [{ element, position, metres: Math.round(Math.hypot(...position)) }];
    })
    .sort((a, b) => a.metres - b.metres);
}
export const NEAR_METRES = 1_000;
export type NearPlaces = Readonly<Record<string, { name: string; metres: number }>>;
// The closest named station, school, park and mart within NEAR_METRES of the origin,
// straight-line. Used for every world so the comparison table is measured one way.
export function nearPlaces(elements: readonly OsmElement[], origin: LonLat): NearPlaces {
  const near: Record<string, { name: string; metres: number }> = {};
  for (const rule of POI_RULES) {
    const closest = namedPlaces(elements, origin, rule)[0];
    if (closest && closest.metres <= NEAR_METRES)
      near[rule.id] = { name: closest.element.tags?.name ?? rule.id, metres: closest.metres };
  }
  return near;
}
export type OpenWorldInput = {
  readonly id: string;
  readonly row: CatalogRow;
  readonly boundary: BoundaryChoice;
  readonly elements: readonly OsmElement[];
  readonly radius: number;
  readonly origin: LonLat;
  readonly elevation: SpatialWorld["elevation"];
  readonly checked: string;
  // timestamp_osm_base reported by the Overpass instance that answered.
  readonly osmBase: string;
};
export function buildOpenWorld(input: OpenWorldInput): {
  readonly world: SpatialWorld;
  readonly near: NearPlaces;
  readonly quality: WorldQuality;
} {
  const { row, boundary, elements, radius, origin } = input;
  const ring = boundary.ring.map((p) => localize(p, origin));
  const inBounds = (p: XY): boolean => Math.abs(p[0]) <= radius && Math.abs(p[1]) <= radius;
  const footprints = elements.flatMap((element) => {
    if (element.type !== "way" || !element.tags?.building) return [];
    const lonLat = closedRing(element.geometry);
    if (!lonLat) return [];
    const local = lonLat.map((p) => localize(p, origin)),
      center = middle(local);
    return inBounds(center) ? [{ element, local, center }] : [];
  });
  const cores = footprints
    .filter((f) => contains(f.center, ring) && isDwelling(f.element) && area(f.local) >= 80)
    .sort((a, b) => a.element.id - b.element.id);
  const coreIds = new Set(cores.map((f) => f.element.id));
  const used = new Map<string, number>();
  const coreBuildings: SpatialBuilding[] = cores
    .map((f, index) => {
      const [height, heightSource] = buildingHeight(f.element),
        base = dongName(f.element, index + 1),
        seen = used.get(base) ?? 0;
      used.set(base, seen + 1);
      return {
        id: `osm-way-${f.element.id}`,
        name: seen === 0 ? base : `${base} (${seen + 1})`,
        ring: f.local,
        height: round(height),
        heightSource,
        kind: "core",
        source: osmUrl(f.element),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true }));
  const buildings: SpatialBuilding[] = [
    ...coreBuildings,
    ...footprints
      .filter((f) => !coreIds.has(f.element.id))
      .map((f) => {
        const [height, heightSource] = buildingHeight(f.element);
        return {
          id: `osm-way-${f.element.id}`,
          name:
            f.element.tags?.name ??
            f.element.tags?.["addr:housenumber"] ??
            `OSM building ${f.element.id}`,
          ring: f.local,
          height: round(height),
          heightSource,
          kind: contains(f.center, ring) ? "annex" : (f.element.tags?.building ?? "yes"),
          source: osmUrl(f.element),
        };
      }),
  ];
  const paths: SpatialPath[] = elements.flatMap((element) => {
    const highway = element.tags?.highway;
    if (element.type !== "way" || !highway || (element.geometry?.length ?? 0) < 2) return [];
    const local = (element.geometry ?? []).map((p) => localize([p.lon, p.lat], origin)),
      tagged = Number.parseFloat(element.tags?.width ?? "");
    return clipPolyline(local, radius).map((points, index) => ({
      id: `osm-way-${element.id}-${index}`,
      name: element.tags?.name ?? `${highway} ${element.id}`,
      points,
      width: round(Number.isFinite(tagged) && tagged > 0 ? tagged : (PATH_WIDTH[highway] ?? 3)),
      kind: pathKind(highway),
      source: osmUrl(element),
    }));
  });
  const pois: SpatialPOI[] = [
    { id: "home", name: row.name, position: [0, 0], source: osmUrl(boundary.element) },
  ];
  // `near` is the closest named place within NEAR_METRES even when it lies outside the
  // world square; only places inside the square become walkable-map POIs.
  const near = nearPlaces(elements, origin);
  for (const rule of POI_RULES) {
    const inside = namedPlaces(elements, origin, rule).find((place) => inBounds(place.position));
    if (inside)
      pois.push({
        id: rule.id,
        name: inside.element.tags?.name ?? rule.id,
        position: inside.position,
        source: osmUrl(inside.element),
      });
  }
  const named = cores.filter((f) => dongNumber(f.element) !== null);
  const heightTagged = cores.filter(
    (f) =>
      f.element.tags?.height !== undefined || f.element.tags?.["building:levels"] !== undefined,
  );
  const boundaryName = boundary.element.tags?.name ?? "(이름 없음)";
  const world: SpatialWorld = {
    id: input.id,
    name: row.name,
    origin: {
      longitude: origin[0],
      latitude: origin[1],
      elevation: centerElevation(input.elevation),
    },
    bounds: { minX: -radius, maxX: radius, minZ: -radius, maxZ: radius },
    spawn: [round(middle(ring)[0]), round(middle(ring)[1])],
    elevation: input.elevation,
    buildings,
    paths,
    pois,
    site: {
      ring,
      source: osmUrl(boundary.element),
      basis: `OpenStreetMap landuse=residential "${boundaryName}"`,
    },
    sources: [
      {
        title: "OpenStreetMap geometry",
        url: "https://www.openstreetmap.org/copyright",
        checked: input.checked,
        note: `© OpenStreetMap contributors, ODbL 1.0. OSM data as of ${input.osmBase}. Complex boundary is ${osmUrl(boundary.element)} ("${boundaryName}", matched by ${boundary.basis === "contains" ? "containing the catalog coordinate" : `name similarity ${boundary.score}`}). ${cores.length} dwelling footprints inside it, surrounding buildings, roads and named places keep their OSM ids. Path widths without an OSM width tag are render defaults by highway class.`,
      },
      {
        title: "서울시 공동주택 아파트 정보 (OA-15818)",
        url: row.url,
        checked: input.checked,
        note: `공공누리 제1유형, 서울특별시 출처표시. 단지명·주소·세대수·동수·사용승인일과 대표 좌표를 사용했다. 공식 동수 ${row.buildings}, OSM 주거동 ${cores.length}.`,
      },
      {
        title: "Mapzen Terrain Tiles",
        url: "https://registry.opendata.aws/terrain-tiles/",
        checked: input.checked,
        note: input.elevation.source,
      },
      {
        title: "Dataset quality",
        url: osmUrl(boundary.element),
        checked: input.checked,
        note: `Generated from open data without an on-site or aerial check. ${named.length}/${cores.length} footprints carry a building number and ${heightTagged.length}/${cores.length} carry height or levels in OSM. Entrances, stairs, slopes and access rights are not asserted.`,
      },
    ],
  };
  return {
    world,
    near,
    quality: {
      officialBuildings: row.buildings,
      coreBuildings: cores.length,
      named: named.length,
      heightTagged: heightTagged.length,
      boundaryName,
      boundaryBasis: boundary.basis,
      nameScore: boundary.score,
      siteArea: Math.round(area(ring)),
    },
  };
}
function centerElevation(grid: SpatialWorld["elevation"]): number {
  return grid.values[Math.floor(grid.rows / 2) * grid.columns + Math.floor(grid.columns / 2)] ?? 0;
}

// A generated world is only published when OSM agrees well enough with the official record.
export function qualityProblems(quality: WorldQuality): string[] {
  const problems: string[] = [];
  if (quality.coreBuildings === 0) problems.push("단지 경계 안에 주거동 윤곽이 없음");
  if (quality.officialBuildings > 0 && quality.coreBuildings > 0) {
    const ratio = quality.coreBuildings / quality.officialBuildings;
    if (ratio < 0.6 || ratio > 1.6)
      problems.push(
        `동 수 불일치: 공식 ${quality.officialBuildings}, OSM ${quality.coreBuildings}`,
      );
  }
  if (quality.boundaryBasis === "contains" && quality.nameScore < 0.2)
    problems.push(`경계 이름이 단지명과 다름: ${quality.boundaryName}`);
  return problems;
}
