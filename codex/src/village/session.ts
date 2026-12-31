import { type Group, Vector3 } from "three";
import { markExplored } from "../community/journal";
import { complexSchema } from "../community/schema";
import { disposeIsland } from "../island/dispose";
import type { VillageKit } from "../island/kit";
import { PALETTES } from "../island/palettes";
import { buildingBase, buildingCenter, type IslandSite } from "../island/site";
import { type TownRect, townRect } from "../island/town";
import { IslandView } from "../island/view";
import { type Land, NO_LAND } from "../land/data";
import { type Nearby, nearbyLand, shoreReach } from "../land/nearby";
import { type Destination, destinations, streetStarts } from "../people/destinations";
import type { PeopleLibrary } from "../people/models";
import {
  PARTIES,
  type PasserGroup,
  partyLabel,
  partyWheels,
  passerGroups,
  passers,
} from "../people/parties";
import { transitPlaces } from "../people/places";
import { Residents } from "../people/residents";
import { StreetGraph } from "../people/streets";
import { SurfaceIndex } from "../people/surface";
import { NO_TRANSIT, type WorldTransit } from "../people/transit";
import { buildingLabel } from "../spatial/names";
import type { SpatialWorld, XY } from "../spatial/types";
import { NO_STREET, type Street } from "../street/data";
import { SignalLamps } from "../street/lamps";
import { Streets, streetscape } from "../street/streetscape";
import { type DaylightReport, daylight, sunDirection } from "../sun/daylight";
import { clearFrom, floorsOf, type Outlook, outlook, outlookFaces } from "../sun/outlook";
import { buddyCompanion, peopleCompanion } from "./companion";
import type { Pose, Preferences } from "./options";
import { outlookFan } from "./outlook-scene";
import { bindPicking } from "./picking";
import { VillageRoute } from "./route";
import { element } from "./shell";
import { siteFor } from "./sites";
import { VillageWalker } from "./walker";

// Metres of town drawn around a walk that leaves the island.
const WALK_MARGIN = 90,
  PLACE_MARGIN = 40;
// People are shown at real size close up. From far away they are enlarged, at most this much.
const FAR_SCALE = 4,
  FAR_PIXELS = 26;
export type Trip = {
  readonly destination: Destination;
  readonly remaining: number;
  readonly returning: boolean;
};

