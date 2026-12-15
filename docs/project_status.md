# 프로젝트 상태와 기술 개요

2026-12-03까지 README에 있던 지원 범위·처리 구조·검증 결과·로드맵·개발 명령·저장소 구조·문서 목록을 옮겼다(README는 사용자 안내
중심으로 줄임, `92ab36f`). 제한 목록은 [알려진 제한](known_limitations.md), 장기 방향은 [rhwp를 넘어서는 장기 계획](long_term_plan_beyond_rhwp.md),
이어서 할 일은 [다음 작업](next_steps.md)에 있다.

## 현재 지원 범위

### HWPX

- OWPML XML 자식 순서와 미지원 package 항목을 보존하는 문서 모델
- 문단·글자 스타일, 표·병합 셀, 테두리·배경색과 이미지
- 목록, 구역별 머리말·꼬리말과 쪽 번호 재시작
- 다단(`hp:colPr`) 조판: 일반·배분·평행 다단, 왼쪽부터·오른쪽부터·맞쪽 배치, 서로 다른 단 너비·간격, 단 사이 구분선,
  구역 중간 다단 정의 변경(같은 쪽 아래 새 다단 영역)과 단 나눔
- 실제 DOM 높이를 사용하는 2-pass pagination
- HWPX 수식(`hp:equation`)의 한컴 수식 script(분수·근호·첨자·괄호·행렬·cases·pile·큰 연산자·그리스 문자·기호·글꼴 등)를
  해석해 MathML로 선언 상자에 맞춰 그림(화면·PDF 같음, PDF에서 수식 글자 추출). 해석하지 못한 수식만 script 글자 상자로 남김
- 그대로 그리지 못하는 개체(해석하지 못한 수식·차트·OLE·글상자·도형·양식 컨트롤·동영상·각주/미주·메모·덧말)를 읽기 전용 자리 표시로
  표시하고, 수식 script·글상자 글·각주/미주 본문·메모 내용은 글자로 되살림. 상자 크기는 선언 크기를 참고하되 쪽보다 크면 줄여
  "(축소)"로 표시하며(쪽보다 높은 그림도 같은 한도로 가로세로 비율을 지켜 줄임), 개체 자체의 그림(차트·OLE 그리기)은 재현하지 않음.
  그림·도형·글상자·자리 표시의 회전·대칭과 원본 쌓임 순서(`zOrder`)는 그대로 그림. 문서 안내 배너·상태 막대와 PDF
  내보내기 전 확인 대화상자로 개체 종류별 개수를 알림
- 본문 문단의 글자처럼 취급하지 않는 개체(`hp:pos treatAsChar="0"`: 그림·표·글상자·사각형·타원·선·다각형 등)를 원본
  기준(용지·쪽·단·문단)·맞춤·offset 위치에 그림(화면·PDF 같음). 글 뒤·글 앞 개체는 글 흐름에 영향 없이 글 아래·위에, 자리 차지
  개체는 그 세로 띠만큼 글을 비우고(쪽 기준이면 그 쪽 본문을 줄임), 문단 기준 글 옆 배치는 그 문단 글을 줄 단위로 개체 옆에
  흘림. 글상자는 원본 선·면 색·안쪽 여백 상자에 글을 읽기 전용으로, 사각형·타원·선·다각형은 원본 선·면 색으로 그림
- 구역마다 다른 쪽 크기·용지 방향(가로)·여백·제본 여백(맞쪽 포함)으로 쪽 상자·본문·머리말·꼬리말·쪽 번호·개체 위치를 그리고 PDF도
  쪽마다 그 용지 크기로 내보냄
- 쪽 번호·머리말·꼬리말을 본문 밖 머리말·꼬리말 여백 띠에 두고(쪽 본문은 위쪽 + 머리말 여백 아래부터 아래쪽 + 꼬리말 여백 위까지),
  글자 문단은 쪽(단) 아래에서 줄 단위로 나눠 다음 쪽(단)에 잇고 배분 다단 높이도 줄 단위로 맞춤(외톨이줄 보호·문단 보호·다음 문단과
  함께·문단 앞 쪽 나눔 설정을 따름)
- HWPX 각주를 번호 표시가 놓인 쪽(단) 아래에 구역 각주 모양(`hp:footNotePr`의 구분선·간격·번호 모양)대로 배치하고 본문을
  그 높이만큼 줄임. 한 쪽보다 긴 각주는 줄 단위로 나눠 다음 쪽 아래에 이어 그림(화면·PDF 같음). 미주는 구역 끝 목록
