# 편집 가능 비율 기준선 (2026-09-29)

실제 한/글 저장본에서 편집기가 얼마나 고칠 수 있는지 재는 도구와 첫 측정 결과입니다.
원본 JSON은 [`editing_coverage_2026-09-29.json`](editing_coverage_2026-09-29.json)(기준선),
[`editing_coverage_2026-09-29-after.json`](editing_coverage_2026-09-29-after.json)(아래 "개선 후")와
[`editing_coverage_2026-10-06.json`](editing_coverage_2026-10-06.json)(아래 "2026-10-06 빈 문단")과
[`editing_coverage_2026-10-07.json`](editing_coverage_2026-10-07.json)(아래 "2026-10-07 개체가 든 문단의 문단 구조")과
[`editing_coverage_2026-10-14.json`](editing_coverage_2026-10-14.json)(아래 "2026-10-14 표 앞·뒤·각주·머리말 글자")과
[`editing_coverage_2026-10-20.json`](editing_coverage_2026-10-20.json)(아래 "2026-10-20 글상자·메모 글자와 subList 모양")과
[`editing_coverage_2026-10-20-notes.json`](editing_coverage_2026-10-20-notes.json)(아래 "2026-10-20 2차 각주·미주 넣기")과
[`editing_coverage_2026-12-01.json`](editing_coverage_2026-12-01.json)(아래 "2026-12-01 복합 run 글자 모양", 가장 최근 측정)에 있습니다.
같은 날 앞선 "셀 모양" 측정은 그 변경을 담은 commit의 같은 파일에 있습니다.
다시 재려면 `npm run corpus:editing-coverage -- --output <file>`를 실행합니다(약 6초).

## 측정 방법

- `hwpx_corpus_manifest.json`에서 열리는 fixture마다 편집 세션과 같은 경로
  (`HwpxSourcePackage.open` → `decodeViewerDocument` → `editingCapabilities`)를 거칩니다.
- **textRuns**: section XML 원문의 모든 `hp:t`(표·머리말/꼬리말·글상자·각주·필드 안 포함).
  **anchored**: decoder가 source anchor를 붙인 run. **textEditable**: caret 선택의 `text`
  capability가 열리고 `text_patch`의 anchor 목록(`listHwpxTextAnchors`)에도 있는 run.
- **글자/문단 style·셀 style·표 구조**: capability가 열린 경우 실제 patch 함수
  (`applyCharacterStyleCommand`·`applyParagraphStyleCommand`·`applyCellStyleCommand`·
  `planInsertTableRowAfter`+`planInsertTableColumnAfter`)를 dry-run해 거부 여부를 봅니다.
  같은 구조 서명(본문 글자·lineseg 제외)의 문단/셀은 결과를 재사용합니다.
- **문단 구조**(2026-10-07 추가): 문단의 첫 편집 가능 run caret에서 `paragraphStructure` capability가 열리고
  `planSplitParagraph`(Enter)도 plan을 만들면 편집 가능입니다. capability는 열었는데 코어가 거부하면
  `paragraphStructureMismatch`로 따로 셉니다(UI가 Enter를 받고 오류로 끝나는 경우).
  2026-12-05(A0)부터 거부 사유를 모두 셉니다. 셀 gate(`capability: TABLE_CELL_STRUCTURE`)는 셀이 닫힌 이유를 붙여
  `TABLE_CELL_STRUCTURE:nested|merged|header|multi-run|empty-sibling|object-sibling`(여럿이면 이 순서로 `+` 연결,
  capability와 같은 `cellStructureBlockers`)로 나눕니다. 편집 가능한 글자 run이 없는 문단도 분모에 들므로 `TABLE_PARAGRAPH`(표만 든 문단)·
  `EMPTY_PARAGRAPH`(`hp:t` 없는 빈 문단)·`NO_TEXT_OBJECT`(`hp:t` 없이 개체만 든 문단)·`BLOCKED_BY_TEXT: …`로 셉니다. 그래서 문단 구조
  사유 합은 `paragraphs - paragraphStructureEditable`입니다. `corpus:real` 보고서는 실제 문서의 이 histogram 전체를
  `paragraphStructureReasons`에 남깁니다. 2026-12-05(2단계 B)부터 글자 run이 없는 문단도 합성 caret에서 Enter를 시험합니다:
  빈 문단은 첫 입력을 받는 빈 문단 anchor, 표만 든 문단은 표 뒤(없으면 앞) caret에서 capability와 `planSplitParagraph`를 보고, 막히면
  그 사유(`capability: …`·`paragraph_patch: …`)로, capability만 열면 불일치로 셉니다. 합성 caret이 없는 개체 문단은 그대로 `NO_TEXT_OBJECT`입니다.
- **표 행·열 추가**(2026-12-05 A0): 표 구조(`tableStructureEditable`)는 행 추가와 열 추가가 모두 되어야 하고, 따로
  `tableRowEditable`·`tableColumnEditable`로도 셉니다.
- **표 셀 편집 가능**: 셀에 직접 속한 `hp:t`가 하나 이상이고 모두 textEditable.
- **표 앞·뒤 caret**(2026-10-14 추가): 표만 든 본문 문단의 합성 caret(`#hp:p:N:table-before|after`) 수(`tableCaretAnchors`)와,
  그 caret에서 capability의 `text`가 열리고 첫 입력 dry-run이 통과한 수(`tableCaretEditable`). caret이 편집 가능한 표만 든 문단은
  `noTextParagraphsEditable`에 들고 문단 모양 사유는 `capability: TABLE_PARAGRAPH`다(글자를 넣은 뒤 연다).
- **각주·미주 넣기**(2026-10-20 2차 추가, `noteInsertEditable`): 문단의 첫 편집 가능 run 맨 앞 caret에서 `footnote` capability가 열리고
  `planInsertFootnote`도 plan을 만들면 넣을 수 있습니다(미주는 같은 자리 규칙). capability는 열었는데 코어가 거부하면 `noteInsertMismatch`로
  따로 셉니다.
- **글자 가중**: 편집 가능 run의 공백 아닌 글자 / 전체 공백 아닌 글자.
- 보고서에는 개수와 고정 사유 code만 들어가고 본문·경로는 들어가지 않습니다(probe test가 확인).

## 합계

