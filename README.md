# aptHanimo — 임장월드(가제)

**2026-12-31:** [고도화](codex/docs/UPGRADE_2026-12-31.md) — 준비 문서의 후보를 권한 순서대로 넣었다. 큰 단지 조감이 가벼워졌고(헬리오시티에서 카메라를 돌릴 때 한 장면의 그리기 호출 1,813 → 103~105회), 지도에 표시된 육교·지하보도를 그리고 육교 위로 걸으며, 3등신 사람마다 색만 다른 옷이 두 벌 더 있고, 동과 층을 고르면 그 층에서 앞이 얼마나 트였는지 어림해 준다. 공개 주소·주민 제보와 건축물대장 대조는 나중에 할 발전 기능으로 남겼다. 실기기는 확인하지 못했다.

**2026-12-31:** [고도화 준비](codex/docs/UPGRADE_PREP_2026-12-31.md) — 최신 도구(three 0.188 · Vite 8 · TypeScript 7 · Bun 1.5)로 올려도 되는지 별도 복사본에서 시험했고(파일 5개를 고치면 검사가 모두 통과), 큰 단지 화면이 얼마나 무거운지 쟀고(헬리오시티 조감 한 장면에 그리기 호출 1,813회), 다음 후보를 품·근거·끝난 기준과 함께 적었다. 앱 코드와 의존성은 바꾸지 않았다. 실기기는 확인하지 못했다.

**2026-12-28:** [3등신 사람 다듬기](codex/docs/PEOPLE_POLISH_2026-12-28.md) — 눈을 깜빡이고, 손잡은 두 사람의 발이 미끄러지지 않으며(엄마·딸 24~27% → 2~4%), 옷 색 경계가 부드럽고, 강아지도 3등신이다. 얼굴·비율·옷은 그대로다. 실기기와 Safari는 확인하지 못했다.

**2026-12-28:** [3등신 사람](codex/docs/PEOPLE_2026-12-28.md) — 걷는 사람과 지나가는 사람의 기본 모습을 직접 만든 3등신 캐릭터로 바꿨다. 실제 비율 사람은 "사람 모습" 단추(`look=real`)로 남겼다. 머리 크기·짧은 다리·잦은 발걸음은 연출이고, 걷는 시간 계산은 그대로다.

**2026-12-27:** [겨울 한낮 햇빛 어림](codex/docs/SUNLIGHT_2026-12-27.md) — 동마다 동짓날 한낮(해 기준 9–15시)에 주된 면에 해가 직접 닿는 시간을 저층·중층·고층으로 어림하고, 그 시각의 그림자를 모형에 드리워 본다. 건물 높이와 배치만으로 셈한 값이고(주변 건물 절반 이상은 높이를 9 m로 가정) 법의 일조 기준 판정이 아니다.

**2026-12-27:** [주변 땅](codex/docs/LAND_2026-12-27.md) — 지도에 그려진 공원·숲·물·운동장·놀이터·학교 터와 단지 밖 보행로를 땅에 넣고, 가장 가까운 공원과 물가까지의 직선거리를 적는다. 한강 같은 넓은 물은 자료 끝 너머까지 이어 그린다. 외곽선과 이름은 지도 자료, 색·나무·운동장 선은 연출이다. `bun run land:build`. 넓고 낮은 단지의 첫 화면도 당겨서 맞췄다.

**2026-12-27:** [걷는 길 검수](codex/docs/STREETS_2026-12-27.md) — 길은 지도에서 이어진 곳에서만 잇고, 큰길은 횡단보도나 모퉁이에서만 건넌다. 걸어갈 곳마다 횡단보도·신호등 수를 적고, 지도에 횡단보도가 빠진 것으로 보이는 길은 따로 알린다. 높은 동이 첫 화면에서 잘리지 않고, 지도에 이름이 없는 동에 번호를 지어내지 않는다.

**2026-12-27:** [횡단보도로 건너기](codex/docs/STREETS_2026-12-27.md) — 걷는 사람이 지도에 있는 횡단보도를 골라 건너고 빨간불이면 기다린다. 신호가 바뀌는 시간은 연출이며 실제 주기가 아니다.

**2026-12-27:** [거리 풍경](codex/docs/STREETS_2026-12-27.md) — 지도에 등록된 횡단보도·신호등·가게 종류와 차선, 주차된 차를 도로에 넣고 큰 단지의 산책로를 가볍게 했다. 간판 모양·주차된 차·차선 수는 연출이고 상호는 쓰지 않는다.

