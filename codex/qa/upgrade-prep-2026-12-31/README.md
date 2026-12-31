# 고도화 준비 측정 도구 (2026-12-31)

[고도화 준비 문서](../../docs/UPGRADE_PREP_2026-12-31.md)의 숫자를 낸 스크립트와, 최신 도구로 올릴 때 필요한 수정본이다. 앱 코드는 이 폴더와 상관없이 그대로다.

## 무엇이 들어 있나

| 파일 | 하는 일 |
| --- | --- |
| `browser.cjs` | 아래 스크립트가 함께 쓰는 브라우저 열기. 그래픽 카드 없이 소프트웨어 렌더러로 돈다 |
| `passes.cjs` | 한 단지의 조감·따라 걷기 화면에서 그리기 호출 수와 삼각형 수를 본 화면 / 그림자 포함으로 나눠 잰다 |
| `parts.cjs` | 조감 화면에서 무엇이 삼각형(또는 호출)을 많이 쓰는지 묶음별로 적는다 |
| `shots.cjs` | 조감·따라 걷기 화면을 한 장씩 찍고, 뜨는 시간과 콘솔 경고를 적는다 |
| `pages.cjs` | 보존 화면(`/world.html`, `/island.html`, `/style-lab.html`)을 열어 오류를 모으고 찍는다 |
| `diff.mjs` | 두 그림의 차이를 숫자로 낸다 |
| `latest-tools.patch` | three 0.188 · Vite 8.4.6 · TypeScript 7.1.2 · Biome 2.6.12 · Zod 4.6.7로 올릴 때 고친 내용(잠금 파일 제외) |
| `results.json` | 2026-12-31에 잰 값 |

## 돌리는 법

Playwright와 Chromium이 깔려 있어야 한다. 이 저장소의 의존성에는 넣지 않았다.

```bash
cd codex
bun run build
HANBAKWI_DATA_DIR=/tmp/hanbakwi-qa HANBAKWI_PORT=5188 bun server.ts &

node qa/upgrade-prep-2026-12-31/passes.cjs http://localhost:5188 a10025850
node qa/upgrade-prep-2026-12-31/parts.cjs http://localhost:5188 a10025850 calls
node qa/upgrade-prep-2026-12-31/shots.cjs http://localhost:5188 xi /tmp/base-xi
node qa/upgrade-prep-2026-12-31/pages.cjs http://localhost:5188 /tmp/base
bun qa/upgrade-prep-2026-12-31/diff.mjs /tmp/base-xi-over.png /tmp/other-xi-over.png
```

두 빌드를 견줄 때는 다른 폴더에서 다른 포트로 하나 더 띄우고 같은 명령을 주소만 바꿔 돌린다. 같은 빌드를 두 번 찍으면 차이가 0으로 나온다(2026-12-31 확인). 그래서 차이가 보이면 빌드가 달라서다.

## 최신 도구로 올려 보기

```bash
git worktree add /tmp/hanbakwi-up HEAD
cd /tmp/hanbakwi-up/codex && bun install --frozen-lockfile
bun add three@0.188.0 zod@4.6.7
bun add -d @types/three@0.188.0 vite@8.4.6 typescript@7.1.2 @biomejs/biome@2.6.12
git apply --exclude='codex/package.json' <저장소>/codex/qa/upgrade-prep-2026-12-31/latest-tools.patch
bun test && bun run build && bun run smoke && bun run lint
```

`package.json`의 판 번호는 위 `bun add`가 바꾸므로 수정본에서 그 파일만 뺀다.

## 알아 둘 것

- 숫자는 그래픽 카드가 없는 기계의 소프트웨어 렌더러에서 쟀다. 호출 수와 삼각형 수는 기기와 상관없이 같지만, 초당 장면 수는 이 방법으로 알 수 없다.
- three 0.180은 그림자 패스를 `renderer.info`에 넣지 않는다. 0.188은 넣는다. 그림자 포함 값은 0.188 빌드에서 쟀고, 본 화면 값은 두 판에서 같다(왕십리자이 조감 212회).
- 앱에 측정용 손잡이가 아직 없어서 `browser.cjs`가 내려받는 묶음 파일을 살짝 고쳐 화면 객체를 꺼낸다. 묶음 안의 `"#v-friend"` 글자가 바뀌면 이 방법은 멈춘다. 손잡이를 앱에 넣는 일은 준비 문서의 후보 A2다.
- 찍은 그림(`*.png`)은 이 저장소 규칙대로 커밋하지 않는다.
