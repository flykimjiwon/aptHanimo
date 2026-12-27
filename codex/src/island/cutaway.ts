import type { OrthographicCamera } from "three";
import { type Group, Mesh, MeshStandardMaterial, Vector3, Vector4 } from "three";

// x, z and radius of a footprint, and the height its walls start from.
export type CutBody = readonly [x: number, z: number, radius: number, base: number];
// What is left standing of a building in front of the person: low walls, as on a floor plan.
const STUMP = 0.9;
const GROUND: ReadonlySet<unknown> = new Set(["grass", "paving", "asphalt", "sand", "water"]);

function patch(
  material: MeshStandardMaterial,
  key: string,
  change: (shader: Shader) => void,
): void {
  if (material.userData.cutaway) return;
  material.userData.cutaway = true;
  // Keeps whatever another effect has already added to the material.
  const before = material.onBeforeCompile,
    was = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    change(shader);
  };
  material.customProgramCacheKey = () => `${was}|${key}`;
  material.needsUpdate = true;
}
type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];
function materialsOf(root: Group): MeshStandardMaterial[] {
  const found = new Set<MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material])
      if (material instanceof MeshStandardMaterial) found.add(material);
  });
  return [...found];
}

// Keeps the person being followed in sight. Buildings on the camera's side are cut down to low
// walls while they are in front, and trees in the way get a soft hole. Nothing is removed from
// the model: it is only how it is drawn while someone is followed.
export class Cutaway {
  // View-space centre and radius in metres; radius 0 turns it off.
  private readonly hole = { value: new Vector4() };
  // Height of the person's feet; the ground itself is never opened.
  private readonly feet = { value: 0 };
  // Position of the person (x, z) and the horizontal direction towards the camera.
  private readonly eye = { value: new Vector4() };
  private readonly center = new Vector3();

  trees(root: Group): void {
    for (const material of materialsOf(root)) {
      // Ground on a slope can rise above the feet without hiding anyone.
      if (material.userData.whole || GROUND.has(material.userData.detail)) continue;
      patch(material, "hole", (shader) => {
        shader.uniforms.hole = this.hole;
        shader.uniforms.holeFeet = this.feet;
        shader.fragmentShader =
          `uniform vec4 hole;\nuniform float holeFeet;\n${shader.fragmentShader}`.replace(
            "#include <clipping_planes_fragment>",
            `#include <clipping_planes_fragment>
  if (hole.w > 0.0 && -vViewPosition.z > hole.z + 1.2 && dot(viewMatrix[1].xyz, -vViewPosition - viewMatrix[3].xyz) > holeFeet + 0.5) {
    float keep = smoothstep(hole.w * 0.7, hole.w, length(vViewPosition.xy + hole.xy));
    if (keep < 1.0 && keep <= fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))))) discard;
  }`,
          );
      });
    }
  }
  // `body` is given for one building; merged buildings carry it as the `cutBody` attribute.
  buildings(root: Group, body: CutBody | null = null): void {
    for (const material of materialsOf(root))
      patch(material, body ? "cut-one" : "cut-many", (shader) => {
        shader.uniforms.cutEye = this.eye;
        if (body) shader.uniforms.cutBody = { value: new Vector4(...body) };
        shader.vertexShader =
          `uniform vec4 cutEye;\n${body ? "uniform" : "attribute"} vec4 cutBody;\nvarying vec2 vCut;\n${shader.vertexShader}`.replace(
            "#include <project_vertex>",
            `#include <project_vertex>
  vec4 cutWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  cutWorld = instanceMatrix * cutWorld;
#endif
  float cutSpan = cutBody.z * 0.45, cutAhead = dot(cutBody.xy - cutEye.xy, cutEye.zw);
  float cutOn = smoothstep(-cutSpan - 5.0, -cutSpan + 3.0, cutAhead) * step(0.5, dot(cutEye.zw, cutEye.zw));
  vCut = vec2((modelMatrix * cutWorld).y - cutBody.w, mix(400.0, ${STUMP.toFixed(2)}, pow(cutOn, 0.25)));`,
          );
        shader.fragmentShader = `varying vec2 vCut;\n${shader.fragmentShader}`
          .replace(
            "#include <clipping_planes_fragment>",
            "#include <clipping_planes_fragment>\n  if (vCut.x > vCut.y) discard;",
          )
          .replace(
            "#include <color_fragment>",
            "#include <color_fragment>\n  if (vCut.y < 300.0 && vCut.x > vCut.y - 0.1) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.2, 0.19), 0.75);",
          );
      });
  }
  aim(camera: OrthographicCamera, target: Vector3 | null, radius: number): void {
    if (!target) {
      this.hole.value.w = 0;
      this.eye.value.set(0, 0, 0, 0);
      return;
    }
    camera.updateMatrixWorld();
    // The aim point is about 0.9 m above the ground.
    this.feet.value = target.y - 0.9;
    this.center.copy(target).applyMatrix4(camera.matrixWorldInverse);
    this.hole.value.set(this.center.x, this.center.y, this.center.z, radius);
    // The camera looks along its own −Z, so +Z points back towards it.
    camera.getWorldDirection(this.center).negate();
    const flat = Math.hypot(this.center.x, this.center.z) || 1;
    this.eye.value.set(target.x, target.z, this.center.x / flat, this.center.z / flat);
  }
}
export function cutBody(ring: readonly (readonly [number, number])[], base: number): CutBody {
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
    z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
  return [x, z, Math.max(...ring.map((p) => Math.hypot(p[0] - x, p[1] - z))), base];
}
