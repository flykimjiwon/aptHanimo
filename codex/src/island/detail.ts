import type { MeshStandardMaterial } from "three";

// Close-up surface detail computed in the shader from world position: no image files, no
// repeats, and it fades out before it gets smaller than a pixel. It is staging, like the trees.
export type DetailKind = "grass" | "paving" | "asphalt" | "leaves" | "sand" | "water";

const NOISE = `
varying vec3 vDetail;
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1.0, 0.0)), f.x), mix(dHash(i + vec2(0.0, 1.0)), dHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float dHash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float dNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 o = vec2(0.0, 1.0);
  return mix(
    mix(mix(dHash3(i), dHash3(i + o.yxx), f.x), mix(dHash3(i + o.xyx), dHash3(i + o.yyx), f.x), f.y),
    mix(mix(dHash3(i + o.xxy), dHash3(i + o.yxy), f.x), mix(dHash3(i + o.xyy), dHash3(i + o.yyy), f.x), f.y),
    f.z);
}
// 1 while features of this size (metres) cover more than about two pixels.
float dSeen(float size) { return 1.0 - smoothstep(size * 0.3, size * 0.8, length(fwidth(vDetail))); }
`;
const COLOR: Readonly<Record<DetailKind, string>> = {
  grass: `
  float dWide = dNoise(vDetail.xz * 0.11), dMid = dNoise(vDetail.xz * 0.8 + 7.0);
  float dTuft = dNoise(vDetail.xz * vec2(6.0, 7.3)) - 0.5, dBlade = dNoise(vDetail.xz * vec2(31.0, 14.0)) - 0.5;
  diffuseColor.rgb *= 1.0 + (dWide - 0.5) * 0.14 + (dMid - 0.5) * 0.12 * dSeen(1.2) + dTuft * 0.2 * dSeen(0.2) + dBlade * 0.36 * dSeen(0.09);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.1, 1.02, 0.78), smoothstep(0.55, 0.9, dMid) * 0.4 * dSeen(1.2));`,
  paving: `
  vec2 dCell = vDetail.xz / vec2(0.3, 0.15);
  dCell.x += 0.5 * mod(floor(dCell.y), 2.0);
  vec2 dEdge = abs(fract(dCell) - 0.5);
  float dJoint = max(smoothstep(0.455, 0.49, dEdge.x), smoothstep(0.42, 0.48, dEdge.y));
  diffuseColor.rgb *= 1.0 + (dNoise(vDetail.xz * 0.6) - 0.5) * 0.1;
  diffuseColor.rgb *= mix(1.0, (0.92 + 0.16 * dHash(floor(dCell))) * (1.0 - 0.24 * dJoint), dSeen(0.07));`,
  asphalt: `
  diffuseColor.rgb *= 1.0 + (dNoise(vDetail.xz * 0.45) - 0.5) * 0.16 + (dHash(floor(vDetail.xz * 34.0)) - 0.5) * 0.26 * dSeen(0.03);`,
  sand: `
  diffuseColor.rgb *= 1.0 + (dNoise(vDetail.xz * 0.3) - 0.5) * 0.1 + (dHash(floor(vDetail.xz * 22.0)) - 0.5) * 0.14 * dSeen(0.05);`,
  // Still water: long swells of tone, and short ripples that fade with distance.
  water: `
  float dSwell = dNoise(vDetail.xz * 0.045 + 3.0), dRipple = dNoise(vDetail.xz * vec2(0.8, 2.4) + 11.0) - 0.5;
  diffuseColor.rgb *= 1.0 + (dSwell - 0.5) * 0.18 + dRipple * 0.12 * dSeen(0.7);`,
  leaves: `
  float dClump = dNoise3(vDetail * 3.1), dLeaf = dNoise3(vDetail * vec3(15.0, 19.0, 15.0));
  diffuseColor.rgb *= 1.0 + (dClump - 0.5) * 0.3 * dSeen(0.4) + (dLeaf - 0.5) * 0.42 * dSeen(0.09);`,
};
const NORMAL: Readonly<Partial<Record<DetailKind, string>>> = {
  leaves: `
  vec3 dTurn = vec3(dNoise3(vDetail * 9.0), dNoise3(vDetail * 9.0 + 31.0), dNoise3(vDetail * 9.0 + 67.0)) - 0.5;
  // Leaves break up the outline: gaps open where the crown curves away from the viewer.
  if (normal.z < (1.05 * dNoise3(vDetail * 8.0 + 5.0) - 0.12) * dSeen(0.14)) discard;
  normal = normalize(normal + dTurn * 1.5 * dSeen(0.12));`,
};

export function addDetail(material: MeshStandardMaterial, kind: DetailKind): void {
  if (material.userData.detail) return;
  material.userData.detail = kind;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vDetail;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
  vec4 dWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  dWorld = instanceMatrix * dWorld;
#endif
  vDetail = (modelMatrix * dWorld).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${COLOR[kind]}`)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>\n${NORMAL[kind] ?? ""}`,
      );
  };
  material.customProgramCacheKey = () => `detail-${kind}`;
}
