# HWP → HWPX 변환 spike (2026-12-01)

`.hwp`를 편집하려면 HWP 5.0 writer를 새로 만들지 말고 "HWPX로 변환해 편집"하는 쪽이 낫다. 이 방향은
[장기 로드맵 Sprint 8](long_term_roadmap.md#sprint-8--hwp-편집-재결정)에서 이미 정했다. 이 spike는 변환기를 직접 만들기 전에,
이미 의존하는 `@rhwp/core`의 `exportHwpx()`로 충분한지 잰 것이다.

다시 재려면 다음을 실행한다.

```
node scripts/corpus/hwp_to_hwpx_spike.mjs --out <dir> [--core <@rhwp/core 폴더>] <a.hwp> ...
```

보고서에는 익명 id와 수치·사유 code만 남는다.

## 측정 방법

- **대상**: 개인 `.hwp` 문서 7종(내용이 같은 중복 1종 제외, 본문·파일 이름은 기록하지 않음)과 공개 합성 문서 `synthetic-layout.hwp`.
- **rhwp 판**: 저장소가 고정한 `0.7.19`와 최신 `0.9.1`(2026-11-18 공개). 0.9.1은 임시 폴더에만 설치했고 `package.json`은 바꾸지 않았다.
- **재는 것**
  1. `new HwpDocument(hwp)` 뒤 `exportHwpx()`를 부른다.
  2. 변환본을 다시 rhwp로 연다. 쪽 수와, 쪽마다 SVG로 그린 공백 아닌 글자의 분포(누락·추가 글자 수)를 원본과 비교한다.
  3. 변환본을 Han-Flow 편집 경로로 연다(`decodeHwpxMetrics`). 그다음 `corpus:editing-coverage`와 같은 측정(`measureEditingCoverage`)을 한다.
  4. Windows 한/글 2022 COM(`HWPFrame.HwpObject`)으로 변환본을 열기만 하고(저장 안 함) 쪽 수를 읽는다.
- Node에는 canvas가 없어 rhwp 글자 너비를 근사했다. 원본과 변환본에 같은 근사를 쓰므로 쪽 수 비교는 공정하다. 다만 쪽 수 자체는
  한/글 4번 결과와 따로 봐야 한다.

## 결과 — 변환 자체

| 항목 | 0.7.19 | 0.9.1 |
| --- | --- | --- |
| 변환 성공(개인 7종) | 7/7 | 7/7 |
| rhwp 재로드 쪽 수 같음 | 7/7 | 7/7 |
| 재로드 글자 누락(공백 제외 합계 약 1만 자 중) | 50자(1종) | **0** |
| 변환 시간(가장 느린 문서, 약 700KB) | 67–396ms | 100ms 안팎 |
| Han-Flow로 열림(진단 0) | 7/7 | 7/7 |
| 한/글 2022에서 열림·쪽 수 같음 | — | **7/7** (+ 같은 문서 중복 1종도 같음) |
| 공개 합성 문서 | 실패 | 실패 |

- 공개 합성 문서는 rhwp `createEmpty()`로 만든 문서다. 두 판 모두 `XML 쓰기 실패: 미등록 ID 참조(paraPrIDRef 0)`로 변환을 거부한다.
  rhwp가 자기가 만든 빈 문서의 ID 표를 HWPX로 쓰지 못하는 문제로 보인다. 실제 한/글 문서에서는 나오지 않았다.
- 0.7.19에서는 한 문서가 재로드 때 50자를 잃었고, 0.9.1에서는 0이다. **변환 경로로 쓴다면 0.9.1 이상이 전제다.**
- Han-Flow decoder가 센 글자 수는 rhwp 화면 글자보다 문서마다 0–80자 적다(예: 3,149 대 3,069). 쪽 번호처럼 화면에서만 만들어지는
  글자와 decoder가 읽지 않는 영역의 차이로 보이지만 아직 나눠 보지 않았다.

## 결과 — 변환본의 Han-Flow 편집 범위 (0.9.1, 개인 7종 합계)

| 지표 | 값 |
| --- | --- |
| text run 편집 | 653/966 (67.6%) |
| 글자 가중 편집 | 8,403/10,052 (83.6%) |
| 글자 모양 | 635/966 (65.7%) |
| 문단 모양 | 561/901 (62.3%) |
| 문단 구조(Enter·병합) | 207/901 (23.0%) |
| 표 셀 | 168/468 (35.9%) |
| 표 구조 | **0/29** |

거부 사유 상위 항목은 다음과 같다.

| 단계 | 사유 | 수 |
| --- | --- | ---: |
| paragraphStructure | `capability: TABLE_CELL_STRUCTURE` | 346 |
| text | `NOT_LISTED_NESTED_TABLE`(표 안의 표) | 301 |
| paraStyle | `BLOCKED_BY_TEXT: NOT_LISTED_NESTED_TABLE` | 294 |
| tableCell | `BLOCKED_BY_TEXT: NOT_LISTED_NESTED_TABLE` | 292 |
| paraStyle | `NO_TEXT_NODE` | 26 |
| tableStructure | `NO_SAFE_CELL_SELECTION` | 23 |
| noteInsert | `capability: NOTE_IN_HEADER_FOOTER` | 19 |
| charStyle | 복합 run | 17 |

문서별 차이가 크다. 4종은 text 편집 98–100%이고, 표 안의 표가 많은 3종은 22–67%다.

## 판단

1. **변환기를 직접 만들 필요는 지금 없다.** rhwp 0.9.1 `exportHwpx()`가 개인 문서 7/7을 글자 손실 없이 변환한다.
   한/글 2022도 7/7을 같은 쪽 수로 연다. 자체 `cfb` 변환기에 6–10주를 쓰기 전에 이 경로로 `.hwp` 편집을 여는 것이 맞다.
2. **변환 경로의 병목은 rhwp가 아니라 Han-Flow 편집 범위다.** 실제 문서에서 가장 크게 막는 것은 표 안의 표(text run의 31%)와
   표 셀 문단 구조다. 공개 소형 표본에서 1위였던 복합 run은 17건뿐이다. 편집 범위 확장의 우선순위는 실제 문서 측정으로 다시 정한다.
3. **변환본은 원본 bytes를 보존하지 않는다.** source tree 무손실 보장은 변환한 HWPX부터 적용된다. UI는 "HWPX로 변환해 편집"으로
   새 `.hwpx` 저장을 기본으로 하고 원본 `.hwp`는 덮어쓰지 않는다.

## 추가 측정 (같은 날, rhwp 0.9.1)

- **표 안의 표를 연 뒤**: 위 개인 7종의 text run 편집 67.6% → 98.8%, 표 셀 168 → 460/468([편집 coverage](editing_coverage.md)).
- **변환본 저장**: Han-Flow Save As가 변환본을 저장하지 못했다(크기 0인 deflate entry `Scripts/sourceScripts`를 adm-zip이 압축 data 0 byte로
  써서 다시 열기 검증 실패). 자체 ZIP 작성기로 고친 뒤 12종 모두 안쪽 표 셀 편집 → Save As → 한/글 2022 열기(쪽 수 같음)를 통과했다.
- **시험지 `.hwp` 5종**(사용자 제공, 8·20·4·4·20쪽, 470KB–10MB): 변환 5/5, 재로드 쪽 수 같음, 글자 누락 0. 변환본 Han-Flow 편집은
  text run 3,649/5,814(62.8%), 글자 가중 29,473/75,445(39.1%), 표 구조 41/201. 가장 큰 거부는 수식 등이 글자 사이에 든 혼합 inline
  (`DECODER_MIXED_INLINE_CONTENT` anchor 없음 835, `NOT_LISTED_PARAGRAPH_HAS_UNANCHORED_INLINE` 1,010, 셀 안 165 run)이다.

- **빈칸 수정 뒤 시험지 5종**: text run 5,680/5,814(97.7%), 글자 가중 74,730/75,445(99.1%). "혼합 inline"의 정체는 수식이 아니라 글자 칸 안의
  묶음 빈칸·고정폭 빈칸이었다([편집 coverage](editing_coverage.md)).

## 확인하지 못한 것 · 다음 단계

- 한/글에서 연 변환본을 화면으로 원본과 나란히 비교하지 않았다(쪽 수만 확인). `forceopen` 옵션으로 열어서 경고 창이 떴는지도 모른다.
  원본 `.hwp`를 한/글 COM으로 여는 비교는 창이 멈춰 중단했다.
- Han-Flow로 변환본을 **편집·저장한 뒤** 한/글에서 다시 여는 왕복은 재지 않았다.
- 표본은 개인 문서 7종뿐이다. `next_steps.md`의 실제 문서 30종 corpus가 모이면 다시 잰다.
- `@rhwp/core`는 같은 날 0.9.1로 올렸다(CHANGELOG "rhwp 0.9.1"). 공개 합성 문서 변환 실패(rhwp `createEmpty` 문서의 ID 표)는 남아 있다.

## 다시 잰 결과 (2026-12-02, rhwp 0.9.1, 1단계 W0)

1단계 변환 점검 기준을 정하려고 다시 쟀다. spike는 이제 `exportHwpxWithReport()`로 변환하고 `contentLoss()`·`version()`을 남긴다.
같은 인스턴스·새 인스턴스에서 한 번씩 더 변환해 bytes를 비교하고, `META-INF/rhwp-*` entry 이름과 쪽별 글자 census를 기록한다.
판정은 W1 `evaluateHwpConversion()`을 그대로 쓴다(기본값, 그리고 `pageCountChange: 'note'`).
변환본은 `--keep-hwpx`를 줄 때만 남긴다.

```
node scripts/corpus/hwp_to_hwpx_spike.mjs --out <dir> --manifest tests/fixtures/private/real/manifest.json --exclude-kind rhwp샘플
node scripts/corpus/hwp_to_hwpx_spike.mjs --out <dir> tests/fixtures/public/synthetic-layout.hwp
```

- **대상**: 실제 문서 corpus의 `.hwp` 12종(R001–R012, `rhwp샘플` 제외)과 공개 `synthetic-layout.hwp`(표에서 D01).
- **Chromium 확인**: Electron 44 창에서 `rhwp_probe.html`을 열고 canvas `measureText`로 실제 글꼴 너비를 썼다. 같은 spike 함수(`pageCensus`,
  `exportWithReport`)로 원본·변환본 쪽 수와 쪽별 글자 수를 쟀다. 일회성 실행이라 스크립트는 저장소에 넣지 않았다.

| id | 쪽 전→후 (Node) | 쪽 전→후 (Chromium) | rhwp 글자 | 누락·추가 | 손실 | 같은 bytes(같은·새 인스턴스) | rhwp sidecar | Han-Flow 진단 | Han-Flow−rhwp 글자 | Han-Flow 쪽 추정 | 변환 ms | 판정(기본) | 판정(쪽 변화 note) |
| --- | --- | --- | ---: | --- | ---: | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| D01 | 2→3 | 2→3 | 254 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | −28 | 2 | 28 | blocked `PAGE_COUNT_CHANGED` | ok |
| R001 | 8→8 | 8→8 | 27,611 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 2 (글상자 1, 도형 1) | −90 | 8 | 147 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R002 | 20→20 | 20→20 | 32,512 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 6 (글상자 3, 도형 3) | −501 | 24 | 447 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R003 | 4→4 | 4→4 | 8,883 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 1 (글상자 1) | −183 | 4 | 20 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R004 | 4→4 | 4→4 | 4,911 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 2 (수식 1, 글상자 1) | −1,133 | 4 | 26 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R005 | 20→20 | 20→20 | 5,237 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 4 (글상자 2, 도형 2) | −2,020 | 20 | 14 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R006 | 2→2 | 2→2 | 3,149 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | −80 | 2 | 4 | ok | ok |
| R007 | 1→1 | 1→1 | 541 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | 0 | 1 | 1 | ok | ok |
| R008 | 5→5 | 5→5 | 1,451 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 2 (글상자 1, 도형 1) | −17 | 5 | 2 | blocked `HANFLOW_DIAGNOSTICS` | blocked |
| R009 | 4→4 | 4→4 | 1,889 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | −16 | 1 | 10 | ok | ok |
| R010 | 2→2 | 2→2 | 1,715 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | −46 | 2 | 10 | ok | ok |
| R011 | 2→2 | 2→2 | 189 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | 0 | 3 | 2 | ok | ok |
| R012 | 3→3 | 3→3 | 1,213 | 0·0 | 0 | 예·예 | `rhwp-hwp5-origin` | 0 | −9 | 3 | 5 | ok | ok |

- 진단 code: 글상자 `HWPX_OBJECT_PLACEHOLDER_TEXT_BOX`, 도형 `HWPX_OBJECT_PLACEHOLDER_SHAPE`, 수식 `HWPX_OBJECT_PLACEHOLDER_EQUATION`.
- R001–R012 모두 쪽별 글자 수가 전후 같다(누락 쪽 0, 쪽 이동 0). Node 근사 너비와 Chromium 실제 너비의 쪽별 글자 수도 문서마다 같았다.
- `contentLoss()`는 13종 모두 `count: 0`, `schemaVersion: 1`, 읽을 수 있음. sidecar는 `META-INF/rhwp-hwp5-origin` 하나뿐이고
  표 격자·글자 칠 같은 `rhwp-*.json|bin`은 없었다(R3 영향은 이 표본에선 origin 표시 하나).
- 결정성: 13종 모두 같은 인스턴스 두 번, 새 인스턴스 한 번의 SHA-256이 같다.
- Han-Flow−rhwp 글자 수 차이 때문에 12종 중 10종에 `CHARACTER_COUNT_DIFFERS` note가 붙는다. 시험지류(R004 −1,133, R005 −2,020)가
  크다. 글상자·도형·수식이 placeholder로 남아 그 안의 글자를 decoder가 세지 않는 것과 맞물린다. 아직 나눠 보지 않았다.
- Han-Flow 쪽 추정은 R002(20→24), R009(4→1), R011(2→3)에서 rhwp와 다르다. 판정에는 넣지 않았다(`layoutPages` 미전달).

### 판단에 쓸 숫자

- **Q1 (쪽 수 변화)**: 실제 문서 12종에서 쪽 수 변화는 0건이다. 공개 합성 문서의 2→3(빈 첫 쪽 추가, 쪽별 `[102,152]`→`[0,102,152]`)은
  Chromium 실제 글꼴 너비에서도 똑같이 나온다. 너비 근사 탓이 아니라 이 문서의 변환 문제다. 기본 판정(막기)을 유지해도 실제 문서는 막히지 않는다.
  공개 fixture는 막히므로 W5·W7에는 한/글로 저장한 공개 `.hwp`가 필요하다(또는 `pageCountChange: 'note'`).
- **Q2 (쪽별 vs 문서 전체 누락)**: 12종 모두 쪽별·전체 누락이 0이라 두 방식의 판정이 같다. 표본으로는 차이를 가르지 못한다.
- **Q3 (sidecar)**: 12종 모두 `rhwp-hwp5-origin`(작은 표시 entry)만 있다. 편집 뒤 낡을 배치 data는 이 표본에 없다.
- **새로 드러난 막힘**: 기본 판정에서 막히는 6종은 모두 `HANFLOW_DIAGNOSTICS`다. 진단은 전부 글상자·도형·수식 placeholder 안내다.
  지금 기준(진단 0)이면 실제 문서 절반이 편집에 못 들어간다. placeholder 진단을 막힘에서 빼고 note로 둘지 정해야 한다.

**결정(2026-12-02, 소유자)**: 개체 자리 표시 진단(`HWPX_OBJECT_PLACEHOLDER_*`)은 변환 손실이 아니라 Han-Flow 화면 한계라 막지 않고 알린다
(`HANFLOW_PLACEHOLDERS`). 그 밖의 진단·쪽 수 변화·빠진 글자는 계속 막는다. 이 기준으로 실제 문서 12종 모두 `ok`.
