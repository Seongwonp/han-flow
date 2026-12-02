# Han-Flow Third-Party Notices

기준일: 2026-07-27

이 문서는 Han-Flow의 HWP 5.0 통합에 직접 관련된 제3자 구성요소와 형식 고지를 기록한다.
V4 공개 배포 전 production dependency 전체 inventory를 별도로 생성해 이 문서를 확장한다.

## 배포 구성요소

### `@rhwp/core` 0.9.1

- 역할: HWP 5.0 read-only parser와 fixed-page SVG renderer
- 저작권: Copyright (c) 2025–2026 Edward Kim
- 라이선스: MIT
- 원 저장소: https://github.com/edwardkim/rhwp
- 배포 패키지: https://www.npmjs.com/package/@rhwp/core

MIT 라이선스 원문은 macOS 앱의
`Contents/Resources/licenses/rhwp-MIT.txt`에 포함한다. 0.9.1 WASM에 함께 빌드된 Rust crate·PDF 코덱·글꼴 자료 등의
제3자 고지(패키지의 `notices/`, 목록은 `THIRD_PARTY_LICENSES.md`)는 원문 그대로 `licenses/rhwp-notices/`에 포함한다
(`verify:notices`가 `THIRD_PARTY_LICENSES.md`를 대조).

### rhwp 한컴 PUA 표시 대체 표

- 역할: HWPX 화면에서 한컴 전용 사설 영역 기호(예: U+F03DA)를 표준 Unicode 글자로 표시
  (`src/core/document/hancom_pua_display.ts`, 원문·저장 bytes는 바꾸지 않음)
