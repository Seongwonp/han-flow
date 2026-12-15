# 개발 인계 문서

새 계정·새 기기·다른 AI 도구(Claude Code, Codex 등)에서 Han-Flow 개발을 이어 가기 위한 문서다.
처음이라면 이 문서 → [다음 작업](next_steps.md) → [아키텍처](architecture.md) 순으로 읽는다.

## 1. 프로젝트 한 줄 요약

Windows·macOS용 HWP/HWPX 데스크톱 뷰어 + **제한적 HWPX 편집기**(Electron). 원본 bytes를 최대한
보존하는 편집(lossless source tree)과 검증형 Save As가 핵심이다. HWP 5.0은 읽기 전용(`@rhwp/core` WASM).

## 2. 작업 규칙 (지금까지 지켜 온 것)

- **main에서 직접 작업**한다. branch·PR을 만들지 않는다. 끝나면 commit → push → CI 확인.
- commit 작성자는 저장소 소유자 계정(`SeongwonP <swp2013@naver.com>`). 저장소 `.git/config`에
  `user.name`/`user.email`이 설정돼 있는지 먼저 확인한다(`git config --local user.email`).
- commit·문서·코드 어디에도 AI 도구 이름(Claude 등)이나 co-author 줄을 넣지 않는다.
- commit 메시지는 한국어 한 줄(필요하면 본문에 `-` 목록). CHANGELOG.md에 commit마다 한 줄 추가.
- 문서·사용자 문구는 한국어. 코드 주석 밀도·스타일은 주변 코드를 따른다.
- 사용자 문서(실제 한/글 파일) 본문은 보고서·로그·commit에 옮기지 않는다. 실제 문서는
  `tests/fixtures/private/`(gitignore) 또는 저장소 밖에 둔다.
- test를 skip·비활성화해서 CI를 통과시키지 않는다. 불안정한 test는 원인을 찾아 고친다.

## 3. 환경 준비

- Node.js 22 이상(CI는 22, Electron 44 내장 Node 24), `npm ci`.
- Linux headless E2E: `xvfb`, `poppler-utils`(pdftotext·pdftoppm), `fonts-noto-cjk`. 컨테이너에서는
  `HAN_FLOW_NO_SANDBOX=1`.
- Windows: 일반 권한에서는 symlink 생성이 안 되므로 관련 test가 junction으로 대체하거나 건너뛴다.

## 4. 자주 쓰는 명령

| 목적 | 명령 |
| --- | --- |
| 개발 실행 | `npm run dev` |
| 타입 검사 | `npm run typecheck` |
| 단위·통합 test | `npm test` (CI는 `--runInBand`) |
| 스크립트 probe | `npm run test:probe` |
| 공개 corpus | `npm run verify:corpus`, `npm run corpus:editing-coverage` |
| 패키지(로컬) | `npm run package:linux` / `package:win` / `package:win:installer` / `package:mac` |
| Windows 서명 배포 | `npm run package:win:release`(서명 secret 필요), `npm run release:audit:win` |
| 패키지 앱 E2E | `xvfb-run -a npm run verify:matrix` (약 35분), `verify:hwp-matrix` |
| 단일 문서 검사 | `node scripts/verify_app.mjs <file>`, `node scripts/verify_pdf.mjs <file>` |
| 입력 지연 | `npm run benchmark:edit-latency` (`HAN_FLOW_EDIT_LATENCY_MODE=bold`로 모양 편집) |
| 편집 golden 갱신 | `HAN_FLOW_UPDATE_GOLDEN=1 npx jest tests/editing/editing_golden.test.ts` (의도한 변경일 때만) |

패키지 앱 E2E는 `HAN_FLOW_E2E=1`과 `HAN_FLOW_VISUAL_*` 환경 변수로 앱을 조종한다(목록은
`src/main/index.ts`, 사용법은 `scripts/verify_app.mjs`).

## 5. 코드 지도

