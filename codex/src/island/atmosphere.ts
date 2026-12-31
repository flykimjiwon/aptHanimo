import {
  CanvasTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Vector3,
} from "three";
import { disposeGroup } from "../scene/materials";
import type { IslandPalette } from "./palettes";
import { type IslandSite, XI_SITE } from "./site";
import { SUN, setSun } from "./sun";

export function siteScale(site: IslandSite): number {
  return Math.max(
    (site.bounds.maxX - site.bounds.minX) / (XI_SITE.bounds.maxX - XI_SITE.bounds.minX),
    (site.bounds.maxZ - site.bounds.minZ) / (XI_SITE.bounds.maxZ - XI_SITE.bounds.minZ),
  );
}

export class IslandAtmosphere {
  readonly group = new Group();
  private readonly sun = new DirectionalLight("#fff3da", 3.3);
  private readonly hemisphere = new HemisphereLight("#f4f8ff", "#c8bfa8", 1.25);
  private readonly reach: number;
  private readonly home: { readonly sun: Vector3; readonly target: Vector3 };
  private readonly away: number;
  private frame = "";
  // True while the sun of a given day is shown in place of the studio light.
  private day = false;
  constructor(site: IslandSite) {
    const scale = siteScale(site);
    // A new scene is always lit by the studio light.
    setSun(null);
    this.away = 384 * scale;
    this.reach = 250 * scale;
    this.sun.target.position.set(site.center[0] - 35 * scale, 0, site.center[1] + 30 * scale);
    this.sun.position
      .copy(SUN)
      .multiplyScalar(384 * scale)
      .add(this.sun.target.position);
    this.home = { sun: this.sun.position.clone(), target: this.sun.target.position.clone() };
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, {
      left: -250 * scale,
      right: 250 * scale,
      top: 250 * scale,
      bottom: -250 * scale,
      near: 1,
      far: 800 * scale,
    });
    this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.bias = -0.00008;
    const image = document.createElement("canvas");
    image.width = 128;
    image.height = 128;
    const context = image.getContext("2d");
    if (!context) throw new TypeError("Shadow canvas unavailable");
    const fade = context.createRadialGradient(64, 64, 12, 64, 64, 64);
    fade.addColorStop(0, "#27433732");
    fade.addColorStop(1, "#27433700");
    context.fillStyle = fade;
    context.fillRect(0, 0, 128, 128);
    const shadow = new Mesh(
      new PlaneGeometry(340 * scale, 440 * scale),
      new MeshBasicMaterial({
        map: new CanvasTexture(image),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(site.center[0], -40, site.center[1]);
    this.group.add(this.sun, this.sun.target, this.hemisphere, shadow);
  }
  // Lights the scene from another direction, or from the studio light again. A low winter sun
  // throws shadows several times as long as the buildings are high, so the lamp stands further
  // off and one shadow map covers the whole island however close the camera is.
  aim(direction: Vector3 | null): void {
    setSun(direction);
    this.day = direction !== null;
    this.home.sun
      .copy(SUN)
      .multiplyScalar(this.day ? this.span * 3.2 : this.away)
      .add(this.home.target);
    this.frame = "";
  }
  // Half the width of the one shadow map. Under a low sun it is wider on a small site: the
  // shadow of a tower of 150 m is 500 m long in a winter morning.
  private get span(): number {
    return this.day ? Math.max(this.reach, 420) : this.reach;
  }
  // One shadow map covers the whole island in the overview. Close up it is moved over what is
  // on screen, otherwise a person would be smaller than a few shadow pixels. Returns whether
  // the map now covers another piece of ground.
  frameShadow(center: Vector3, visible: number): boolean {
    const extent = Math.min(this.reach, 2 ** Math.ceil(Math.log2(visible + 12))),
      wide = this.day || extent > this.reach * 0.6,
      grid = extent / 8,
      snap = (value: number): number => Math.round(value / grid) * grid,
      x = snap(center.x),
      y = snap(center.y),
      z = snap(center.z),
      frame = wide ? "wide" : `${extent}:${x}:${y}:${z}`;
    if (frame === this.frame) return false;
    this.frame = frame;
    const half = wide ? this.span : extent,
      camera = this.sun.shadow.camera;
    if (wide) {
      this.sun.position.copy(this.home.sun);
      this.sun.target.position.copy(this.home.target);
    } else {
      this.sun.target.position.set(x, y, z);
      this.sun.position.copy(SUN).multiplyScalar(320).add(this.sun.target.position);
    }
    Object.assign(camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      far: wide ? this.span * (this.day ? 6.4 : 3.2) : 700,
    });
    camera.updateProjectionMatrix();
    this.sun.shadow.normalBias = 0.6 * (half / this.span) + 0.01;
    return true;
  }
  setPalette(palette: IslandPalette): void {
    this.sun.color.set(palette.night ? "#c0d9ff" : "#fff3da");
    this.sun.intensity = palette.night ? 1.5 : 3.3;
    this.hemisphere.intensity = palette.night ? 1.1 : 1.25;
  }
  dispose(): void {
    this.sun.shadow.dispose();
    disposeGroup(this.group);
  }
}
