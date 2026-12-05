# 다음 작업 (2026-12-05 기준)

기준 commit: `2ea1f7b` 이후 main. 이 문서는 다음 작업 세션의 시작점이다.

## 0. 지금 하는 일 — 2단계(구조 편집: Enter와 표)

**1단계(`.hwp`를 열어 고치고 저장한다)는 사람 확인 셋을 빼고 끝났다**(2026-12-05). 실제 문서 12종 변환 → 한 글자 편집 → 저장 →
한/글 2020 열기 12/12(쪽 수 같음, 공백 아닌 글자 +1), text 편집 가능 99.6%, 찾아 바꾸기 294 = 279 + 15, 입력 지연 p50/p95 29.5/42.8ms,
S1–S3 push CI Linux·Windows 초록. 대조표는 [기준선 문서](rhwp_baseline_2026-12.md) "1단계 완료 기준 대조".

1단계에서 남은 사람 확인: 그림·표 옆 글자에서 실제 한글 IME, 한/글에서 다시 저장한 공개 `.hwp` fixture 1–2종, 설치본으로 직접 써 보기.

**2단계 진행(2026-12-05, 실제 문서 12종)**. 목표는 계획 7절 2단계(N1 문단 구조 90% 이상, 표 구조 70% 이상).

| 지표 | 2026-12-01 | 지금 | 목표 |
| --- | ---: | ---: | ---: |
| Enter(문단 구조) | 56.7% | 93.8% | 90% (달성) |
| 표 구조(행·열 넣기·지우기) | 41/230 | 154/230 (67.0%) | 70% |
| capability·코어 불일치 | 0 | 0 | 0 |
| text 편집 가능(text run) | 97.8% | 99.6% | — |

- A1–A3 표 셀 Enter(안쪽 표·병합·머리글 셀, 셀 단위 관문을 문단 단위로): Enter 56.7% → 81.6%, `TABLE_CELL_STRUCTURE` 1,184 → 0.
- B 개체가 든 문단·빈 문단·표 앞뒤 caret의 Enter(복구 기록 version 8): 81.6% → 93.8%.
- C1 복잡한 셀 내용, C2 안쪽 표·안쪽 표가 든 표의 행·열: 표 구조 41 → 154/230.

남은 것(AI):

- `NO_TEXT_OBJECT` 222: 수식·그림만 든 문단은 caret이 없어 Enter를 못 한다.
- 병합이 있는 표 64(C3·C4): 한/글이 같은 조작으로 만든 참고 결과가 있어야 한다. anchor가 없는 표 12.
- 빈 문단에서 Backspace·Delete, 그림·표가 든 문단과의 경계 합치기.

2단계에서 사람이 한/글로 확인할 것: 안쪽 표·병합·머리글 셀에서 Enter(행이 늘고 복구 안내가 뜨지 않는지), 복잡한 셀·안쪽 표의
행·열 넣기, 수식·떠 있는 개체가 든 문단을 나눈 뒤 개체 자리, 새로 넣은 빈 문단의 줄 높이.

아래 1단계 S1–S3 표와 0단계 기록은 지난 기록이다.

| 항목 | 내용 | 완료 기준 | 상태 |
| --- | --- | --- | --- |
| S1 | 그림·표가 든 문단의 글자 편집 | N1 종류별 95% 이상, 입력 지연이 0단계보다 나빠지지 않음 | 완료(실제 IME는 소유자) |
| S2 | 찾아 바꾸기(하나·모두), 건너뛴 수와 사유, 실행 취소 한 번 | 바꾼 수 + 건너뛴 수 = 찾은 수, 저장본 N3 통과 | 완료 |
| S3 | 여러 run에 걸친 글자 모양 | 알려진 제한 항목 해소 | 완료 |

### 0단계 — 재는 틀과 기준선

