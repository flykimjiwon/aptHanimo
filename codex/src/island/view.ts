import {
  ACESFilmicToneMapping,
  Box3,
  Group,
  Matrix4,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import type { Land } from "../land/data";
import { disposeGroup } from "../scene/materials";
import { buildingLabel } from "../spatial/names";
import type { SpatialWorld } from "../spatial/types";
import type { Streets } from "../street/streetscape";
import type { IslandActor } from "./actor";
import { IslandAtmosphere } from "./atmosphere";
import { islandBuilding, islandBuildings } from "./buildings";
import { IslandCamera } from "./camera";
import { Cutaway, cutBody } from "./cutaway";
import { disposeIsland } from "./dispose";
import { IslandFrames } from "./frames";
import { islandGarden } from "./garden";
import { IslandInput } from "./input";
import type { VillageKit } from "./kit";
import { islandLand } from "./land";
import { applyLevels, FAR } from "./levels";
import type { IslandPalette } from "./palettes";
import { ShadowUpdates } from "./shadows";
import { buildingBase, buildingCenter, HEIGHT_SCALE, type IslandSite, XI_SITE } from "./site";
import { islandTown, type TownRect } from "./town";
import { IslandWalk } from "./walk";

export type IslandViewOptions = {
  readonly labelHost: HTMLElement;
  readonly site?: IslandSite;
  readonly walker?: IslandActor;
  readonly kit?: VillageKit | null;
  // Year the complex was approved for use; decides which era its facades follow.
  readonly year?: number | null;
  // Mapped shops and crossings; without them streets stay plain.
  readonly streets?: Streets | null;
  // Mapped parks, water and pitches around the complex.
  readonly land?: Land | null;
};

// Anything else that moves in the scene, such as passers-by.
export type IslandCrowd = {
  animated(reduced: boolean): boolean;
  update(delta: number, reduced: boolean): void;
};

type Badge = {
  readonly button: HTMLButtonElement;
  readonly x: number;
  readonly y: number;
  readonly depth: number;
};

export class IslandView {
  readonly renderer = new WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  readonly scene = new Scene();
  readonly rig: IslandCamera;
  get camera() {
    return this.rig.camera;
  }
  get controls() {
    return this.rig.controls;
  }
  readonly walker: IslandActor;
  readonly labelHost: HTMLElement;
  readonly site: IslandSite;
  private readonly kit: VillageKit | null;
  private readonly year: number | null;
  private readonly streets: Streets | null;
  private readonly cover: Land | null;
  private dressing: Group | null = null;
  beforeRender: (() => void) | null = null;
  crowd: IslandCrowd | null = null;
  following = false;
  labelsVisible = true;
  readonly viewport = new Vector2();
  private readonly labelCamera = new Matrix4();
  private readonly labelProjection = new Matrix4();
  private labelVisibility: boolean | null = null;
  // Pixels per metre the scenery was last prepared for.
  private scale = 0;
  private readonly shadows = new ShadowUpdates();
  get scenery(): Group {
    return this.land;
  }
  private readonly legacyWalker: boolean;
  readonly labels = new Map<string, HTMLButtonElement>();
  private land = new Group();
  private town: Group | null = null;
  private palette: IslandPalette | null = null;
  private reach: TownRect | null = null;
  private readonly cutaway = new Cutaway();
  private readonly atmosphere: IslandAtmosphere;
  private readonly resize: ResizeObserver;
  private readonly frames: IslandFrames;
  private readonly events = new AbortController();
  private disposed = false;
  private readonly reduce = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly movement: IslandInput;
  constructor(
    readonly host: HTMLElement,
    readonly world: SpatialWorld,
    options: HTMLElement | IslandViewOptions,
  ) {
    const settings = options instanceof HTMLElement ? { labelHost: options } : options;
    this.labelHost = settings.labelHost;
    this.site = settings.site ?? XI_SITE;
    this.kit = settings.kit ?? null;
    this.year = settings.year ?? null;
    this.streets = settings.streets ?? null;
    this.cover = settings.land ?? null;
    this.legacyWalker = !settings.walker;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setClearColor(0, 0);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.setAttribute(
      "aria-label",
      `실제 ${world.name} 단지 윤곽과 ${world.buildings.filter((b) => b.kind === "core").length}개 동으로 만든 3D 섬`,
    );
    this.renderer.domElement.setAttribute("role", "img");
    host.append(this.renderer.domElement);
    this.frames = new IslandFrames({
      animated: () => this.lively || this.shadows.pending,
      update: (delta) => {
        const direction = this.movement.direction(this.controls.getAzimuthalAngle());
        if (this.lively) this.shadows.step();
        for (let i = 0; i < (this.legacyWalker ? 4 : 1); i++)
          this.walker.update(delta, direction, this.reduce.matches);
        this.crowd?.update(delta, this.reduce.matches);
      },
      draw: () => this.draw(),
    });
    const core = world.buildings.filter((b) => b.kind === "core");
    this.rig = new IslandCamera(
      this.renderer.domElement,
      // Looking from elsewhere changes no shadow.
      () => this.frames.render(),
      this.site,
      core.map((b) => {
        const c = buildingCenter(b);
        return new Vector3(c[0], buildingBase(world, b) + b.height * HEIGHT_SCALE, c[1]);
      }),
    );
    this.atmosphere = new IslandAtmosphere(this.site);
    this.scene.add(this.atmosphere.group);
    this.walker = settings.walker ?? new IslandWalk(world);
    this.movement = new IslandInput(() => this.walker.active);
    this.scene.add(this.walker.group);
    for (const b of core) {
      const button = document.createElement("button"),
        label = buildingLabel(
          b.name,
          core.map((other) => other.name),
        );
      button.type = "button";
      button.className = "island-number";
      button.textContent = label.badge;
      button.dataset.name = label.kind;
      button.setAttribute("aria-label", `${label.full} 살펴보기`);
      button.dataset.building = b.id;
      this.labelHost.append(button);
      this.labels.set(b.id, button);
    }
    // Big complexes have dozens of buildings: smaller badges keep the model visible.
    this.labelHost.dataset.dense = String(this.labels.size > 20);
    this.resize = new ResizeObserver(() => this.resizeCanvas());
    this.resize.observe(host);
    this.frames.observe(host, () => this.movement.reset());
    const signal = this.events.signal;
    this.reduce.addEventListener(
      "change",
      () => {
        this.walker.update(0, [0, 0], this.reduce.matches);
        this.render();
        this.play();
      },
      { signal },
    );
  }
  // Whether anybody is moving.
  private get lively(): boolean {
    return (
      this.walker.active ||
      (this.walker.needsAnimation?.(this.reduce.matches) ?? false) ||
      (this.crowd?.animated(this.reduce.matches) ?? false)
    );
  }
  // Lights the scene with the sun of a given day and hour, or with the studio light again.
  sunAt(direction: Vector3 | null): void {
    this.atmosphere.aim(direction);
    this.render();
  }
  setPalette(palette: IslandPalette): void {
    const next = new Group();
    this.palette = palette;
    this.town = islandTown(this.world, palette, this.site, this.reach, this.streets, this.cover);
    this.dressing = null;
    const garden = islandGarden(this.world, palette, this.site, this.kit);
    this.cutaway.trees(garden);
    this.cutTown(this.town);
    next.add(islandLand(this.world, palette, this.site), garden, this.town);
    const core = this.world.buildings.filter((b) => b.kind === "core");
    if (this.kit) {
      const buildings = islandBuildings(core, this.world, palette, this.kit, this.year);
      this.cutaway.buildings(buildings);
      next.add(buildings);
    } else
      for (const b of core) {
        const building = islandBuilding(b, this.world, palette);
        this.cutaway.buildings(building, cutBody(b.ring, buildingBase(this.world, b)));
        next.add(building);
      }
    this.scene.remove(this.land);
    disposeIsland(this.land);
    this.land = next;
    this.scale = 0;
    this.scene.add(next);
    this.atmosphere.setPalette(palette);
    this.render();
  }
  private cutTown(town: Group): void {
    const houses = town.getObjectByName("town-buildings");
    if (houses instanceof Group) this.cutaway.buildings(houses);
    for (const name of ["town-trees", "land-trees"]) {
      const trees = town.getObjectByName(name);
      if (trees instanceof Group) this.cutaway.trees(trees);
    }
  }
  // Draws more of the measured town, for a walk that leaves the island.
  setReach(reach: TownRect | null): void {
    if (!this.palette || !this.town || (!reach && !this.reach)) return;
    this.reach = reach;
    const next = islandTown(this.world, this.palette, this.site, reach, this.streets, this.cover);
    this.cutTown(next);
    this.land.remove(this.town);
    disposeIsland(this.town);
    this.town = next;
    this.scale = 0;
    this.land.add(next);
    this.render();
  }
  // Things that stand on the drawn ground, replaced whenever the ground is drawn again.
  dress(next: Group): void {
    if (this.dressing) {
      this.land.remove(this.dressing);
      disposeIsland(this.dressing);
    }
    this.dressing = next;
    this.scale = 0;
    this.land.add(next);
    this.render();
  }
  private resizeCanvas(): void {
    const { width, height } = this.host.getBoundingClientRect();
    if (!width || !height) return;
    this.viewport.set(width, height);
    this.labelVisibility = null;
    this.renderer.setSize(width, height, false);
    this.rig.resize(width, height);
  }
  focus(id: string): void {
    const target = this.land.getObjectByName(id);
    if (target) this.rig.focus(new Box3().setFromObject(target).getCenter(new Vector3()), 2);
  }
  closeWalk(): void {
    const p = this.walker.position;
    this.rig.focus(new Vector3(p.x, p.y, p.z), 5);
  }
  input(x: number, z: number): void {
    this.movement.setTouch(x, z);
  }
  play(): void {
    this.frames.play();
  }
  // One picture of the scene as someone standing at `eye` and looking towards `towards` sees it,
  // `across` degrees wide where the stage is wide enough. It is drawn on the stage's own canvas,
  // so the light and colours are the stage's, and copied off before the usual view is drawn
  // again in the same turn: nothing of it shows on the stage. `hidden` is left out of it. Where
  // the stage is taller than a landscape picture, the middle band of it is kept. With `level`,
  // a dashed line marks the height of the eye across the picture.
  picture(
    eye: Vector3,
    towards: Vector3,
    {
      sky,
      hidden = [],
      level = false,
      across = 100,
      width = 720,
    }: {
      readonly sky: string;
      readonly hidden?: readonly Object3D[];
      readonly level?: boolean;
      readonly across?: number;
      readonly width?: number;
    },
  ): HTMLCanvasElement | null {
    const { x, y } = this.viewport;
    if (!x || !y) return null;
    const canvas = document.createElement("canvas"),
      context = canvas.getContext("2d");
    if (!context) return null;
    const aspect = x / y,
      shape = Math.max(aspect, 1.6),
      upright = Math.min(
        100,
        (2 * Math.atan(Math.tan((across * Math.PI) / 360) / aspect) * 180) / Math.PI,
      ),
      camera = new PerspectiveCamera(upright, aspect, 0.3, 4000),
      shown = hidden.map((object) => object.visible);
    camera.position.copy(eye);
    camera.lookAt(towards);
    camera.updateMatrixWorld();
    for (const object of hidden) object.visible = false;
    // From a window everything is near enough for its full shape.
    applyLevels(this.land, 2 * FAR);
    this.cutaway.aim(this.camera, null, 0);
    this.renderer.render(this.scene, camera);
    const source = this.renderer.domElement,
      band = Math.round(source.width / shape),
      top = Math.round((source.height - band) / 2);
    canvas.width = width;
    canvas.height = Math.round(width / shape);
    context.fillStyle = sky;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, top, source.width, band, 0, 0, canvas.width, canvas.height);
    if (level) {
      // Far away and level with the eye: where that falls in the picture is the eye's height.
      const far = towards.clone().sub(eye).setY(0).normalize().multiplyScalar(1e5).add(eye),
        line = ((((1 - far.project(camera).y) / 2) * source.height - top) * canvas.height) / band;
      if (line > 0 && line < canvas.height) {
        context.strokeStyle = "rgba(32, 70, 58, 0.8)";
        context.lineWidth = 2;
        context.setLineDash([10, 7]);
        context.beginPath();
        context.moveTo(0, line);
        context.lineTo(canvas.width, line);
        context.stroke();
        // Where the line is, as a share of the height, for whoever labels it.
        canvas.dataset.level = (line / canvas.height).toFixed(4);
      }
    }
    hidden.forEach((object, i) => {
      object.visible = shown[i] ?? true;
    });
    applyLevels(this.land, this.scale);
    this.draw();
    return canvas;
  }
  // Draws again after something in the scene has changed.
  render(): void {
    this.shadows.change();
    this.frames.render();
  }
  // Says that something that casts a shadow has changed, without asking for a frame.
  recast(): void {
    this.shadows.change();
  }
  private draw(): void {
    if (this.following) {
      const p = this.walker.position;
      this.rig.follow(new Vector3(p.x, p.y, p.z));
    }
    const visible = this.rig.visibleMetres,
      scale = this.viewport.y / visible;
    if (Math.abs(scale - this.scale) > 0.05) {
      this.scale = scale;
      if (applyLevels(this.land, scale)) this.shadows.change();
    }
    this.cutaway.aim(
      this.camera,
      this.following ? this.controls.target.clone().setY(this.controls.target.y + 0.9) : null,
      Math.min(12, Math.max(3, visible * 0.3)),
    );
    if (
      this.atmosphere.frameShadow(
        this.controls.target,
        visible * Math.max(1, this.viewport.x / Math.max(1, this.viewport.y)) * 0.6,
      )
    )
      this.shadows.change();
    this.beforeRender?.();
    if (this.shadows.due(performance.now(), scale < FAR))
      this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    if (
      this.labelVisibility === this.labelsVisible &&
      this.labelCamera.equals(this.camera.matrixWorld) &&
      this.labelProjection.equals(this.camera.projectionMatrix)
    )
      return;
    this.labelVisibility = this.labelsVisible;
    this.labelCamera.copy(this.camera.matrixWorld);
    this.labelProjection.copy(this.camera.projectionMatrix);
    if (!this.labelsVisible) {
      for (const button of this.labels.values()) button.hidden = true;
      return;
    }
    const { x: width, y: height } = this.viewport,
      badges: Badge[] = [];
    for (const b of this.world.buildings.filter((b) => b.kind === "core")) {
      const c = buildingCenter(b),
        p = new Vector3(
          c[0],
          buildingBase(this.world, b) + b.height * HEIGHT_SCALE + 5,
          c[1],
        ).project(this.camera),
        button = this.labels.get(b.id);
      if (!button) continue;
      if (p.z > 1 || Math.abs(p.x) > 0.95 || Math.abs(p.y) > 0.95) button.hidden = true;
      else
        badges.push({
          button,
          x: ((p.x + 1) * width) / 2,
          y: ((1 - p.y) * height) / 2,
          depth: button.getAttribute("aria-pressed") === "true" ? -Infinity : p.z,
        });
    }
    // Badges that would cover each other give way to the one in front; zooming in parts them.
    const room = this.labels.size > 20 || width < 700 ? 26 : 38,
      shown: Badge[] = [];
    for (const badge of badges.sort((a, b) => a.depth - b.depth)) {
      badge.button.hidden = shown.some(
        (other) => Math.hypot(other.x - badge.x, other.y - badge.y) < room,
      );
      if (badge.button.hidden) continue;
      badge.button.style.left = `${badge.x}px`;
      badge.button.style.top = `${badge.y}px`;
      shown.push(badge);
    }
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.frames.dispose();
    this.events.abort();
    this.movement.dispose();
    this.resize.disconnect();
    this.rig.dispose();
    disposeIsland(this.land);
    if (this.walker.dispose) this.walker.dispose();
    else disposeGroup(this.walker.group);
    this.atmosphere.dispose();
    this.scene.clear();
    this.beforeRender = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.host.replaceChildren();
    this.labelHost.replaceChildren();
  }
}
