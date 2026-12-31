import "./village.css";
import { markExplored } from "../community/journal";
import { loadKit, STREET_KIT_URL } from "../island/kit";
import { PALETTES } from "../island/palettes";
import { loadLand } from "../land/data";
import { LOOKS, lookSchema, outfitSchema } from "../people/looks";
import { loadPeople, type PeopleLibrary } from "../people/models";
import { dressed, PARTIES, partySchema } from "../people/parties";
import { loadTransit } from "../people/transit";
import { loadSpatial } from "../spatial/load";
import type { SpatialWorld } from "../spatial/types";
import { loadStreet } from "../street/data";
import { loadWorldIndex, REFERENCE_WORLD_IDS, type WorldEntry, worldFacts } from "../worlds";
import { bindNeighborhood } from "./neighborhood";
import { poseSchema, preferenceSchema, preferenceUrl, readPreferences } from "./options";
import { bindOutlook } from "./outlook";
import { bindPad } from "./pad";
import { VillageSession } from "./session";
import { element, villageShell } from "./shell";
import { bindSunlight } from "./sunlight";
import { bindWalks, showFaces } from "./walks";

let preferences = readPreferences(new URL(location.href));
villageShell(preferences.look);
element(".v-stage", HTMLElement).append(element("#v-pad", HTMLElement));
const play = document.createElement("div");
play.className = "v-play";
element(".v-stage", HTMLElement).before(play);
play.append(element(".v-stage", HTMLElement), element(".v-bottom", HTMLElement));
let session: VillageSession | null = null,
  revision = 0,
  entries: readonly WorldEntry[] = [];
const events = new AbortController(),
  app = element("#app", HTMLDivElement);
const dialog = element("#v-settings", HTMLDialogElement),
  loading = element("#v-loading", HTMLElement);