[rhwp를 넘어서는 장기 계획](long_term_plan_beyond_rhwp.md)(2026-12-01 승인)의 0단계 "재는 틀과 기준선"을 한다. 순서와 완료 기준은
그 문서 7절에 있다. 요약:

- AI: 비공개 실제 문서 corpus 실행기, 무손실(N3) 비교, 한/글 왕복 COM 스크립트, rhwp 나란히 비교 벤치마크(A 열기·B 편집 저장·
  C 큰 문서), 앱 크기 분해, 기준선 문서와 G0 판단 초안.
- 소유자: 실제 문서 더 모으기(목표 30종 이상, `.hwpx` 원본 10종 이상, 종류별 4종 이상), 코드 서명 인증서 종류 결정·구매, 묶음 D 사람 점검.
- 로컬 실행: 이 PC는 Smart App Control이 켜져 있어 빌드한 `release/win-unpacked/Han-Flow.exe`는 막히지만, 설치 마법사로 설치한 앱은
  실행된다(2026-12-01 확인). 사람 점검은 `npm run package:win:installer`로 만든 설치본으로 한다.

첫 측정 결과: [rhwp 대비 기준선](rhwp_baseline_2026-12.md)(실제 문서 12종 N1, rhwp 나란히 비교 묶음 B, 앱 크기, G0 판단 초안).
남은 0단계 AI 일: 한/글 PDF raster 비교(N4), 표 셀·찾아 바꾸기 시나리오, 대상 문단 선택 넓히기, 묶음 A(열기)·C(큰 문서).

- 2026-12-02 확인: 한/글 설치 PC에서 HWP PDF 한글 보존율이 48%로 나온 것은 PDF 문제가 아니었다. PATH에서 Git for Windows의 Xpdf
  `pdftotext`(기본 출력 Latin1)가 먼저 잡혀 한글을 버렸다. 검증 스크립트의 `pdftotext`에 `-enc UTF-8`을 붙여 고쳤다.

아래 1–3절은 2026-10-20에 쓴 것으로, 여전히 남은 일이다.

## 1. 데스크톱(Windows)에서 먼저 할 일 — V3 완료 조건

클라우드·Linux 환경에서는 확인할 수 없는 항목이다. 결과는 아래 matrix 문서에 기록한다.

1. **한/글 재열기**: Han-Flow로 편집·저장한 HWPX를 한/글에서 다시 열어 손상·경고가 없는지 확인한다.
   기록: [V3 Windows 한/글 재열기 matrix](v3_windows_round_trip_matrix.md)
   - 최근 추가된 경로도 포함: 표 앞·뒤 입력, 각주·미주 본문, 머리말·꼬리말, 표 구조 편집(행·열 추가·삭제, 병합·분할),
     글상자·메모 글자, 각주·머리말·글상자 글자·문단 모양과 Enter, 각주 넣기·지우기(뒤 번호가 한/글에서도 맞는지),
     미주 넣기·지우기, 표 셀·글상자 안 각주, 쪽마다 새로 매기는(`ON_PAGE`) 구역 각주(Han-Flow가 임시 번호를 쓰므로 한/글이 쪽마다
     다시 매기는지), 번호가 든 각주 첫 문단 Enter, 메모 글자·문단 모양
2. **실제 한글 IME**: 일반 문단, 표 셀, 빈 표 셀, 각주, 머리말에서 조합 입력·Backspace·실행 취소.
   깨끗한 문서에 한 음절을 치자마자 창 닫기(`Alt+F4`)·앱 종료 → 저장 확인이 뜨고 저장본에 그 글자가 있는지.
3. **Windows 화면 배율** 125%·150%: 리본·상태 막대 잘림, caret 위치, 원본 위치 개체와 다단 위치.
4. **강제 종료 복구 실기**: 편집 → 작업 관리자로 종료 → 재실행 → [복구]/[버리기]/[나중에], 원본을 바꾼 뒤 거부.
5. **`npm test` 재실행**: Windows 일반 권한에서 링크·대소문자 관련 test가 통과하는지 확인한다.
6. **실제 문서 corpus**: 실제 한/글 문서를 30종 목표로 모아 비공개 corpus로 등록한다(`npm run corpus:intake`).