| 묶음 | runs | anchored | text 편집 | 글자 가중 | 글자 style | 문단 style | 표 셀 | 표 구조 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 합성 8종 | 19,575 | 100% | 99.9% | 99.97% | 99.7% | 99.6% (19,513/19,583) | 19/29 | 5/7 |
| 외부 한/글 26종 | 371 | 95.7% | 79.5% | 89.3% | 45.0% | 44.8% (178/397) | 45/66 (68.2%) | 13/19 |
| 합성 8종 · 개선 후 | 19,575 | 100% | 99.9% | 99.98% | 99.7% | 99.6% (19,513/19,583) | 29/29 | 5/7 |
| 외부 한/글 26종 · 개선 후 | 371 | 95.7% | 89.8% (333) | 92.8% | 46.9% | 49.4% (196/397) | 49/66 (74.2%) | 13/19 |
| 합성 8종 · 2026-10-06 셀 모양 | 19,575 | 100% | 99.9% | 99.98% | 99.9% | 99.9% (19,556/19,583) | 29/29 | 5/7 |
| 외부 한/글 26종 · 2026-10-06 셀 모양 | 371 | 95.7% | 89.8% (333) | 92.8% | 78.2% (290) | 79.1% (314/397) | 49/66 (74.2%) | 13/19 |
| 합성 8종 · 2026-10-06 빈 문단 | 19,575 | 100% | 99.9% | 99.98% | 99.9% | 99.9% (19,556/19,583) | 29/29 | 5/7 |
| 외부 한/글 26종 · 2026-10-06 빈 문단 | 371 | 95.7% | 89.8% (333) | 92.8% | 78.2% (290) | 90.2% (358/397) | 66/66 (100%) | 13/19 |
| 합성 10종 · 2026-10-14 | 19,612 | 100% | 99.97% (19,607) | 99.99% | 99.9% (19,590) | 99.85% (19,596/19,626) | 47/47 | 7/10 |
| 외부 한/글 28종 · 2026-10-14 | 373 | 96.3% | 96.0% (358) | 94.3% | 77.7% (290) | 95.0% (379/399) | 66/66 (100%) | 13/19 |
| 합성 10종 · 2026-10-20 | 19,612 | 100% | 99.97% (19,607) | 99.99% | 99.96% (19,604) | 99.92% (19,610/19,626) | 47/47 | 7/10 |
| 외부 한/글 28종 · 2026-10-20 | 373 | 99.2% | 98.9% (369) | 98.9% | 81.2% (303) | 98.7% (394/399) | 66/66 (100%) | 13/19 |
| 합성 10종 · 2026-10-20 2차 | 19,612 | 100% | 99.97% (19,607) | 99.99% | 99.96% (19,604) | 99.92% (19,610/19,626) | 47/47 | 7/10 |
| 외부 한/글 28종 · 2026-10-20 2차 | 373 | 99.2% | 98.9% (369) | 98.9% | 81.8% (305) | 99.2% (396/399) | 66/66 (100%) | 13/19 |
| 합성 10종 · 2026-12-01 | 19,612 | 100% | 99.97% (19,607) | 99.99% | 99.97% (19,607) | 99.92% (19,610/19,626) | 47/47 | 7/10 |
| 외부 한/글 28종 · 2026-12-01 | 373 | 99.2% | 98.9% (369) | 98.9% | 93.8% (350) | 99.2% (396/399) | 66/66 (100%) | 13/19 |

합성 합계는 `large-progressive`(19,511 run)가 지배하므로 판단 근거로는 외부 묶음을 씁니다.
외부 26종은 hwpxlib·python-hwpx의 기능별 소형 표본(총 1,147자)이라 실제 공문서 분포와는 다릅니다.

> **읽는 법**: "text 편집" 96.0%는 `hp:t` 글자 run 가운데 글자 입력·삭제·치환이 열린 run의 비율(**text-run 편집 coverage**)일 뿐,
> 일반적인 편집 완성도를 뜻하지 않습니다. 글자·문단 모양, 문단 구조, 표 구조, 개체 편집은 각자의 열에서 따로 봐야 합니다. 특히 외부 묶음의
> 머리말·꼬리말 표본은 2 run(9자), 각주·미주 표본도 2 run(8자)뿐이라 이 두 범위가 실제 문서에서 얼마나 편집되는지는 이 수치로 판단할 수 없습니다.

**개선 후**는 아래 "결론"의 1·2번을 반영한 측정입니다(같은 날, 같은 도구).

- 빈 `<hp:t/>` 수정: text 편집 +25 run(모두 본문 container). 빈 run이라 글자 가중은 그대로입니다.
- 표 셀 text 조건 분리: 병합·머리글·여러 run 셀 +13 run·+40자, 표 셀 45 → 49. 셀 style·표 구조는
  구조 조건을 그대로 두어 45·13/19에서 변하지 않습니다. 외부 표 셀 안 `hp:t` 120개가 모두 text 편집 가능해졌고
  남은 표 셀 거부는 `hp:t`가 없는 빈 셀(`NO_TEXT_NODE` 17)뿐입니다.
- 글자·문단 style이 늘어난 것은 새로 열린 빈 본문 run이 style dry-run 대상이 되었기 때문입니다.

## 2026-10-06 — 표 셀 안 글자·문단 모양

- **셀 모양**: 최상위 표의 셀(병합·머리글 셀 포함) `hp:subList` 직속 문단에 글자·문단 모양을 허용했습니다
  (`editing_capability.ts`의 `TABLE_CELL_STRUCTURE` 차단 제거, `style_patch.ts`의 `isStyleEditableParagraph`).
  외부 묶음 글자 style 174 → 290 run(+116), 문단 style 196 → 314 문단(+118)입니다. 셀 run 120개 가운데 4개는
  `hp:ctrl`이 섞인 복합 run이라 본문과 같은 이유(`복합 run`)로 계속 거부되어 그 사유가 39 → 43이 되었습니다.
  text·표 셀·표 구조 수치는 그대로입니다. 셀 안에 다시 든 표와 머리말·꼬리말·글상자 문단은 계속 거부합니다.
- 남은 최대 거부는 `hp:t`가 없는 문단(`NO_TEXT_NODE` 46)과 빈 셀(17)입니다.