| 위치 | 역할 |
| --- | --- |
| `src/core/parser/` | HWPX ZIP·XML 읽기(`source_package`, `package_preflight`, `resource_budget`), 화면 모델 해석(`viewer_decoder`), section 단위 증분 projection(`viewer_projection`) |
| `src/core/document/` | 화면 문서 모델과 patch(`viewer_document`, `viewer_document_patch`), 개체 자리 표시, 한컴·기호 글꼴 PUA 표시 대체 |
| `src/core/layout/` | 쪽 나눔(`pagination`), 각주(`footnote_layout`), 원본 위치 개체(`object_position`), 다단(`column_layout`), 표 조각 |
| `src/core/editing/` | lossless source tree, text/paragraph/style/table patch, transaction·history, 편집 가능 판정(`editing_capability`), 복구 replay 검증(`replay_guard`), Save As |
| `src/main/` | Electron main: 창·IPC(`ipc_guard`로 보낸 쪽 검사), 편집 worker(`editing_engine`, `editing_worker`), 편집 session, 복구 기록(`recovery_journal`), HWP 열기 |
| `src/renderer/src/` | React 화면(`App.tsx`, `ViewerShell`, `ViewerToolbar`), 입력 칸·선택, 측정 캐시, HWP(rhwp) worker |
| `scripts/` | 패키지 앱 E2E·PDF 검사·corpus·benchmark |
| `tests/` | jest(`editing/golden/*.json` 포함), 공개 fixture(`tests/fixtures/public/`, 합성 fixture 생성기 `create_synthetic_hwpx.ts`) |

핵심 불변식:
- 편집은 바뀐 노드만 다시 쓰고 나머지 bytes는 그대로 둔다(golden test가 지킨다).
- 지원하지 않는 구조는 편집 불가(읽기 전용)로 막고 이유를 상태 막대에 보여 준다.
- 화면 갱신은 바뀐 section만 다시 해석·측정한다. 판단이 안 되면 전체로 fallback.
- 저장은 임시 파일에 쓰고 다시 열어 검증한 뒤 게시한다. 원본은 덮어쓰지 않는다.
- 복구 기록 형식을 바꾸면 version을 올리고 이전 version 읽기를 유지한다.

## 6. CI

- `.github/workflows/linux-ci.yml`, `windows-ci.yml`. push마다 실행, 같은 ref의 이전 실행은 취소된다.
- 순서: npm ci → test → typecheck → probe → corpus → build → package → 패키지 앱 E2E → PDF.
- Windows CI는 서명 안 된 NSIS 설치본을 artifact(`han-flow-windows-installer`)로 올린다.
- 작업 시간 한도 90분. matrix가 늘면 한도 근처에 갈 수 있다.

## 7. 현재 상태와 다음 작업

- 단계별 상태: [프로젝트 상태](project_status.md)의 로드맵 표(README는 사용자 안내만 담는다). V1·V2 완료, V3(제한적 HWPX 편집)는 자동 관문 완료·Windows 한/글
  재열기 등 실기 승인 대기, V4(배포)는 서명 준비 대기.
- 남은 일과 데스크톱 QA 체크리스트·Codex 프롬프트: [next_steps.md](next_steps.md)
- 알려진 제한: [known_limitations.md](known_limitations.md). 지원 범위·검증 결과·개발 명령은 [project_status.md](project_status.md)
- 변경 이력: [CHANGELOG.md](../CHANGELOG.md), 검증 기록: [verification_history.md](verification_history.md)

### 2026-12-15 마지막 상태 (이어서 할 때 먼저 확인)

- **2단계 AI 남은 일 셋을 끝냈다**(데스크탑, 2026-12-14~15). 실제 문서 12종: Enter **97.8%**(93.8%에서), 표 구조 **223/230(97.0%)**, text 99.6%,
  글자 모양 97.4%, 문단 모양 91.3%, 불일치 0.
  - `3c0784c` 수식·그림만 든 문단에 개체 앞·뒤 caret(입력·Enter, 개체 node는 그대로). 복구 기록 version 9. `NO_TEXT_OBJECT` 222 → 55.
  - `2f77bc8` 빈 문단 Backspace·Delete, 그림·표·개체 문단과의 경계 합치기(둘째 문단의 run을 첫 문단 끝으로 옮김, 첫 문단 paraPr 유지).
  - `50ca72d` 글자 없는 표는 빈 셀·개체 caret으로 행·열 편집. 복구 기록 version 10. 머리말·꼬리말 안 표 6은 읽기 전용 유지,
    셀에 안쪽 표만 든 바깥 틀 표 1은 남음([알려진 제한](known_limitations.md)).
  - `c12d399` 2단계 한/글 확인 스크립트에 O2·M1·M2·T5 시나리오. Han-Flow 쪽 다시 열기 84/84.