설치본은 최신 main의 Windows CI 실행 Artifacts(`han-flow-windows-installer`)에서 받는다.

### Codex QA 프롬프트 (그대로 붙여 넣기)

```text
너는 데스크톱 문서 편집기와 Electron 앱에 밝은 Windows QA 엔지니어야. Han-Flow(HWP/HWPX 뷰어·제한 편집기)를
설치 앱으로 검증해 줘. 코드는 고치지 마. 모든 주장에 로그·캡처·파일 경로 근거를 붙이고, 확인 못 한 건 "미확인"으로 적어.
보고서에 문서 본문은 옮기지 마.

- 저장소: main 최신(git pull, npm ci). 설치 앱은 최신 Windows CI 설치본.
- 체크리스트: docs/next_steps.md 1절의 1~6번.
- 한/글 재열기는 docs/v3_windows_round_trip_matrix.md 형식으로 채워 줘.
- 입력 지연: npm run benchmark:edit-latency 와 HAN_FLOW_EDIT_LATENCY_MODE=bold 수치를 남겨 줘.

출력: 항목별 통과/실패/미확인 표, 문제 목록(심각도·재현 절차·근거), "다음에 가장 먼저 할 일 3개".
```

## 2. 배포 (V4) — 결정 필요

### Windows 서명 설치본 — 인증서만 넣으면 되는 상태 (2026-10-20)