export class VillageSession {
  readonly view: IslandView;
  readonly actor: VillageWalker;
  private readonly events = new AbortController();
  private readonly route: VillageRoute;
  private routeVersion = -1;
  private state = "";
  private following = false;
  private readonly site: IslandSite;
  private readonly graph: StreetGraph;
  private readonly streets: Streets;
  private surface: SurfaceIndex | null = null;
  // Height of a footbridge on the walk to a destination, by metres walked.
  private levels: ((progress: number) => number | null) | null = null;
  private places: Group | null = null;
  private residents: Residents | null = null;
  private lamps: SignalLamps | null = null;
  private clock = 0;
  private rect: TownRect;
  private destination: Destination | null = null;
  private found: { readonly wheels: boolean; readonly items: readonly Destination[] } | null = null;
  private shown = "";
  private closed = false;
  private readonly goal = element("#v-goal", HTMLElement);
  private readonly marker = element("#v-friend", HTMLButtonElement);
  private readonly status = element("#v-status", HTMLElement);
  constructor(
    readonly world: SpatialWorld,
    preferences: Preferences,
    kit: VillageKit | null = null,
    private people: PeopleLibrary | null = null,
    private readonly transit: WorldTransit = NO_TRANSIT,
    year: number | null = null,
    street: Street = NO_STREET,
    private readonly streetKit: VillageKit | null = null,
    private readonly land: Land = NO_LAND,
  ) {
    const site = siteFor(world);
    this.site = site;
    this.preferences = preferences;
    this.streets = new Streets(world, street);
    this.graph = new StreetGraph(
      world,
      this.streets.crossings,
      this.streets.roads,
      this.streets.spans,
    );
    this.shore = shoreReach(site.ring, land);
    this.rect = townRect(world, site, null, this.shore);
    this.actor = new VillageWalker(world, site, preferences);
    this.actor.ground = (point) => this.surface?.heightAt(point) ?? null;
    this.actor.mayCross = this.streets.lights.mayCross;
    try {
      this.view = new IslandView(element("#v-canvas", HTMLElement), world, {
        labelHost: element("#v-labels", HTMLElement),
        site,
        walker: this.actor,
        kit,
        year,
        streets: this.streets,
        land: this.land,
      });
    } catch (error) {
      this.actor.dispose();
      throw error;
    }
    this.route = new VillageRoute(this.actor.navigation, (p) => this.surface?.heightAt(p) ?? null);
    this.view.scene.add(this.route.group);
    this.view.beforeRender = () => this.frame();
    this.setPalette(preferences);
    this.setParty(preferences);
    this.view.crowd = {
      animated: (reduced) => !reduced && this.view.following,
      update: (delta, reduced) => this.liven(delta, reduced),
    };
    const buildings = element("#v-building", HTMLSelectElement);
    buildings.replaceChildren(new Option("동 번호로 찾기", ""));
    const core = world.buildings.filter((b) => b.kind === "core");
    this.names = core.map((building) => building.name);
    this.buildingNames = new Map(core.map((building) => [building.id, building.name]));
    for (const building of core)
      buildings.add(new Option(buildingLabel(building.name, this.names).full, building.id));
    this.view.renderer.domElement.tabIndex = 0;
    bindPicking(
      this.view,
      (pick) => {
        switch (pick.kind) {
          case "building":
            this.selectBuilding(pick.id);
            break;
          case "ground":
            this.walkTo(pick.point);
            break;
        }
      },
      this.events.signal,
    );
    this.view.renderer.domElement.addEventListener(
      "keydown",
      (e) => {
        if (
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"].includes(e.key)
        ) {
          this.actor.manual();
          this.view.play();
        }
      },
      { signal: this.events.signal },
    );
    this.view.controls.addEventListener("change", () => {
      element("#v-north", HTMLElement).style.transform =
        `rotate(${this.view.controls.getAzimuthalAngle()}rad)`;
    });
    this.view.render();
  }
  setPalette(preferences: Preferences): void {
    this.preferences = preferences;
    this.view.setPalette(PALETTES[preferences.theme]);
    this.redraw();
  }
  // Everything that stands on the drawn ground follows it when the ground is drawn again.
  private redraw(): void {
    this.surface = new SurfaceIndex(this.view.scenery);
    if (this.places) {
      this.view.scene.remove(this.places);
      disposeIsland(this.places);
    }
    this.places = transitPlaces(
      this.transit,
      this.streets.roads,
      (p) => this.surface?.heightAt(p) ?? this.actor.navigation.heightAt(p),
      (p) => this.drawn(p, 6),
    );
    this.view.scene.add(this.places);
    const scene = streetscape(this.streets, this.streetKit, {
        site: this.site.ring,
        palette: PALETTES[this.preferences.theme],
        heightAt: (p) => this.surface?.heightAt(p) ?? this.actor.navigation.heightAt(p),
        drawn: (p) => this.drawn(p, 5),
        stops: [...this.transit.bus, ...this.transit.subway].map((stop) => stop.position),
      }),
      { lamps } = scene.userData;
    this.lamps = lamps instanceof SignalLamps ? lamps : null;
    this.view.dress(scene);
    this.routeVersion = -1;
  }
  private drawn(p: XY, pad = 14): boolean {
    const { minX, maxX, minZ, maxZ } = this.rect;
    return p[0] > minX + pad && p[0] < maxX - pad && p[1] > minZ + pad && p[1] < maxZ - pad;
  }
  private preferences: Preferences;
  setBuddy(preferences: Preferences): void {
    this.preferences = preferences;
    if (!this.actor.people) this.actor.setBuddy(preferences);
    this.refresh();
  }
  // The models of the chosen party must be loaded; otherwise the small friend walks.
  setParty(preferences: Preferences): void {
    this.preferences = preferences;
    const { walkers: party } = preferences;
    // A stroller does not carry on over steps chosen for people on foot.
    if (this.destination && this.destination.walk.steps > 0 && partyWheels(party)) this.endTrip();
    this.actor.setCompanion(
      party !== "buddy" && this.people?.has(PARTIES[party].members)
        ? peopleCompanion(this.people, party, preferences.outfit)
        : buddyCompanion(preferences),
    );
    this.introduce();
    this.routeVersion = -1;
    this.refresh();
    if (this.view.following) this.follow();
  }
  // Another look for everybody: the group that walks changes now, and the passers-by come back
  // with `populate` once their models are there.
  setPeople(people: PeopleLibrary | null, preferences: Preferences): void {
    if (people !== this.people) {
      this.residents?.dispose();
      this.residents?.group.removeFromParent();
      this.residents = null;
      this.people?.release();
      this.people = people;
    }
    this.setParty(preferences);
  }
  private introduce(): void {
    const { walkers } = this.preferences;
    this.residents?.without(
      new Set(walkers === "buddy" ? [] : PARTIES[walkers].members.map((member) => member.model)),
    );
  }
  // Passers-by appear once their models are there; the walk does not wait for them.
  populate(groups: readonly PasserGroup[]): void {
    if (!this.people || this.closed) return;
    this.residents = new Residents(
      this.people,
      this.graph,
      {
        heightAt: (p) => this.surface?.heightAt(p) ?? this.actor.navigation.heightAt(p),
        drawn: (p) => this.drawn(p),
        mayCross: this.streets.lights.mayCross,
      },
      { groups, focus: this.site.center, radius: this.crowdRadius },
    );
    this.view.scene.add(this.residents.group);
    this.introduce();
    this.refresh();
  }
  // Lights and passers-by run at the speed the walk is watched at, so nobody waits longer than
  // their steps say. Lights change with reduced motion too: a walk would stop at them forever.
  private liven(delta: number, reduced: boolean): void {
    this.clock += delta;
    this.streets.lights.advance(delta * this.actor.rate);
    this.lamps?.update(reduced || this.clock % 1 < 0.5);
    if (reduced) return;
    const p = this.actor.position;
    // Near a walker the crowd gathers close by; in the overview it spreads over the island.
    this.residents?.update(
      delta * this.actor.rate,
      this.view.following ? [p.x, p.z] : this.site.center,
      this.view.following ? 50 : this.crowdRadius,
      [p.x, p.z],
    );
  }
  // Passers-by for this complex: more groups on wider grounds, each in clothes of its own.
  get passers(): PasserGroup[] {
    const { minX, maxX, minZ, maxZ } = this.site.bounds;
    return passers(this.world.id, passerGroups((maxX - minX) * (maxZ - minZ)));
  }
  private get crowdRadius(): number {
    const { minX, maxX, minZ, maxZ } = this.site.bounds;
    return Math.max(maxX - minX, maxZ - minZ) * 0.6 + 40;
  }
  // Walks from where the group stands inside the complex, nearest first.
  destinations(): readonly Destination[] {
    const wheels = partyWheels(this.preferences.walkers);
    if (this.found?.wheels === wheels) return this.found.items;
    const p = this.actor.position,
      starts = streetStarts(this.graph, this.actor.navigation, [p.x, p.z]);
    this.found = {
      wheels,
      items: destinations(
        this.world,
        this.transit,
        this.graph.reach(starts, wheels),
        this.streets.roads,
        this.graph.reach(starts, wheels, Infinity, "direct"),
      ),
    };
    return this.found.items;
  }
  get trip(): Trip | null {
    const remaining = this.actor.remaining;
    if (!this.destination || remaining === null) return null;
    return { destination: this.destination, remaining, returning: this.actor.returning };
  }
  get rate(): number {
    return this.actor.rate;
  }
  setRate(rate: number): void {
    this.actor.rate = rate;
    this.shown = "";
    this.refresh();
  }
  startTrip(id: string): void {
    const item = this.destinations().find((candidate) => candidate.id === id);
    if (!item) return;
    const trail = item.walk.trail(),
      xs = trail.points.map((p) => p[0]),
      zs = trail.points.map((p) => p[1]);
    this.destination = item;
    this.reach({
      minX: Math.min(...xs) - WALK_MARGIN,
      maxX: Math.max(...xs) + WALK_MARGIN,
      minZ: Math.min(...zs) - WALK_MARGIN,
      maxZ: Math.max(...zs) + WALK_MARGIN,
    });
    // Worked out on the ground as it is drawn now, the same the bridges are built on.
    this.levels = this.streets.spans.along(
      trail.points,
      (p) => this.surface?.heightAt(p) ?? this.actor.navigation.heightAt(p),
    ).level;
    this.actor.travel(trail, this.levels);
    if (this.actor.rate === 1) this.actor.rate = 4;
    this.follow(10);
    this.goal.textContent = item.nearby ? `${item.name} 근처` : item.name;
    this.refresh();
  }
  endTrip(): void {
    if (!this.destination) return;
    this.actor.leave();
    this.finishTrip();
    this.refresh();
    if (this.view.following) this.follow();
  }
  private finishTrip(): void {
    this.destination = null;
    this.levels = null;
    this.actor.rate = 1;
    this.goal.hidden = true;
    this.reach(null);
  }
  private readonly shore: TownRect | null;
  // Names of the complex's own buildings, as the map gives them.
  private readonly names: readonly string[];
  readonly buildingNames: ReadonlyMap<string, string>;
  private sunlight: DaylightReport | null = null;
  // The hour of the shortest day whose shadows are shown, or null under the studio light.
  sunHour: number | null = null;
  private near: Nearby | null = null;
  // True while the town is drawn out to a park or a river.
  private placed = false;
  private reach(reach: TownRect | null): void {
    this.rect = townRect(this.world, this.site, reach, this.shore);
    this.view.setReach(reach);
    this.redraw();
  }
  setPose(pose: Pose): void {
    this.actor.setPose(pose);
    this.refresh();
  }
  refresh(): void {
    this.actor.update(0, [0, 0], matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.view.render();
    this.view.play();
  }
  pause(): void {
    this.actor.pause();
    this.view.input(0, 0);
    this.refresh();
  }
  toggleWalk(): void {
    if (this.actor.active) this.pause();
    else {
      this.actor.start();
      this.refresh();
    }
  }
  // `metres` is the height of the visible area.
  follow(metres = this.actor.people ? 8 : 20): void {
    this.view.following = true;
    this.view.controls.maxZoom = this.view.rig.zoomFor(4.5);
    const p = this.actor.position;
    this.view.rig.focus(new Vector3(p.x, p.y, p.z), this.view.rig.zoomFor(metres));
    if (this.actor.people) this.view.rig.lower(0.44);
    this.view.render();
    this.view.play();
    this.marker.textContent = partyLabel(this.preferences.walkers);
    if (!this.destination)
      this.status.textContent = "가까이 따라가요. 바닥을 누르면 그곳으로 걸어가요.";
  }
  // Parks and water around the complex, as the map draws them.
  nearby(): Nearby {
    this.near ??= nearbyLand(this.site.ring, this.land, this.world.bounds);
    return this.near;
  }
  // Draws the town as far as a park or a river and looks at the part nearest the complex.
  showPlace(id: string): void {
    const near = this.nearby(),
      place = [...near.parks, ...(near.water ? [near.water] : [])].find((item) => item.id === id);
    if (!place?.shown) return;
    this.pause();
    this.endTrip();
    this.view.following = false;
    this.placed = true;
    this.reach({
      minX: place.box.minX - PLACE_MARGIN,
      maxX: place.box.maxX + PLACE_MARGIN,
      minZ: place.box.minZ - PLACE_MARGIN,
      maxZ: place.box.maxZ + PLACE_MARGIN,
    });
    // Half way between the complex and the place, wide enough for both.
    const [cx, cz] = this.site.center,
      middle: XY = [(cx + place.at[0]) / 2, (cz + place.at[1]) / 2],
      y = this.surface?.heightAt(middle) ?? this.actor.navigation.heightAt(middle),
      span = Math.hypot(place.at[0] - cx, place.at[1] - cz) + 280;
    this.view.rig.focus(
      new Vector3(middle[0], y, middle[1]),
      this.view.rig.zoomFor(Math.min(680, Math.max(260, span))),
    );
    this.status.textContent = `${place.name ?? (place.kind === "water" ? "물가" : "공원")} 쪽을 보고 있어요. 외곽선은 지도 자료이고 나무와 색은 연출이에요.`;
    this.refresh();
  }
  overview(top = false): void {
    if (this.placed) {
      this.placed = false;
      this.reach(null);
    }
    this.view.following = false;
    if (top) this.view.rig.top();
    else this.view.rig.overview();
    this.status.textContent = "건물 번호를 눌러 살펴보고, 빈 공간을 누르면 그곳으로 걸어가요.";
  }
  selectBuilding(id: string): void {
    if (!id) {
      element("#v-approach", HTMLButtonElement).hidden = true;
      for (const button of this.view.labels.values()) button.setAttribute("aria-pressed", "false");
      this.overview();
      return;
    }
    if (!this.world.buildings.some((b) => b.id === id && b.kind === "core")) return;
    this.pause();
    this.endTrip();
    this.view.following = false;
    this.view.focus(id);
    element("#v-building", HTMLSelectElement).value = id;
    element("#v-approach", HTMLButtonElement).hidden = false;
    for (const [key, button] of this.view.labels)
      button.setAttribute("aria-pressed", String(key === id));
    const name = buildingLabel(
      this.world.buildings.find((b) => b.id === id)?.name ?? "",
      this.names,
    ).full;
    markExplored(complexSchema.parse(this.world.id), "building");
    const sun = this.daylight().buildings.find((item) => item.id === id);
    this.status.textContent = sun
      ? `${name} 위치를 보고 있어요. 동짓날 한낮 ${sun.side}쪽 면 햇빛은 저층 ${sun.low}시간, 고층 ${sun.high}시간쯤으로 어림돼요.`
      : `${name} 위치를 보고 있어요. 주변 빈 공간으로 걸어갈 수도 있어요.`;
  }
  // Hours of winter sun on each building: worked out once, when first asked for.
  daylight(): DaylightReport {
    this.sunlight ??= daylight(this.world);
    return this.sunlight;
  }
  // What can be asked about a building's outlook: its floors by height and the faces looked from.
  outlookAbout(id: string): { floors: number; sides: string[] } | null {
    const building = this.world.buildings.find((b) => b.id === id && b.kind === "core");
    if (!building) return null;
    const sides = outlookFaces(building).map((face) => face.side);
    return sides.length ? { floors: floorsOf(building), sides } : null;
  }
  // The lowest floor from which half the directions are open. Worked out once a face.
  outlookClear(id: string, face = 0): number | null {
    const key = `${id}:${face}`;
    if (!this.cleared.has(key)) this.cleared.set(key, clearFrom(this.world, id, 0.5, face));
    return this.cleared.get(key) ?? null;
  }
  private readonly cleared = new Map<string, number | null>();
  private fan: Group | null = null;
  private fanOf = "";
  // Shows the outlook from a floor: a fan over the scene at eye level, and a picture taken from
  // there. The scene's relief is 35% of the real one, so on slopes the picture and the numbers,
  // which use real heights, can differ.
  showOutlook(
    id: string,
    floor: number,
    face = 0,
  ): { seen: Outlook; picture: HTMLCanvasElement | null } | null {
    const building = this.world.buildings.find((b) => b.id === id && b.kind === "core"),
      seen = building ? outlook(this.world, id, floor, face) : null;
    if (!building || !seen) {
      this.hideOutlook();
      return null;
    }
    const y = buildingBase(this.world, building) + seen.eye,
      { at, out } = seen.face,
      key = `${id}:${face}`;
    if (this.fan) {
      this.view.scene.remove(this.fan);
      disposeIsland(this.fan);
    }
    this.fan = outlookFan(seen, y);
    this.view.scene.add(this.fan);
    // The camera moves when another building or face is chosen, not with every floor.
    if (this.fanOf !== key) {
      this.fanOf = key;
      this.view.following = false;
      this.view.rig.focus(
        new Vector3(at[0] + out[0] * 90, y, at[1] + out[1] * 90),
        Math.min(this.view.controls.maxZoom, this.view.rig.zoomFor(420)),
      );
    }
    // People are drawn larger than life from afar; in the picture they are their own size. The
    // next frame of the stage sizes them again.
    this.actor.group.scale.setScalar(this.actor.people ? 1 : 0.42);
    this.residents?.scale(1);
    this.status.textContent = `${buildingLabel(building.name, this.names).full} ${seen.floor}층 눈높이에 부채꼴로 표시했어요. 초록은 300m 넘게 트인 방향, 주황은 건물에 막힌 방향이에요.`;
    // A step and a half out of the wall, so that balconies and frames do not fill the picture,
    // looking a little below level, as from a window.
    const eye = new Vector3(at[0] + out[0] * 1.5, y, at[1] + out[1] * 1.5),
      picture = this.view.picture(
        eye,
        new Vector3(at[0] + out[0] * 100, y - 12, at[1] + out[1] * 100),
        { sky: PALETTES[this.preferences.theme].sky, hidden: [this.fan], level: true },
      );
    return { seen, picture };
  }
  hideOutlook(): void {
    if (!this.fan) return;
    this.view.scene.remove(this.fan);
    disposeIsland(this.fan);
    this.fan = null;
    this.fanOf = "";
    this.view.render();
  }
  // Lights the model as on the shortest day at an hour of solar time, or as usual again.
  showSun(hour: number | null, clock = ""): void {
    this.sunHour = hour;
    if (hour === null) {
      this.view.sunAt(null);
      this.status.textContent =
        "평소 조명으로 돌아왔어요. 이 조명은 보기 좋게 맞춘 것이고 특정한 날의 해가 아니에요.";
      return;
    }
    const [x, y, z] = sunDirection(this.world.origin.latitude, hour);
    this.view.sunAt(new Vector3(x, y, z));
    this.status.textContent = `동짓날 ${clock}쯤의 그림자예요. 건물 높이로 그린 어림이고, 지도에 높이가 없는 건물은 가정한 높이예요.`;
  }
  approach(): void {
    this.endTrip();
    const id = element("#v-building", HTMLSelectElement).value,
      building = this.world.buildings.find((b) => b.id === id);
    if (!building) return;
    const center = buildingCenter(building),
      candidates = [center, ...building.ring];
    for (const point of candidates) {
      const p = this.actor.navigation.nearestPassable(point, "walk", 30);
      if (p && this.actor.goTo(p)) {
        this.follow();
        this.refresh();
        return;
      }
    }
    this.status.textContent =
      "이 동 근처로 이어지는 모형 경로를 찾지 못했어요. 다른 빈 공간을 골라 주세요.";
  }
  walkTo(point: XY): void {
    if (this.destination) {
      this.status.textContent = "단지로 돌아온 뒤에 단지 안을 걸을 수 있어요.";
      return;
    }
    if (!this.actor.goTo(point)) {
      this.status.textContent = "여기는 갈 수 없어요. 단지 안의 다른 빈 공간을 골라 주세요.";
      return;
    }
    this.refresh();
  }
  input(direction: XY): void {
    if (Math.hypot(...direction) > 0) this.actor.manual();
    this.view.input(...direction);
    this.view.play();
  }
  private resizePeople(): void {
    const perPixel = this.view.rig.visibleMetres / Math.max(1, this.view.viewport.y),
      scale = Math.min(FAR_SCALE, Math.max(1, (FAR_PIXELS * perPixel) / 1.7));
    // The small friend is modelled 2.4 times life size; close up it stands as tall as a child.
    this.actor.group.scale.setScalar(this.actor.people ? scale : Math.max(0.42, scale / 2.4));
    this.residents?.scale(scale);
    if (scale !== this.sized) this.view.recast();
    this.sized = scale;
  }
  // How much people were last enlarged; their shadows change with it.
  private sized = 0;
  private reportTrip(): void {
    const now = this.trip,
      goal = now?.destination.walk.trail,
      shown = now
        ? `${now.destination.id}:${now.returning}:${Math.ceil(now.remaining * 200)}:${this.rate}`
        : `none:${this.rate}`;
    if (now && goal) {
      const end = this.actor.route.at(-1) ?? [0, 0],
        spot = new Vector3(
          end[0],
          (this.surface?.heightAt(end) ?? this.actor.navigation.heightAt(end)) + 3.6,
          end[1],
        ).project(this.view.camera),
        size = this.view.viewport;
      this.goal.hidden = Math.abs(spot.x) > 0.92 || Math.abs(spot.y) > 0.92 || now.returning;
      this.goal.style.left = `${((spot.x + 1) / 2) * size.x}px`;
      this.goal.style.top = `${((1 - spot.y) / 2) * size.y}px`;
    }
    if (shown === this.shown) return;
    this.shown = shown;
    window.dispatchEvent(new Event("village:trip"));
  }
  private frame(): void {
    // Building numbers sit on the roofs, which are cut away while someone is followed.
    this.view.labelsVisible = !this.view.following;
    // The way back ends at the starting point; the trip is over there.
    if (this.destination && this.actor.remaining === null) this.finishTrip();
    this.resizePeople();
    this.reportTrip();
    const p = this.actor.position,
      center = new Vector3(p.x, p.y + 2, p.z);
    if (this.routeVersion !== this.actor.routeVersion) {
      this.routeVersion = this.actor.routeVersion;
      this.route.show(
        this.destination
          ? this.actor.route
          : this.actor.route.length
            ? [[p.x, p.z], ...this.actor.route]
            : [],
        this.actor.people ? 0.16 : 0.55,
        this.destination ? this.levels : null,
      );
    }
    this.route.onGround(this.view.following);
    if (this.view.following && (this.actor.remaining ?? 1) > 0.02) {
      const screen = center
          .clone()
          .add(new Vector3(0, this.actor.height * this.actor.group.scale.y - 1.2, 0))
          .project(this.view.camera),
        size = this.view.viewport;
      this.marker.hidden = Math.abs(screen.x) > 0.9 || Math.abs(screen.y) > 0.9 || screen.z > 1;
      this.marker.style.left = `${((screen.x + 1) / 2) * size.x}px`;
      this.marker.style.top = `${((1 - screen.y) / 2) * size.y}px`;
    } else if (!this.marker.hidden) this.marker.hidden = true;
    const state = `${this.actor.state}:${this.actor.pose}:${this.actor.waiting}`;
    if (state !== this.state) {
      this.state = state;
      if (this.actor.state === "arrived")
        markExplored(complexSchema.parse(this.world.id), "arrival");
      const messages = {
        idle: "바닥을 누르면 그곳으로 걸어가요.",
        moving: this.actor.waiting
          ? "횡단보도 앞에서 초록불을 기다리고 있어요."
          : this.destination
            ? "실제 지도 길을 따라 걷고 있어요."
            : "산책 중이에요. 언제든 멈추거나 다른 곳을 골라도 좋아요.",
        paused: "잠시 멈췄어요. 산책을 다시 누르면 이어서 걸어요.",
        arrived: this.destination
          ? "도착했어요. 산책을 다시 누르면 같은 길로 돌아가요."
          : "도착했어요. 다음으로 가고 싶은 곳을 골라 주세요.",
        blocked: "이어지는 경로를 찾지 못했어요. 가까운 빈 공간을 골라 주세요.",
      };
      this.status.textContent = messages[this.actor.state];
      document.querySelectorAll<HTMLButtonElement>("[data-pose]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.pose === this.actor.pose));
      });
      const walk = element('[data-action="walk"]', HTMLButtonElement);
      walk.setAttribute("aria-pressed", String(this.actor.active));
      walk.textContent = this.actor.active ? "잠시 멈추기" : "산책 시작";
      element(".v-stage", HTMLElement).dataset.state = this.actor.state;
    }
    if (this.following !== this.view.following) {
      this.following = this.view.following;
      element('.v-dock [data-action="follow"]', HTMLButtonElement).setAttribute(
        "aria-pressed",
        String(this.following),
      );
    }
  }
  dispose(): void {
    this.closed = true;
    this.events.abort();
    this.route.dispose();
    if (this.fan) disposeIsland(this.fan);
    this.residents?.dispose();
    if (this.places) disposeIsland(this.places);
    // Shared models outlive this view, so their GPU copies are dropped before it goes.
    this.people?.release();
    this.view.dispose();
    this.marker.hidden = true;
    this.goal.hidden = true;
  }
}