## 2026-10-06 — 글자 칸이 없는 빈 문단·셀

- **합성 caret anchor**: `hp:t`가 없는 빈 문단에 `${sectionPath}#hp:p:${paragraphOrdinal}:empty` anchor를 붙입니다
  (`src/core/editing/empty_paragraph_anchor.ts`). `paragraphOrdinal`은 section 안 모든 `hp:p`의 문서 순서 번호이고,
  viewer decoder(`ordered_xml.ts`의 `sourceParagraphOrdinal`)·편집 source tree·tokenizer가 같은 번호를 내는지
  `text_ordinal_agreement.test.ts`가 공개 corpus 전체에서 확인합니다. `#hp:p:`·`:empty` 형식이라 `#hp:t:N`과 겹치지 않습니다.
- **빈 문단 규칙**: 문단 자식이 `hp:run`·`hp:linesegarray`뿐이고 run 자식이 `hp:secPr`·`hp:ctrl`(필드 시작·끝 제외)뿐이면
  빈 문단입니다. 첫 입력은 자식 없는 마지막 run(`<hp:run charPrIDRef="0"/>`), 없으면 마지막 run의 control 뒤에
  `<hp:t>…</hp:t>`를 넣습니다. 한/글(hwpxlib 표본)이 구역 첫 문단 글자를 `hp:secPr`·`hp:ctrl`과 같은 run 뒤쪽에 저장하는
  것을 따랐습니다. run이 없는 `<hp:p/>`(python-hwpx 표본)는 문단 style(`hh:style`)의 `charPrIDRef`로 새 run을 만듭니다.
  실행 취소는 만든 node를 떼고 펼친 자기 닫힘 tag를 되돌려 원래 bytes를 복원하고, transaction이 selection을 새 `#hp:t:N`으로 옮깁니다.
- **수치(외부 26종)**: `hp:t` 없는 문단 46개 가운데 44개가 첫 입력을 받습니다(`noTextParagraphsEditable`). 남은 2개는
  꼬리말(`EMPTY_PARAGRAPH: NOT_LISTED_HEADER_FOOTER`)과 decoder가 읽지 않는 글상자 문단(`NO_TEXT_NODE`)입니다.
  문단 style 314 → 358(79.1% → 90.2%), 표 셀 49 → 66/66(74.2% → 100%)입니다. text·글자 가중·글자 style 수치는 `hp:t` run
  기준이라 그대로입니다. 빈 문단에서는 글자 모양·문단 나눔/병합·셀 style·표 구조를 열지 않고(첫 입력 뒤 일반 anchor로 바뀝니다),
  빈 셀은 text 전용 셀로 둡니다.
- **범위 밖**: 표만 든 문단(합성 8종의 `NO_TEXT_NODE` 8, 외부의 표 옆 `<hp:t/>` 문단 `NOT_LISTED_PARAGRAPH_HAS_TABLE` 19)은
  표와 caret 위치를 함께 다뤄야 해서 이번에 열지 않았습니다(2026-10-14에 열었습니다. 아래 절 참고).

## 2026-10-07 — 원본 개체 자리 표시(편집 수치 불변)

- decoder가 수식·글상자·도형·각주/미주·메모·덧말 등을 `object-placeholder`로 남기고 글상자·각주·메모 안 글을 읽기 전용
  문단으로 되살리도록 바꾼 뒤 `npm run corpus:editing-coverage`를 다시 쟀습니다. 합계와 fixture별 결과가 변경 전 측정과
  byte 단위로 같습니다(외부 371 run, text 89.8%, 글자 가중 92.8%, 글자 style 78.2%, 문단 style 90.2%, 표 셀 100%).
- 자리 표시는 편집 capability에서 건너뛰므로(`isObjectPlaceholder`) 같은 문단 글자 run의 편집 여부가 그대로이고,
  되살린 글은 source anchor가 없어 편집 대상이 아닙니다. 화면 기준으로는 외부 fixture의 글상자 53자가 다시 보입니다.

## 2026-10-07 — 개체가 든 문단의 문단 구조

- **불일치**: 문단 구조 capability(`editing_capability.ts`)는 개체 자리 표시를 빼고 글자만 보아 Enter·경계 병합·여러 문단
  범위를 열었지만, 편집 코어(`paragraph_patch.ts`)는 run 안에 `hp:t`·`hp:lineBreak`·`hp:tab` 밖의 element(수식·글상자·
  구역 정의·제어 등)가 있으면 거부했습니다. 새 지표로 재면 고치기 전 외부 26종 33문단·합성 3문단에서 capability가 열고 코어가
  거부했습니다(`paragraph_patch: 복합 run이 있는 문단은 아직 나눌 수 없습니다.`).
- **수정**: 판정을 `src/core/editing/paragraph_structure.ts` 하나로 모아 코어와 decoder가 함께 쓰고, decoder가
  `ViewerParagraph.structureBlock`을 채워 capability가 `PARAGRAPH_HAS_OBJECT`(또는 `PARAGRAPH_COMPLEX_RUN`)로 막습니다.
  인접 문단이 막힌 쪽 경계 병합과 그 문단을 가로지르는 여러 문단 범위도 같이 막고, 글자 입력·글자/문단 모양은 그대로 엽니다.
- **수치**: 문단 구조 편집 가능은 외부 270/397·합성 19,580/19,626 그대로이고 불일치가 33·3 → 0입니다. 막힌 문단의 사유는
  `capability: PARAGRAPH_HAS_OBJECT`(외부 33·합성 3)로 바뀌었습니다. 기존 지표(text·글자 가중·글자/문단 style·표 셀·표 구조)는
  변경 전 측정과 같습니다.
- **외부 28종**: 같은 날 OLE·양식 단추 표본(`ext-hwpxlib-ole`·`ext-hwpxlib-buttons`, hwpxlib Apache-2.0)을 개체 검증용으로
  반입한 뒤 다시 쟀습니다(JSON은 이 측정). 두 문서는 빈 `<hp:t/>` run 하나씩만 있어 runs 371 → 373, text 편집 333 → 335,
  문단 397 → 399, 문단 style 358 → 360이고 글자 style은 290 그대로(78.2% → 77.7%), 문단 구조 270/399·불일치 0입니다.

## 2026-10-14 — 표 앞·뒤·각주·머리말 글자

