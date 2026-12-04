import { inflateSync } from "node:zlib";
import { METRES_PER_LATITUDE_DEGREE } from "./open-world";

// Mapzen/Tilezen Terrarium elevation tiles (AWS open data). Same decode and bilinear
// resampling as scripts/collect-spatial.mjs, kept here so new worlds do not copy it again.
export const TERRAIN_ZOOM = 14;
export type TerrainTile = {
  readonly width: number;
  readonly pixels: Uint8Array;
  readonly provenance: string;
};
export type TileLoader = (tileX: number, tileY: number) => Promise<TerrainTile>;
export const tileUrl = (tileX: number, tileY: number): string =>
  `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${TERRAIN_ZOOM}/${tileX}/${tileY}.png`;

export function decodeRgbPng(bytes: Uint8Array): { width: number; pixels: Uint8Array } {
  const data = Buffer.from(bytes),
    width = data.readUInt32BE(16),
    height = data.readUInt32BE(20);
  if (data[24] !== 8 || data[25] !== 2) throw new Error("Terrarium tile must be 8-bit RGB PNG");
  const idat: Buffer[] = [];
  for (let offset = 8; offset < data.length; ) {
    const length = data.readUInt32BE(offset);
    if (data.toString("ascii", offset + 4, offset + 8) === "IDAT")
      idat.push(data.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const inflated = inflateSync(Buffer.concat(idat)),
    stride = width * 3,
    pixels = new Uint8Array(width * height * 3);
  for (let row = 0; row < height; row++) {
    const filter = inflated[row * (stride + 1)] ?? 0;
    for (let column = 0; column < stride; column++) {
      const raw = inflated[row * (stride + 1) + column + 1] ?? 0,
        index = row * stride + column,
        left = column >= 3 ? (pixels[index - 3] ?? 0) : 0,
        up = row > 0 ? (pixels[index - stride] ?? 0) : 0,
        upperLeft = row > 0 && column >= 3 ? (pixels[index - stride - 3] ?? 0) : 0,
        base = left + up - upperLeft,
        paeth =
          Math.abs(base - left) <= Math.abs(base - up) &&
          Math.abs(base - left) <= Math.abs(base - upperLeft)
            ? left
            : Math.abs(base - up) <= Math.abs(base - upperLeft)
              ? up
              : upperLeft;
      pixels[index] =
        (raw + ([0, left, up, Math.floor((left + up) / 2), paeth][filter] ?? 0)) & 255;
    }
  }
  return { width, pixels };
}

export async function elevationGrid(
  origin: readonly [number, number],
  radius: number,
  size: number,
  load: TileLoader,
): Promise<{ readonly values: number[]; readonly provenance: readonly string[] }> {
  const cache = new Map<string, Promise<TerrainTile>>(),
    provenance = new Set<string>(),
    scale = 2 ** TERRAIN_ZOOM;
  const pixel = async (globalX: number, globalY: number): Promise<number> => {
    const tileX = Math.floor(globalX / 256),
      tileY = Math.floor(globalY / 256),
      key = `${tileX}/${tileY}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = load(tileX, tileY);
      cache.set(key, pending);
    }
    const tile = await pending;
    provenance.add(tile.provenance);
    const offset =
      ((((globalY % 256) + 256) % 256) * tile.width + (((globalX % 256) + 256) % 256)) * 3;
    return (
      (tile.pixels[offset] ?? 0) * 256 +
      (tile.pixels[offset + 1] ?? 0) +
      (tile.pixels[offset + 2] ?? 0) / 256 -
      32768
    );
  };
  const values: number[] = [];
  for (let row = 0; row < size; row++) {
    const z = -radius + (row * radius * 2) / (size - 1);
    for (let column = 0; column < size; column++) {
      const x = -radius + (column * radius * 2) / (size - 1),
        latitude = origin[1] - z / METRES_PER_LATITUDE_DEGREE,
        longitude =
          origin[0] + x / (METRES_PER_LATITUDE_DEGREE * Math.cos((origin[1] * Math.PI) / 180)),
        pixelX = ((longitude + 180) / 360) * scale * 256 - 0.5,
        pixelY =
          ((1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2) * scale * 256 -
          0.5,
        x0 = Math.floor(pixelX),
        y0 = Math.floor(pixelY),
        [nw, ne, sw, se] = await Promise.all([
          pixel(x0, y0),
          pixel(x0 + 1, y0),
          pixel(x0, y0 + 1),
          pixel(x0 + 1, y0 + 1),
        ]),
        north = nw + (ne - nw) * (pixelX - x0),
        south = sw + (se - sw) * (pixelX - x0);
      values.push(Number((north + (south - north) * (pixelY - y0)).toFixed(2)));
    }
  }
  return { values, provenance: [...provenance].sort() };
}