- 긴 표 셀의 continuation 행과 반복 머리글
- 모든 HWPX를 heap·timeout 한도의 decoder worker에서 해석하는 점진 decode와 페이지 가상화
- 원본 `hp:t` source anchor 기반의 제한된 일반 문단·표 body cell 텍스트 편집
- 표만 든 본문 문단의 표 앞·뒤 글자 입력(표 run 안 표 앞·뒤에 `hp:t`를 만들고 exact Undo/Redo)
- 쪽 아래 각주·구역 끝 미주 본문과 머리말·꼬리말(같은 것을 쓰는 모든 쪽에 반영)의 글자 입력·삭제·치환
- 글자만 든 글상자 글·메모 본문의 글자 입력·삭제·치환, 각주·미주·머리말·꼬리말·글상자·메모 문단의 글자·문단 모양과 각주·미주·
  머리말·꼬리말·글상자 문단의 Enter 분할·경계 병합(번호가 든 각주·미주 첫 문단 포함)
- 본문·표 셀·글상자 caret 자리에 각주·미주 넣기(뒤 번호를 다시 매김)와 지우기(각주·미주 본문의 [각주 지우기]·[미주 지우기] 또는
  번호 표시를 품은 범위 삭제). 쪽마다 새로 매기는 각주 구역도 넣고 지움
- `hp:t` 내부 `hp:lineBreak` 왕복, Shift+Enter와 여러 줄 plain-text 붙여넣기
- 최상위 일반 텍스트 문단의 Enter 분할과 selection·Undo/Redo·Save As 복원
- 문단 경계 Backspace/Delete 병합과 앞 문단 서식·양쪽 글자 run 보존
- 최상위 여러 문단의 keyboard·pointer 선택, 구조적 치환과 exact Undo/Redo·Save As
- 편집 충돌·지원 제한·세션 종료·기록 한도·저장 실패를 구분하는 오류 안내
- 연속 음절 burst·스페이스바 조합 종료를 보존하는 한국어 IME commit과 앱 history 기반
  undo/redo(macOS `⌘Z`·`⇧⌘Z`, Windows·Linux `Ctrl+Z`·`Ctrl+Y`·`Ctrl+Shift+Z`). 입력 직후 누른 실행 취소·
  모양·표·각주·저장·Enter도 입력 칸에 남은 글자를 먼저 반영한 뒤 차례로 처리(버리지 않음)
- 원본을 보존하는 검증형 HWPX Save As(교체 확인이 없으면 기존 파일을 덮어쓰지 않음)와 저장 savepoint
- 파일 교체·창 닫기·앱 종료의 저장/버리기/취소 dirty 보호(입력 직후 닫거나 끝내도 입력 칸에 남은 마지막 글자를 먼저
  반영한 뒤 확인. renderer가 1초 안에 답하지 않으면 그때 상태로 확인)
- 단일 `hp:t` 전체 또는 부분 선택의 굵게·기울임·밑줄·취소선·글자 크기·글자색
- 최상위 일반 문단의 왼쪽·가운데·오른쪽·양쪽 정렬과 style 분할 뒤 여러 run 연속 입력
- 최상위 일반 문단의 100–300% 줄 간격과 0–72pt 문단 앞·뒤 간격
- 최상위 일반 문단의 −72–72pt 첫 줄 내어쓰기·들여쓰기
- 일반 body 표 셀의 여러 문단 편집과 격리된 테두리·배경 편집
- 단순 직사각형 표의 안전한 행 추가·삭제와 삭제 후 selection 재배치
- 단순 직사각형 표의 열 추가·삭제와 열 주소·표 너비·selection 갱신
- 동일한 모양의 현재 body 셀과 오른쪽 셀을 합치는 제한된 수평 1×2 병합
- 읽기 전용 병합 셀의 click·keyboard 선택, source anchor 추적과 선택 outline
- 다른 행의 열 너비 근거로 선택한 수평 1×2 병합 셀을 되돌리는 제한된 분할
- `파일`·`편집`·`서식`·`표`·`보기` 탭 리본(40px control, 편집 중 기본 `서식`, 표 안 caret은 `표` 탭 표시, 화살표 키 탭 이동)

### HWP 5.0