- **표만 든 문단**: 문단 자식이 `hp:run`·`hp:linesegarray`뿐이고 run 자식이 표 하나·`hp:t`·구역/쪽 정의(`hp:secPr`·`hp:ctrl`·run에 바로 둔
  머리말·꼬리말 등)뿐인 `hs:sec` 직속 문단(`src/core/editing/table_caret.ts`, 각주·미주·필드가 든 `hp:ctrl`은 제외)은 표 앞·뒤에 글자가
  없는 쪽마다 합성 caret을 받습니다. 첫 입력은 표 run 안 표 바로 앞·뒤에 `hp:t`를 넣습니다(한/글이 구역 첫 문단 글자를 구역 정의·단 정의
  뒤에 두는 것과 같은 위치). 이미 있는 표 옆 `<hp:t/>`·글자는 일반 anchor로 엽니다. 외부 표 옆 `<hp:t/>` 19 run(`NOT_LISTED_PARAGRAPH_HAS_TABLE`)이
  모두 입력을 받고, 표 앞·뒤 caret은 합성 20/20·외부 19/19입니다. 문단 나눔·병합·글자 모양은 `capability: TABLE_PARAGRAPH`로 막고(표와 같은
  run이라 코어도 `복합 run`으로 거부합니다) 문단 모양은 글자가 있는 쪽에서 엽니다.
- **각주·미주 본문**: decoder가 구역 끝 목록 문단에 section 안 `hp:t` 순번 anchor를 붙이고(글상자·메모 안 각주는 계속 읽기 전용) capability가
  `NOTE_TEXT`로 엽니다. 외부 `footnotes-endnotes`·`memos`의 각주·미주 글자 2 run(`DECODER_SKIPS_FOOTNOTE_ENDNOTE`)이 편집 가능해졌습니다.
- **머리말·꼬리말**: 글자만 든 문단을 `HEADER_FOOTER_TEXT`로 엽니다(그림·표가 든 문단은 `NOT_LISTED_HEADER_FOOTER_PARAGRAPH_HAS_*`).
  외부 머리말·꼬리말 2 run과 빈 꼬리말 문단 1개(`EMPTY_PARAGRAPH: NOT_LISTED_HEADER_FOOTER`)가 열렸고, 합성은 17 run 가운데 14입니다.
  각주·미주·머리말·꼬리말은 글자 입력·삭제·치환만 하고 글자·문단 모양·문단 구조는 `capability: SUBLIST_TEXT`로 막습니다.
- **수치(외부 28종)**: text 편집 335 → 358(89.8% → 96.0%), 글자 가중 92.8% → 94.3%, anchor 95.7% → 96.3%, 문단 모양 360 → 379(90.2% → 95.0%),
  글자 칸 없는 문단 44/46 → 45/46(남은 1개는 decoder가 읽지 않는 글상자 문단). 글자 모양 290·표 셀 66/66·표 구조 13/19·문단 구조 270/399(불일치 0)는
  그대로입니다. 남은 text 거부는 decoder 범위 밖의 글상자 11 run·필드 2 run·혼합 inline 1 run과 그림이 든 문단 1 run입니다.

## 2026-10-20 — 글상자·메모 글자와 subList 모양·문단 구조

- **측정 도구 수정**: 2026-10-18 각주를 쪽 아래로 옮긴 뒤 각주 본문은 번호 표시 자리 표시(`note`)에 들어 있는데 `anchoredIds`가 구역 끝 미주
  목록만 보아, 같은 날짜 이후 main에서 재면 각주 글자가 anchor 없음(`DECODER_SKIPS_FOOTNOTE_ENDNOTE`)으로 잘못 세졌습니다(외부 anchor 95.7%).
  `anchoredIds`·`listingExclusions`가 자리 표시의 각주 본문과 글상자·메모 문단도 보게 고쳤고, 이 도구로 변경 전 commit(`e215ef7`)을 다시 재면
  2026-10-14 수치(anchor 96.3%·text 96.0%·글자 가중 94.3%·글자 모양 77.7%·문단 모양 95.0%)와 같습니다. 아래 "변경 전"은 이 값입니다.
- **글상자·메모 글자**: 글자만 든 글상자(외부 `rect-in-para`·`sample1`·`text-box-fields`, 9 run)와 메모 본문(`memos`, 2 run)이 anchor를 받고
  `TEXT_BOX_TEXT`·`MEMO_TEXT`로 열려 외부 anchor 359 → 370(96.3% → 99.2%), text 편집 358 → 369(96.0% → 98.9%), 글자 가중 94.3% → 98.9%입니다.
  남은 anchor 없음은 필드가 든 글상자 2 run(`table-scores`, 읽기 전용 규칙)과 변경 추적 혼합 inline 1 run입니다. 글자 칸 없는 문단 45/46 → 46/46
  (글상자 빈 문단).
- **subList 글자·문단 모양**: 각주·미주·머리말·꼬리말 문단의 `SUBLIST_TEXT` 거부(외부 글자 4·문단 5, 합성 머리말·꼬리말 14)가 없어지고
  새로 열린 글상자 문단도 모양을 받아 외부 글자 모양 290 → 303(77.7% →
  81.2%), 문단 모양 379 → 394(95.0% → 98.7%)입니다. 번호와 글자가 한 run에 든 각주 첫 문단도 번호 run을 떼어 글자 모양을 받습니다(`foot-endnotes`
  글자 모양 2 → 4 run). 메모 본문(2 run·2 문단)만 `SUBLIST_TEXT`로 남습니다.
- **문단 구조**: 머리말·꼬리말·글상자·각주 둘째 문단부터 Enter를 받아 외부 270 → 281/399, 합성 19,580 → 19,594/19,626이고 capability·코어
  불일치는 0입니다. 번호가 든 각주 첫 문단은 `capability: PARAGRAPH_HAS_OBJECT`로 막힙니다.
- 표 셀·표 구조·표 앞·뒤 caret 수치는 그대로입니다. 각주 만들기·지우기는 run 단위 지표가 아니라 golden(`footnote` family)과 단위·E2E 검사로만 봅니다.

## 2026-10-20 2차 — 각주·미주 넣기, 번호 문단 Enter, 메모 모양