**2026-12-27:** [건물 외벽](codex/docs/FACADES_2026-12-27.md) — 단지와 주변 건물에 실제 층수만큼의 창, 기둥·층 띠·난간, 옥상, 동 번호를 넣었다. 모양은 준공 연도와 지도상 용도로 고른 연출이다.

**2026-12-27:** [사람과 걸어가 보기](codex/docs/PEOPLE_2026-12-27.md) — 커플·유모차 부부·아이 둘 가족·노부부·강아지 산책 등 실제 비율의 사람과, 지도에 있는 정류장·지하철 출구까지 걸어가 보는 기능을 단지 섬에 넣었다. 출처·이용 조건과 추정 범위도 같은 문서에 있다.

**2026-10-14 통합 정본:** [현재 기술스택·Codex 기반 통합](docs/TECH_STACK_AND_INTEGRATION_2026-10-14.md) · [두 AI 프로토타입 보존 목록](docs/PROTOTYPE_ARCHIVE_2026-10-14.md) · [오픈소스 65개 조사](docs/OPEN_SOURCE_RESEARCH_2026-10-14.md). 이후 개발은 Codex 주력에서 함께 진행하며 아래 최초 기획과 레인 설명은 제작 이력으로 유지한다.

**2026-10-14 후속:** [주민 이야기 탐색·개선 모아보기](codex/docs/COMMUNITY_DISCOVERY_2026-10-14.md) — 사진 요청·개선 제안·반영 완료 바로가기, 종류/주제/상태 필터와 실제 공개 건수. 오래된 글까지 서버에서 찾아준다.

**2026-10-14:** 주력에 [모바일 조작·주민 의견/사진 제보·현장 수첩](codex/docs/COMMUNITY_MOBILE_2026-10-14.md)을 연결했다. 같은 Bun 서버의 SQLite에 접수하고 검토 후 공개하며, 수정 반영·신고·작성자 철회까지 제공한다. 실제 공개 배포와 로그인/실거주 인증은 후속 단계다.

**2026-10-13 주력 통합판:** [한바퀴 단지 섬](codex/docs/UNIFIED_VILLAGE_2026-10-13.md). `codex/`에서 빌드·실행 후 `http://localhost:5178/`를 연다. 실제 단지 윤곽 세 곳과 귀여운 친구·표정·목적지 산책을 한 화면에 통합했다. Codex 엔진에 Claude v13의 표현·조작 규칙을 재구현했고, 이전 생활권 앱은 `/world.html`, 이전 섬은 `/island.html`, Claude 원본은 `prototype/`에 보존한다.

서울 아파트 단지를 2.5D 귀여운 월드맵으로 걸어 보는 임장 웹게임 프로젝트. 2026-10-11~12, Claude Code(Fable 5.1)가 작성·제작한 기획서와 브라우저 프로토타입, 스타일 랩, 25구 단지 카탈로그를 한 폴더로 묶었다. 전부 **추정·연출**이 섞인 체험판이며 투자 판단 자료가 아니다.

