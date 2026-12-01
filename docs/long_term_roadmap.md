# Han-Flow 장기 완성도 로드맵

상태: **V3 자동 관문 완료·외부 승인 대기 — Sprint 4·5 진행, Sprint 6 macOS 하드웨어 대기**

기준일: 2026-09-28

## 1. 제품 계약

### 용어와 현재 상태

`V1–V4`는 사용자에게 약속하는 제품 milestone이고 `Sprint N`은 그 milestone을 채우는 실행 단위다.
V3-0~V3-6, V4-0 같은 번호는 Sprint 체계 도입(2026-08-20) 이전의 V3·V4 내부 slice 이름이다. 다른
문서와 README는 아래 이름과 상태만 사용한다.

| 이름 | 종류 | 대응 | 상태 |
| --- | --- | --- | --- |
| V1 — HWPX 뷰어 | 제품 milestone | Sprint 이전 | 완료 |
| V2 — HWP 5.0 읽기 | 제품 milestone | Sprint 이전 | 완료 |
| V3 — 제한적 HWPX 편집 | 제품 milestone | V3-0~6, Sprint 0~3 | 자동 관문 완료·외부 승인 대기(Windows 한/글 왕복·macOS 물리 IME) |
| V4 — 사용자 배포 | 제품 milestone | V4-0, Sprint 5~7 | 준비 중 |
| Sprint 0 — 기준선과 P0 방어 | 실행 단위 | V3 | 완료 |
| Sprint 1 — V3 외부 승인 | 실행 단위 | V3 | 외부 승인 대기 |
| Sprint 2 — 편집 기반 확장 | 실행 단위 | V3 | 완료 |
| Sprint 3 — 실용적인 HWPX 편집 | 실행 단위 | V3 | 표·문단·글꼴 범위 완료, 찾기·바꾸기 미착수 |
| Sprint 4 — 호환성 corpus | 실행 단위 | V3·V4 공통 | 진행 중(intake 계약 완료, 실제 파일 0종) |
| Sprint 5 — Windows 배포 후보 | 실행 단위 | V4 | 진행 중(비서명 NSIS artifact) |
| Sprint 6 — macOS 공개 배포 | 실행 단위 | V4 | macOS 하드웨어 대기 |
| Sprint 7 — 외부 beta | 실행 단위 | V4 | 미착수 |
| Sprint 8 — HWP 편집 재결정 | 실행 단위 | V4 이후 | 미착수 |

날짜별 완료 기록은 [개발·검증 이력](verification_history.md)에 둔다.

### 첫 안정판 범위

Han-Flow의 첫 안정판은 Windows와 Apple Silicon Mac에서 HWP/HWPX를 안전하게 열고,
검색·인쇄·PDF 변환을 제공하며, HWPX의 일반적인 텍스트와 서식을 원본 package 구조를
보존하면서 제한적으로 수정하는 경량 데스크톱 앱이다.

첫 안정판은 다음을 약속하지 않는다.

- `.hwp` 저장·편집
- 한/글과 픽셀 단위로 동일한 조판
- 매크로, OLE, DRM과 암호화 문서 실행·해제
- Word 수준의 자유로운 표·도형·양식 편집
- Intel Mac, iPhone과 iPad 지원

기능 이름보다 보존·호환성 범위를 먼저 공개한다. 현재 제품은 범용 오피스가 아니라
**HWP/HWPX 뷰어와 안전한 제한적 HWPX 편집 도구**로 설명한다.

## 2. 완료 판정 방식

단일 백분율은 범위가 달라질 때 실제 위험을 숨기므로 사용하지 않는다. 기능은 다음 상태를
순서대로 통과한다.

```text
조사 → 설계 → 코어 구현 → 단위 테스트 → production UI
     → 공개 fixture → 실제 문서 → 한/글 왕복 → OS별 검증 → 완료
```

`구현됨`과 `사용자 배포 가능`을 구분한다. private fixture나 과거 Mac에서 얻은 수치는
중요한 근거지만, 현재 commit에서 공개적으로 재현할 수 없으면 별도 검증으로 표시한다.

### 우선순위

- **P0**: 원본 손상, 데이터 유실, crash, resource exhaustion, 외부 콘텐츠 실행, IME 중복,
  한/글 복구 경고
- **P1**: selection·undo 오류, PDF 누락, 심각한 겹침·잘림, 설치·서명·공증, 기본 접근성
- **P2**: 픽셀 차이, 일부 글꼴 대체, 고급 표·도형 편집, 애니메이션과 시각 polish

