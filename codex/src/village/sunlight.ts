import "./sunlight.css";
import { buildingLabel } from "../spatial/names";
import type { Daylight } from "../sun/daylight";
import type { VillageSession } from "./session";
import { element } from "./shell";

// Hours of the sun on the shortest day that the shadows can be looked at. The clock in Seoul runs
// about half an hour ahead of the sun on that day.
export const SUN_HOURS = [
  { hour: 9, clock: "9시 반" },
  { hour: 10.5, clock: "11시" },
  { hour: 12, clock: "12시 반" },
  { hour: 13.5, clock: "2시" },
  { hour: 15, clock: "3시 반" },
] as const;

export function sunlightMarkup(): string {
  return `<details class="v-sun" id="v-sun"><summary>겨울 한낮 햇빛 어림<span id="v-sun-brief" class="v-sun-brief"></span></summary><p class="v-sun-lead">동짓날 한낮 여섯 시간(해가 남쪽에 오는 때를 12시로 친 9–15시, 시계로는 9시 반부터 3시 반쯤) 가운데 동의 주된 면에 해가 직접 닿는 시간이에요. 길쭉한 동은 긴 두 면 가운데 남쪽에 가까운 면, 탑처럼 생긴 동은 남쪽에서 60도 안쪽을 보는 면으로 쟀고, 어느 쪽 면인지는 동마다 적었어요. 주변 건물과 땅의 그림자를 셈했고, 저층·중층·고층은 건물 높이의 1/6·1/2·5/6 지점이에요.</p><div class="v-sun-hours" role="group" aria-labelledby="v-sun-hours-title"><span id="v-sun-hours-title" class="v-sun-title">동짓날 그림자 보기</span><button type="button" data-sun="" aria-pressed="true">평소 조명</button>${SUN_HOURS.map(({ hour, clock }) => `<button type="button" data-sun="${hour}" aria-pressed="false">${clock}</button>`).join("")}</div><ul id="v-sun-rows" class="v-sun-rows"></ul><p id="v-sun-note" class="v-sun-note"></p></details>`;
}

const hours = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(1);

function cell(label: string, value: number, of: number): HTMLElement {
  const span = document.createElement("span"),
    name = document.createElement("span"),
    track = document.createElement("span"),
    fill = document.createElement("span"),
    figure = document.createElement("span");
  span.className = "v-sun-cell";
  name.textContent = label;
  track.className = "v-sun-track";
  track.setAttribute("aria-hidden", "true");
  fill.className = "v-sun-fill";
  fill.style.setProperty("width", `${Math.round((value / of) * 100)}%`);
  track.append(fill);
  figure.className = "v-sun-figure";
  figure.textContent = `${hours(value)}시간`;
  span.append(name, track, figure);
  return span;
}
function row(name: string, item: Daylight, of: number): HTMLLIElement {
  const li = document.createElement("li"),
    button = document.createElement("button"),
    head = document.createElement("span"),
    title = document.createElement("strong"),
    side = document.createElement("span");
  button.type = "button";
  button.dataset.sunBuilding = item.id;
  title.textContent = name;
  side.textContent = `${item.side}쪽 면`;
  head.className = "v-sun-head";
  head.append(title, side);
  button.append(
    head,
    cell("저층", item.low, of),
    cell("중층", item.middle, of),
    cell("고층", item.high, of),
  );
  li.append(button);
  return li;
}

export function bindSunlight(getSession: () => VillageSession | null): () => void {
  const panel = element("#v-sun", HTMLDetailsElement);
  // Called when a complex has been opened, and when the shown sun has changed.
  return (): void => {
    const session = getSession();
    panel.hidden = !session;
    if (!session) return;
    const report = session.daylight(),
      names = session.buildingNames,
      rows = report.buildings
        .map((item) => ({
          item,
          name: buildingLabel(names.get(item.id) ?? "", [...names.values()]).full,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true })),
      mean = (key: "low" | "high"): number =>
        rows.reduce((sum, { item }) => sum + item[key], 0) / Math.max(1, rows.length);
    element("#v-sun-rows", HTMLUListElement).replaceChildren(
      ...rows.map(({ item, name }) => row(name, item, report.of)),
    );
    element("#v-sun-brief", HTMLElement).textContent =
      rows.length > 0
        ? ` · 저층 평균 ${mean("low").toFixed(1)}시간, 고층 평균 ${mean("high").toFixed(1)}시간`
        : "";
    element("#v-sun-note", HTMLElement).textContent =
      `건물 높이로 셈한 어림이에요. 이 단지 ${report.own}개 동 가운데 ${report.ownSurveyed}개, 주변 건물 ${report.around}동 가운데 ${report.surveyed}동만 지도에 높이나 층수가 적혀 있고, 나머지는 가정한 높이(주변 건물은 9m)예요. 지도 범위 밖의 건물과 산, 나무, 세대가 보는 방향과 창 위치는 셈하지 못했어요. 화면의 그림자는 지형 높낮이를 35%로 줄인 모형에 드리운 것이라 비탈에서는 위 숫자와 다를 수 있어요. 법의 일조 기준에 맞는지 가린 것이 아니니, 실제 일조는 현장과 분양·설계 자료로 확인해 주세요.`;
    for (const button of panel.querySelectorAll<HTMLButtonElement>("[data-sun]"))
      button.setAttribute(
        "aria-pressed",
        String(
          (button.dataset.sun ?? "") === (session.sunHour === null ? "" : String(session.sunHour)),
        ),
      );
  };
}