const signal = events.signal;
const refreshNeighborhood = bindNeighborhood(() => session, signal);
bindPad(() => session, signal);
const refreshSunlight = bindSunlight(() => session);
const refreshOutlook = bindOutlook(() => session, signal);
const refreshWalks = bindWalks(
  () => session,
  () => preferences,
  signal,
);
function sync(): void {
  document.body.dataset.theme = preferences.theme;
  document.documentElement.style.setProperty("--v-sky", PALETTES[preferences.theme].sky);
  for (const field of ["theme", "walkers", "look", "outfit", "buddy", "species"] as const)
    document.querySelectorAll<HTMLButtonElement>(`button[data-${field}]`).forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset[field] === preferences[field]));
    });
  for (const part of document.querySelectorAll<HTMLElement>("[data-buddy-only]"))
    part.hidden = preferences.walkers !== "buddy";
  // Other clothes exist for people, in the looks that were given them.
  for (const part of document.querySelectorAll<HTMLElement>("[data-outfit-only]"))
    part.hidden = preferences.walkers === "buddy" || LOOKS[preferences.look].outfits < 2;
  showFaces(preferences.look);
  element("#v-complex", HTMLSelectElement).value = preferences.complex;
  // The older life-zone map only exists for the three reference complexes.
  const legacy = element("#v-legacy", HTMLAnchorElement);
  legacy.hidden = !REFERENCE_WORLD_IDS.includes(preferences.complex);
  legacy.href = `/world.html?complex=${legacy.hidden ? "xi" : preferences.complex}`;
  const entry = entries.find((candidate) => candidate.id === preferences.complex);
  element("#v-facts", HTMLElement).textContent = entry ? worldFacts(entry) : "";
  for (const row of document.querySelectorAll<HTMLTableRowElement>("#v-compare-rows tr"))
    row.toggleAttribute("data-current", row.dataset.world === preferences.complex);
  history.replaceState(history.state, "", preferenceUrl(new URL(location.href), preferences));
}
// Lists every published world. Without the index the three built-in options stay.
async function listWorlds(): Promise<void> {
  try {
    entries = (await loadWorldIndex()).worlds;
  } catch (error: unknown) {
    if (!(error instanceof Error)) throw error;
    entries = [];
    return;
  }
  const select = element("#v-complex", HTMLSelectElement);
  select.replaceChildren();
  for (const [basis, label] of [
    ["reference", "처음 만든 동네"],
    ["open", "공개 지도로 만든 동네"],
  ] as const) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const entry of entries.filter((candidate) => candidate.basis === basis))
      group.append(new Option(`${entry.name} · ${entry.district}`, entry.id));
    if (group.childElementCount > 0) select.append(group);
  }
  if (!entries.some((entry) => entry.id === preferences.complex))
    preferences = preferenceSchema.parse({ ...preferences, complex: "xi" });
  const cell = (text: string): HTMLTableCellElement => {
    const td = document.createElement("td");
    td.textContent = text;
    return td;
  };
  const place = (near: { name: string; metres: number } | undefined): string =>
    near ? `${near.name} ${near.metres.toLocaleString("ko-KR")}m` : "자료 없음";
  element("#v-compare-rows", HTMLElement).replaceChildren(
    ...entries.map((entry) => {
      const row = document.createElement("tr"),
        name = document.createElement("th"),
        go = document.createElement("button");
      name.scope = "row";
      name.textContent = `${entry.name} · ${entry.district}`;
      go.type = "button";
      go.dataset.visit = entry.id;
      go.textContent = "가 보기";
      go.setAttribute("aria-label", `${entry.name} 가 보기`);
      const action = document.createElement("td");
      action.append(go);
      row.dataset.world = entry.id;
      row.append(
        name,
        cell(entry.households > 0 ? entry.households.toLocaleString("ko-KR") : "기록 없음"),
        cell(entry.buildings > 0 ? String(entry.buildings) : "기록 없음"),
        cell(/^\d{4}/.exec(entry.approved)?.[0] ?? "기록 없음"),
        cell(place(entry.near.station)),
        cell(place(entry.near.school)),
        action,
      );
      return row;
    }),
  );
}
function approvedYear(id: string): number | null {
  const year = /^\d{4}/.exec(entries.find((entry) => entry.id === id)?.approved ?? "")?.[0];
  return year ? Number(year) : null;
}
// Blender-made parts dress the measured outlines; none of them is survey data.
const STAGING =
  " 외벽 색·창·발코니·현관·옥탑 모양은 준공 연도와 건물 용도에 맞춰 고른 연출이고, 나무·가로등·벤치·놀이터·정자 위치도 실제를 조사한 것이 아니에요. 횡단보도·신호등·가게 종류는 지도에 등록된 것만 그려서 빠진 곳이 있을 수 있고, 간판 모양과 층·주차된 차·차선·신호가 바뀌는 시간은 연출이에요.";
