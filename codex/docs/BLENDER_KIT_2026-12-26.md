# Blender 부품 키트 (2026-12-26)

통합 단지 섬(`/`)의 건물 입면과 조경 소품을 Blender로 만든 부품으로 바꿨다. 엔진(Three.js)과 실제 윤곽·높이 자료는 그대로다.

## 무엇이 바뀌었나

- `art/blender/build_kit.py` — 헤드리스 Blender(bpy 5.3.1)로 부품 16종을 만들어 `public/models/village-kit.glb`(약 200KB)로 굽는다.
  - 입면: `bay_window`, `bay_balcony`, `ac_unit`, `entrance`, `roof_core`
  - 식재: `tree_zelkova`, `tree_pine`, `tree_cherry`, `shrub`, `flowerbed`
  - 시설: `lamp`, `bench`, `pavilion`, `playground`, `gate`, `car` (`flowerbed`·`gate`·`car`는 아직 배치하지 않음)
- `src/island/kit.ts` — GLB를 읽어 부품별 `InstancedMesh`를 만든다. 재질 이름이 팔레트 칸이라 세 테마(초록 정원·살구빛 점토·파란 저녁)에 그대로 물든다.
- `src/island/buildings.ts`, `src/island/garden.ts` — 키트가 있으면 부품으로, 없거나 읽기 실패면 기존 도형으로 그린다(`/island.html`과 테스트는 기존 경로).

## 다시 굽기

```sh
python3 -m venv .venv-blender && .venv-blender/bin/pip install bpy==5.3.1
.venv-blender/bin/python art/blender/build_kit.py public/models/village-kit.glb art/blender/kit-report.json
```

`art/blender/kit-report.json`에 부품별 삼각형 수와 결함 점검(완전히 겹친 면, 넓이 0 면)이 남는다. 현재 2,844 삼각형, 겹친 면 0, 넓이 0 면 0.

## 실제와 연출의 구분

- 실제 자료: 단지 경계, 동 윤곽, 높이, 길, 지형. 변경 없음.
- 연출: 창·발코니·현관·옥탑의 모양과 개수, 나무 수종, 가로등·벤치·놀이터·정자 위치. 현장 조사 자료가 아니며 화면의 "실제 지도와 모형의 차이"에 같은 문장을 넣었다.
- 현관은 가장 긴 변 가운데에 둔다. 실제 출입구 위치가 아니다.

## 출처·이용 조건

- 부품은 이 저장소에서 스크립트로 직접 만든 것으로 외부 모델·텍스처를 쓰지 않았다.
- Blender(bpy)는 GPL 도구이며 빌드 때만 쓴다. 앱에는 포함되지 않는다.
- 참고한 조사: Notion 「개발 토큰 기반 이미지·영상·3D 생성 파이프라인 조사」, 「인기 깃허브 Claude 스킬 13개 비교」(겹친 면 결함 점검 기준). 해당 스킬·MCP 저장소의 코드는 가져오지 않았다.

## 확인한 것 / 못 한 것

- `bun test` 168 통과, `bun run check`, `bun run build`, `bun run smoke`, `bun run lint`(오류 0, 기존 경고 26 그대로).
- 헤드리스 Chromium(소프트웨어 렌더링)에서 데스크톱 1440×900, 모바일 390×780, 세 테마, 단지 3곳 화면 확인. 콘솔 오류 0.
- 실기기(iOS/Android)와 실제 GPU에서의 프레임 속도는 확인하지 못했다.
- 소품은 충돌 판정이 없어 걷는 친구가 벤치·놀이터를 통과한다.