- 로컬 verify:matrix(Windows) 세 변경 모두 통과, 전체 jest 1713 통과. CI: `3c0784c`·`2f77bc8` Linux·Windows 초록.
- **한/글 확인 했다**(오전): 한/글 통과 81/84. 빈 `hp:t` 하나만 든 문단 지우기가 합치기로 처리돼 뒤 번호 문단 모양이 사라지는 버그를
  찾아 고쳤다(편집 코어·capability 두 빠른 경로 모두, 지운 뒤 `#hp:t:N` caret 당김). 고친 뒤 그 문서 한/글 통과. 남은 실패는 개체 문단
  합치기 뒤 쪽 +1 하나와 한/글이 못 여는 합성 시작 파일 하나. 로그는 작업 로그 폴더 `hancom_1215*.log`.
- **남은 일**: [다음 작업](next_steps.md) 0절의 남은 것(AI).
- 데스크탑의 비공개 corpus는 2026-12-12에 임시 worktree junction을 지우다 비워졌고, 2026-12-14 노트북에서 받은 압축으로 되살렸다.
  임시 폴더를 지우기 전에는 junction·symlink를 먼저 확인한다.

### 2026-12-13 마지막 상태 (이어서 할 때 먼저 확인)

- **2단계(구조 편집) 두 목표 달성 뒤 병합이 걸친 표까지 끝났다**(2026-12-12, `20c27ce`). 실제 문서 12종(2026-12-13 다시 잼): 표 구조
  41/230 → **218/230(94.8%)**, Enter 93.8%, text 편집 99.6%, 글자 모양 97.4%, 문단 모양 91.3%, 불일치 0. 병합이 걸친 행·열은 한/글로 같은
  조작을 해 본 참고 결과(`9a49233`의 스크립트) 64건과 같고 2건은 한/글처럼 거절한다. 쪽에서 나뉜 표 셀 편집(`c0f620d`), 셀 높이를 한/글이
  늘린 만큼 맞춤(`f9b6583`), 첫 화면·README의 HWP 공개 문서 고지(`f53fa63`). 한/글 측정 스크립트는 보안 모듈 등록 줄을 뺐다(`615e1fb`).
- CI: `20c27ce` Linux·Windows 초록.
- 남은 2단계 일: 수식·그림만 든 문단의 Enter(`NO_TEXT_OBJECT` 222), anchor 없는 표 12(머리말·꼬리말 안 6, 글자 없는 표 5, 미확인 1),
  빈 문단 Backspace·Delete와 그림·표 문단과의 합치기. 자세한 것은 [다음 작업](next_steps.md) 0절.
- 2026-12-13(노트북): 문단 번호를 구역 넘어 이어 매김(한/글 방식). 구역 해석은 그대로 구역마다 매기고, 문서 조립(`assembleViewerDocument`의
  `continueParagraphNumbering`)에서 계수기 하나로 다시 매긴다. 번호가 바뀐 구역만 새 object가 되고, 증분 projection은 다시 해석한 구역과
  번호가 바뀐 구역을 patch로 보낸다. 머리말·꼬리말·미주 목록은 따로 매긴다.
- 소유자가 할 일은 아래 2026-12-05 항목과 같다(실제 IME, 공개 `.hwp` fixture, 설치본 직접 써 보기, 2단계 한/글 확인).

### 2026-12-05 마지막 상태 (이어서 할 때 먼저 확인)

- 장기 계획 **1단계가 사람 확인 셋을 빼고 끝났다**: S1 그림·표가 든 문단의 글자(`8249ebe`), S2 찾아 바꾸기(`59d0893`), S3 여러 run 글자 모양(`620fc0d`).
  실제 문서 12종 text 편집 가능 99.6%·글자 가중 99.8%, 찾아 바꾸기 294 = 279 + 15, 입력 지연 p50/p95 29.5/42.8ms.
  한/글 2020 열기 12/12(`corpus:real -- flow --exclude-kind rhwp샘플 --hancom`, 쪽 수 같음·공백 아닌 글자 +1·다시 열기 진단 같음).
  완료 기준 대조표는 [기준선 문서](rhwp_baseline_2026-12.md) "1단계 완료 기준 대조".
- CI: S1–S3 push(`59d0893..8249ebe`) Linux·Windows 초록. 로컬 `verify:matrix`는 S2 뒤 통과. A3·B 뒤 로컬 실행의 편집 범위 E2E 실패는
  창 focus 없을 때 머리말 caret 복원 버그였다(고침).
