import { OrthographicCamera, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { siteScale } from "./atmosphere";
import { type IslandSite, XI_SITE } from "./site";

// Zoom of the first view on a wide and on an upright screen.
const FIT = { wide: 1.2, upright: 0.95 } as const;
// The first view is seen from here, relative to what it looks at.
const FROM = new Vector3(290, 285, 360);
// Metres kept free above the tallest roof, for its badge.
const ROOM = 14;
// Up on the screen in that view.
const SCREEN_UP = new Vector3(0, 1, 0)
  .addScaledVector(FROM.clone().normalize(), -FROM.clone().normalize().y)
  .normalize();

const SCREEN_RIGHT = new Vector3().crossVectors(new Vector3(0, 1, 0), FROM).normalize();
// How much of the height or of the width of the first view a complex takes at least. A large,
// low complex is brought closer until it does: seen from where a small one with towers is
// seen from, it would be a patch in the middle of the screen.
const FILL = { high: 0.58, wide: 0.66 } as const,
  CLOSEST = 4;

export class IslandCamera {
  private fitting = true;
  private aspect = 1;
  // How far the first view is raised to take in the tallest buildings.
  private lift = 0;
  readonly camera = new OrthographicCamera(-200, 200, 170, -170, 1, 2000);
  readonly controls: OrbitControls;
  // `tops` are the roofs that the first view has to show.
  constructor(
    canvas: HTMLCanvasElement,
    private readonly changed: () => void,
    private readonly site: IslandSite = XI_SITE,
    private readonly tops: readonly Vector3[] = [],
  ) {
    this.camera.far = Math.max(2000, 2000 * siteScale(site));
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = 1.2;
    this.controls.minZoom = 0.65;
    this.controls.maxZoom = 6;
    this.controls.addEventListener("change", changed);
    this.controls.addEventListener("start", () => {
      this.fitting = false;
    });
    this.overview();
  }
  resize(width: number, height: number): void {
    const aspect = width / height,
      half = Math.max(170, 140 / aspect) * siteScale(this.site);
    this.aspect = aspect;
    Object.assign(this.camera, {
      left: -half * aspect,
      right: half * aspect,
      top: half,
      bottom: -half,
    });
    if (this.fitting) this.fit();
    this.camera.updateProjectionMatrix();
    this.changed();
  }
  // The usual first view, moved up and out as far as the tallest roof needs: a tower that
  // stands on a small site would otherwise leave the screen at the top.
  private fit(): void {
    const usual = this.aspect < 1 ? FIT.upright : FIT.wide,
      half = this.camera.top,
      seen = half / usual,
      ground = new Vector3(this.site.center[0], 0, this.site.center[1]);
    // What the complex takes up on the screen, from its lowest ground to its highest badge.
    let top = 0,
      high = 0,
      low = 0,
      side = 0;
    const take = (point: Vector3, room: number): number => {
      const from = point.sub(ground),
        up = from.dot(SCREEN_UP);
      high = Math.max(high, up + room);
      low = Math.min(low, up);
      side = Math.max(side, Math.abs(from.dot(SCREEN_RIGHT)));
      return up + room;
    };
    for (const roof of this.tops) top = Math.max(top, take(roof.clone(), ROOM) * 1.1);
    for (const [x, z] of this.site.ring) take(new Vector3(x, 0, z), 0);
    const raised = Math.max(0, top - seen * 0.92) / 2,
      fitted = raised > 0 ? Math.max(this.controls.minZoom, half / (seen + raised)) : usual,
      closer = Math.min(
        CLOSEST,
        (2 * half * FILL.high) / Math.max(1, high - low),
        (2 * half * this.aspect * FILL.wide) / Math.max(1, 2 * side),
      ),
      // Brought closer, the complex is centred between its lowest ground and highest roof.
      lift = (closer > fitted ? Math.max(0, (high + low) / 2) : raised) / SCREEN_UP.y,
      // A complex wider than an upright screen is moved out until its ends are on it.
      widest = Math.max(this.controls.minZoom, (half * this.aspect * 0.94) / Math.max(1, side));
    this.camera.zoom = Math.min(widest, Math.max(fitted, closer));
    this.camera.position.y += lift - this.lift;
    this.controls.target.y += lift - this.lift;
    this.lift = lift;
  }
  overview(): void {
    this.fitting = true;
    this.lift = 0;
    this.controls.target.set(this.site.center[0], 0, this.site.center[1]);
    this.camera.position.copy(this.controls.target).addScaledVector(FROM, siteScale(this.site));
    this.fit();
    this.update();
  }
  top(): void {
    this.fitting = false;
    this.camera.position.set(
      this.site.center[0],
      500 * siteScale(this.site),
      this.site.center[1] + 0.1,
    );
    this.controls.target.set(this.site.center[0], 0, this.site.center[1]);
    this.camera.zoom = 1;
    this.update();
  }
  rotate(): void {
    const offset = this.camera.position
      .clone()
      .sub(this.controls.target)
      .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
    this.camera.position.copy(this.controls.target).add(offset);
    this.update();
  }
  zoom(factor: number): void {
    this.fitting = false;
    this.camera.zoom = Math.min(
      this.controls.maxZoom,
      Math.max(this.controls.minZoom, this.camera.zoom * factor),
    );
    this.update();
  }
  focus(target: Vector3, zoom: number): void {
    this.fitting = false;
    this.camera.position.add(target.clone().sub(this.controls.target));
    this.controls.target.copy(target);
    this.camera.zoom = zoom;
    this.update();
  }
  // Height of the visible area in metres, and the zoom that shows a given height.
  get visibleMetres(): number {
    return (this.camera.top - this.camera.bottom) / this.camera.zoom;
  }
  zoomFor(metres: number): number {
    return (this.camera.top - this.camera.bottom) / metres;
  }
  // Looks along the ground rather than down on it, for views close to people.
  lower(elevation: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target),
      length = offset.length(),
      flat = Math.hypot(offset.x, offset.z) || 1,
      reach = Math.cos(elevation) * length;
    offset.set((offset.x / flat) * reach, Math.sin(elevation) * length, (offset.z / flat) * reach);
    this.camera.position.copy(this.controls.target).add(offset);
    this.update();
  }
  follow(target: Vector3): void {
    if (this.controls.target.equals(target)) return;
    this.focus(target, this.camera.zoom);
  }
  private update(): void {
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.changed();
  }
  dispose(): void {
    this.controls.dispose();
  }
}
