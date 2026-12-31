import type { NearPlace } from "../land/nearby";
import { type Destination, KINDS } from "../people/destinations";
import { LOOKS, type Look, OUTFITS } from "../people/looks";
import { PARTY_IDS, type PartyId, partyLabel, partySpeed, walkMinutes } from "../people/parties";
import type { Preferences } from "./options";
import type { VillageSession } from "./session";
import { element } from "./shell";

export const RATES = [1, 4, 12] as const;

// The small friend is no person, so it has one picture whatever the people look like.
const face = (look: Look, id: PartyId): string =>
  `${LOOKS[id === "buddy" ? "real" : look].root}party-${id}.webp`;

export function walksMarkup(look: Look): string {
  const faces = PARTY_IDS.map(
      (id) =>
        `<button type="button" data-walkers="${id}" aria-pressed="false"><img src="${face(look, id)}" width="72" height="72" alt="" loading="lazy">${partyLabel(id)}</button>`,
    ).join(""),
    looks = Object.entries(LOOKS)
      .map(
        ([id, { label }]) =>
          `<button type="button" data-look="${id}" aria-pressed="false">${label}</button>`,
      )
      .join(""),
    outfits = Object.entries(OUTFITS)
      .map(
        ([id, label]) =>
          `<button type="button" data-outfit="${id}" aria-pressed="false">${label}</button>`,
      )
      .join("");
  return `<section class="v-walks" aria-labelledby="v-walks-title"><div class="v-walks-head"><h2 id="v-walks-title">누구와 어디까지 걸어볼까요?</h2><div class="v-looks"><div class="v-look" role="group" aria-label="사람 모습">${looks}</div><div class="v-look" role="group" aria-label="옷 색" data-outfit-only>${outfits}</div></div></div><div class="v-party" role="group" aria-label="함께 걷는 사람">${faces}</div><div id="v-trip" class="v-trip" hidden><p><strong id="v-trip-name"></strong><span id="v-trip-left"></span></p><div class="v-trip-bar" aria-hidden="true"><span id="v-trip-done"></span></div><div class="v-trip-controls"><div class="v-rate" role="group" aria-label="보는 속도">${RATES.map((rate) => `<button type="button" data-rate="${rate}" aria-pressed="false">${rate}배속</button>`).join("")}</div><button type="button" data-action="trip-end">단지로 돌아오기</button></div></div><ul id="v-destinations" class="v-destinations" aria-label="걸어갈 곳"></ul><div id="v-land" class="v-land" hidden><h3>주변 공원과 물가</h3><ul id="v-land-list"></ul><p id="v-land-count"></p></div><p class="v-walks-note">지도에 그려진 길을 따라, 큰길은 지도에 있는 횡단보도로 건너며 잰 거리예요. 횡단보도가 지도에 빠져 있을 수 있어서, 그래 보이는 길에는 따로 적어 두었으니 현장에서 확인해 보세요. 시간은 <span id="v-speed"></span> 걷는다고 보고 오르막을 더한 추정이고, 신호 대기와 단지 출입구 위치는 들어 있지 않아요.</p></section>`;
}

// The pictures follow the look that was chosen.
export function showFaces(look: Look): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-walkers]")) {
    const image = button.querySelector("img"),
      id = PARTY_IDS.find((candidate) => candidate === button.dataset.walkers);
    if (image && id && image.getAttribute("src") !== face(look, id)) image.src = face(look, id);
  }
}

const metres = (value: number): string =>
  value < 1000 ? `${Math.round(value / 10) * 10}m` : `${(value / 1000).toFixed(1)}km`;

export function describeWalk(item: Destination): string {
  const { walk } = item;
  return [
    metres(walk.metres),
    walk.climb >= 5 ? `오르막 ${Math.round(walk.climb)}m` : "거의 평지",
    walk.steps > 0 ? `계단 ${walk.steps}곳` : "",
    walk.bridges > 0 ? `육교 ${walk.bridges}곳` : "",
    walk.tunnels > 0 ? `지하보도 ${walk.tunnels}곳` : "",
    walk.crossings > 0 ? `횡단보도 ${walk.crossings}곳` : "",
    walk.signals > 0 ? `신호등 ${walk.signals}곳` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// What the map cannot settle about a walk: a crossing that is not drawn may still be there.
export function cautionWalk(item: Destination): string {
  return [
    item.shortcut === null
      ? ""
      : `가까운 횡단보도가 지도에 없어 돌아가요. 바로 건너면 ${metres(item.shortcut)}쯤이에요.`,
    item.walk.bare > 0 ? `횡단보도가 지도에 없는 큰길을 ${item.walk.bare}번 건너요.` : "",
    item.walk.bridges + item.walk.tunnels > 0
      ? "육교·지하보도에 승강기나 경사로가 있는지는 지도에 없어요."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

// A park or the water nearest the complex: a button that shows it.
function placeRow(place: NearPlace): HTMLLIElement {
  const li = document.createElement("li"),
    button = document.createElement("button"),
    kind = document.createElement("span"),
    text = document.createElement("span"),
    name = document.createElement("strong"),
    detail = document.createElement("span"),
    look = document.createElement("span");
  button.type = "button";
  button.dataset.place = place.id;
  // Past the edge of the drawn town there is nothing to show of it.
  button.disabled = !place.shown;
  kind.className = "v-kind";
  kind.dataset.kind = place.kind;
  kind.textContent = place.kind === "water" ? "물가" : "공원";
  name.textContent = place.name ?? (place.kind === "water" ? "이름 없는 물가" : "이름 없는 공원");
  detail.textContent =
    place.metres < 5 ? "단지와 맞닿아 있어요" : `단지 경계에서 직선으로 ${metres(place.metres)}`;
  text.append(name, detail);
  look.className = "v-minutes";
  look.textContent = place.shown ? "보기" : "";
  button.append(kind, text, look);
  li.append(button);
  return li;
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
  const caution = cautionWalk(item);
  if (caution) {
    const note = document.createElement("span");
    note.className = "v-caution";
    note.textContent = caution;
    text.append(note);
  }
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
    done = element("#v-trip-done", HTMLElement),
    land = element("#v-land", HTMLElement);
  const progress = (): void => {
    const session = getSession(),
      now = session?.trip ?? null;
    trip.hidden = !now;
    list.hidden = now !== null;
    land.hidden ||= now !== null;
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
    const near = session?.nearby(),
      places = near ? [...near.parks, ...(near.water ? [near.water] : [])] : [],
      counts = [
        near?.playgrounds ? `놀이터 ${near.playgrounds}곳` : "",
        near?.pitches ? `운동장·코트 ${near.pitches}곳` : "",
      ].filter(Boolean);
    land.hidden = places.length === 0 && counts.length === 0;
    element("#v-land-list", HTMLUListElement).replaceChildren(...places.map(placeRow));
    element("#v-land-count", HTMLElement).textContent =
      (counts.length > 0 ? `단지 밖 300m 안에 ${counts.join(", ")}이 지도에 그려져 있어요. ` : "") +
      "공원과 물가는 지도에 그려진 외곽선까지의 직선거리이고, 걷는 길이 아니에요. 지도에 없는 곳은 세지 못해요.";
    progress();
  };
  window.addEventListener("village:trip", progress, { signal });
  return refresh;
}