- **2단계(구조 편집) 진행 중**: 실제 문서 12종 Enter(문단 구조) 56.7% → 93.8%(A1–A3 표 셀 Enter, B 개체·빈 문단 Enter, 복구 기록
  version 8), 표 구조 41/230 → 154/230 = 67.0%(C1 복잡한 셀, C2 안쪽 표). 불일치 0. 목표 Enter 90%는 넘었고 표 70%가 남았다.
  남은 것: `NO_TEXT_OBJECT` 222, 병합 표 64(C3·C4, 한/글 참고 결과 필요), anchor 없는 표 12, 빈 문단 Backspace·Delete, 그림·표 문단과의 합치기.
  자세한 것은 [다음 작업](next_steps.md) 0절.
- 2단계 한/글 확인(`corpus:stage2-hancom -- --hancom`): 표 셀 Enter·행 넣기·열 넣기·행 지우기·개체 문단 Enter 저장본 42개 **한/글 통과 42/42**
  (쪽보다 높은 셀 표의 행 넣기 높이 고침 `5e79e6e`). matrix 머리말 실행 취소 실패는 창 focus 없을 때 caret 복원 버그였고 고침(`f0da822`), 로컬 matrix 통과.
  새 과제: 문단 번호를 Han-Flow는 구역마다 다시, 한/글은 구역을 넘어 이어서 매긴다(2026-12-13 이어 매기게 고침).
- 2026-12-12: 병합 표 중 선택한 행·열에 병합이 걸치지 않는 경우 행·열 편집 허용(`5009c6e`) → 표 구조 162/230 = 70.4%, **2단계 두 목표 달성**.
  한/글 확인 43/43. 첫 화면·README에 HWP 공개 문서 고지(`f53fa63`). 참고 자료 조사는 작업 로그 폴더 references.md.
- **소유자가 할 일**(한/글이 있는 Windows PC): 그림·표 옆 글자에서 실제 한글 IME 입력, 한/글에서 다시 저장한 공개 `.hwp` fixture 1–2종,
  설치본으로 직접 써 보기. 2단계 한/글 확인: 안쪽 표·병합·머리글 셀 Enter(행이 늘고 복구 안내 없음), 복잡한 셀·안쪽 표의 행·열 넣기,
  수식·떠 있는 개체가 든 문단을 나눈 뒤 개체 자리, 새 빈 문단의 줄 높이. 아래 2026-12-03의 나머지 항목도 그대로다.

### 2026-12-03 마지막 상태 (이어서 할 때 먼저 확인)

- 장기 계획 **1단계의 핵심 흐름(W0–W8)이 끝났다**: `.hwp` → rhwp로 HWPX 변환 → 변환 점검 → 변환본 편집 세션·복구 → 화면 흐름과
  변환 보고서 → 패키지 앱 E2E(`verify:hwp-matrix`) → 실제 문서 12종 측정(변환 → 한 글자 편집 → 저장 → 다시 열기 12/12,
  [기준선 문서](rhwp_baseline_2026-12.md) "1단계 변환 편집 흐름"). 남은 1단계 일은 [다음 작업](next_steps.md) 0절의 S1–S3.
- **소유자가 할 일**(한/글 2022가 있는 Windows PC):
  - 흐름 결과물 12종 한/글 열기: `npm run corpus:real -- flow --exclude-kind rhwp샘플 --hancom --out <dir>`
  - 나란히 비교 다시 재기: `corpus:side-by-side`를 `--hancom --exclude-kind rhwp샘플`로
  - N4(한/글 PDF 시각 비교)를 실제 문서 10종 이상으로 넓히기
  - 한/글에서 다시 저장한 개인정보 없는 공개 `.hwp` fixture 1–2종 만들기(지금 공개 fixture는 변환 뒤 쪽 수가 바뀌어 E2E에서만 알림으로 낮춤)
  - 설치본(`npm run package:win:installer`)으로 변환 편집 흐름 직접 써 보기
- commit 작성자는 이제 `SeongwonP <swp2013@naver.com>`이다(2절).
- 한/글 설치 PC에서 `pdftotext`는 Git for Windows의 Xpdf가 먼저 잡힐 수 있다. 한글을 버리지 않게 늘 `-enc UTF-8`을 붙인다.
- parser·decoder 출력이 바뀌면 `npm run verify:corpus`를 돌려 공개 corpus 기대값을 확인한다(개요 번호 때 기대값이 바뀐 적 있음).

