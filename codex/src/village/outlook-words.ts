import { OPEN, type Outlook } from "../sun/outlook";

// The outlook from a floor in words. Kept apart from the panel so that it can be tested without
// a page.
export const percent = (share: number): number => Math.round(share * 100);
const toward = (turn: number): string =>
  Math.abs(turn) <= 15 ? "정면" : turn < 0 ? "왼쪽" : "오른쪽";

// What was found, in a sentence or two.
export function describeOutlook(
  seen: Outlook,
  name: string,
  blocker: string | null,
  clear: number | null,
): string {
  const open = percent(seen.open),
    unknown = percent(seen.unknown),
    edge = unknown > 0 ? `(${unknown}%는 지도 끝에 닿아 그 너머를 알 수 없어요)` : "";
  return [
    `${name} ${seen.floor}층(높이로 어림한 ${seen.floors}층 가운데, 눈높이 약 ${Math.round(seen.eye)}m)에서 ${seen.face.side}쪽을 봤어요.`,
    seen.open >= 1
      ? `정면 좌우 60도 어느 방향에도 ${OPEN}m 안에 눈높이보다 높은 건물이 없어요${edge}.`
      : seen.open <= 0
        ? `정면 좌우 60도 모든 방향에서 ${OPEN}m 안에 눈높이보다 높은 것이 가려요.`
        : `정면 좌우 60도 가운데 ${open}%는 ${OPEN}m 안에 눈높이보다 높은 건물이 없어요${edge}.`,
    seen.nearest
      ? `가장 가까이 가리는 건물은 ${toward(seen.nearest.turn)} ${seen.nearest.metres}m 앞의 ${blocker ?? "단지 밖 건물"}이에요.`
      : seen.open < 1
        ? "가리는 것은 건물이 아니라 눈높이보다 높은 언덕이에요."
        : "",
    clear === null
      ? "맨 위층에서도 절반 넘게 트이지는 않아요."
      : clear <= 1
        ? "1층부터 절반 넘게 트여 있어요."
        : `${clear}층부터 절반 넘게 트여요.`,
  ]
    .filter(Boolean)
    .join(" ");
}