- `@rhwp/core` WASM 기반 fixed-page 화면과 PDF
- 첫 페이지 우선 렌더링과 전용 Web Worker 격리
- 좌표형 React text layer를 사용한 검색(`⌘F`/`Ctrl+F`)·선택·접근성
- 세로·가로 혼합 용지와 페이지별 크기를 보존하는 PDF
- 200 MiB 제한, CFB·`FileHeader`·5.x version 사전 검사
- 암호·배포용·DRM·비지원 version·손상 문서의 구조화된 오류
- HWPX로 변환해 편집: "HWPX로 변환해 편집"을 누르면 안내(원본 `.hwp`는 바뀌지 않음)를 보여 준 뒤 rhwp로 변환하고 점검(변환
  성공, 다시 열어 쪽 수 같음·쪽별 빠진 글자 0, Han-Flow 열기 점검)을 통과할 때만 HWPX 편집 화면을 엽니다. 막히면 이유를 알리고 보기
  모드에 남습니다. 창 제목에 `(변환본)`, 저장은 `<원래 이름>.hwpx`를 기본 이름으로 하는 다른 이름 저장뿐이고 `.hwp`로 저장하는 길은
  없습니다. 상태 막대 "변환 보고서"에서 점검 결과를 보고, 보기·편집 쪽 수가 다르면 알립니다. 변환본 편집도 강제 종료 복구 대상입니다
- 무손실 보장(바뀐 곳만 다시 쓰기, 저장 뒤 다시 열어 검증)은 **변환본부터** 적용됩니다. 변환 자체는 rhwp(`@rhwp/core`)가 하며,
  편집 세션·복구 기록에 변환에 쓴 rhwp 판을 남깁니다. 실제 문서 `.hwp` 12종에서 변환 → 한 글자 편집 → 저장 → 다시 열기가 12/12 통과했고, 한/글에서
  저장본 열기는 아직 확인 전입니다([기준선 문서](rhwp_baseline_2026-12.md))

### 데스크톱 공통

- OS 파일 열기(macOS Finder `open-file`, Windows·Linux 명령줄·second-instance)를 포커스된 창에 전달
- 열기 대화상자와 드래그앤드롭, 창별 경로 허용목록(`DOCUMENT_PATH_NOT_ALLOWED`)
- macOS는 ⌘, Windows·Linux는 Ctrl 단축키와 platform별 리본 tooltip, Windows·Linux 기본 메뉴 제거
- OS별 글꼴 대체 체인(Windows 맑은 고딕·바탕, macOS Apple 글꼴, Linux Noto)과 한/영 family alias
- 트랙패드 pinch zoom, dark mode chrome과 화면의 페이지 구조를 사용하는 PDF 내보내기(문서 이름의 기본 파일 이름·PDF 제목)
- `<파일 이름> - Han-Flow` 창 제목

HWP와 HWPX는 preload에서 형식별 IPC를 노출하지 않습니다. main의 `DocumentImporter`가
공통 `document:import` 요청을 받아 HWP preflight 또는 HWPX 점진 decoder를 선택하고,
React loader는 성공·실패와 background 완료를 같은 계약으로 처리합니다.
main은 모든 IPC 요청이 Han-Flow 창의 최상위 renderer 문서(패키지 `index.html` 또는 개발 dev server)에서 왔는지 확인한 뒤에만
처리하고(`src/main/ipc_guard.ts`), 그 밖의 frame·문서가 보낸 요청은 거부합니다.

## 처리 구조

```text
OS open / dialog / drop  →  창별 경로 허용목록
          │
          ▼
  DocumentImporter
    ├─ HWPX package → decoder worker → ordered XML → ViewerDocument
    └─ HWP preflight → rhwp Worker → FixedPageDocument
          │
          ▼
 HWP read-only / HWPX guarded edit boundary
          │
          ▼
 React viewer → virtualization → PDF
```

HWP 5.0 레코드 parser를 처음부터 다시 구현하지 않았습니다. 비교 실험과 ADR을 거쳐
`@rhwp/core`를 production fixed-page engine으로, `kordoc`을 development-only semantic
oracle로 사용합니다. 자동 fallback은 두지 않습니다.

## 검증 결과

완료 주장은 단위 테스트만이 아니라 개인정보 없는 공개 fixture, 패키지 앱과 다시 생성한 PDF를
함께 사용해 검증합니다. 아래 첫 표는 현재 commit에서 누구나 다시 실행할 수 있는 결과이고, 과거
Mac·로컬 기기 측정은 별도 절로 분리합니다. 날짜별 상세는 [개발·검증 이력](verification_history.md)에
기록합니다.

### 현재 재현 가능한 결과

Jest·probe·`verify:matrix`는 2026-12-02 main(`07adaf4`)의 Linux CI 값이고, 날짜를 적은 행은 그때 측정한 값입니다.