변경 전 수치는 같은 도구로 변경 전 commit(`4a98467`)을 다시 잰 값이고, 위 "2026-10-20" 행과 같습니다.

- **메모 글자·문단 모양**: 메모 본문(`memos`, 2 run·2 문단)의 `capability: SUBLIST_TEXT` 거부가 없어져 외부 글자 모양 303 → 305(81.2% → 81.8%),
  문단 모양 394 → 396(98.7% → 99.2%)입니다. 메모 문단 나눔은 계속 `SUBLIST_TEXT`(2)입니다.
- **번호 문단 Enter**: 번호가 든 각주·미주 첫 문단(`foot-endnotes` 2 문단)이 Enter를 받아 외부 문단 나눔 281 → 283/399이고
  `capability: PARAGRAPH_HAS_OBJECT`가 37 → 35입니다. capability·코어 불일치는 0입니다. 합성 묶음에는 번호가 든 각주 문단이 없어 그대로입니다.
- **각주·미주 넣기**(새 지표): 외부 325/399(81.5%), 합성 19,593/19,626 문단에서 caret에 각주·미주를 넣을 수 있고 불일치는 0입니다. 외부 거부는
  `FOOTNOTE_POSITION` 23(각주·미주·메모 본문, 표가 든 문단의 표 앞·뒤 글자, 빈 문단 등)과 머리말·꼬리말 `NOTE_IN_HEADER_FOOTER` 2, 합성은 머리말·
  꼬리말 14뿐입니다. 표 셀·글상자 문단도 넣기 대상입니다(변경 전에는 본문 문단만). 미주 만들기·지우기, `ON_PAGE` 구역 넣기·지우기, 번호
  다시 매기기는 run 단위 지표가 아니라 golden(`footnote` family의 미주·번호 문단 Enter 표본, `object-text`의 메모 모양 표본)과 단위·E2E
  검사로 봅니다.
- text·anchor·표 셀·표 구조·표 앞·뒤 caret 수치는 그대로입니다.

## 외부 fixture category별 (기준선)

| category | 종 | runs | text 편집 | 글자 가중 | 글자 style | 표 셀 | 표 구조 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| multi-column-layout | 1 | 126 | 100% | 100% | 99.2% | - | - |
| table-pagination | 2 | 74 | 94.6% | 100% | 5.4% | 7/7 | 2/2 |
| form-fields | 2 | 41 | 43.9% | 59.8% | 14.6% | 2/3 | 2/3 |
| lists-and-numbering | 3 | 27 | 100% | 100% | 96.3% | - | - |
| table-basic | 1 | 27 | 81.5% | 88.9% | 3.7% | 21/24 | 0/1 |
| table-span | 4 | 22 | 45.5% | 54.4% | 0% | 7/18 | 1/4 |
| paragraph-layout | 1 | 17 | 47.1% | 100% | 0% | 8/8 | 8/8 |
| memos · footnotes-endnotes · inline-shapes | 3 | 19 | 36.8% | 75.5% | 5.3% | - | - |
| document-baseline · page-numbering | 2 | 9 | 77.8% | 100% | 44.4% | - | - |
| header-footer · change-tracking | 2 | 4 | 0% | 0% | 0% | - | - |
| equations · images · ruby-text · page-setup · cell-image-fill | 5 | 5 | 0% | - | 0% | 0/6 | 0/1 |

개선 후 달라진 category(text 편집 · 글자 가중 · 표 셀):
table-span 45.5% → 81.8% · 54.4% → 100% · 7/18 → 10/18, form-fields 43.9% → 78.0% · 59.8% → 75.9% · 2/3 → 3/3,
table-basic 81.5% → 88.9%, table-pagination 94.6% → 97.3%, paragraph-layout 47.1% → 52.9%,
memos 28.6% → 71.4%, footnotes-endnotes 33.3% → 66.7%, document-baseline 83.3% → 100%,
page-numbering 66.7% → 100%, header-footer 0% → 33.3%, equations·ruby-text·page-setup 0% → 100%(빈 run 1개씩).

## 주요 거부 사유 (외부 26종, 기준선)

개선 후 text 단계 거부는 `NOT_LISTED_PARAGRAPH_HAS_TABLE` 19·머리말/꼬리말 2·이미지 문단 1만 남았습니다.

| 단계 · 사유 | 건수 | 잃는 글자 | 발생 위치 |
| --- | ---: | ---: | --- |
| 글자·문단 style `TABLE_CELL_STRUCTURE` | 107·107 | - | `editing_capability.ts:256-262`(표 셀이면 style 차단), `style_patch.ts:125-126`(`hs:sec` 직속 문단만) |
| 문단 style `NO_TEXT_NODE`(빈 `<hp:run/>`·표만 든 문단) | 46 | - | 문단에 `hp:t`가 없어 caret anchor가 없음 |
| text `text_patch: text anchor를 찾을 수 없습니다` | 25 | 0 | `text_patch.ts:197-198` 자기 닫힘 `<hp:t/>`는 anchor를 만들지 않음 |
| 글자 style `복합 run` | 21 | - | `style_patch.ts:135`(첫 run의 `hp:secPr`/`hp:ctrl`, 필드 run) |
| text `NOT_LISTED_PARAGRAPH_HAS_TABLE` | 19 | 0 | `editing_capability.ts:57-64` 문단 전체가 text여야 함(표 옆 빈 `hp:t`) |
| 표 셀 `NO_TEXT_NODE`(빈 셀) | 17 | - | 셀 안 run에 `hp:t`가 없음 |
| anchor `DECODER_SKIPS_TEXT_BOX` | 11 | 53 | `viewer_decoder.ts:37-55` `hp:run` 직속 `hp:t`/`hp:tbl`만 decode |
| text `NOT_LISTED_CELL_MERGED` | 8 | 26 | `editing_capability.ts:88-95` 병합 셀은 text도 차단 |
| text `NOT_LISTED_CELL_PARAGRAPH_MULTI_RUN`·`SIBLING` | 5 | 14 | `editing_capability.ts:72`·`:103-105` 셀 문단은 run 1개만 |
| 기타: 머리말·꼬리말 2(9자), 각주 2(8자), 필드 2(6자), 변경 추적 혼합 1(7자) | 7 | 30 | `listEditingAnchorContexts`·decoder 범위 밖, `viewer_decoder.ts:25-27` |

