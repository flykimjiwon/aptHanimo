import { Color, type MeshStandardMaterial } from "three";
import type { IslandPalette } from "../island/palettes";

// Sky mirrored in car paint and windows, worked out from the viewing angle: bright where the
// surface would reflect the sky, dark where it would reflect the street.
export function gloss(
  material: MeshStandardMaterial,
  palette: IslandPalette,
  strength: number,
): MeshStandardMaterial {
  const sky = { value: new Color(palette.night ? "#3b5068" : "#cfe2ee") },
    amount = { value: strength * (palette.night ? 0.6 : 1) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.gSky = sky;
    shader.uniforms.gAmount = amount;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 gSky;\nuniform float gAmount;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
  vec3 gEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
  vec3 gRay = reflect(-gEye, normal);
  float gUp = dot(gRay, viewMatrix[1].xyz), gEdge = pow(1.0 - clamp(dot(gEye, normal), 0.0, 1.0), 3.0);
  totalEmissiveRadiance += gSky * smoothstep(-0.05, 0.85, gUp) * gAmount * (0.45 + 0.9 * gEdge);`,
      );
  };
  material.customProgramCacheKey = () => "gloss";
  return material;
}