| 무엇 | 어디 | 비고 |
|---|---|---|
| **AI 인계(입구)** | `AI_HANDOFF.md` | 두 레인(Codex `codex/` · Claude `prototype/`) 합본: 지도·경계·상태·백로그·인수 문구. 레인 정본은 `codex/docs/AI_HANDOFF_2026-10-12.md`, `prototype/AI_HANDOFF_2026-10-12.md` |
| 통합 기획서(역사적 PRD+빌드 스펙) | `IMJANG_WORLD_MASTER_2026-10-11.md` → `index.html`(`build_html.py`) | 결정 D-01~D-22·미결 D-U1~14(§19), 요구사항 ID(§16)·티켓(§17), 부록 D 프로토 이력 |
| 초안 v0.2 | `IMJANG_WORLD_PRD_2026-10-11.md` | 이력 |
| 외부 기획서 2본(텍스트) | `sources/` | 종합 대상 |
| 프로토타입(단일 HTML, 의존성 0) | `prototype/dev.html`(더블클릭) · `prototype/index.html`(아티팩트용) | 정본은 `prototype/src/` → `assemble.py` → `build.py`. 제작 노트 `prototype/PROTOTYPE_NOTES.md`, Codex 구조 가이드 `prototype/CODEX_PROTOTYPE_GUIDE_2026-10-11.md`(`guide.html`) |
| 그림체 전환 | 주소 끝 `#캐릭터-월드` (`#villager-watermap`) 또는 서랍 단지 탭 선택기 | char: pixelcrew·villager / world: terrace·sketch·watermap / bld: cottage |
| 스타일 랩(캐릭터·건물·월드맵 각 10종) | `prototype/stylelab/dev.html` · `STYLE_LAB_2026-10-11.md` | 조합 미리보기 + JSON 내보내기 |
| **3D 스타일 랩**(three.js: 실제 단지 '떠 있는 섬' 3곳 × 귀여운 캐릭터 풍 6 × 상태·표정 6 × 월드 풍 5 × 시점 4) | `prototype/stylelab3d/index.html` · `STYLE_LAB_3D_2026-10-12.md` | CDN ESM(인터넷 필요). 섬 데이터는 `build_island_data.py`로 셀에서 굽는다. v13: 바닥 탭 이동·말풍선·카메라 가림 회피·모바일 설정 접기. 고른 조합 JSON을 3D 본편(`codex/`)에 전달 |
| 25구 단지 카탈로그 | `SEOUL_25GU_COMPLEX_CATALOG_2026-10-11.md` | [검증] 표시는 K-apt 확인 전 |
| 검증 캡처 | `prototype/qa/` | v1~v13 이력, 크로미움 에뮬레이션(v13은 터치 에뮬레이션 포함) |
| 자동 검사·서버 운영 | [검증·운영 가이드](codex/docs/VERIFICATION_2026-10-12.md) · `.github/workflows/verify.yml` | Codex와 Prototype을 별도 job으로 검사. 브라우저 회귀·실기 검증은 별도 |
| 테스트·재굽기 | [검증 가이드](prototype/tests/README.md) · 규칙149개 + 검증기 회귀11개 · `bash prototype/tools/bake.sh [--refresh]` | 본편·스타일랩 동시 생성, 골든·방향 자료 오류 실패 처리. v8 일방통행·v9 렌더링 계약 유지 / v10: 카드·사실 정정 요청(GitHub 이슈 사전 작성)·노트 이미지 저장·공유·가림 이진탐색 |
| 검수 반영(v7, 2026-10-12) | `prototype/PROTOTYPE_NOTES.md` 머리말 v7 | roundRect 폴리필·계단 규칙·카드 매핑·주차 타임라인·charset·ODbL 고지 등. 검수 보고서는 메타 repo `docs/analysis/APTHANIMO_CLAUDE_PROTO_REVIEW_2026-10-12.md` |

데이터 출처: 지도 데이터 © OpenStreetMap contributors(ODbL, 화면 하단과 단지 탭에 상시 고지), OpenTopoData SRTM 30m, 네이버부동산·네이버지도·호갱노노 수동 열람 표기값(출처 등급과 함께 `prototype/tools/complexes.json`), 뉴스. 크롤러 없음. `prototype/tools/osm3.json`(Overpass 원본 3.4MB)은 저장소에 넣지 않았고 `bash prototype/tools/bake.sh --refresh`로 다시 받는다(User-Agent 필요).

캐릭터 `prototype/src/vendor/pixelcrew_sprites.js`는 작성자 본인 프로젝트 PixelCrew Desk의 원문(MIT © 2026 Jiwon Kim, `NOTICE.md`).

## Codex 독립 구현 · 한바퀴 V5

[`codex/`](codex/)에 별도로 구현한 실제 좌표 기반 자유 산책 앱을 추가했다. 기존 Claude `prototype/`과 실행·데이터 파이프라인을 분리했다. Three.js로 세 단지 지형과 건물을 그리고, 캐릭터10종·건물11종·지도11종·3시점, 자유 이동·배속·순간이동과 실제 WebSocket 접속자를 제공한다.

```sh
cd codex
bun install --frozen-lockfile
bun run build
bun run smoke
bun start
```

브라우저: [주력 통합판](http://localhost:5178/) · [기존 생활권 앱](http://localhost:5178/world.html) · [스타일 실험실](http://localhost:5178/style-lab.html) · [이전 단지 섬](http://localhost:5178/island.html). 2026-10-14 코드 기준은 **150테스트·12,492 assertions·26파일**, 서비스 검사는 **HTTP64·WebSocket6**이다. `smoke`는 빌드 후 자체 임시 포트에서 실행하고 종료한다.

[AI 인계 가이드](codex/docs/AI_HANDOFF_2026-10-12.md), [제작방법·기술스택·출처](codex/docs/Claude_V5_전체월드스타일_구현가이드.md), [QA 인덱스](codex/qa/v5/QA.md)를 참고한다. 과거 이동 수정의 81테스트·80경로·브라우저 17목적지·8화면 기록은 [당시 검증](codex/qa/v5/repair-2026-10-12.md)에 보존했다. 실기 iOS/Android와 공개 웹 서비스 배포는 미검증·미포함이다.