### 2026-12-01 마지막 상태 (이어서 할 때 먼저 확인)

- 방향: [rhwp를 넘어서는 장기 계획](long_term_plan_beyond_rhwp.md)이 승인되어 **0단계(재는 틀과 기준선)** 진행 중이다. 첫 결과는
  [rhwp 대비 기준선](rhwp_baseline_2026-12.md), 할 일 목록은 [다음 작업](next_steps.md) 0절.
- 그날 들어간 것: rhwp 0.9.1, 복합 run 글자 모양, 셀 안 표(안쪽 표) 편집, 글자 칸 안 묶음·고정폭 빈칸, Save As 빈 deflate entry 수정
  (자체 ZIP 작성기), 측정 도구(`corpus:real`·`corpus:lossless`·`corpus:hancom`·`corpus:side-by-side`·`corpus:visual`).
- **CI 확인 필요**: 2026-12-01 commit들은 push가 이어져 CI가 서로 취소되었다. main 최신 commit의 Linux·Windows CI 결과부터 본다.
- 비공개 실제 문서 corpus는 `tests/fixtures/private/real/`(gitignore, manifest·보고서 포함)에만 있다. 새 PC로 옮길 때는 이 폴더를 직접
  복사한다. 본문·파일 이름은 보고서·로그·commit에 옮기지 않는다.
- 한/글 COM 측정(`corpus:hancom`·`corpus:side-by-side --hancom`·`corpus:visual`)은 Windows + 한/글 2022에서만 돈다. 한/글 process
  하나로 여러 파일을 열므로 한/글의 "파일 접근 허용" 창은 실행마다 한 번 "모두 허용"하면 된다(보안 모듈 등록으로 없애지 않는다).
- Smart App Control이 켜진 PC에서는 빌드한 `release/win-unpacked/Han-Flow.exe`·`electron.exe`가 막힌다. 설치 마법사(`npm run
  package:win:installer`)로 설치한 앱은 실행됐다. 무거운 측정은 동시에 돌리지 않는다(시간 민감 test가 부하로 실패한 적 있음).

### 2026-10-20 마지막 상태 (이어서 할 때 먼저 확인)

- 마지막 기능 commit은 `24da592`(도형·그림 자르기·줄 간격 종류)다. 이 commit부터 이 인계 메모까지의 CI 결과를 마지막 세션에서
  확인하지 못했다. **먼저 GitHub Actions에서 main 최신 commit의 Linux CI·Windows CI가 초록인지 확인한다.**
  - 그 전 commit들(`4a98467` 화면 정확도 2차 합침, `60b0cff` 닫기 전 입력 반영 등)은 CI를 통과했다. `57be272`(각주·미주 편집 확장)는
    Linux 통과, Windows는 60분 한도로 취소되어 한도를 90분으로 올렸다(`ebda766`).
  - 빨간색이면: 실패 step 로그를 보고 원인을 고친다. 그날 합친 작업(구역별 쪽 크기 `73908a3`, 각주·미주 편집 `57be272`, 점검 수정
    `0de017c`, 도형 `24da592`)이 서로 겹치는 곳은 `src/renderer/src/App.tsx`, `src/core/layout/pagination.ts`, `scripts/verify_public_matrix.mjs`다.
  - Windows CI가 90분 한도에도 걸리면 `verify:matrix` 묶음을 두 job으로 나누는 것을 검토한다.
- 로컬에서 같은 검사를 돌리려면 4절 명령표 순서대로(특히 `HAN_FLOW_NO_SANDBOX=1 xvfb-run -a npm run verify:matrix`, Linux 약 50분).

## 8. AI 도구로 이어서 작업할 때

- 저장소 루트의 `CLAUDE.md`(Claude Code)와 `AGENTS.md`(Codex 등)가 이 문서를 가리킨다.
- 큰 작업은 "구현 → typecheck·test·probe → package → verify:matrix → 사용자 문서 verify_app/verify_pdf
  → 문서·CHANGELOG → commit·push → CI 확인" 순서로 한 단계씩 끝낸다.
- 컨테이너가 재시작될 수 있는 환경에서는 진행 기록을 임시 파일에 남기며 일한다.