| 관문 | 결과 |
| --- | --- |
| Jest (`npm test`) | 114 suites passed·7 skipped, 1,509 passed·16 skipped |
| parser·검증 script probe (`npm run test:probe`) | 67 passed |
| `verify:matrix` (Linux 패키지 앱, xvfb) | 통과 |
| 실제 문서 편집 가능 비율 (`npm run corpus:real -- measure`, 비공개 `.hwp` 12종의 rhwp 변환본) | text 편집 99.6%(6,751/6,780)·글자 가중 99.8%(2026-12-05, S1 뒤. 2026-12-01 97.8%·99.0%), 글자 모양 96.5%·문단 모양 90.4%(2026-12-01), Enter(문단 구조) 97.8%·표 구조(행·열 넣기·지우기) 223/230 = 97.0%(2026-12-15, 개체 caret·글자 없는 표까지. 2026-12-13 93.8%·218/230, 2026-12-01 56.7%·41/230), 글자 모양 97.4%·문단 모양 91.3%(2026-12-13), capability·코어 불일치 0. 남은 text 거부 29 run은 `NESTED_TABLE` 15·`DECODER_SKIPS_HEADER_FOOTER` 8·기타 6. 문서 본문은 기록하지 않음([기준선](rhwp_baseline_2026-12.md)) |
| `.hwp` 변환 편집 흐름 (`npm run corpus:real -- flow`, 2026-12-03) | 실제 문서 12종 변환 → 한 글자 편집 → 저장 → 다시 열기 12/12, 바뀐 entry는 편집한 section 하나 |
| 찾아 바꾸기 (`node scripts/corpus/real_corpus.mjs replace --exclude-kind rhwp샘플`, 2026-12-05) | 실제 문서 12종 모두 찾음 = 바꿈 + 건너뜀(294 = 279 + 15, 건너뜀 `PARAGRAPH_HAS_OBJECT` 14·`MULTI_RUN` 1), 실행 취소 한 번에 원래 bytes, 저장본 `corpus:lossless`에서 바꾼 문단 밖 변화 0 |
| 입력 지연 (`npm run benchmark:edit-latency`, large-progressive, 2026-12-05) | input→DOM p50 29.5ms·p95 42.8ms(장기 계획 0단계 57·120ms) |
| rhwp와 나란히 비교 (`npm run corpus:side-by-side`, 2026-12-01~02) | 한/글 저장본에서 시작해 편집 없이 저장하면 rhwp는 최상위 문단을 모두 다시 쓰고 Han-Flow는 0. 한/글이 읽은 글·쪽 수는 양쪽 다 원본과 같음(6/6)이라 "무손실"을 차별점으로 내세우지 않음([기준선](rhwp_baseline_2026-12.md)) |
| 공개 HWPX corpus (`npm run verify:corpus`, 2026-09-28) | 39/39 (synthetic 11종 + 한/글 저장본 external 28종, invalid-package 1종 의도적 거부 포함) |
| 편집 가능 비율 (`npm run corpus:editing-coverage`, 정보용) | 외부 한/글 28종 373 run(2026-10-20, 글자 모양만 2026-12-01): anchor 99.2%·text 편집 98.9%(글자 run 입력·삭제 coverage이지 일반 편집 완성도가 아님. 머리말·꼬리말과 각주·미주 표본은 각 2 run, 글상자 11·메모 2 run뿐. 기능별 소형 표본이라 우선순위 판단에는 위 실제 문서 측정을 씀)·글자 가중 98.9%·표 셀 66/66·글자 모양 93.8%(2026-12-01 복합 run 허용, 앞 81.8%)·문단 모양 99.2%·문단 나눔 283/399(capability·코어 불일치 0)·각주·미주 넣기 325/399(불일치 0)·글자 칸 없는 문단 46/46·표 앞·뒤 caret 19/19 (2026-10-20 앞 측정 81.2%·98.7%·281/399, 2026-10-14 96.0%·94.3%·77.7%·95.0%·270/399, 2026-10-07 89.8%·92.8%·90.2%·44/46, 2026-09-29 79.5%·89.3%·45/66·45.0%·44.8%, [측정](editing_coverage.md)) |
| 공개 fixture catalog | HWPX 39종(synthetic 11·외부 공개 28)·HWP 1종, core/production/HWP pipeline ID 연결 |
| Windows CI (`windows-latest`) | test·typecheck·probe·corpus·build·package, 패키지 앱 HWPX·HWP matrix·PDF E2E, 비서명 NSIS artifact 통과 |
| Linux CI (`ubuntu-latest`, xvfb) | 같은 자동 관문과 `package:linux`, 패키지 앱 HWPX·HWP matrix·PDF E2E, unpacked artifact 통과 |
| macOS | CI 없음, 하드웨어 대기 |
| 배포 고지 | Apache-2.0, rhwp MIT, Third-Party Notices |

CI 패키지 앱 E2E의 공개 fixture 결과(Linux 기준):