## 3. 개발 환경 전략

Windows를 일상적인 주 개발 환경으로 사용한다. parser, source package, 편집 transaction,
React UI, public fixture와 Windows 한/글 왕복은 Windows에서 완결한다.

자동 관문은 Windows·Linux CI가 맡고 macOS 전용 관문은 실제 Apple Silicon Mac에서만 수행한다.

- Windows CI(`windows-latest`): `npm ci`, Jest, typecheck, parser probe, `verify:corpus`, build,
  `package:win`, 패키지 앱 HWPX·HWP matrix와 PDF E2E, 비서명 NSIS·unpacked artifact
- Linux CI(`ubuntu-latest`): 같은 자동 관문과 `package:linux`, xvfb 패키지 앱 E2E, unpacked artifact
- macOS CI: 없음. Windows·Linux CI 결과는 macOS 관문을 대체하지 않는다.
- 실제 Mac: macOS 13+ 실행, 물리 IME, Finder 연결, 글꼴·PDF, Developer ID, 공증, Gatekeeper와 DMG 설치.
  기존 개발 Mac이 고장 나 현재 하드웨어 대기 상태다.

Node.js 22와 npm 10을 저장소 개발 기준선으로 사용한다. clean clone의 `npm ci`가 실패하면
다른 검증보다 먼저 고친다.

## 4. 단계별 로드맵

### Sprint 0 — 재현 가능한 기준선과 P0 방어

예상: 2–4주

- [x] Node.js/npm version contract 추가
- [x] Windows CI 초안 추가
- [x] HWPX 보기·편집 공통 ZIP metadata preflight 적용
- [x] Electron sandbox와 명시적 context isolation 적용
- [x] 외부 navigation을 HTTPS로 제한
- [x] 미사용 updater 제거와 ZIP/XML production dependency audit 0건
- [x] clean Windows에서 `npm ci`, test, probe와 build 통과
- [x] main·preload·renderer를 모두 포함하는 독립 typecheck 설정과 CI 관문 추가
- [x] XML depth·node·text 상한 감사 및 adversarial fixture 추가
- [x] 이미지 decoded dimension·resource budget 추가
- [x] production/legacy 코드 inventory와 제거 결정
- [x] README·검증 이력의 자동 수치 재측정

완료 조건은 GitHub Actions Windows가 같은 commit의 install, test, probe와 build를
연속 통과하고 악성 package가 crash나 무제한 할당 없이 구조화된 오류로 끝나는 것이다.

### Sprint 1 — V3 제한 편집 외부 승인

예상: 4–6주

- [ ] Windows 한/글 WIN-01~08 실행
- [ ] 한/글에서 다시 저장한 파일을 Han-Flow로 역재개봉
- [ ] 실제 macOS 물리 두벌식 matrix 완료
- [x] 일반 문단·표 cell·style·dirty 보호를 Windows package 앱에서 재확인
- [x] 행·열·병합·분할을 Windows package 리본과 저장·재개봉으로 자동 검증
- [ ] 실패 문서를 개인정보 없는 최소 fixture로 축소

원본 hash 불변, Han-Flow와 한/글 재개봉, 복구 경고 0과 필수 IME matrix를 모두 만족한
뒤에만 V3를 완료로 표시한다.

### Sprint 2 — 편집 기반 확장

예상: 6–10주

- [x] anchor/focus가 독립 text run을 가리키는 selection domain model과 정규화·검증
- [x] 모델 기반 multi-run range와 여러 run 치환·undo/redo 복원
- [x] `hp:t` inline line break·tab anchor와 Shift+Enter·여러 줄 plain-text paste
- [x] 공통 paragraph editing host 기반 native pointer selection과 scope 격리
- [x] 최상위 일반 텍스트 문단 Enter split
- [x] split 시 `hp:linesegarray` 무효화와 exact inverse
- [x] 최상위 일반 텍스트 문단 경계 Backspace/Delete merge
- [x] 최상위 여러 문단 범위의 구조적 치환·exact inverse 코어
- [x] 안정적인 편집 오류 code·IPC envelope와 다중 run 글자 style capability 1차
- [x] 최상위 문단·단순 표 셀별 구조 capability와 stale anchor projection 복구 UX
- [x] 구조별 loss policy를 사용자 확인과 저장 결과에 연결
- [x] transaction atomic rollback과 현재·저장 revision 추적
- [x] renderer의 문서·viewer·editor·IME 임시 상태 분리
- [x] 거대한 화면 컴포넌트를 shell, ribbon, page와 input surface로 분할

