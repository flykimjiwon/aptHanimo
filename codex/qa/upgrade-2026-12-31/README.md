# 고도화 확인 도구 (2026-12-31)

[고도화 문서](../../docs/UPGRADE_2026-12-31.md)의 숫자를 내고 화면을 확인한 스크립트다. 앱 코드는 이 폴더와 상관없이 돈다. 주소에 `probe`를 붙이면 앱이 화면 객체를 `globalThis.__hanbakwi`로 내놓고, 스크립트는 그것을 읽는다.

## 무엇이 들어 있나

| 파일 | 하는 일 |
| --- | --- |
| `browser.cjs` | 아래 스크립트가 함께 쓰는 브라우저 열기. 그래픽 카드 없이 소프트웨어 렌더러로 돈다 |
| `survey.cjs` | 여러 단지의 조감을 차례로 열어 배율과 그리기 호출 수·삼각형 수(본 화면 / 그림자 몫)를 적는다 |
| `frames.cjs` | 실제로 그려지는 장면마다 호출 수를 적는다: 조감에서 카메라만 돌릴 때, 조감에서 걷는 동안, 따라 걷는 동안 |
| `passes.cjs`, `parts.cjs`, `shadow-parts.cjs` | 한 장면을 본 화면과 그림자로 나눠 재고, 무엇이 호출과 삼각형을 쓰는지 묶음별로 적는다 |
| `shadow-fresh.cjs` | 동작을 할 때마다 그림자를 억지로 다시 그려 견준다. 차이가 0이면 낡은 그림자가 없다 |
| `tap.cjs` | 동을 눌렀을 때 그 동이 골라지는지 본다 |
| `same.cjs`, `shots.cjs`, `pages.cjs`, `diff.mjs` | 두 빌드를 같은 자리에서 찍어 그림 차이를 숫자로 낸다. 보존 화면 세 곳도 연다 |
| `spans.cjs` | 육교·지하보도를 가까이에서 찍고 무엇이 몇 개 있는지 적는다 |
| `span-walk.cjs` | 육교를 지나는 길을 실제로 걸어, 다리 위에서 발이 땅보다 3m 넘게 높은지 본다 |
| `outfits.cjs` | 일행마다 "옷 색" 단추를 눌러 가까이에서 찍고, 불러온 그림 파일을 적는다 |
| `outlook.cjs` | 조망 패널에서 동·층·면을 바꾸고 숫자, 부채꼴, 그림이 나오는지 본다 |
| `results.json` | 2026-12-31에 잰 값 |

## 돌리는 법

Playwright와 Chromium이 깔려 있어야 한다. 이 저장소의 의존성에는 넣지 않았다. 주민 자료는 임시 폴더를 쓴다.

```bash
cd codex
bun run build
HANBAKWI_DATA_DIR=/tmp/hanbakwi-qa HANBAKWI_PORT=5188 bun server.ts &

node qa/upgrade-2026-12-31/survey.cjs http://localhost:5188 xi a10024503 a13824006 a10025850
node qa/upgrade-2026-12-31/frames.cjs http://localhost:5188 a10025850
node qa/upgrade-2026-12-31/shadow-fresh.cjs http://localhost:5188 a10025850
node qa/upgrade-2026-12-31/tap.cjs http://localhost:5188 xi
node qa/upgrade-2026-12-31/span-walk.cjs http://localhost:5188 a10025192 /tmp/walk
node qa/upgrade-2026-12-31/outfits.cjs http://localhost:5188 /tmp/outfit couple family elders
node qa/upgrade-2026-12-31/outlook.cjs http://localhost:5188 /tmp/outlook xi 1280 800
node qa/upgrade-2026-12-31/outlook.cjs http://localhost:5188 /tmp/outlook-phone a10025850 390 844
```

단지 이름: `xi` 왕십리자이, `a10024503` 아크로 서울포레스트, `a13824006` 잠실파크리오, `a10025850` 헬리오시티, `a10025192` 나인원 한남, `a10045302` 신당남산타운(면이 둘인 동이 있다).

찍은 그림(`*.png`)은 커밋하지 않는다.
