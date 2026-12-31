import "./outlook.css";
import { buildingLabel } from "../spatial/names";
import { OPEN } from "../sun/outlook";
import { describeOutlook, percent } from "./outlook-words";
import type { VillageSession } from "./session";
import { element } from "./shell";

// A floor's outlook: pick a building and a floor, and see how far the eye gets before a building
// stands in the way. The numbers come from src/sun/outlook.ts; the stage shows them as a fan at
// that height and a picture is taken from there.
export function outlookMarkup(): string {
  return `<details class="v-out" id="v-out"><summary>층에서 보는 조망 어림<span id="v-out-brief" class="v-out-brief"></span></summary><p class="v-out-lead">동과 층을 고르면, 그 층 눈높이에서 동의 주된 면 정면 좌우 60도를 볼 때 눈높이보다 높은 건물이 얼마나 가까이 있는지 어림해요. 위 화면에는 그 높이에 부채꼴로 표시하고, 아래에는 그 자리에서 본 모형 그림을 보여 줘요.</p><div class="v-out-controls"><label for="v-out-building">동</label><select id="v-out-building"></select><label for="v-out-floor">층</label><input id="v-out-floor" type="range" min="1" max="20" value="10" step="1" disabled><output id="v-out-floor-value" for="v-out-floor"></output><div id="v-out-faces" class="v-out-faces" role="group" aria-label="보는 면" hidden></div><button type="button" id="v-out-clear" hidden>표시 지우기</button></div><div id="v-out-result" class="v-out-result" hidden><p id="v-out-text" class="v-out-text" aria-live="polite"></p><div id="v-out-bars" class="v-out-bars" aria-hidden="true"></div><p class="v-out-key" aria-hidden="true"><span data-ends="open">300m 넘게 트임</span><span data-ends="building">건물</span><span data-ends="ground">언덕</span><span data-ends="edge">지도 끝</span><span class="v-out-axis">왼쪽 ← 정면 → 오른쪽 · 막대가 길수록 멀리 보여요</span></p><figure class="v-out-figure"><div id="v-out-picture" class="v-out-picture"></div><figcaption>그 층 눈높이에서 정면을 본 모형 그림이에요. 약간 내려다본 모습이고, 점선이 눈높이예요. 지도에 담긴 범위까지만 그려져 있어요. 모형은 땅의 높낮이를 35%로 줄여 그려서, 비탈진 동네에서는 그림 속 건물이 실제보다 높거나 낮게 걸칠 수 있어요. 위 숫자는 실제 높이로 센 값이에요.</figcaption></figure></div><p id="v-out-note" class="v-out-note"></p></details>`;
}