완료 조건은 여러 run 치환, 문단 분할·병합, 여러 줄 붙여넣기와 undo/redo selection 복원이
공개 fixture와 실제 DOM에서 동일하게 동작하는 것이다.

### Sprint 3 — 실용적인 HWPX 편집 확대

예상: 8–14주

1. 여러 문단 선택, 찾기·바꾸기와 text editing
2. [x] 기존 HANGUL font-face 재사용을 우선하는 글꼴 family 편집 기반
3. [x] 정렬·간격·들여쓰기 편집과 기존 탭·목록 구조 유지 기반
4. 여러 문단 표 cell, 행·열, 테두리·배경
   - [x] 병합되지 않은 일반 body cell의 여러 문단 text 편집
   - [x] cell 내부 문단 횡단 선택·분할·병합
   - [x] 일반 body cell의 격리된 테두리·배경 편집 기반
   - [x] 단순 직사각형 표의 행 추가·삭제와 selection 재배치
   - [x] 단순 직사각형 표의 열 추가·삭제
     - [x] 오른쪽 빈 열 추가와 반복 머리글 대응 cell 복제
     - [x] 현재 열 삭제 시 모든 direct row와 반복 머리글의 대응 cell 제거
     - [x] 삭제 후 `colCnt`·`colAddr`·표 전체 너비와 source anchor ordinal 재계산
     - [x] 중간/마지막 열 삭제 selection 재배치와 exact undo/redo·Save As 검증
     - [x] 마지막 하나뿐인 열과 삭제의 병합·중첩·불균일 geometry를 fail-closed
5. 병합·분할·반복 머리글은 마지막에 별도 관문으로 진행
   - [x] selection·text·geometry 보존 정책과 fail-closed 범위 설계
   - [x] 현재 body cell과 오른쪽 cell의 제한된 1×2 병합
   - [x] 병합 cell용 별도 cell selection과 stale projection 정리
   - [x] 다른 행의 열 너비 근거를 사용하는 제한된 수평 분할

각 기능은 `Han-Flow 편집 → Han-Flow 재개봉 → 한/글 재개봉 → 한/글 저장 → Han-Flow
역재개봉`을 통과해야 완료다.

Sprint 3 후반·4와 병행할 편집 코어 tree 모델 전환은 [편집 코어 tree 모델 전환 계획](editing_core_refactor_plan.md)을 따른다.

### Sprint 4 — 호환성 corpus와 렌더링 품질

예상: 6–10주, 다른 단계와 병행

개인정보 없는 30–50개 corpus를 일반 공문, 학교 문서, 표·이미지 중심, 혼합 용지, 다단,
머리말·꼬리말, 각주·수식·목록, 병합 표와 100페이지 이상 문서로 구성한다.

- [x] 공개 HWPX 9종의 manifest, 허용 generator schema와 결정적 JSON report 기반
- [x] section·paragraph·table·cell·resource·문자 수와 core pagination 추정치 CI 관문
- [x] 고정 HWP matrix를 동일한 상위 corpus catalog ID에 연결
- [x] 글머리표·번호 목록 marker 전용 variant와 exact count 관문
- [x] 다단 읽기 전용 모델·fallback diagnostic 전용 variant
- [x] 동일 너비 `NEWSPAPER/LEFT`의 단별 흐름·column break·production DOM 관문
- [x] 배분·평행 다단, `RIGHT`·`MIRROR`, 서로 다른 단 너비·구분선, 구역 중간 다단 변경 합성 variant와 단 위치 E2E 관문
- [ ] 수식과 머리말·꼬리말 전용 variant 확장
- [x] production DOM matrix를 manifest ID와 연결해 core 추정·실측 차이를 함께 보고
- [ ] 개인정보 없는 공개 corpus 30–50개 확보
- [x] 외부 fixture intake 계약(`source: file`, sha256·출처·라이선스·개인정보 없음 확인)
- [ ] 실제 한/글 HWPX 20종 외부 fixture 반입 (현재 0종)

측정 지표:

- 열기 성공률과 crash·timeout
- first paint p50/p95, 전체 decode와 peak working set
- 페이지·section·표·cell·이미지 수
- 화면/PDF 비공백 문자 보존율과 overflow
- HWPX identity·single-edit·한/글 왕복 결과

초기 목표는 지원 corpus 열기 95% 이상, crash 0, 본문 문자 99% 이상 보존, 일반 문서 first
paint p95 1초 이내와 저장본 복구 경고 0이다. 글꼴 차이로 인한 페이지 수 차이는 내용
누락·겹침·잘림과 분리한다.

### Sprint 5 — Windows 배포 후보

예상: 4–6주

- [x] Windows Ctrl 단축키, 기본 메뉴 제거, 맑은 고딕·바탕 대체 체인(자동 테스트 기준)
- [x] x64 비서명 NSIS 설치본과 파일 연결 설정, CI artifact
- [ ] Windows 11 실기의 설치·파일 연결·단축키·글꼴 확인
- [ ] 한/글 병행 설치, IME와 DPI 100/125/150/200%
- [ ] 다중 모니터, 시스템 글꼴 mapping과 PDF
- [ ] code signing과 SmartScreen 전략
- [ ] 설치·업데이트·제거와 rollback

### Sprint 6 — macOS 공개 배포

예상: 4–8주, Apple Silicon Mac 필수 — 현재 하드웨어 대기

- Electron 44 기준 macOS 13 Ventura 이상 실행 확인(`minimumSystemVersion` 13.0)
- Developer ID Application과 release 전용 설정
- hardened runtime, 최소 entitlement와 secure timestamp
- arm64 DMG·ZIP, notarization, stapling과 Gatekeeper
- quarantine 상태의 깨끗한 계정에서 설치·첫 실행
- Finder 파일 연결, 물리 IME, 글꼴과 PDF 최종 검사
- artifact SHA-256, license와 known limitations 공개

### Sprint 7 — 외부 beta와 안정화

예상: 6–8주

alpha → beta → RC → stable 순으로 기능을 동결한다. 문서 원문은 자동 수집하지 않는다.
사용자가 동의한 앱·OS version, format, 크기 구간, 페이지 수, 오류 코드, 처리 시간과 crash
stack만 진단 정보 후보로 삼는다.

안정판은 4주 이상 치명적 데이터 손실 0, crash-free session 99.5% 이상, 저장 실패 시 원본
손상 0, 한/글 복구 경고 0과 blocker 없는 RC 2회를 목표로 한다.

### Sprint 8 — HWP 편집 재결정

1.0 안정화 전에는 `.hwp` writer를 만들지 않는다. 이후에도 HWP는 읽기 전용으로 유지하고
편집 시 HWPX 변환본으로 저장하는 방안을 우선 검토한다. 자체 binary writer는 CFB record,
DocInfo reference, BinData와 version별 왕복 corpus를 소유할 별도 프로젝트 규모로 판단한다.

2026-12-01 spike: `@rhwp/core` 0.9.1 `exportHwpx()`가 개인 `.hwp` 7종을 글자 손실 없이 변환하고 한/글 2022가 같은 쪽 수로
연다. 자체 변환기보다 이 경로를 먼저 쓴다([HWP → HWPX 변환 spike](hwp_to_hwpx_spike.md)).

## 5. release line

현재 `1.0.0-rc.1`은 공개 안정판이 아니라 개인 검증용 역사적 version이다. 공개 version 정책은
V3 외부 승인 뒤 결정하되, 기능 상태를 숨기지 않도록 release note에 `viewer stable`,
`HWPX editing beta`, `HWP read-only`를 각각 표시한다.

## 6. 변경 관리

각 milestone은 같은 변경에서 코드, 테스트, capability matrix와 문서를 갱신한다. 완료 기록에는
날짜, commit, 공개 fixture, 실행 명령, 결과와 남은 수동 관문을
[개발·검증 이력](verification_history.md)에 남긴다. 성능 수치는 OS, architecture, cold/warm과
표본 수 없이 단독으로 인용하지 않는다.

매 milestone 공통 완료 규칙:

1. 실제 fixture와 공개 synthetic fixture를 각각 통과한다.
2. 개인정보나 본문을 로그·캡처·commit에 남기지 않는다.
3. 기존 test, build와 공개 production matrix가 회귀하지 않는다.
4. 구현과 같은 commit에서 관련 설계·결정 문서를 갱신한다.
5. 완료 조건을 만족한 논리 단위로 한국어 commit을 만든다.