끝난 것([V4 배포 전략의 Windows 절](v4_release_strategy.md#windows-서명-배포-sprint-5)):

- `npm run package:win:release`: 비서명 설정을 이어받은 release 설정(`scripts/build/electron-builder.win-release.cjs`)으로
  `forceCodeSigning`·SHA-256·RFC 3161 timestamp 서명 NSIS를 `release/windows-release/`에 만든다. 서명 재료가 없으면 빌드 전에 실패.
- `npm run release:audit:win`: 서명(`valid`/`unsigned`/`invalid`)·timestamp·버전 리소스·appId·NSIS 설치 방식·`.hwp`/`.hwpx` 연결·SHA-256.
- `.github/workflows/release-windows.yml`: 수동 실행·`v*` tag. secret 없으면 첫 단계 실패, test 뒤 서명 빌드·strict 감사·`SHA256SUMS.txt`·artifact.
- 비서명 `package:win`·`package:win:installer`·`windows-ci.yml`은 그대로.

소유자가 할 일:

1. **인증서 종류 결정** — 비용은 2026-10 대략치, 구매 전 공식 페이지에서 재확인.
   - Azure Trusted Signing(현 Artifact Signing) Basic: 월 약 US$10. CI 친화적이고 HSM 관리가 없지만 공개 신뢰 자격(국가·조직/개인)이 제한되니
     한국 개인 자격부터 확인. 자격이 되면 1순위.
   - OV 코드 서명 + cloud HSM 서명(SSL.com eSigner·DigiCert KeyLocker·Certum SimplySign 등): 연 약 US$200–500 + 서명 사용료.
     2023-06 이후 새 인증서는 PFX로 내보낼 수 없어 업체 도구를 부르는 custom `sign` hook을 추가해야 한다(업체 정해지면 작업).
   - EV·USB 토큰: 더 비싸고 GitHub hosted runner에서 못 쓰며 2024년부터 SmartScreen 즉시 평판 이점도 없어 권하지 않음.
   - 이미 가진 내보낼 수 있는 PFX(2023-06 이전 발급)가 있으면 지금 `pfx` 모드로 바로 사용.
2. **secret 등록** — GitHub 저장소 Settings → Environments → `windows-release`(승인자 지정 권장).
   - `pfx`: secret `WIN_CSC_LINK`(PFX base64), `WIN_CSC_KEY_PASSWORD`; variable `HAN_FLOW_WIN_PUBLISHER_NAME`(선택).
   - `azure`: secret `AZURE_TENANT_ID`·`AZURE_CLIENT_ID`·`AZURE_CLIENT_SECRET`; variable `HAN_FLOW_WIN_SIGNING_MODE=azure`·
     `HAN_FLOW_AZURE_SIGNING_ENDPOINT`·`HAN_FLOW_AZURE_SIGNING_ACCOUNT`·`HAN_FLOW_AZURE_CERTIFICATE_PROFILE`·`HAN_FLOW_WIN_PUBLISHER_NAME`.
   - 저장소·`.env`·issue·로그에 값을 남기지 않는다.
3. **첫 서명 release** — Actions에서 `Release Windows`를 수동 실행 → artifact의 설치본을 깨끗한 Windows 11에서 디지털 서명 탭·
   SmartScreen·설치·`.hwp`/`.hwpx` 연결·제거 확인([릴리스 체크리스트](release_checklist.md#v4-windows-공개-배포-관문)).
   통과하면 `package.json` version에 맞춘 `v<version>` tag를 push하고 GitHub Release는 수동으로 작성.

### 그 밖

- macOS: Mac 하드웨어와 Apple Developer ID 필요(arm64 서명·공증) — [V4 배포 전략](v4_release_strategy.md)
- 자동 업데이트는 서명된 수동 배포가 안정된 뒤

## 3. 화면 정확도·편집 범위 (여기서도 가능, 실제 문서에서 보이는 순서로)

1. ~~표를 셀 선언 높이로 그리기~~ — 완료(2026-10-20): 선언 높이를 최소 높이로 그림. doc2 1쪽 빨간 타원이 표 안 작성자 줄을 감쌈
2. ~~글 옆 배치(SQUARE·TIGHT)의 쪽 기준 띠 부분 채움과 흐름 쪽~~ — 완료(2026-10-20): `textFlow`대로 흐를 쪽, 한 단 구역의 쪽 기준 글 옆
   배치는 개체 쪽만 비우고 글이 닿을 때만 띠를 씀. 남은 것: `TIGHT` 윤곽선 감싸기·`THROUGH`, 다단 구역의 글 옆 배치(띠 폭 전체),
   문단 기준 개체 아래 다음 문단의 개체 옆 흐름. 양쪽 흐름(`BOTH_SIDES`)은 검토 뒤 보류(2026-10-20): CSS 줄 상자는 float 사이 빈 곳 하나에만
   놓이고 Chromium에 CSS Exclusions가 없어, 줄을 JS로 직접 나눠 그려야 함(편집 입력 칸·PDF 글자 순서·측정 DOM을 함께 바꿔야 함)
3. ~~표 셀·글상자·머리말 안 개체의 원본 위치 배치~~ — 완료(2026-10-20). 남은 것: 머리말 개체의 본문 자리 비우기, 각주 안 개체
4. ~~쪽 번호·머리말·꼬리말을 본문 밖 여백 띠에, 개체 회전·대칭·쌓임 순서~~ — 완료(2026-10-20): 쪽 본문을 한/글 본문 영역(위쪽 + 머리말
   여백 ~ 아래쪽 + 꼬리말 여백)으로 바꾸고 쪽 번호는 꼬리말 띠 아래 끝(doc5-d04 1쪽 쪽 번호가 로고와 겹치던 문제), 줄 높이 바탕 글자·셀
   반 줄 간격·표 문단 줄 간격으로 쪽 수 유지. 구역마다 다른 쪽 크기·방향·여백도 완료(2026-10-20, 아래 "최근 완료"). ~~겹침 허용 안 함
   자리 밀기, 그림 `rotateimage="0"`, 호·곡선·연결선·묶음 도형, 그림 자르기, 고정·여백·최소 줄 간격 종류~~ — 완료(2026-10-20 3차, 아래
   "최근 완료"). 남은 것: 문단 기준 개체의 겹침 밀기, 한/글이 옆으로 비키는 겹침 해소, 이중선·물결선·원뿔/사각형 그러데이션·그림 채우기·
   그림 효과(그림자·반사 등), 타원 호(`hasArcPr`) 그리기, 실제 한/글 묶음 도형·곡선·호 문서로 `hp:renderingInfo`·곡선 조각 해석 확인
   (공개 corpus·사용자 문서에 표본이 없어 합성 문서로만 확인함)
5. ~~본문을 줄 단위로 쪽 나누기~~ — 완료(2026-10-20): 글자 run만 든 문단, 외톨이줄 보호·문단 보호·다음 문단과 함께·문단 앞 쪽 나눔,
   편집 중 앞 조각 입력. 남은 것: 그림·표·각주 번호·필드가 든 문단의 줄 단위 나눔(각주 번호 줄만 넘기기 포함), 쪽 기준 개체 띠 옆 줄 나눔,
   너비가 다른 단의 줄 나눔, 다단 구역 `keepWithNext`, 편집 중 나뉜 문단 뒤쪽 줄 caret(지금은 앞 조각 안에서 밀려 보임)
6. ~~다단 높이 맞춤을 줄 단위로~~ — 완료(2026-10-20, 단 너비가 같은 다단). 남은 것: 너비가 다른 다단, 평행 다단 정확도
7. ~~편집 범위: 글상자·메모 안 글, 각주 만들기·지우기, 각주·머리말의 글자·문단 모양과 Enter~~ — 완료(2026-10-20, 아래 "최근 완료").
   ~~표 셀·글상자 안 각주 넣기, 미주 만들기·지우기, `ON_PAGE` 구역 각주 넣기·지우기, 번호가 든 각주 첫 문단 Enter, 메모 글자·문단 모양~~ —
   완료(2026-10-20 2차). 머리말·꼬리말 안 각주·미주는 한/글도 넣지 못하므로 `NOTE_IN_HEADER_FOOTER`로 계속 막는다. 남은 범위: 개체가 든
   글상자·메모 글, 각주 번호가 든 본문 run의 글자 모양(`hp:ctrl`이 든 복합 run), `ON_PAGE` 새 각주의 저장 번호를 쪽 배치 기준으로 쓰기
   (지금은 앞 각주 + 1 임시 값, 화면·한/글은 다시 매김)

## 최근 완료 (2026-10-20)

- (3차) 도형 SVG: 호(보통·부채꼴·활꼴)·곡선(3차 Bézier)·연결선(꺾은선·곡선, 종류별 화살표)·묶음 도형(안쪽 위치·크기·회전·대칭, 중첩)과
  선 모양(점선·끝 모양·시작/끝 화살표·투명도)·채우기(단색·무늬·선형/원형 그러데이션·투명도), 줄 안 도형도 SVG. 그림 자르기(`hp:imgClip`·
  `hp:imgRect`)·밝기/대비/회색조·테두리·그림 회전 안 함. 겹침 허용 안 함 용지·쪽 기준 개체 아래로 밀기(쪽 나눔과 화면 같은 규칙). 줄 간격
  종류(고정 값·여백만 지정·최소)를 CSS 줄 높이로(측정·쪽 나눔이 같은 높이). 합성 fixture `createShapeHwpx`와 verify:matrix의 SVG path 상자·
  자른 그림·밀린 개체·줄 높이·PDF 색 확인

- 구역마다 다른 쪽 크기·방향·여백: 구역 `hp:pagePr`(없으면 앞 구역 것)마다 쪽 상자·본문·머리말·꼬리말 띠·쪽 번호·각주 영역·원본 위치
  개체·단·자리 표시 높이 한도와 PDF 쪽마다 용지 크기. 가로 방향(`landscape="NARROWLY"`, 세로 용지 크기를 돌림), 제본 여백(왼쪽·위쪽,
  맞쪽은 짝수 쪽 왼쪽·오른쪽 여백 바꿈). 증분 projection은 바뀐 구역과 그 설정을 잇는 구역만 다시 해석(문서 첫 쪽 설정만 전체), 가상화는
  쪽마다 높이. 남은 것: 맞쪽 `TOP_BOTTOM` 제본의 짝수 쪽 위·아래 바꾸기(지금은 늘 위쪽), 쪽 테두리·배경(`hp:pageBorderFill`),
  Windows 한/글에서 가로·맞쪽 문서 나란히 비교

- HWPX 수식 조판: 한컴 수식 script를 MathML로 그림(분수·근호·첨자·left/right·행렬·cases·pile·eqalign·sum/int/prod/lim의 from/to·
  그리스 문자·기호·rm/it/bold·색). 해석하지 못한 수식만 script 상자·안내 배너. 남은 것: `ladder`·`longdiv`·`benzene`·`not`, 한/글 수식
  글꼴·간격과의 차이(Windows 한/글 PDF와 나란히 비교 필요), 수식 안 글자 검색 강조

- 글자만 든 글상자 글·메모 본문 글자 편집(개체가 든 글상자·메모는 읽기 전용), 각주·미주·머리말·꼬리말·글상자 문단의 글자·문단 모양과
  Enter·경계 병합(번호가 든 각주 첫 문단은 막음), [각주 넣기]·[각주 지우기]와 번호 다시 매기기, 복구 기록 version 4
- 입력 직후 실행 취소·모양·저장·Enter가 남은 조합 글자를 먼저 반영(`runAfterInput`), 창 닫기·앱 종료 때 renderer에 남은 입력을
  반영한 뒤 저장 확인(`window_close.ts`). 실제 Windows IME로 "입력 직후 Ctrl+Z·닫기"를 확인할 것
- 표 셀 선언 높이, 글 옆 배치 흐름 쪽, 칸 안 개체 원본 위치, 쪽 번호·머리말 여백 띠, 회전·쌓임 순서, 줄 단위 쪽 나눔(위 §3)
- Windows 서명 배포 경로(인증서만 넣으면 됨, 위 §2), 개발 인계 문서([handoff.md](handoff.md))와 `CLAUDE.md`·`AGENTS.md`
- Windows 한/글 재열기 matrix에 새 경로 추가 필요: 글상자·메모 글자, 각주 글자 모양(번호 run 분리), 머리말·글상자 Enter, 각주 넣기·지우기

- (2차) 미주 넣기·지우기(리본 `각주·미주` group), 표 셀·글상자 문단 caret의 각주·미주 넣기, `ON_PAGE` 구역 각주 넣기·지우기(다른 각주 번호는
  그대로), 번호가 든 각주·미주 첫 문단 Enter와 그 문단으로의 병합, 메모 본문 글자·문단 모양, 복구 기록 version 5, 편집 coverage 새 지표
  `noteInsertEditable`(외부 325/399, 불일치 0). 재열기 matrix에도 이 경로를 더해야 한다

## 최근 완료 (2026-10-11 ~ 10-18)

- 편집 worker 격리, 증분 projection, 비정상 종료 복구와 그 보강(경쟁 조건·replay 검증·한도 알림·header만 읽는 검색·보관 기한)
- IPC 보낸 쪽 검사, 큰 표 실행 취소 기록 축소(459KB→수 KB)
- 표 앞·뒤 입력, 각주·미주·머리말·꼬리말 편집과 반복 머리말 방향 키 수정
- 각주를 쪽 아래에 배치, 원본 위치 개체, 다단 조판(RIGHT·MIRROR·서로 다른 너비·구분선)
- 모양 편집의 section 단위 재측정(측정 p50 약 380→39ms), 기호 글꼴 사설 영역 표시, PDF 사설 영역 손실 검사