export function bindOutlook(
  getSession: () => VillageSession | null,
  signal: AbortSignal,
): () => void {
  const panel = element("#v-out", HTMLDetailsElement),
    buildings = element("#v-out-building", HTMLSelectElement),
    floor = element("#v-out-floor", HTMLInputElement),
    floorValue = element("#v-out-floor-value", HTMLOutputElement),
    faces = element("#v-out-faces", HTMLElement),
    clear = element("#v-out-clear", HTMLButtonElement),
    result = element("#v-out-result", HTMLElement),
    text = element("#v-out-text", HTMLElement),
    bars = element("#v-out-bars", HTMLElement),
    picture = element("#v-out-picture", HTMLElement),
    brief = element("#v-out-brief", HTMLElement);
  let face = 0,
    waiting = 0;
  const label = (session: VillageSession, id: string): string =>
    buildingLabel(session.buildingNames.get(id) ?? "", [...session.buildingNames.values()]).full;
  function reset(): void {
    result.hidden = true;
    clear.hidden = true;
    faces.hidden = true;
    floor.disabled = true;
    floorValue.textContent = "";
    brief.textContent = "";
    picture.replaceChildren();
    getSession()?.hideOutlook();
  }
  function show(): void {
    const session = getSession(),
      id = buildings.value;
    if (!session || !id) return;
    const shown = session.showOutlook(id, Number(floor.value), face);
    if (!shown) {
      reset();
      return;
    }
    const { seen } = shown,
      name = label(session, id),
      blocker = seen.nearest
        ? session.buildingNames.has(seen.nearest.id)
          ? `같은 단지 ${label(session, seen.nearest.id)}`
          : null
        : null;
    floorValue.textContent = `${seen.floor}층 · 눈높이 약 ${Math.round(seen.eye)}m`;
    text.textContent = describeOutlook(seen, name, blocker, session.outlookClear(id, face));
    brief.textContent = ` · ${name} ${seen.floor}층: 트인 방향 ${percent(seen.open)}%`;
    bars.replaceChildren(
      ...seen.rays.map((ray) => {
        const bar = document.createElement("span");
        bar.dataset.ends = ray.ends;
        bar.style.setProperty("height", `${Math.max(4, Math.round((ray.metres / OPEN) * 100))}%`);
        return bar;
      }),
    );
    if (shown.picture) {
      shown.picture.setAttribute("role", "img");
      shown.picture.setAttribute(
        "aria-label",
        `${name} ${seen.floor}층 눈높이에서 ${seen.face.side}쪽을 본 모형 그림`,
      );
      const level = document.createElement("span");
      level.className = "v-out-level";
      level.textContent = "눈높이";
      level.hidden = !shown.picture.dataset.level;
      level.style.setProperty("top", `${Number(shown.picture.dataset.level ?? 0) * 100}%`);
      picture.replaceChildren(shown.picture, level);
    } else picture.replaceChildren();
    result.hidden = false;
    clear.hidden = false;
  }
  // A slider sends many values in a row; one picture a frame is enough.
  function soon(): void {
    cancelAnimationFrame(waiting);
    waiting = requestAnimationFrame(show);
  }
  function choose(): void {
    const session = getSession(),
      id = buildings.value;
    face = 0;
    if (!session || !id) {
      reset();
      return;
    }
    const about = session.outlookAbout(id);
    if (!about) {
      reset();
      return;
    }
    session.selectBuilding(id);
    floor.max = String(about.floors);
    // Half way up to begin with: neither the best nor the worst the building has.
    floor.value = String(Math.max(1, Math.ceil(about.floors / 2)));
    floor.disabled = false;
    faces.replaceChildren(
      ...about.sides.map((side, i) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.outlookFace = String(i);
        button.textContent = `${side}쪽 면`;
        button.setAttribute("aria-pressed", String(i === 0));
        return button;
      }),
    );
    faces.hidden = about.sides.length < 2;
    show();
  }
  buildings.addEventListener("change", choose, { signal });
  floor.addEventListener("input", soon, { signal });
  faces.addEventListener(
    "click",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (!button?.dataset.outlookFace) return;
      face = Number(button.dataset.outlookFace);
      for (const other of faces.querySelectorAll("button"))
        other.setAttribute("aria-pressed", String(other === button));
      show();
    },
    { signal },
  );
  clear.addEventListener(
    "click",
    () => {
      buildings.value = "";
      reset();
    },
    { signal },
  );
  // Called when a complex has been opened.
  return (): void => {
    const session = getSession();
    panel.hidden = !session;
    cancelAnimationFrame(waiting);
    buildings.replaceChildren(new Option("동을 골라 주세요", ""));
    reset();
    if (!session) return;
    const names = [...session.buildingNames.values()];
    for (const [id, name] of [...session.buildingNames].sort((a, b) =>
      buildingLabel(a[1], names).full.localeCompare(buildingLabel(b[1], names).full, "ko", {
        numeric: true,
      }),
    ))
      buildings.add(new Option(buildingLabel(name, names).full, id));
    const report = session.daylight();
    element("#v-out-note", HTMLElement).textContent =
      `건물 윤곽과 높이로만 셈한 어림이에요. 층수는 건물 높이를 3m로 나눈 값이라 실제 층과 다를 수 있어요. 이 단지 ${report.own}개 동 가운데 ${report.ownSurveyed}개, 주변 건물 ${report.around}동 가운데 ${report.surveyed}동만 지도에 높이나 층수가 적혀 있고, 나머지는 가정한 높이(주변 건물은 9m)라서 실제로는 더 가릴 수 있어요. 나무, 지도 범위 밖의 건물과 산, 세대의 창이 어느 쪽을 보는지, 무엇이 보이는지(강·공원·산)는 셈하지 못했어요. 조망권을 따진 것이 아니니, 실제 조망은 현장에서 확인해 주세요.`;
  };
}