| fixture | 결과 |
| --- | --- |
| HWPX baseline | 3쪽, 이미지 4개, overflow 0 |
| 15문단 표 cell | 2쪽, continuation과 반복 머리글, overflow 0 |
| 이미지·`rowSpan` | 1쪽, 이미지 12개, overflow 0 |
| 동일 너비 2단 | DOM 1쪽·단 2개, 양쪽 본문 17·43자 |
| large progressive | 15,003쪽 중 DOM 12개 mount, 원문 개체 비교는 15,003쪽을 넘기며 확인 |
| invalid package | crash 없는 사용자 오류 |
| HWP `synthetic-layout` | 5.0.3.2, 2쪽, 표 1·셀 9·이미지 1, 반복 머리말 2회, 결정적 생성 |
| HWP PDF | 2쪽 A4, 텍스트 보존율 98.6% |
| HWP 오류 입력 | 암호·배포용·DRM·비지원 version·손상 5종 |

대형 문서의 전체 쪽수는 대체 글꼴 metric에 따라 달라지며 판정 기준은 DOM mount 수와 overflow 0입니다.
개인정보 없는 고정 HWP는 자체 생성한 본문, 3×3 표, PNG 이미지와 반복 머리말로 구성하며 생성
코드와 SHA-256 manifest를 저장소에 함께 둡니다.

### 과거 macOS 측정 (2026-07~08, 현재 재현 불가)

다음 수치는 당시 로컬 Apple Silicon Mac의 macOS 패키지 앱(Electron 28)에서 측정했습니다. 해당
Mac을 사용할 수 없어 현재 commit(Electron 44)에서는 다시 측정하지 못했으므로 현재 성능이나
지원 상태를 보장하는 값이 아닙니다.

| 검증 | 결과 |
| --- | ---: |
| HWP cold open 20회 | p50 535ms / p95 614ms / max 722ms |
| HWP warm open 20회 | p50 203ms / p95 237ms |
| 저장소 밖 실사용 HWP | 7쪽, 3개 구역 혼합 용지, overflow 0, PDF 텍스트 99.08% |
| 80-section synthetic HWPX | 9,767쪽 중 DOM 12개 mount |
| macOS 두벌식 OS-level key matrix | 문단·표 셀 연속 입력, Backspace·Escape·양방향 치환·undo/redo 7 시나리오 통과 |
| macOS arm64 package | unsigned `.app` 생성 |

실사용 HWP 검증 과정에서 마지막 페이지 이미지 decode 전에 인쇄가 시작되던 race를 발견해
수정했습니다. 파일명·본문·캡처와 생성 PDF는 공개 저장소에 포함하지 않습니다.

### 과거 로컬 Windows 측정 (2026-09-07~13, CI 미포함)

| 검증 | 결과 |
| --- | --- |
| 표 구조 production E2E | 3×3 행·열 추가/삭제, 병합·분할, undo/redo·Save As·재개봉 topology 통과 |
| production matrix | 6종 통과, 대형 문서 19,503쪽 중 DOM 12개 mount |

자동 pagination 회귀에는 의도적으로 작은 용지 fixture를 유지합니다. 편집 사용성 검증은 별도의
A4 세로 fixture(`59528 × 84189 HWPUNIT`, 사방 20mm 여백)를 사용합니다.

## 로드맵