## 결론 — tree 모델 전환의 첫 단위

1. **(반영됨) capability와 patch가 어긋나는 빈 `<hp:t/>`**: 25개 run은 capability가 text 편집을 허용하지만
   commit 때 `text_patch`가 거부합니다. 표 옆·빈 셀의 입력 칸이라 양식 채우기에 직결되므로,
   자기 닫힘 `hp:t`를 빈 anchor로 인정(필요 시 열린 태그로 확장)하는 수정이 가장 먼저입니다.
2. **(반영됨, 쪽을 넘어 나뉜 셀 조각은 계속 읽기 전용) 글자 기준 최대 단일 해제는 셀 text 조건 분리**: `tableContexts`의 병합·run 1개 조건은
   구조 편집용인데 text 입력까지 막습니다. text용 anchor만 풀면 patch 수정 없이 13 run·40자,
   글자 가중 89.3% → 92.8%, 표 셀 68.2% → 74.2%입니다(시험 적용으로 확인). **첫 해제로 권장**합니다.
3. **(반영됨, 2026-10-06) style은 표 셀 차단 하나가 절반을 막음**: capability와 `locateTextStyleContext`의 `hs:sec`
   조건을 셀 문단으로 넓히면 글자 style 45.0% → 최대 73.9%(+107 run)입니다.
4. **글상자·각주·필드는 decoder 범위 문제**: 글자 기준 최대 손실(글상자 53자)이지만 decoder·
   layout·anchor 모델을 함께 바꿔야 하므로 tree 모델의 "subList 일반화" 단계에서 다룹니다.
   (2026-10-07: 글상자 53자·각주/미주 본문·메모 내용은 화면에 **읽기 전용**으로 되살렸습니다. 편집 anchor는 여전히 없으므로
   이 문서의 편집 수치는 바뀌지 않았고 사유 code도 `DECODER_SKIPS_TEXT_BOX` 등 그대로입니다. 아래 절 참고.)
5. **(반영됨, 2026-10-06, 표만 든 문단 제외) 빈 run·빈 셀(`NO_TEXT_NODE` 46 문단·17 셀)**: caret을 둘 `hp:t`가 없어 입력 자체가 불가합니다.
   tree 모델에서 "빈 run에 text 삽입" 연산을 1급으로 두어야 양식 문서를 채울 수 있습니다.

## 2026-12-01 — 복합 run 글자 모양

- **코어**(`style_patch.ts`): 대상 `hp:t`가 run의 직속 자식이고 글자만 들었으면, 같은 run 안의 다른 element(`hp:secPr`·`hp:ctrl`·표·도형·
  다른 `hp:t`)를 원래 모양의 앞·뒤 run으로 떼어 두고 대상 글자(또는 선택 조각)만 새 모양 run으로 나눈다. 각주·미주 첫 run의 번호 control
  분리(`isLeadingNumberRun`)는 이 규칙의 한 경우가 되었다. `hp:t` 안에 `hp:lineBreak`·`hp:tab`이 든 run은 계속 `복합 run`으로 거부한다.
- **수치**: 외부 글자 모양 305 → 350 run(81.8% → 93.8%), 합성 19,604 → 19,607. `복합 run` 거부 48(외부 45·합성 3) → 0.
  남은 외부 글자 모양 거부는 `capability: TABLE_PARAGRAPH` 19 run이다. 표와 같은 run의 글자는 코어가 이제 나눠 바꿀 수 있지만
  화면 capability가 표 문단 정책으로 막는다. 다른 지표는 2026-10-20 2차와 같다.
- 실제 `.hwp` 7종을 변환한 HWPX([HWP → HWPX 변환 spike](hwp_to_hwpx_spike.md))에서 `복합 run`은 17 run뿐이고, 표 안의 표
  (`NOT_LISTED_NESTED_TABLE`)가 text run의 31%를 막는다. 공개 소형 표본의 순위는 실제 문서 분포와 다르다.

## 2026-12-01 — 셀 안에 다시 든 표(안쪽 표)의 글자

- **capability**(`editing_capability.ts` `tableContexts`): 표 셀 문단에 든 표를 같은 규칙으로 따라 들어가(깊이 무관) 안쪽 표 셀의 글자
  anchor를 `TABLE_CELL_TEXT`·`cellStructureEditable: false`로 연다. 글자 입력·삭제·치환, 글자·문단 모양, 각주·미주 넣기는 열고 Enter·
  병합·행·열·셀 모양은 `TABLE_CELL_STRUCTURE`로 막는다. 범위는 문단 하나다.
- **모양 patch**(`style_patch.ts` `isTableCellParagraphScope`): 표를 품은 문단이 본문 문단이거나 다시 표 셀 문단이면 받는다. 글자 patch·
  각주 patch·복구 replay 검사는 전부터 깊이와 상관없이 받았다.
- **화면**(`App.tsx` `TableView`): 안쪽 표 셀은 글자 전용 입력 surface(`'text'`)이고 셀 선택(병합·분할)은 열지 않는다. 안쪽 표만 든
  바깥 셀 문단도 안쪽 표에 편집 props를 넘긴다(전에는 바깥 셀에 글자 문단이 없으면 안쪽 표까지 읽기 전용이었다).
- **측정 도구**: `listingExclusions`가 안쪽 표 셀을 바깥 셀과 같은 규칙으로 센다. 공개 corpus에는 안쪽 표가 없어 수치가 같다.
- **실제 문서**: 개인 `.hwp` 7종의 변환본([HWP → HWPX 변환 spike](hwp_to_hwpx_spike.md))에서 text 편집 653 → 954/966 run(67.6% → 98.8%),
  글자 모양 635 → 935(96.8%), 문단 모양 561 → 855/901(94.9%), 표 셀 168 → 460/468, 불일치 0. 시험지 `.hwp` 5종(사용자 제공, 본문 미기록)은
  text 편집 3,649/5,814 run(62.8%), 글자 가중 39.1%이고, 남은 최대 거부는 수식 등이 글자 사이에 든 혼합 inline
  (`DECODER_MIXED_INLINE_CONTENT` 835·`NOT_LISTED_*_HAS_UNANCHORED_INLINE` 1,175 run)이다.