- 출처: rhwp `src/renderer/hancom_pua.rs`의 `VERIFIED_HANCOM_PUA_DISPLAY`
  (https://github.com/edwardkim/rhwp, commit `1a76570e833917d15817415a53c09ad61ab3203f`, v0.8.7)
- 추가 출처(commit `981ce66b4183b13c1a3b5907e04a8969c8c42034`, v0.9.1): `src/renderer/composer/pua_surface.inc.rs`의
  글자 겹치기 자릿수별 PUA 두 자리 번호 규칙(`pua_overlap_digit`·`pua_overlap_number_border`)과 사각 안 숫자 1–20
  (U+F02B1–U+F02C4) 텍스트 표면 대체(`text_surface_replacement`), `src/renderer/layout/paragraph_layout.rs`의
  `map_pua_bullet_char` U+F003B(↓)
- 저작권: Copyright (c) 2025–2026 Edward Kim
- 라이선스: MIT(위 `@rhwp/core`와 같은 원문 `rhwp-MIT.txt`)

### rhwp 수식 기호 표와 수식 script 문법

- 역할: HWPX 수식(`hp:equation/hp:script`)을 MathML로 그릴 때 명령 이름 → Unicode 기호 표와 대소문자 규칙
  (`src/core/document/equation_symbols.ts`), 토큰 나누기·붙여 쓴 명령 분리·첨자 operand 규칙(`src/core/document/equation_script.ts`)
- 출처: rhwp `src/renderer/equation/symbols.rs`·`tokenizer.rs`·`parser.rs`
  (https://github.com/edwardkim/rhwp, commit `1a76570e833917d15817415a53c09ad61ab3203f`, v0.8.7). 표는 옮겨 적고 일부 이름을 더했으며,
  해석기·MathML 생성은 TypeScript로 새로 작성. 붙여 쓴 부호 쌍(`+-`·`-+`·`<-`), `NOT`(다음 요소 하나만 부정), 붙여 쓴 Unicode
  연산 기호·그리스 이름 분리, 백슬래시 한 글자 토큰과 정체 전환, `rm`·`it` 지속과 `bold` 한 요소 적용, 여는 중괄호 없는 `}` 무시
  규칙은 rhwp main `981ce66b`(v0.9.1)의 `tokenizer.rs`·`document_script.rs`·`brace_recovery.rs`·`parser_commands.rs`·
  `parser_negation.rs`·`symbols.rs`를 참고
- 저작권: Copyright (c) 2025–2026 Edward Kim
- 라이선스: MIT(위 `@rhwp/core`와 같은 원문 `rhwp-MIT.txt`)

### rhwp 기호 글꼴(Wingdings) PUA 표시 대체 표

- 역할: HWP 쪽 글자 층과 HWPX 화면에서 기호 글꼴 사설 영역 글자(U+F020–U+F0FF, 예: U+F0E8)를 rhwp가 HWP 쪽 SVG에
  그리는 표준 Unicode 기호로 표시(`src/core/document/hancom_pua_display.ts`의 `SYMBOL_FONT_PUA_DISPLAY`, 원문·저장 bytes는
  바꾸지 않음)
- 출처: rhwp `src/renderer/layout/paragraph_layout.rs`의 `map_pua_bullet_char` 기본 PUA 분기
  (https://github.com/edwardkim/rhwp, commit `1a76570e833917d15817415a53c09ad61ab3203f`, v0.8.7의 48개 항목). 2026-12-01에 앱이 쓰는
  `@rhwp/core` 0.9.1이 SVG에 그리는 71개 항목으로 맞춤(원 숫자 22개·U+F0FA 추가, U+F06D·U+F0A1 변경)
- 저작권: Copyright (c) 2025–2026 Edward Kim
- 라이선스: MIT(위 `@rhwp/core`와 같은 원문 `rhwp-MIT.txt`)

### rhwp 문단 번호 계산 규칙

- 역할: 개요·번호 문단의 번호 글자 계산(`src/core/document/paragraph_numbering.ts`: 번호 정의 id 하나를 계수기로 공유, 하위 수준
  초기화, `^n`·`^N` 수준 경로 토큰, 정의 없는 개요의 기본 모양). 코드는 옮기지 않고 규칙만 Han-Flow 말투로 새로 썼다
- 출처: rhwp `src/renderer/layout.rs`·`src/renderer/utils.rs`의 번호 계산(https://github.com/edwardkim/rhwp, main `981ce66b`, v0.9.1)
- 저작권: Copyright (c) 2025–2026 Edward Kim
- 라이선스: MIT(위 `@rhwp/core`와 같은 원문 `rhwp-MIT.txt`)

## 개발 전용 구성요소

### `kordoc` 4.2.7

- 역할: parser bake-off와 semantic structure 비교 oracle
- 저작권: Copyright (c) 2026 chrisryugj
- 라이선스: MIT
- 원 저장소: https://github.com/chrisryugj/kordoc
- production 앱 포함 여부: 포함하지 않음

## 테스트 fixture

`tests/fixtures/public/external/`의 HWPX 28종은 한/글(Hancom Office Hangul)로 저장된 공개
테스트 파일을 원본 그대로 복사한 것이다. 각 파일의 출처 URL·commit·SHA-256은
`tests/fixtures/public/hwpx_corpus_manifest.json`에 기록한다. 배포 앱에는 포함하지 않는다.

### `neolord0/hwpxlib` testFile 15종

- 라이선스: Apache License 2.0
- 원 저장소: https://github.com/neolord0/hwpxlib (commit `f9fd225`)
- 대상: `ext-hwpxlib-*.hwpx`

### `airmang/python-hwpx` hancom_saved 13종

- 저작권: Copyright 2025-2026 airmang
- 라이선스: Apache License 2.0
- 원 저장소: https://github.com/airmang/python-hwpx (commit `7d5ce2b`)
- 대상: `ext-pyhwpx-*.hwpx`
- NOTICE: "This product includes software developed by airmang. Licensed under the Apache
  License, Version 2.0."

## HWP 공개 문서 고지

본 제품은 한글과컴퓨터의 한/글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.

“한글”, “한컴”, “HWP”, “HWPX”는 각 권리자의 상표일 수 있습니다. Han-Flow는
한글과컴퓨터와 제휴하거나 한글과컴퓨터의 후원 또는 보증을 받은 제품이 아닙니다.

## Han-Flow

Han-Flow 자체 소스 코드는 Apache License 2.0에 따라 배포한다. 라이선스 원문은 저장소의
`LICENSE`와 macOS 앱의
`Contents/Resources/licenses/Han-Flow-Apache-2.0.txt`에 포함한다.
