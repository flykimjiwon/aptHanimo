import { type Destination, KINDS } from "../people/destinations";
import { PARTY_IDS, partyLabel, partySpeed, walkMinutes } from "../people/parties";
import type { Preferences } from "./options";
import type { VillageSession } from "./session";
import { element } from "./shell";

export const RATES = [1, 4, 12] as const;

export function walksMarkup(): string {
  const faces = PARTY_IDS.map(
    (id) =>
      `<button type="button" data-walkers="${id}" aria-pressed="false"><img src="/models/people/party-${id}.webp" width="72" height="72" alt="" loading="lazy">${partyLabel(id)}</button>`,
  ).join("");
  return `<section class="v-walks" aria-labelledby="v-walks-title"><h2 id="v-walks-title">누구와 어디까지 걸어볼까요?</h2><div class="v-party" role="group" aria-label="함께 걷는 사람">${faces}</div><div id="v-trip" class="v-trip" hidden><p><strong id="v-trip-name"></strong><span id="v-trip-left"></span></p><div class="v-trip-bar" aria-hidden="true"><span id="v-trip-done"></span></div><div class="v-trip-controls"><div class="v-rate" role="group" aria-label="보는 속도">${RATES.map((rate) => `<button type="button" data-rate="${rate}" aria-pressed="false">${rate}배속</button>`).join("")}</div><button type="button" data-action="trip-end">단지로 돌아오기</button></div></div><ul id="v-destinations" class="v-destinations" aria-label="걸어갈 곳"></ul><p class="v-walks-note">지도에 그려진 길을 따라, 큰길은 지도에 있는 횡단보도로 건너며 잰 거리예요. 시간은 <span id="v-speed"></span> 걷는다고 보고 오르막을 더한 추정이고, 신호 대기와 단지 출입구 위치는 들어 있지 않아요.</p></section>`;
}

const metres = (value: number): string =>
  value < 1000 ? `${Math.round(value / 10) * 10}m` : `${(value / 1000).toFixed(1)}km`;

export function describeWalk(item: Destination): string {
  return [
    metres(item.walk.metres),
    item.walk.climb >= 5 ? `오르막 ${Math.round(item.walk.climb)}m` : "거의 평지",
    item.walk.steps > 0 ? `계단 ${item.walk.steps}곳` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function row(item: Destination, speed: number): HTMLLIElement {
  const li = document.createElement("li"),
    button = document.createElement("button"),
    kind = document.createElement("span"),
    text = document.createElement("span"),
    name = document.createElement("strong"),
    detail = document.createElement("span"),
    time = document.createElement("span");
  button.type = "button";
  button.dataset.destination = item.id;
  kind.className = "v-kind";
  kind.dataset.kind = item.kind;
  kind.textContent = KINDS[item.kind];
  name.textContent = item.nearby ? `${item.name} 근처` : item.name;
  detail.textContent = describeWalk(item);
  text.append(name, detail);
  time.className = "v-minutes";
  time.textContent = `약 ${walkMinutes(item.walk.metres, item.walk.climb, speed)}분`;
  button.append(kind, text, time);
  li.append(button);
  return li;
}

export function bindWalks(
  getSession: () => VillageSession | null,
  getPreferences: () => Preferences,
  signal: AbortSignal,
): () => void {
  const list = element("#v-destinations", HTMLUListElement),
    trip = element("#v-trip", HTMLElement),
    left = element("#v-trip-left", HTMLElement),
    done = element("#v-trip-done", HTMLElement);
  const progress = (): void => {
    const session = getSession(),
      now = session?.trip ?? null;
    trip.hidden = !now;
    list.hidden = now !== null;
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-rate]"))
      button.setAttribute("aria-pressed", String(Number(button.dataset.rate) === session?.rate));
    if (!now || !session) return;
    const speed = partySpeed(getPreferences().walkers),
      { walk } = now.destination,
      ahead = now.remaining;
    element("#v-trip-name", HTMLElement).textContent = now.returning
      ? "단지로 돌아가는 길"
      : now.destination.name;
    left.textContent =
      ahead <= 0
        ? `도착 · ${metres(walk.metres)}, 실제로는 약 ${walkMinutes(walk.metres, walk.climb, speed)}분`
        : `${metres(walk.metres * ahead)} 남음 · 실제로는 약 ${walkMinutes(walk.metres * ahead, now.returning ? 0 : walk.climb * ahead, speed)}분`;
    done.style.transform = `scaleX(${1 - ahead})`;
  };
  const refresh = (): void => {
    const session = getSession(),
      speed = partySpeed(getPreferences().walkers);
    element("#v-speed", HTMLElement).textContent = `1분에 ${speed}m씩`;
    const items = session?.destinations() ?? [];
    if (items.length > 0) list.replaceChildren(...items.map((item) => row(item, speed)));
    else {
      const empty = document.createElement("li");
      empty.className = "v-empty";
      empty.textContent = session
        ? "이 동네는 길로 이어지는 역·정류장·학교 자료가 없어요."
        : "길을 살펴보고 있어요.";
      list.replaceChildren(empty);
    }
    progress();
  };
  window.addEventListener("village:trip", progress, { signal });
  return refresh;
}