- 두 묶음 12종 모두 안쪽 표 셀에 글자를 넣고 기울임을 준 뒤 Save As한 파일이 한/글 2022에서 원래 쪽 수로 열렸고, 한/글 텍스트에서도 넣은 글자가
  보였다.

## 2026-12-01 — 글자 칸 안의 묶음 빈칸·고정폭 빈칸

- **원인**: 시험지 `.hwp` 변환본의 "혼합 inline" 거부(`DECODER_MIXED_INLINE_CONTENT` 835·`NOT_LISTED_*_HAS_UNANCHORED_INLINE` 1,175 run)는
  수식이 아니라 `hp:t` 안의 `<hp:nbSpace/>`(1,030개)·`<hp:fwSpace/>`(525개)였다. 편집 코어·decoder는 `hp:t` 안에 줄 바꿈·탭만 받아 그
  글자 칸과 문단 전체를 읽기 전용으로 두었고, 화면은 두 빈칸을 아예 빼고 그려 낱말이 붙어 보였다.
- **수정**: 묶음 빈칸을 U+00A0, 고정폭 빈칸을 U+2007로 읽는다(`text_patch.ts` `INLINE_TEXT_CONTROLS`, `viewer_decoder.ts`).
  지우지 않은 빈칸은 원문 element 그대로 남고, 지운 범위는 실행 취소가 원문 표기로 되돌린다. 문단 나누기(`PARAGRAPH_RUN_CONTENT`)·
  글자만 든 글상자 판정(`PLAIN_SUBLIST_ELEMENTS`)도 같다. 글자 모양은 글자 칸 안에 글자와 이 inline control(줄 바꿈·탭 포함)만 있으면
  `splitHwpxTextContent`로 원문 표기를 나눠 바꾼다(전에는 줄 바꿈·탭이 든 글자 칸도 `복합 run`으로 거부).
- **수치(시험지 5종 변환본)**: text 편집 3,649 → 5,680/5,814 run(62.8% → 97.7%), 글자 가중 39.1% → 99.1%(74,730/75,445자),
  글자 모양 3,345 → 5,592(96.2%), 문단 모양 2,203 → 2,913/3,267(89.2%), 문단 구조 1,531 → 2,157(66.0%), 표 셀 1,216 → 1,257/1,393, 불일치 0.
  남은 상위 거부는 표 셀 문단 구조(`TABLE_CELL_STRUCTURE` 544), 글자 칸 없는 문단(`NO_TEXT_NODE` 201), 개체가 든 문단의 Enter
  (`PARAGRAPH_HAS_OBJECT` 185), 표 구조(41/201)다. 공개 corpus에는 두 빈칸이 없어 수치가 같다.
- 5종 모두 빈칸이 든 글자 칸 끝에 글자를 넣고 칸 전체를 기울여 Save As한 파일이 한/글 2022에서 원래 쪽 수로 열렸고, 한/글 텍스트에서도
  넣은 글자가 보였다.

## 2026-12-05 — 표 셀 Enter 거부 하위 사유(2단계 A0, 측정만)

- **바뀐 것**: 문단 구조 거부 histogram이 셀 gate를 셀이 닫힌 이유별로 나누고, 글자 run이 없는 문단의 Enter 거부도 세며, 표 행 추가·열 추가를
  따로 센다(측정 방법 참고). 편집 동작은 같다.
- **실제 문서 12종(rhwp 샘플 제외)**: Enter 2,364/4,168(56.7%), 불일치 0, 표 구조 41/230(행 41·열 41). `TABLE_CELL_STRUCTURE` 1,184 =
  안쪽 표만 471 + 안쪽 표와 다른 이유 58 + 병합만 153 + 병합과 여러 run·개체 문단 191 + 여러 run·개체 문단만 311. 빈 문단 사유(`empty-sibling`)는 0이다.
  글자 run이 없는 문단 352(8.4%)는 `NO_TEXT_OBJECT` 222·`TABLE_PARAGRAPH` 122·`EMPTY_PARAGRAPH` 8이다.

## 2026-12-05 — 표 셀 Enter 확대(2단계 A1~A3)

- **바뀐 것**: 문단 구조 capability가 셀 gate(`TABLE_CELL_STRUCTURE`) 대신 셀 안 문단마다 본문과 같은 규칙(`cellParagraphStructure`)을 쓴다.
  안쪽 표(깊이 무관)·병합·머리글 셀과 여러 run·빈 문단·개체 문단이 있는 셀의 글자 문단도 Enter·경계 병합을 받고, 개체가 든 문단·빈 문단은
  자기와 이웃 문단만 막는다. 편집 코어(`locateParagraph`)는 가장 가까운 `hp:tc`의 `hp:subList` 문단이면 병합·머리글 셀도 받는다. 행·열·셀 모양과
  여러 문단 범위 치환은 셀 구조 편집이 되는 셀에서만 연다. 복구 기록은 version 7.
- **실제 문서 12종(rhwp 샘플 제외)**: Enter 2,364 → 3,402/4,168(56.7% → 81.6%), 불일치 0, 표 구조 41/230(행 41·열 41) 그대로.
  `TABLE_CELL_STRUCTURE` 1,184 → 0이고, 그 가운데 개체가 든 셀 문단 146개는 `PARAGRAPH_HAS_OBJECT`(204 → 350)로 옮겨 셌다. 남은 Enter 거부는
  `PARAGRAPH_HAS_OBJECT` 350, 글자 없는 문단 352(`NO_TEXT_OBJECT` 222·`TABLE_PARAGRAPH` 122·`EMPTY_PARAGRAPH` 8), 표가 든 문단 글자 52, 글자 막힘 12다.
- **공개 corpus**: 불일치 0. 편집 golden은 머리글·병합 셀 문단의 나눔·병합 표본만 바뀌었다(거부 → 적용, exact undo·redo 확인).
- 한/글에서 연 결과(경고 없이 열림, 행 높이·쪽 수)는 아직 사람이 확인하지 않았다.

## 2026-12-05 — 복합 콘텐츠 셀·안쪽 표가 있는 표의 행·열(2단계 C1·C2)