`V1–V4`는 제품 milestone, `Sprint N`은 실행 단위입니다. 대응 관계와 상태의 기준은
[장기 완성도 로드맵 §1](long_term_roadmap.md#1-제품-계약)입니다.

| 단계 | 상태 | 범위 |
| --- | --- | --- |
| V1 — HWPX 뷰어 | 완료 | 읽기, 점진 로딩, PDF, 데스크톱 UX |
| V2 — HWP 5.0 읽기 | 완료 | fixed-page 화면·검색·PDF, 안전한 열기 |
| V3 — 제한적 HWPX 편집 | 자동 관문 완료·외부 승인 대기 | Windows 한/글 왕복·macOS 물리 IME 대기 |
| Sprint 0 — 기준선과 P0 방어 | 완료 | CI·resource budget·legacy 제거 |
| Sprint 4 — 호환성 corpus | 진행 중 | HWPX synthetic 11종·외부 공개 28종·HWP 1종, intake 계약 완료, 렌더링 품질 지표 확장 중 |
| Sprint 5 — Windows 배포 후보 | 진행 중 | 비서명 NSIS artifact, 서명 release 경로·감사·workflow 준비 완료, 인증서·실기 대기 |
| Sprint 6 — macOS 공개 배포 | macOS 하드웨어 대기 | macOS 13+ 실행, arm64 서명·공증·설치 |
| V4 — 사용자 배포 | 준비 중 | Sprint 5·6·7 |
| 장기 계획 0단계 — 재는 틀과 기준선 | 기준선 완료(2026-12-02) | 실제 문서 corpus·무손실 비교·한/글 왕복·rhwp 나란히 비교, G0 판단. 실제 문서 30종 확보는 소유자 몫 |
| 장기 계획 1단계 — `.hwp` 변환 편집 | 완료(2026-12-05, 사람 확인 셋 제외) | 핵심 흐름(변환·점검·편집·복구·화면·E2E), 그림·표가 든 문단 글자·찾아 바꾸기·여러 run 글자 모양 완료. 한/글 2020 열기 12/12, CI Linux·Windows 초록. 실제 IME·공개 `.hwp` fixture·설치본 사용은 소유자 몫. 완료 기준 대조는 [기준선](rhwp_baseline_2026-12.md) "1단계 완료 기준 대조" |
| 장기 계획 2단계 — 구조 편집(Enter·표) | 목표 달성, 남은 일 진행 중 | 실제 문서 12종 Enter 56.7% → 97.8%(목표 90%), 표 구조 41/230 → 223/230 = 97.0%(목표 70%, 병합이 걸친 표·글자 없는 표 포함), 불일치 0, 한/글 확인 81/84(2026-12-15). 남은 것과 순서는 [다음 작업](next_steps.md) 0절 |

단일 완료율은 범위와 검증 수준을 숨길 수 있어 공개 완료 판정으로 사용하지 않습니다.
기능은 코드, 공개 fixture, 실제 문서, 한/글 왕복과 OS별 검증을 순서대로 통과해야 완료입니다.

2026-12-01부터는 [rhwp를 넘어서는 장기 계획](long_term_plan_beyond_rhwp.md)의 단계로 진행합니다. 1단계는
2026-12-05에 사람 확인 셋을 빼고 끝났고(완료 기준 대조는 [기준선](rhwp_baseline_2026-12.md) "1단계 완료 기준 대조"), 지금은 2단계(Enter·표 구조)를 하고 있습니다.
순서는 [다음 작업](next_steps.md) 0절에 있습니다.

V3에서는 과거 `contentEditable` prototype을 완성된 기능으로 간주하지 않습니다. 모든 HWPX ZIP
entry와 unknown XML·binary를 identity round-trip하는 source package, command·transaction,
bounded undo/redo와 savepoint·dirty 상태는 창별 편집 worker thread가 소유하고, main process는 창별 session
목록과 상태 거울(dirty 등)·저장 목적지 결정만 맡으며 renderer에는 제한된 IPC만 노출합니다. 변경본은 실제로 바뀐 구조(본문·글자 모양·문단 모양·문단 구조·표 셀
모양·표 구조), 보존 정책과 Preview 상태를 확인한 뒤 검증된 HWPX로 저장합니다. 원본과 열린 편집
session의 원본은 덮어쓰지 않으며, 다른 기존 파일은 저장 대화상자에서 교체를 확인한 경우에만
교체합니다. 저장하지 않은 상태에서 다른 문서를 열거나 창·앱을 닫으면 저장, 버리기, 취소 중
하나를 선택해야 합니다. 앱이 강제 종료되거나 편집 엔진이 중단되어도 저장하지 않은 편집은 사용자 app data 폴더의
복구 기록에 남아, 다음에 앱을 열거나 같은 문서를 열 때(엔진 중단은 바로) [복구]·[버리기]·[나중에]를 묻습니다.
단, 한 session의 기록이 크기 한도(64 MiB·100,000단계)를 넘으면 그 session은 더 이상 복구 기록을 남기지 않으며,
상태 막대에 "복구 기록 중단"을 계속 표시해 바로 저장하도록 알립니다(아래 알려진 제한 참고).
`.hwp` 저장은 V3의 약속이 아닙니다. `.hwp`는 HWPX로 변환해 편집하고 `.hwpx`로 저장합니다(위 HWP 5.0 절).

## 알려진 제한

[알려진 제한](known_limitations.md) 문서로 옮겼다.

## 개발

Node.js 22와 npm 10이 필요합니다. `.nvmrc`와 `package.json#engines`가 개발 기준선이며,
깨끗한 clone에서는 lockfile을 보존하는 `npm ci`를 사용합니다.

```bash
npm ci
npm run dev
```

PDF 회귀 관문은 Poppler의 `pdfinfo`, `pdftotext`, `pdftoppm`이 PATH에 있어야 합니다. Windows는
`winget install --id oschwartz10612.Poppler --exact`로 설치할 수 있으며 설치 후 새 터미널에서
검증 명령을 실행합니다.

프로덕션 빌드와 OS별 비서명 패키지:

```bash
npm test -- --runInBand
npm run build
npm run package:mac
npm run package:linux
npm run package:win:installer
```

macOS 패키지는 `release/mac-arm64/Han-Flow.app`에 생성됩니다. Linux CI는 `release/linux-unpacked`를 묶은 unpacked 앱을 7일 보관 artifact로 올립니다.
Ubuntu 24.04 이상은 비특권 user namespace를 제한하므로 이 unpacked `dir` 빌드를 실행하려면 `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`로 sandbox helper 권한을 주거나 `--no-sandbox`로 실행해야 하며, AppArmor profile을 포함한 deb/AppImage 패키지는 이후 과제입니다.
Windows CI는 비서명 NSIS 설치본(`Han-Flow-<version>-win-x64.exe`)과 unpacked 앱을 7일 보관 artifact로 올리며, code signing(V4) 전까지 SmartScreen 경고가 표시됩니다.
공개 배포용 서명 설치본은 `npm run package:win:release`(서명 재료 없으면 빌드 전 실패, `release/windows-release/`)와 수동·`v*` tag로
실행하는 `Release Windows` workflow로만 만들며, `npm run release:audit:win`이 Authenticode 서명·timestamp·버전 리소스·파일 연결을
확인합니다. 인증서 선택지와 secret 위치는 [V4 배포 전략](v4_release_strategy.md#windows-서명-배포-sprint-5)에 있습니다.

주요 회귀 관문:

```bash
npm run test:probe
npm run verify:notices
npm run verify:matrix
npm run verify:hwp-matrix
npm run verify:app -- /path/to/document.hwpx
npm run verify:app -- /path/to/document.hwp
npm run verify:pdf -- /path/to/document.hwpx
npm run verify:pdf -- /path/to/document.hwp
npm run fixture:v3-windows
npm run release:audit
npm run release:audit:win
```

`verify:pdf`는 화면과 PDF의 페이지별 글자 수를 code point 단위로 비교하고, 글꼴에 glyph가 없어 PDF에서
추출되지 않는 사설 영역 글자(한컴 문자표 글머리 등)는 양쪽에서 뺍니다. 그 제외가 다른 손실을 가리지 않도록 결과에는
통과 여부와 관계없이 페이지별 공백 외 전체 글자 수(`screenPageRawCounts`·`pdfPageRawCounts`), 제외한 사설 영역 글자 수
(`screenPagePrivateUseCounts`·`pdfPagePrivateUseCounts`·`excludedPrivateUse`), ASCII 숫자 수(`screenPageDigitCounts`·
`pdfPageDigitCounts`·`digits`)를 함께 남기고, 화면보다 PDF에서 숫자가 적은 페이지가 있거나 필수 문자열(fixture 옆
manifest의 `requiredPdfText` 또는 `HAN_FLOW_PDF_REQUIRED_TEXT` JSON 배열)이 PDF 텍스트에 없으면 실패합니다. 사설 영역
글자도 code point별로 비교해(`privateUseLosses`), PDF에서 빠진 글자가 한컴·기호 글꼴 PUA 표시 대체 표에 있고 PDF에 대체 문자가 있거나
이유와 함께 허용 목록(manifest `allowedPrivateUseLoss` 또는 `HAN_FLOW_PDF_ALLOWED_PUA`)에 있을 때만 통과합니다. PDF 제목과
기본 파일 이름이 문서 이름인지도 확인하며, `verify:matrix`는 표지·목차·본문 서식 fixture(`report-toc`)에 이 PDF 검증을
함께 실행합니다.

HWPX 화면은 rhwp가 한/글 PDF와 대조해 의미를 확인한 한컴 PUA 기호 표(MIT, `THIRD_PARTY_NOTICES.md`)에 있는 글자만
표준 Unicode로 바꿔 그립니다(예: U+F03DA → □). 바꾼 글자는 PDF에서도 추출됩니다. 원문·편집 입력 칸·저장 bytes는 원래
글자를 유지하고, 표에 없는 PUA는 그대로입니다. 원 숫자 ③ 자리(U+F028B)는 rhwp 표가
근거 문서를 찾지 못해 일부러 빼 두었으므로 Han-Flow 표에도 없습니다. 기호 글꼴(Wingdings) 사설 영역 글자(U+F020–U+F0FF,
예: U+F0E8 → ➔)는 rhwp(`@rhwp/core` 0.9.1)가 HWP 쪽 SVG에 그리는 것과 같은 표(MIT)로 HWP 쪽 글자 층(선택·검색·복사)과
HWPX 화면에 표준 기호로 보입니다.

`fixture:v3-windows`는 Windows 한/글 외부 승인에 사용할 공개 original·identity·일반 문단
편집본·표 셀 편집본·A4 문서와 SHA-256 검사 스크립트를 `artifacts/v3-windows/`에 만든다.
`release:audit`는 현재 macOS app의 target·Developer ID 준비 여부·도구·서명·architecture를
읽기 전용으로 진단한다. 기본 실행은 blocker를 보고만 하며 `-- --strict`를 붙이면 blocker가
있을 때 실패한다.
`release:audit:win`은 Windows release 설정과 서명 설치본(기본 `release/windows-release/`, 또는 `-- <설치본.exe>`)을
같은 방식으로 진단하며 서명자 이름과 secret 값은 출력하지 않는다.

전체 RC 관문은 private reference HWPX 경로를 받아 test, package, HWPX/HWP 공개 matrix,
실사용 문서 smoke test와 PDF 검증을 순서대로 실행합니다.

```bash
npm run release:check -- /path/to/private-reference.hwpx
```

성능·메모리와 parser 비교 명령:

```bash
npm run benchmark:app -- /path/to/document.hwp
npm run benchmark:memory -- /path/to/document.hwp
xvfb-run -a npm run benchmark:edit-latency
HAN_FLOW_EDIT_LATENCY_MODE=bold xvfb-run -a npm run benchmark:edit-latency
npm run measure:package -- /path/to/v1/Han-Flow.app
npm run probe:hwp -- /path/to/document.hwp
npm run probe:hwp -- /path/to/document.hwp \
  --hwpx /path/to/reference.hwpx \
  --pdf /path/to/reference.pdf
```

`benchmark:edit-latency`는 합성 large-progressive(약 15,000쪽)에서 한 글자 입력부터 화면 반영까지를 재고, `bold`
mode는 [굵게]·[실행 취소]를 번갈아 눌러 글자 모양 변경 뒤 측정 DOM을 다시 재고 쪽을 다시 나눌 때까지와 다시 잰 section 수를
냅니다. 글자·문단·셀 모양 command는 바뀐 모양을 쓰는 section만 다시 잽니다(측정 p50 약 380ms → 약 39ms, 80 section → 1).

검증 명령은 본문 대신 페이지·구조 count, 비공백 문자 수, timing과 안정적인 오류 코드만
출력합니다. 임시 visual state와 Electron user-data는 검증 종료 후 삭제합니다.

## 저장소 구조

```text
src/
├── main/          # 창·파일 열기, 경로 허용목록, DocumentImporter, 편집 session, IPC와 PDF 출력
├── core/
│   ├── parser/    # HWPX source package 보존과 ordered XML decoder
│   ├── document/  # ViewerDocument, FixedPageDocument와 import 계약
│   ├── fonts/     # 시스템 글꼴 해석과 대체 진단
│   └── layout/    # 페이지·표 분할과 단위 변환
└── renderer/      # React flow/fixed-page renderer와 공통 viewer UI
tests/             # 공개 synthetic fixture 기반 회귀 테스트
scripts/           # 성능, 앱·PDF·라이선스 검증과 parser probe
docs/              # 아키텍처, 전략, ADR, 기준선과 검증 이력
```

## 문서

- [제품 비전과 V1–V4 로드맵](vision_and_roadmap.md)
- [장기 완성도 로드맵, V·Sprint 대응과 품질 관문](long_term_roadmap.md)
- [기술 아키텍처](architecture.md)
- [파싱 전략](parsing_strategy.md)
- [V3 HWPX 편집 조사와 구현 전략](v3_editing_strategy.md)
- [표 셀 병합·분할 구현 전략](table_merge_split_strategy.md)
- [편집 코어 tree 모델 전환 계획](editing_core_refactor_plan.md)
- [공개 호환성 corpus 전략](public_corpus_strategy.md)
- [HWP/HWPX 오픈소스 참고 프로젝트 검토](open_source_reference_review.md)
- [V3 macOS 한국어 IME 수동 검증 matrix](v3_ime_manual_matrix.md)
- [개발 인계 문서](handoff.md)
- [다음 작업](next_steps.md)
- [V3 Windows 한/글 재열기 matrix](v3_windows_round_trip_matrix.md)
- [V4 배포 조사와 구현 전략 (macOS·Windows)](v4_release_strategy.md)
- [V2 HWP 5.0 조사와 도입 전략](hwp_v2_strategy.md)
- [HWP parser bake-off](hwp_v2_bakeoff.md)
- [ADR-0001: HWP parser와 renderer 역할](adr/0001-hwp-parser-roles.md)
- [V1 기준선](v1_baseline.md)
- [글꼴 전략과 라이선스 판단](font_strategy.md)
- [Release Candidate 체크리스트](release_checklist.md)
- [개발·검증 이력](verification_history.md)
- [변경 기록](../CHANGELOG.md)