function describeSources(world: SpatialWorld): void {
  const entry = entries.find((candidate) => candidate.id === world.id),
    basis = element("#v-basis", HTMLElement),
    credit = element("#v-credit", HTMLElement);
  const cores = world.buildings.filter((building) => building.kind === "core").length;
  if (world.site) {
    basis.textContent = `단지 경계와 ${cores}개 동 윤곽은 OpenStreetMap 자료를 그대로 썼어요. 현장이나 위성 화면과 대조하지 않았고${entry && entry.buildings > 0 ? `, 서울시 기록의 동 수는 ${entry.buildings}개예요` : ""}. 층수 자료가 없는 건물은 3층 높이로 그렸어요.${STAGING}`;
    credit.textContent =
      "단지 경계·건물·길·횡단보도·가게 © OpenStreetMap contributors / ODbL 1.0 · 단지 정보: 서울특별시 공동주택 아파트 정보(공공누리 1유형) · 지형 Mapzen/Tilezen Terrarium";
  } else {
    // The model follows the map; where the Seoul record counts buildings differently, say so.
    basis.textContent = `단지 윤곽과 동 배치는 기존 지도 자료를 사용해요. 왕십리자이는 2026년 10월 12일 위성 화면과 대조했어요. 다른 두 단지는 이번에 위성 화면을 새로 대조하지 않았어요.${entry && entry.buildings > 0 && entry.buildings !== cores ? ` 모형은 ${cores}개 동이고 서울시 기록의 동 수는 ${entry.buildings}개예요.` : ""}`;
    basis.textContent += STAGING;
    credit.textContent =
      "단지 지도: 호갱노노 · 단지 정보: 서울특별시 공동주택 아파트 정보(공공누리 1유형) · 길·횡단보도·가게 © OpenStreetMap contributors / ODbL 1.0 · 지형 Mapzen/Tilezen Terrarium";
  }
}
// People are an addition: when their models fail to load, the small friend walks instead.
async function loadParty(): Promise<PeopleLibrary | null> {
  const people = await loadPeople(preferences.look),
    { walkers: party } = preferences;
  if (people && party !== "buddy")
    await people
      .load(dressed(PARTIES[party].members, preferences.outfit))
      .catch((error: unknown) => {
        if (!(error instanceof Error)) throw error;
      });
  return people;
}
async function chooseParty(value: string): Promise<void> {
  preferences = preferenceSchema.parse({ ...preferences, walkers: partySchema.parse(value) });
  sync();
  await loadParty();
  session?.setParty(preferences);
  refreshWalks();
}
async function populate(target: VillageSession): Promise<void> {
  const { look } = preferences,
    people = await loadPeople(look);
  if (!people) return;
  const groups = target.passers;
  await people.load(groups.flatMap((group) => group.members)).catch((error: unknown) => {
    if (!(error instanceof Error)) throw error;
  });
  // The look may have been changed again while these were on their way.
  if (session === target && preferences.look === look) target.populate(groups);
}
async function chooseOutfit(value: string): Promise<void> {
  const outfit = outfitSchema.parse(value);
  if (outfit === preferences.outfit) return;
  preferences = preferenceSchema.parse({ ...preferences, outfit });
  sync();
  await loadParty();
  // Chosen again, or the complex changed, while the picture was on its way.
  if (preferences.outfit === outfit) session?.setParty(preferences);
}
async function chooseLook(value: string): Promise<void> {
  const look = lookSchema.parse(value);
  if (look === preferences.look) return;
  preferences = preferenceSchema.parse({ ...preferences, look });
  sync();
  const target = session,
    people = await loadParty();
  if (!target || session !== target || preferences.look !== look) return;
  target.setPeople(people, preferences);
  refreshWalks();
  void populate(target);
}
async function openComplex(): Promise<void> {
  const current = ++revision;
  element(".v-stage", HTMLElement).dataset.ready = "false";
  session?.dispose();
  session = null;
  refreshNeighborhood();
  refreshWalks();
  refreshOutlook();
  element("#v-approach", HTMLButtonElement).hidden = true;
  element(".v-bottom", HTMLElement).inert = true;
  element(".v-camera", HTMLElement).inert = true;
  loading.hidden = false;
  loading.innerHTML = "<strong>동네를 펼치고 있어요.</strong><p>건물과 길을 준비하고 있어요.</p>";
  sync();
  try {
    const [world, kit, transit, people, street, streetKit, land] = await Promise.all([
      loadSpatial(preferences.complex),
      loadKit(),
      loadTransit(preferences.complex),
      loadParty(),
      loadStreet(preferences.complex),
      loadKit(STREET_KIT_URL),
      loadLand(preferences.complex),
    ]);
    if (current !== revision || signal.aborted) return;
    session = new VillageSession(
      world,
      preferences,
      kit,
      people,
      transit,
      approvedYear(world.id),
      street,
      streetKit,
      land,
    );
    // With `probe` in the address the session can be read from outside, to count what a view costs.
    if (new URL(location.href).searchParams.has("probe"))
      Reflect.set(globalThis, "__hanbakwi", session);
    refreshNeighborhood();
    refreshWalks();
    refreshSunlight();
    refreshOutlook();
    void populate(session);
    element("#v-title", HTMLElement).textContent = world.name;
    describeSources(world);
    document.title = `${world.name} · 한바퀴`;
    loading.hidden = true;
    element(".v-bottom", HTMLElement).inert = false;
    element(".v-camera", HTMLElement).inert = false;
    element(".v-stage", HTMLElement).dataset.ready = "true";
  } catch (error: unknown) {
    if (current !== revision || signal.aborted) return;
    if (!(error instanceof Error)) throw error;
    session?.dispose();
    session = null;
    loading.innerHTML =
      '<strong>동네를 열지 못했어요.</strong><p>연결과 브라우저의 3D 지원을 확인하고 다시 시도해 주세요.</p><button data-action="retry">다시 시도</button><a href="/world.html">기존 생활권 지도 열기</a>';
  }
}
app.addEventListener(
  "change",
  (e) => {
    if (!(e.target instanceof HTMLSelectElement)) return;
    switch (e.target.id) {
      case "v-complex":
        preferences = preferenceSchema.parse({ ...preferences, complex: e.target.value });
        void openComplex();
        break;
      case "v-building":
        session?.selectBuilding(e.target.value);
        break;
    }
  },
  { signal },
);
app.addEventListener(
  "click",
  (e) => {
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.walkers) {
      void chooseParty(button.dataset.walkers);
      return;
    }
    if (button.dataset.look) {
      void chooseLook(button.dataset.look);
      return;
    }
    if (button.dataset.outfit) {
      void chooseOutfit(button.dataset.outfit);
      return;
    }
    if (button.dataset.destination) {
      session?.startTrip(button.dataset.destination);
      element(".v-stage", HTMLElement).scrollIntoView({ block: "center" });
      return;
    }
    if (button.dataset.rate) {
      session?.setRate(Number(button.dataset.rate));
      return;
    }
    if (button.dataset.sun !== undefined) {
      const hour = button.dataset.sun === "" ? null : Number(button.dataset.sun);
      session?.showSun(hour, button.textContent ?? "");
      refreshSunlight();
      if (hour !== null) element(".v-stage", HTMLElement).scrollIntoView({ block: "center" });
      return;
    }
    if (button.dataset.sunBuilding) {
      session?.selectBuilding(button.dataset.sunBuilding);
      element(".v-stage", HTMLElement).scrollIntoView({ block: "center" });
      return;
    }
    for (const field of ["theme", "buddy", "species"] as const) {
      const value = button.dataset[field];
      if (value) {
        preferences = preferenceSchema.parse({ ...preferences, [field]: value });
        sync();
        if (field === "theme") session?.setPalette(preferences);
        else session?.setBuddy(preferences);
        if (field !== "theme") markExplored(preferences.complex, "buddy");
        return;
      }
    }
    const pose = poseSchema.safeParse(button.dataset.pose);
    if (pose.success) {
      session?.setPose(pose.data);
      return;
    }
    if (button.dataset.visit) {
      preferences = preferenceSchema.parse({ ...preferences, complex: button.dataset.visit });
      void openComplex();
      element(".v-intro", HTMLElement).scrollIntoView({ block: "start" });
      return;
    }
    if (button.dataset.building) {
      session?.selectBuilding(button.dataset.building);
      return;
    }
    if (button.dataset.place) {
      session?.showPlace(button.dataset.place);
      element(".v-stage", HTMLElement).scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    switch (button.dataset.action) {
      case "retry":
        void openComplex();
        break;
      case "settings":
        session?.pause();
        dialog.showModal();
        break;
      case "close-settings":
        dialog.close();
        break;
      case "show-friend":
        dialog.close();
        session?.follow();
        break;
      case "walk":
        session?.toggleWalk();
        break;
      case "follow":
        session?.follow();
        break;
      case "trip-end":
        session?.endTrip();
        refreshWalks();
        break;
      case "overview":
        session?.overview();
        break;
      case "top":
        session?.overview(true);
        break;
      case "rotate":
        session?.view.rig.rotate();
        break;
      case "plus":
        session?.view.rig.zoom(1.2);
        break;
      case "minus":
        session?.view.rig.zoom(1 / 1.2);
        break;
      case "approach":
        session?.approach();
        break;
      case "controls": {
        const pad = element("#v-pad", HTMLElement);
        pad.hidden = !pad.hidden;
        document.querySelectorAll('[data-action="controls"]').forEach((b) => {
          b.setAttribute("aria-expanded", String(!pad.hidden));
        });
        if (pad.hidden) session?.input([0, 0]);
        else {
          session?.follow();
          element(".v-stage", HTMLElement).scrollIntoView({ block: "nearest" });
        }
        break;
      }
    }
  },
  { signal },
);
dialog.addEventListener(
  "click",
  (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close();
    }
  },
  { signal },
);
window.addEventListener(
  "pagehide",
  () => {
    revision++;
    events.abort();
    session?.dispose();
  },
  { once: true },
);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
void listWorlds().then(openComplex);