- **바뀐 것**: 행·열 추가·삭제(`table_patch.ts`)는 표 geometry(주소·span·크기·고유 ID)만 보고 셀 내용(그림·수식·여러 run·빈 문단·
  `hp:fwSpace`)은 보지 않는다(C1). 안쪽 표가 든 바깥 표와 안쪽 표(깊이 무관)도 받는다(C2). 새 셀은 기준 셀의 셀 tag·주소·span·크기·여백을
  복제하고, 단순 텍스트 셀이면 전과 같이 문단을 비우며 복합 콘텐츠 셀이면 첫 문단·첫 run 모양의 빈 문단 하나로 줄인다(개체·안쪽 표를
  복제하지 않아 복구 기록 replay 검사는 그대로). 선언 표 크기가 선택 행·열보다 작은 표도 추가는 받는다(삭제는 거부). 셀 병합·분할은
  전처럼 단순 텍스트 셀 표만이다.
- **capability**: 행·열 command는 새 `tableStructure`(anchor의 `tableStructureEditable`, `tableStructureBlockers`: `merged-table`·
  `header`)로 연다. 셀 모양·병합은 그대로 `cellStyle`(`cellStructureEditable`). 빈 문단·표 앞뒤 합성 anchor는 표 anchor가 아니라 막는다(2026-12-15부터 셀 문단의 빈 문단·개체 앞뒤 합성
  caret은 연다, 표 앞뒤 caret만 막는다).
- **측정**: 편집 coverage는 `tableStructure` capability가 열린 셀 글자를 골라 행·열 추가를 시험한다. 열린 셀이 없으면
  `NO_SAFE_CELL_SELECTION:<이유>`(`merged-table`·`header`, 글자 anchor가 없으면 `no-anchor`)로 세고, capability가 연 셀에서 코어가 행
  추가를 거부하면 `tableStructureMismatch`로 센다. 실제 문서 보고서에 `tableStructureReasons`(전체 사유)를 더했다.
- **실제 문서 12종(rhwp 샘플 제외)**: 표 구조 41/230 → C1 103/230(행 103·열 103) → C2 154/230(67.0%, 행 154·열 154). Enter 81.6%·불일치 0 그대로,
  표 불일치 0(C2 첫 측정에서 선언 표 높이가 행보다 작은 안쪽 표 1개가 행 추가 불일치였고, 추가는 받도록 고쳤다). 남은 거부는 병합 표
  `NO_SAFE_CELL_SELECTION:merged-table` 64와 글자 anchor가 하나도 없는 표(빈 셀·개체만) `no-anchor` 12다.
  (2026-12-15: 글자 칸 없는 셀 문단의 합성 caret(빈 문단·개체 앞뒤)도 행·열 후보가 되어 218 → 223/230. `no-anchor`는 하위 사유로 나눠
  센다: 특수 영역 안 표 `no-anchor:headerFooter` 6(읽기 전용 결정), 셀 문단이 안쪽 표만 든 표 `no-anchor:nested-table-only` 1,
  그 밖 `no-anchor:no-caret`.)
- **공개 corpus**: 불일치 0, 표 불일치 0, 표 구조 23/29(행 24·열 23). 편집 golden은 복합 콘텐츠 표 3종(report-toc·ext-hwpxlib-table-scores·
  ext-pyhwpx-form-fields-spanning)의 행·열 추가·삭제 표본만 바뀌었다(거부 → 적용, exact undo·redo 확인). 셀 병합 표본은 그대로 거부다.
- 한/글에서 연 결과(경고 없음, 새 행·열 모양, 안쪽 표가 커진 바깥 셀 높이·쪽 수)는 아직 사람이 확인하지 않았다. 병합 표의 행·열(C3·C4)은 남았다.

## 2026-12-05 — 개체가 든 문단·빈 문단의 Enter(2단계 B)

- **바뀐 것**: 구조 규칙(`paragraphStructureViolation`)을 통과하지 못한 문단도 개체 문단 규칙(`paragraph_structure.ts`의
  `paragraphSplitAnalysis`)을 통과하면 caret `hp:t`마다 Enter를 연다. 개체(수식·그림·도형·표·차트·OLE, `hp:ctrl` 안 각주·미주·책갈피·
  번호)는 caret 쪽 문단으로 원문 그대로 옮기고, 필드 시작·끝 사이 caret과 구역·쪽 정의 앞 caret은 막는다. decoder가 같은 함수로
  `ViewerParagraph.structureSplit`을 채우고 capability·renderer가 같은 `anchorStructureGate`로 입력 surface마다 gate를 정한다. 경계 병합은
  글자 칸이 있고 표·그림이 없는 개체 문단끼리, 개체 문단 쪽이 글자로 끝나거나 시작할 때만 받는다. 빈 문단 anchor와 표 앞·뒤 caret의
  Enter는 원래 문단을 byte 그대로 두고 빈 문단 하나를 더한다. 복구 기록은 version 8(replay 검사: 개체는 바꾸기 전 fragment에 있던 원문만,
  개수는 늘지 않게). 측정은 글자 run이 없는 문단도 합성 caret에서 Enter를 시험한다.
- **실제 문서 12종(rhwp 샘플 제외)**: Enter 3,402 → 3,910/4,168(81.6% → 93.8%), 불일치 0, 표 구조 154/230 그대로, 표 불일치 0,
  글자 99.6% 그대로. `capability: PARAGRAPH_HAS_OBJECT` 350 → 14(필드 안·구역 정의 앞 caret 등), `TABLE_PARAGRAPH` 122 → 0,
  `capability: TABLE_PARAGRAPH` 52 → 2. 남은 Enter 거부는 글자 칸도 합성 caret도 없는 개체 문단 `NO_TEXT_OBJECT` 222, 첫 입력을 받지 못하는
  빈 문단 `EMPTY_PARAGRAPH` 8, 글자 막힘 12다.
- **공개 corpus**: 불일치 0(문단·표·각주). 편집 golden은 개체·구역 정의가 든 문단과 빈 run·여러 글자 칸 문단의 나눔·병합 표본만 바뀌었다
  (`paragraph` family 38종 가운데 해당 문단 표본, `sublist-structure`의 머리말 문단 2건: 거부 → 적용 또는 거부 사유 문구 변경, exact undo·redo 확인).
- 한/글에서 연 결과(수식 번호·그림 위치·빈 문단 줄 높이, 경고 없음)와 개체 옆 IME 조합은 아직 사람이 확인하지 않았다.
