import { BufferGeometry, IcosahedronGeometry } from "three";
import { SimplifyModifier } from "three/addons/modifiers/SimplifyModifier.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// Shared corners and averaged normals, so a crown is shaded as one mass instead of cut paper.
export function softCrown(source: BufferGeometry): BufferGeometry {
  const bare = new BufferGeometry();
  bare.setAttribute("position", source.getAttribute("position").clone());
  if (source.index) bare.setIndex(source.index.clone());
  const merged = mergeVertices(bare, 1e-3);
  merged.computeVertexNormals();
  return merged;
}

// The same crown with about a third of the corners, for when it is a few pixels wide.
export function farCrown(source: BufferGeometry): BufferGeometry {
  const corners = source.getAttribute("position").count;
  if (corners < 24) return source.clone();
  const light = new SimplifyModifier().modify(source, Math.floor(corners * 0.62));
  light.computeVertexNormals();
  return light;
}

// A street-tree crown about one metre in radius: one main mass and smaller ones around it.
export function streetCrown(detail = 1): BufferGeometry {
  const lobes: readonly (readonly [number, number, number, number])[] = [
    [0, 0, 0, 0.78],
    [0.42, -0.18, 0.2, 0.5],
    [-0.4, -0.1, 0.28, 0.52],
    [0.05, -0.22, -0.46, 0.5],
    [0.02, 0.4, 0.02, 0.52],
  ];
  const parts = lobes.map(([x, y, z, r]) => {
    const lobe = mergeVertices(
      new IcosahedronGeometry(r, detail).deleteAttribute("uv").deleteAttribute("normal"),
    );
    const p = lobe.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const wave =
        1 + 0.09 * Math.sin(p.getX(i) * 9 + x * 30) * Math.cos(p.getZ(i) * 8 + p.getY(i) * 7);
      p.setXYZ(i, p.getX(i) * wave + x, p.getY(i) * wave + y, p.getZ(i) * wave + z);
    }
    lobe.computeVertexNormals();
    return lobe;
  });
  return mergeGeometries(parts) ?? new IcosahedronGeometry(1, 2);
}

// A crown as one mass, for a tree among thousands seen from far off: twenty faces.
export function plainCrown(): BufferGeometry {
  const crown = mergeVertices(
      new IcosahedronGeometry(0.98, 0).deleteAttribute("uv").deleteAttribute("normal"),
    ),
    p = crown.getAttribute("position");
  // A little flat underneath, like the fuller crown it stands in for.
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (p.getY(i) < 0 ? 0.72 : 1) + 0.06);
  crown.computeVertexNormals();
  return crown;
}
