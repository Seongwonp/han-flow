# Han-Flow 기술 아키텍처

기준일: 2026-09-28

Han-Flow는 HWPX flow renderer, HWP fixed-page renderer와 제한적 HWPX 편집 계층을
Windows·macOS·Linux 공통 Electron 44 shell에 연결한다. production 경로는 읽기·검색·PDF뿐 아니라
main process가 소유하는 편집 session, transaction 기반 Undo/Redo, 구조별 loss policy와
검증형 Save As를 함께 관리한다. HWP는 계속 읽기 전용이며 HWPX 편집은 source package와
command layer를 화면용 `ViewerDocument`와 분리해 원본 package 보존 경계를 유지한다.

## 파이프라인

```text
OS file open / drag-and-drop / file dialog
  → Electron main process (창별 경로 허용목록)
  ├─ HWPX → HwpxPackageReader → decoder worker → ordered XML → flow ViewerDocument → block pagination
  └─ HWP  → size/CFB magic → dedicated Web Worker → @rhwp/core WASM
                                                    → FixedPageDocument
                                                    ├─ sanitized page SVG image
                                                    └─ positioned text run layer
  → shared React zoom / page virtualization / PDF shell
```

parser는 React와 CSS를 모르고 renderer는 ZIP/XML을 해석하지 않는다. 길이는 문서 모델에서
HWPUNIT 정수로 유지하고 화면 경계에서만 CSS px로 변환한다. 동일 입력은 source 위치 기반의
결정적 ID를 만들어 테스트와 캐시가 재현 가능해야 한다.

HWPX의 read-only와 editing source package는 같은 ZIP metadata preflight를 사용한다. ordered
XML parser 앞에서는 depth·node·text 예산과 DOCTYPE 금지를 적용한다. `BinData`는 순차적으로
읽으며 원본 byte와 raster header의 decoded dimension·pixel 예산을 함께 누적한다. 예산 초과나
손상 raster header는 renderer image decode 전에 importer의 구조화된 HWPX 오류로 끝난다.

## V3 편집 경계

V3는 `ViewerDocument`를 저장 원본으로 사용하지 않는다. HWPX의 모든 ZIP entry와 알 수 없는
XML을 보존하는 `SourcePackage`, command·transaction·selection을 가진
`EditableDocument`, 기존 `ViewerDocument` projection을 분리한다.

```text
SourcePackage → EditTransaction → EditableDocument
                                      │
                                      ▼
                              ViewerDocument projection
                                      │
                                      ▼
                         pagination / renderer / PDF
```

조합 중인 paragraph input surface는 browser가 소유하고 `compositionend`에서 한 transaction을
commit한다. 저장은 같은 디렉터리의 임시 package를 다시 열어 검증한 뒤 목적지에 원자적으로 게시한다. 세부 모델,
기존 코드 폐기 판정과 품질 관문은
[V3 HWPX 편집 조사와 구현 전략](v3_editing_strategy.md)에 기록한다.

V3-1에서 `HwpxSourcePackage`를 구현했다. ZIP central directory를 먼저 검사해 절대 경로,
`..`, 역슬래시, NUL, duplicate, encrypted entry, 미지원 compression과 개수·개별·전체
압축 해제 크기 초과를 거부한다. 허용된 entry는 원본 순서, uncompressed bytes, CRC와
stored/deflate 방식을 source snapshot에 보유한다. `mimetype`은 정확한
`application/hwp+zip` bytes와 stored 방식을 모두 요구한다.

identity writer는 이 snapshot만 재패킹한다. ZIP timestamp나 압축 결과 bytes 자체는 동일성
기준이 아니며, entry 순서·경로·compression·CRC와 각 uncompressed content SHA-256을
재개봉 후 비교한다. V3-1 시점에는 이 writer를 사용자 저장 IPC에 노출하지 않았다.

편집 command(text·글자/문단/셀 모양·문단 구조·표 구조)는 모두 section·header.xml을 원문 byte 범위를 보존하는 source tree
(`source_tree.ts`)로 읽어 node 연산으로 고친다. tree는 `xml_scan.ts`의 tokenizer(`iterateXmlTokens`) 하나로 element·text·
comment·PI·CDATA·선언 node를 만들고, 각 node가 원문 범위와 dirty 표시를 들고 있다. serializer는 dirty가 아닌 연속 형제를 원문
한 구간으로 복사하고 바뀐 node만 다시 쓰므로 target 밖의 tag·attribute 표기·공백·unknown node는 byte 단위로 유지된다.
attribute는 따옴표를 인식해 읽고(entity 해석) 쓸 때 escape한다(`readTagAttribute`·`writeTagAttribute`·`setSourceAttribute`).
command는 package revision, `${sectionPath}#hp:t:N` anchor(source tree의 N번째 `hp:t`, viewer decoder의 `sourceOrdinal`과 같은 순서)와
DOM과 같은 UTF-16 범위를 검증한다. 복합 자식, 잘못된 entity, 비 UTF-8 XML, surrogate pair 중간 범위와 stale revision은 수정하지 않고
conflict로 끝낸다.

- text: anchor의 `hp:t`에서 편집 범위에 걸친 text node만 바꾼다(inline `hp:tab`·`hp:lineBreak`·entity 원문 표기 보존).
- 글자·문단·셀 모양: `hp:run`·`hp:p`·`hp:tc`를 부모 관계로 찾아 reference attribute를 바꾸고, 복제한 `hh:charPr`·`hh:paraPr`·
  `hh:borderFill`을 header.xml tree의 collection 끝에 붙인다.
- 문단 분할·병합·여러 문단 범위 치환: `hp:p`·`hp:run`·`hp:t` node로 교체 fragment를 만들고, fragment에 해당하는 형제 node를 조각 tree로 바꾼다.
- 표 행·열 추가/삭제, 셀 병합·분할: `hp:tc`·`hp:tr`·`hp:tbl`에서 topology를 검사하고, 표 node를 작업용 tree로 복제해
  `rowCnt`/`colCnt`·주소·크기 attribute와 행·셀 node를 고친 교체 fragment로 표 node를 바꾼다.

inverse는 바뀌기 전 원문(tag·fragment·지운 text의 원문 표기)을 들고 있어 실행 취소가 원래 bytes를 복원한다. section·header tree는
package 객체별 cache(`package_trees.ts`)에 있고, tree를 고친 command가 새 package로 옮기므로 연속 편집은 entry를 다시 parse하지 않는다.
V3-2부터 tree 전환(2026-09-29 text ~ 2026-10-06 표 구조) 전까지는 command마다 XML 문자열을 다시 훑어 offset 범위를 문자열로 이어 붙이는 patch 경로를 썼다
(전환 과정과 그 경로의 잠재 버그는 [편집 코어 tree 모델 전환 계획](editing_core_refactor_plan.md) 참고).

`saveHwpxAs`는 목적지와 같은 directory의 `wx` 임시 파일에 package를 쓰고 `fsync`한 다음,
source package identity와 기존 Han-Flow decoder, semantic verifier를 다시 통과시킨 뒤에만 게시한다.
2026-09-28 기준 게시 정책은 다음과 같다.

- 원본과 열린 편집 session의 원본은 경로와 `dev`·`ino` 비교로 항상 거부한다.
- 저장 대화상자에서 교체를 확인하지 않았으면 hard link(`link`)로 게시한다. 확인 뒤 같은 이름이
  생겼다면 OS가 `EEXIST`로 원자적으로 거부한다. 성공하면 임시 이름만 지운다.
- 교체를 확인했으면(`overwrite`) 게시 직전에 정책을 다시 확인하고 `rename`으로 원자 교체한다.
- hard link를 지원하지 않는 파일 시스템(exFAT·FAT32·일부 SMB)에서는 재확인 후 `rename`으로
  물러서며, 확인과 rename 사이의 짧은 경쟁 구간이 남는다.
- POSIX에서는 게시 뒤 디렉터리를 `fsync`한다. 게시 파일 권한은 umask를 적용한 기본값이다.
- 목적지 판정은 `lstat`을 사용해 심볼릭 링크·폴더를 대화상자 단계에서 거부한다.
- PDF 내보내기도 같은 원자적 쓰기 도우미와 원본 보호를 사용한다.
- 저장 중 앱 process가 강제 종료되면 목적지 폴더에 `.<이름>.han-flow-<UUID>.tmp`가 남을 수 있다. 같은 폴더에 다시
  저장(HWPX·PDF)할 때 이름이 정확히 그 모양이고, 링크가 아닌 일반 파일이며, 1시간(`STALE_SAVE_TEMPORARY_AGE_MS`)보다
  오래됐고, POSIX에서는 지금 사용자 소유인 것만 지운다(`removeStaleSaveTemporaries`). Windows `fs.Stats`는 소유자를 주지 않아
  이름·종류·나이로만 고른다. 정리 실패는 저장에 영향을 주지 않는다.

V3-3의 `EditTransaction`은 base revision, command 배열, 전후 selection, `inputType`과
composition ID를 가진다. command는 순서대로 immutable package에 적용하며 중간 command가
실패하면 부분 package를 반환하지 않는다. 성공 transaction은 역순 inverse command와
`LossReport`를 만들고, 수정된 `HwpxSourcePackage` 자체를 기존 decoder의
`HwpxReadablePackage` 계약으로 다시 projection할 수 있다.

`HwpxEditHistory`는 package snapshot을 저장하지 않고 forward/inverse transaction만 최대
100 entries, 추정 8 MiB로 제한한다. 연속 타이핑은 같은 input type·text anchor, selection
연속성과 1초 이내 시간 창이 모두 맞고 composition 밖일 때만 묶는다. savepoint 직후에는
grouping하지 않아 undo가 저장 상태를 건너뛰지 않는다. dirty 판정은 계속 증가하는 package
revision이 아니라 logical state ID와 savepoint ID를 비교한다.

2026-09-01부터 history entry는 package delta와 함께 구조별 loss policy의 전후 상태도 가진다.
command는 본문 텍스트, 글자 모양, 문단 모양, 문단 구조로 분류하며 연속 입력 grouping은 구조
집합을 합친다. undo는 entry의 이전 정책, redo는 이후 정책을 복원하므로 취소된 편집이 저장
안내에 남지 않는다. 이 정책은 source path나 본문 없이 구조 kind와 안정적인 notice code만
노출한다. 손대지 않은 package 내용은 `preserved`, 수정 구조는 `targeted-source-edit`이며 문단
구조만 호환성 `review`, 나머지는 `low`다.

Sprint 2부터 `EditorSelection`은 section 하나와 독립적인 anchor/focus text node ID·UTF-16
offset을 가진다. 코어는 ordered `hp:t` 순서로 여러 run 범위를 정규화하고 역방향 여부를
보존하며, 없는 anchor와 surrogate pair 중간 offset을 거부한다. 같은 문단의 renderer surface는
run 경계의 Shift+방향키 selection을 이 모델로 확장한다. cross-run 입력은
첫 run의 선택 꼬리에 새 text를 넣고 중간 run 전체와 마지막 run의 선택 머리를 비우는 command
배열로 main에 보내며, 한 transaction으로 undo/redo한다. 빈 `hp:t`와 run style 구조는 손실 방지를
위해 유지한다. 2026-08-22부터 공통 paragraph editing host가 native pointer drag selection을 모델
selection으로 읽으며, 같은 section의 최상위 문단은 scope를 공유하고 표 셀 문단은 cell별 scope로
격리한다. 글자 style command는 아직 한 run 범위만 적용한다.

V3-4에서 source package와 history의 실제 소유자를 renderer가 아닌 main 쪽으로 확정했다(지금은 아래 "편집 worker"처럼
창별 편집 worker thread가 소유하고 main은 session 목록·상태 거울만 둔다). 각
`webContents.id`에는 하나의 무작위 session ID만 연결되고 commit은 sender별 queue에서
직렬 실행된다. renderer는 source ZIP bytes나 revision을 소유하지 않으며 text node ID,
UTF-16 diff와 전후 selection만 보낸다. 창 종료나 새 문서 열기에서는 session을 폐기한다.

`ViewerText.sourceAnchor`는 section path와 ordered XML의 `hp:t` ordinal로 만든 결정적 ID다.
React의 `plaintext-only` surface는 composition 동안 browser DOM을 그대로 두고,
`compositionend`에서 한 transaction을 main에 보낸다. projection 응답이 돌아오기 전에는
낡은 React text로 DOM을 덮어쓰지 않으며 마지막 응답 뒤 selection을 복원한다. 현재 editable
surface는 최상위 text 문단의 source anchor별 run과, 모든 문단이 단일 run인 안전한 일반 body cell에
적용된다. 여러 run은 별도 surface로 source style을 유지하고 좌우 경계 navigation으로
연결한다. measurement tree, continuation 표 조각과 HWP fixed page에는 적용하지 않는다(머리말·꼬리말·각주·미주와
표만 든 문단의 표 앞·뒤 글자는 2026-10-14부터 아래 "표 앞·뒤 caret과 subList 글자"의 surface를 받는다).

V3-4 Save As는 renderer에 경로나 writer 단계를 조합할 권한을 주지 않는다.
`editing:saveAsDialog` 하나가 sender/session을 검증하고 Preview stale 경고, 네이티브 목적지
선택, `EditingSessionManager.saveAs`를 순서대로 수행한다. save manager는 sender별 transaction
queue에 저장을 넣어 진행 중 edit와 경쟁하지 않게 하며 `saveHwpxAs`가 성공한 뒤에만
`HwpxEditHistory.markSaved()`를 호출한다. 기존의 무제한 `dialog:saveFile`과
`dialog:confirmSave` preload API는 제거했다.

저장 확인창과 dirty 종료창은 session history의 현재 `HwpxSaveLossPolicy`를 읽어 실제 변경된
구조만 열거한다. Preview는 편집 구조가 남아 있고 entry가 존재하면 `stale`, 원문 상태로 undo한
경우 `current`, 원래 entry가 없으면 `omitted`다. 검증 저장 결과도 같은 policy snapshot을 반환해
renderer 완료 상태가 확인창과 다른 설명을 만들지 않게 한다.

2026-09-01 renderer 상태는 `useRendererState` 아래 세 reducer로 분리했다. document slice는
`ViewerDocument`·fixed-page document·열기 진행과 진단·font projection을, viewer slice는 zoom·
virtual range·검색·PDF·layout 측정을, editing slice는 session history 표시·selection·pending·
사용자 안내를 소유한다. `App`은 typed setter adapter만 사용하므로 한 slice의 field update가 다른
slice를 암묵적으로 초기화하지 않는다.

IME 조합 여부는 keydown과 문서 교체 요청에서 React render보다 먼저 확인해야 하므로 별도의
`EditingImeTransientState`가 소유한다. 이 객체에는 composing flag, 최신 session/pending의 read-only
mirror와 session-local transaction sequence만 있고 문서 model이나 source text는 없다. 새 문서를
열 때 즉시 reset하며 reducer state와의 독립성, pending 함수 전이와 reset을 단위 테스트한다.

화면 조합도 같은 날짜에 `ViewerToolbar`, `ViewerStage`, `ViewerPageStack`, `ViewerStatusBar`로
분할했다. toolbar와 ribbon은 편집 command callback을 props로만 받고 IPC를 호출하지 않는다.
stage는 loading/error/empty 경계, page stack은 HWP/HWPX format metadata·zoom·virtual spacer,
status bar는 revision·진행률·진단 표시만 소유한다. `App`은 문서 열기와 편집 command의 비동기
orchestration 및 page content 조합에 집중한다. IME DOM lifecycle은 이미 분리된
`ParagraphInputSurface`에 남아 shell 재렌더가 composition buffer를 소유하지 않게 한다.

Sprint 3의 첫 글꼴 편집은 새 font-face writer가 아니다. decoder가 이미 projection한 HANGUL
font-face ID 목록을 ribbon에 제공하고, character style command는 선택된 ID가
`Contents/header.xml`의 HANGUL collection에 실제 존재하는지 다시 검증한다. 성공하면 기존
charPr 복제·signature deduplication·reference 교체와 inverse 경로를 사용한다. 시스템 font 목록과
family 문자열은 command에 들어가지 않으므로 renderer가 임의 package font를 만들 수 없다.

dirty 문서 교체와 종료도 동일한 main 경계를 사용한다. renderer의 dialog·drop·Finder
`file:open` 경로는 새 import 전에 `editing:resolveDirty`를 호출하고, main의 BrowserWindow
`close` handler는 renderer가 응답할 수 없는 앱 종료(macOS `⌘Q`)와 창 닫기를 직접 보호한다. 여러 창이
열려 있으면 닫히는 그 창을 dialog 부모와 close 대상으로 사용한다. renderer는 마지막 한글 음절을 약 450ms 입력 칸에 묶어 두었다가
commit하므로, `close` handler는 dirty를 보기 전에 `editing:flushInput`(`ipc_guard.ts`의 `createRendererRequest`, 1초 제한)으로
남은 입력을 반영하게 하고 답(`editing:inputFlushed`, 보낸 그 webContents·같은 요청 id만 받음)이 온 뒤 dirty를 다시 본다
(`window_close.ts`). renderer는 남은 글자를 곧바로 commit 요청으로 보내고(앞선 편집 command가 오래 걸려도 main이 제한 시간 안에
dirty를 보게), `runAfterInput`으로 그 commit과 앞선 편집 command가 끝난 뒤 답한다. 시간 초과·renderer
비정상 종료면 기다리지 않고 그때 상태로 이어 가며 경고를 남긴다. dirty면 반영한 commit까지 복구 기록을 내린 뒤 확인을 띄운다.
문서 교체(`file:open`·drop·열기)는 renderer가 같은 `runAfterInput` 뒤에 `editing:resolveDirty`를 부른다. 선택지는
Save As, discard, cancel이며 Save As는 위와 같은 검증 writer를 재사용한다.

비동기 결정을 기다리는 동안 반복 close는 `resolvingClose`로 막지만, 결정 후 호출하는 두
번째 close는 `closeApproved`가 우선해 통과해야 한다. 앱 종료 요청을 처음 막은 경우에는
BrowserWindow `closed` 뒤 `app.quit()`을 재개해 macOS Dock에 빈 프로세스가 남지 않게 한다.

paragraph style의 `heading`은 header의 bullet 문자 또는 numbering `paraHead` pattern과
결합한다. decoder가 동일 문단 목록 안에서 번호를 증가시켜 `ViewerParagraph.marker`를 만들고,
renderer는 marker를 본문 앞에 읽기 전용 텍스트로 표시한다. 현재 문자 bullet과 DIGIT 번호를
지원하며 다른 번호 체계는 원문 format 정보를 모델에 보존한 뒤 후속 formatter에서 확장한다.
문단 margin과 line spacing은 직접 자식뿐 아니라 paraPr 안 모든 `hp:switch`의 `hp:case`와
fallback `hp:default` 안에서도 읽어 동일한 `ViewerParaStyle`로 정규화한다. 각 `hh:margin`의 단위는
`src/core/document/paragraph_margin_units.ts`가 그 node의 조상 경로만으로 정한다: HwpUnitChar namespace
`hp:case` 안이면 실제 HWPUNIT, `hp:default` 안이나 직접 자식이면 2배 값, 다른 namespace `hp:case` 안이면 단위를
모르는 node다. viewer는 HwpUnitChar case를 먼저, 없으면 문서 순서상 첫 2배 node를 읽는다. 문단 모양 command는
같은 판정으로 case(×1)·default(×2)·직접(×2) representation을 모두 고치고 줄 간격(PERCENT)은 모든 representation을
같은 값으로 맞추며, 단위를 모르는 representation에 여백·줄 간격이 있으면 원본을 바꾸지 않고 거부한다.

문단 모양 command는 run 내부가 아니라 `paraPrIDRef`만 교체하므로 `hp:t` 안의 `hp:tab`을
수정하지 않는다. 원본 paraPr를 복제할 때 `tabPrIDRef`와 `hh:heading`의 raw 구조를 불변식으로
비교하고 하나라도 달라지면 적용을 중단한다. decoder는 `tabPrIDRef`를 `ViewerParaStyle.tabPrId`로
투영해 저장 후 검증할 수 있게 하며, 목록 marker projection은 복제된 heading을 그대로 사용한다.
이 계약은 기존 탭·목록의 보존만 뜻하며 탭 정의나 bullet·numbering definition 편집을 허용하지 않는다.

구역의 첫 `hp:colPr`은 `ViewerSection.columnLayout`, 그 뒤 최상위 문단 안 `hp:colPr`은 그 문단의
`ViewerParagraph.columnLayout`(구역 중간 새 다단 영역)으로 type(`NEWSPAPER`·`BALANCED_NEWSPAPER`·`PARALLEL`), layout
(`LEFT`·`RIGHT`·`MIRROR`), 단 개수, 동일 너비 여부, 공통 간격, 단별 너비·간격(`hp:colSz`, 예전 생성기의 `hp:col`도 읽는다)과
구분선(`hp:colLine` 종류·굵기·색)으로 정규화한다. 머리말·꼬리말·`hp:subList` 안 정의는 보지 않는다. 잘못된 단 개수는 모델에 넣지
않고 `HWPX_INVALID_COLUMN_LAYOUT`을, 평행 다단은 근사 배치임을 알리는 `HWPX_PARALLEL_COLUMN_APPROXIMATED`를, 서로 다른 너비
선언 수가 단 개수와 다르면 `HWPX_COLUMN_DEFINITION_INCOMPLETE`를 남긴다.

단 기하는 순수 함수(`viewerColumnWidths`, `src/core/layout/column_layout.ts`)가 pagination·renderer·PDF에 같이 쓴다.
같은 너비는 `(본문 폭 - 전체 간격) / 단 수`, 서로 다른 너비는 `hp:colSz` 너비·간격(한/글은 합이 32768인 비율 값) 합을 본문 폭에
맞춰 늘리거나 줄이고 모자란 선언은 평균 너비로 채운다. `columnRects`는 흐름 순서(0번이 첫 단)의 단 범위를 주고, `RIGHT`와 짝수 쪽
`MIRROR`는 첫 단을 본문 오른쪽 끝에 붙여 단 뒤 간격을 왼쪽으로 둔다. `columnSeparators`는 이웃한 단 사이 간격 한가운데다.

pagination(`paginateViewerSection`)은 쪽마다 다단 영역 목록을 들고 흐름 순서로 단을 채운다. 배치(`LEFT`·`RIGHT`·`MIRROR`)는
흐름을 바꾸지 않고 renderer가 단 위치만 바꾸므로 쪽 번호를 모르는 section 단위 pagination이 그대로 유지된다.
- 단 나눔과 측정값이 있을 때 원본 줄 배치가 위로 되돌아가는 문단은 다음 단(마지막 단이면 다음 쪽)으로 간다. 화면 높이 때문에
  이미 다음 단·쪽으로 넘쳤으면(`spilled`) 원본의 다음 단 시작은 지금 단이 받아 넘친 몇 문단만 든 단을 만들지 않는다.
- 새 다단 정의 문단은 같은 쪽 앞 영역 아래에서 새 영역을 시작한다(쪽 나눔이나 원본 새 쪽이면 다음 쪽 위). 닫히는 영역은
  `balancedColumnStarts`로 단 높이를 맞추고(문단 경계, 가장 높은 단이 가장 낮아지는 나눔) 그 높이에서 새 영역이 시작한다. 배분
  다단은 구역 끝 쪽에서도 맞춘다. 단 나눔·원본 줄 배치로 단을 넘긴 영역, 각주가 놓인 영역, 평행 다단은 맞추지 않는다.
- 평행 다단의 마지막 단 단 나눔은 같은 쪽 가장 긴 단 아래에 같은 다단의 새 영역(줄)을 연다. 넘치는 글은 일반 다단처럼 흐른다.
- 같은 쪽 아래 영역의 빈 단은 block이 들어갈 때까지 다음 단·쪽으로 넘겨 글이 쪽 밖으로 나가지 않는다.
- 결과 쪽은 영역이 하나면 이전처럼 `columns`·`columnLayout`(한 단이면 둘 다 없음), 여럿이면 `regions`(위 끝 `top`, 뒤 영역이
  이어지는 영역의 `height`)다. `pageColumnRegions`가 두 모양을 영역 목록으로 바꾼다. 각주 칸은 마지막 영역의 단 수를 따르고 단이
  줄면 남는 칸 각주를 마지막 칸에 모은다. 개체 띠는 영역마다 그 영역 기준으로 옮겨 비운다(`regionPageBands`).

측정 DOM(`MeasurementSection`)은 다단 정의가 같은 연속 block 묶음(`columnMeasurementGroups`)을 그 영역 첫 단 너비로 재
`blockHeights`·`tableRowHeights`에 두고, 첫 단과 너비가 다른 단이 있으면 그 너비로 한 번 더 그려(`data-measure-variant`)
`LayoutMeasurements.columnHeights[단 너비]`에 둔다. pagination은 단 너비가 첫 단과 다르면 그 값을 먼저 쓴다. 같은 너비 다단 하나뿐인
section은 이전과 같은 DOM 하나다. renderer(`ViewerColumnFlow`)는 영역마다 단 범위로 grid track(단과 그 사이 간격)을 만들고 단을
`grid-column`으로 놓되 DOM은 흐름 순서라 글 선택·caret 이동·PDF 글 순서가 흐름 순서다. 구분선은 영역 안 절대 위치 세로선이다.
원본 위치 개체의 단 기준 가로 위치(`horzRelTo="COLUMN"`)와 문단 기준 개체는 block이 놓인 영역·단의 범위를 쓴다
(`PageObjectLayer`, 쪽 번호로 `MIRROR` 방향을 정한다).

표 셀 text와 구조 편집 조건은 분리한다. pagination fragment를 제외한 모든 셀에서 source anchor만으로
이루어진 문단은 `TABLE_CELL_TEXT` context가 되어 text 입력·삭제·치환을 허용한다. 구조 command(행·열
추가/삭제, 병합·분할, 셀 style, 문단 나눔·병합)는 `cellStructureEditable`인 셀, 즉 병합·rowSpan·
columnSpan·반복 머리글이 아니고 모든 문단이 단일 text run인 body cell에서만 열리며 이런 셀의 문단은
cell별 range scope를 공유한다. 그 밖의 셀은 문단별 range scope를 받아 문단을 넘는 선택을 막는다. core paragraph locator는
`hp:tc > hp:subList > hp:p` ancestry와 header·cellSpan을 다시 검증한 뒤 같은 subList의 direct
paragraph만 범위 치환·분할·병합 대상으로 사용한다. 다른 cell이나 머리말·꼬리말 subList를
가로지르는 요청은 renderer scope와 core source 검사 양쪽에서 차단한다.

문단 구조 command(Enter 분할·경계 병합·여러 문단 범위)를 받을 수 있는 문단의 규칙은
`src/core/editing/paragraph_structure.ts` 하나에 있다. 문단 자식은 `hp:run`·`hp:linesegarray`, 각 run은 직속 `hp:t`
하나와 그 안의 `hp:lineBreak`·`hp:tab`뿐이어야 한다. 편집 코어(`paragraph_patch.ts`)는 source tree에, viewer decoder는
ordered XML에 같은 함수를 적용하고, decoder는 위반 사유를 `ViewerParagraph.structureBlock`(`PARAGRAPH_HAS_OBJECT`·
`PARAGRAPH_COMPLEX_RUN`)으로 남긴다. capability는 이 값으로 문단 구조를 막고, 막힌 문단 쪽 경계 병합과 그 문단을
가로지르는 여러 문단 범위도 막는다(막힌 문단은 문단 하나 scope, 그 뒤 문단은 새 구간 scope). renderer는
`topLevelParagraphStructure`·`cellParagraphStructure`로 같은 gate와 scope를 받아 Enter·Backspace·Delete를 코어에 보내지
않고 상태 막대에 이유를 알린다. 글자 입력·삭제와 글자·문단 모양은 그대로 허용한다.

표 셀 모양 command는 선택 anchor에서 `hp:tc` ancestry를 다시 찾고 header·cellSpan을 검증한다.
선택 셀이 참조하는 `hh:borderFill`을 새 ID로 복제한 뒤 단색 `hc:winBrush`와 사방 border 속성만
수정하고, 해당 `hp:tc`의 `borderFillIDRef`만 교체한다. 공유 원본 style과 다른 셀은 그대로
유지한다. header collection 삽입과 section reference 교체는 하나의 transaction이며 inverse가
두 entry의 원래 tag·fragment를 보관한다. 동일한 결과 style이 이미 있으면 새 정의를 만들지 않고
재사용한다. 불완전한 fill/border, 머리글·병합 셀은 renderer capability와 core 검사에서 차단한다.

첫 표 구조 command는 현재 body 행 아래에 빈 행을 추가한다. core는 표의 `rowCnt`·`colCnt`, direct
row/cell 수, 모든 `cellAddr`, `cellSpan=1`, 단순 text-only 셀을 서로 대조해 직사각형 표만 허용한다.
선택 행의 cell 크기·margin·borderFill과 문단·글자 모양을 복제하되 `hp:t` 내용과 stale
`linesegarray`는 제거한다. 새 행 이후의 `rowAddr`, table `rowCnt`와 `hp:sz` 전체 높이는 같은
table fragment transaction에서 갱신한다. decoder는 table 높이를 host 문단 layout의 하한으로
사용해 stale line segment가 새 행을 가리지 않게 한다. 고유 ID를 가진 row/cell, 중첩 표·이미지·제어 문자가 있는 표는 복제하지
않는다. command·inverse(`patch-table-fragment`)는 표 원문 전체 대신 바꾸기 전 표 원문의 UTF-16 길이·SHA-256과 원문 대비
변경 조각(`[offset, 지울 길이, 넣을 원문]`)만 담는다. 조각은 작업용 표 tree의 dirty node에서 바로 얻으므로(`sourceTreeEdits`)
바뀐 tag 안의 글자·새 행·지운 행만 남는다. 적용은 현재 표 원문이 길이·SHA-256과 같을 때만 조각을 적용해 교체 fragment를 만들고,
inverse는 그때 지운 원문을 담은 반대 조각이라 section의 다른 콘텐츠는 건드리지 않고 원래 bytes로 되돌린다. 약 200 KiB 표에서
가운데 행 추가의 history 항목은 847 KB → 11 KB, 복구 기록 commit record는 459 KB → 6 KB다(`table_record_size.test.ts`).
표 원문 두 벌을 담는 이전 형식 `replace-table-fragment`는 복구 기록 version 1을 읽기 위해 적용만 남겨 두었다.

행 삭제도 같은 topology 검사와 table fragment command를 사용한다. 삭제할 row의 높이를
`hp:sz`에서 빼고 뒤쪽 주소를 당긴다. 삭제된 anchor로는 inverse가 표를 다시 찾을 수 없으므로,
다음 body 행 첫 text(마지막 행이면 이전 body 행)의 변경 후 ordinal을 미리 계산해 selection과 inverse
locator로 함께 전달한다. undo는 원래 table과 selection을 복구하고 redo는 다시 살아남은 anchor를
사용한다. 반복 머리글과 마지막 하나뿐인 body 행은 삭제하지 않는다.

### 표 앞·뒤 caret과 subList 글자 (2026-10-14)

표만 든 본문 문단의 규칙은 `src/core/editing/table_caret.ts` 하나에 있다. `hs:sec` 직속 문단이고, 자식은 `hp:run`·`hp:linesegarray`·공백,
run 자식은 `hp:tbl`(문단 전체에 하나)·`hp:t`·구역/쪽 정의(`hp:secPr`·`hp:ctrl`과 run에 바로 둔 `hp:header`·`hp:footer`·`hp:colPr`·
`hp:pageNum` 등)·공백뿐이며 `hp:ctrl` 안에 각주·미주·필드 시작/끝이 없어야 한다. 표보다 앞(뒤)에 `hp:t`가 없으면 그쪽에 합성 caret
anchor `${sectionPath}#hp:p:${paragraphOrdinal}:table-before|table-after`(`empty_paragraph_anchor.ts`)를 연다. 편집 코어(source tree)와
viewer decoder(ordered XML, 접근자만 다르다)가 같은 함수를 쓰고 `text_ordinal_agreement.test.ts`가 공개 corpus에서 두 목록이 같은지 본다.

- 첫 입력(`text_patch.ts`의 `applyTableCaretText`)은 표가 든 run 안 표 바로 앞(뒤)에 `<hp:t>…</hp:t>`를 넣고 transaction이 selection을 새
  `#hp:t:N`으로 옮긴다. inverse는 빈 문단과 같은 `removeCreatedText`이고, 지우기 전 그 `hp:t`가 표 앞·뒤 어느 쪽인지 보고 같은 합성 anchor를
  되돌려 준다(원래 bytes 복원). 합성 caret은 빈 문단 anchor처럼 0 위치 caret만 받는다(`isSyntheticCaretAnchorId`).
- decoder는 표 content 앞·뒤에 빈 합성 text를 두되 표 id(`…:tbl${n}`)는 합성 text를 빼고 센 위치로 정해 caret 유무로 표 id가 바뀌지 않는다.
- capability는 표 하나와 anchor 있는 글자만 든 본문 문단(`tableParagraphTexts`)의 글자를 `TOP_LEVEL_TEXT`·`tableParagraph`로 열고, 글자마다
  범위 scope를 따로 둔다(표를 사이에 둔 범위 치환을 만들지 않는다). 문단 구조와 글자 모양은 `TABLE_PARAGRAPH`(표와 같은 run이라 코어도 `복합 run`으로
  거부), 합성 caret은 문단 모양도 막는다. 표 셀은 전처럼 `tableContexts`가 다룬다.
- 편집 화면은 표 문단에서 표를 셀 편집과 함께 그리고 글자만 입력 surface로 바꾼다. 아직 빈 caret은 문단 왼쪽 여백의 흐름 밖 좁은 칸
  (`.viewer-table-caret`)으로 그려 편집 모드 쪽 배치가 보기 모드와 같다. pagination이 표를 쪽마다 나누면 표 앞 content는 첫 조각에만, 표 뒤
  content는 마지막 조각에만 둔다(같은 anchor의 입력 칸이 두 번 나오지 않는다).

각주·미주 본문(`hp:footNote`·`hp:endNote`의 `hp:subList`)은 decoder가 section 안 `hp:t` 순번 anchor를 붙여 각주는 번호 표시
자리 표시(`ViewerObjectPlaceholder.note`, 쪽 아래에 그린다)에, 미주는 구역 끝 `note-list` block에 두고,
머리말·꼬리말은 전부터 anchor가 있었다. capability는 글자만 든 문단(빈 문단 합성 anchor 포함, 표·그림이 든 문단 제외)을 `NOTE_TEXT`·
`HEADER_FOOTER_TEXT`로 열고 문단마다 범위 scope(`…:note:…`·`…:header-footer:…`)를 둔다. 글자 입력·삭제·치환은 기존 `replace-text` command가
subList 안 `hp:t`만 고치므로 번호 `hp:autoNum`·본문 위치 control·머리말 정의 bytes는 그대로다. 문단 나눔·병합·글자/문단 모양은 `SUBLIST_TEXT`로
막는다(코어의 문단 locator·style 위치 검사도 거부한다). 같은 문단 여러 run 범위(`planReplaceSelection`)는 문단 판정만 하고(`textParagraph`)
그 문단에 직접 든 `hp:t`만 고친다. 전에는 문서 순서로 사이에 있는 각주 본문·표 셀 `hp:t`까지 지울 수 있었다. 머리말·꼬리말은 쪽마다 같은
anchor의 입력 칸이 있으므로 renderer는 마지막으로 focus를 받은 쪽(`activeDecorationPage`)의 칸에만 selection 복원을 넘기고, 범위 selection
복원은 focus가 있는 쪽의 칸을 고른다. 편집은 그 section만 다시 해석하고, 쪽마다의 머리말 상속은 renderer가 매번 다시 정하므로 같은 머리말을 쓰는
모든 쪽(다음 구역이 이어 쓰는 쪽 포함)에 반영된다.

(2026-10-20 갱신) 위 "문단 나눔·병합·글자/문단 모양은 `SUBLIST_TEXT`로 막는다"는 아래 절로 바뀌었다. `SUBLIST_TEXT`는 이제 메모 본문에만 쓴다.

### 글상자·메모 글자, subList 모양·문단 구조, 각주 만들기·지우기 (2026-10-20)

- **글상자·메모 글자**: decoder(`viewer_decoder.ts`)는 도형 글(`hp:drawText/hp:subList`)과 메모(`hp:fieldBegin type="MEMO"`의 `hp:subList`)가
  글자만 든 subList(`isPlainTextSubList`: 자손이 `hp:p`·`hp:run`·`hp:t`·`hp:lineBreak`·`hp:tab`·`hp:linesegarray`·`hp:lineseg`뿐)이면 section 안
  `hp:t` 순번 anchor를 붙인다. 표·그림·도형·수식·각주·필드·제어가 하나라도 있으면 그 글상자(메모) 전체가 전처럼 읽기 전용이다. 편집 코어는 같은
  `#hp:t:N` anchor라 `replace-text`를 그대로 쓴다. capability(`editing_capability.ts`)는 section의 subList 묶음(`sectionSublistGroups`: 각주
  번호 표시의 본문·글상자·메모(표 셀·각주 안 포함)·구역 끝 미주(같은 미주 문단을 다시 모은다)·머리말·꼬리말)을 모아 `TEXT_BOX_TEXT`·`MEMO_TEXT`·
  `NOTE_TEXT`·`HEADER_FOOTER_TEXT` context를 문단마다 범위 scope(`…:text-box:…`·`…:memo:…`)로 연다.
- **화면**: `TextBoxView`(원본 위치 글상자)와 `ObjectPlaceholderView`(줄 안 글상자 상자)는 편집 중 글상자 문단을 `HWPX 글상자 편집` 입력 칸으로
  그린다(`objectTextEditing`). 글 앞·뒤 원본 위치 글상자는 편집 중에만 누를 수 있다(`positionedPointerEvents`). 메모는 보기 모드처럼 줄 안
  "메모: …" 자리에 같은 크기의 `HWPX 메모 편집` 입력 칸을 둔다(`.viewer-memo-body`). 측정 DOM·보기·PDF는 그대로 읽기 전용 문단이다.
- **subList 글자·문단 모양**: `style_patch.ts`의 위치 검사(`isStyleEditableParagraph`)가 각주·미주·머리말·꼬리말 subList 직속 문단과 글자만 든
  글상자 문단을 받는다. 한/글 저장본은 각주·미주 첫 문단의 번호 control(`hp:ctrl/hp:autoNum`)과 글자를 한 run에 두므로, 그런 run의 글자 모양은
  번호 control을 원래 모양 run에 남기고 글자만 새 run으로 나눈다(`leadingNumber`, 선택이 없거나 글자 전체여도 나눈다). inverse는
  `restore-character-run`이고, 원래 run 복원은 anchor run 바로 앞 번호 run부터 원문을 맞춰 본다. 메모 본문은 막는다(`SUBLIST_TEXT`).
- **subList 문단 구조(Enter·경계 병합)**: `paragraph_patch.ts`의 locator가 각주·미주·머리말·꼬리말·글자만 든 글상자 subList를 받고, 같은
  subList 안 문단끼리만 나누고 합친다. 문단 구조 규칙(`paragraph_structure.ts`)·복구 기록 replay 검사는 본문과 같아서, 번호 control이 든 각주
  첫 문단은 계속 `PARAGRAPH_HAS_OBJECT`로 막히고(그 문단과의 병합도) 글자만 든 둘째 문단부터 Enter를 받는다. 여러 문단 범위 치환은 열지
  않는다(문단마다 범위 scope). renderer는 subList 문단 gate를 문서 단위 `topLevelParagraphStructure`(subList 문단 포함)로 받아
  (`documentStructureOf`) 표 셀·머리말 안 글상자도 capability와 같은 gate를 쓴다.
- **각주 만들기·지우기**(`footnote_patch.ts`): `insert-footnote`는 본문 문단(`hs:sec` 직속) `hp:t`를 caret에서 둘로 나누고 사이에 한/글 모양의
  `<hp:ctrl><hp:footNote number suffixChar instId><hp:subList>…<hp:autoNum num numType="FOOTNOTE">…</hp:autoNum>…<hp:t/>…</hp:footNote></hp:ctrl>`를
  넣는다. 문단·글자 모양은 같은 section 각주 첫 문단, 없으면 header의 `각주` style, 없으면 본문 값이고, 번호 모양은 구역 `hp:footNotePr`의
  `hp:autoNumFormat` 원문을 쓴다. 번호는 바로 앞 각주 + 1(앞 각주가 없으면 `newNum`, 이어 매기기면 앞 구역 마지막 각주)이고 뒤 각주의
  `number`·`autoNum num`을 1씩 올린다(뒤 구역이 이어 매기면 지금 구역 번호 매기기 종류와 상관없이 새로 매기는 구역 전까지 뒤 구역도). `instId`는 section의 가장 큰 값 + 1이라 같은 package에서
  언제나 같은 bytes가 나온다(replay·다시 실행). `delete-footnote`는 `${sectionPath}#hp:footNote:K` 각주를 지우고(번호 control만 든 `hp:ctrl`째)
  뒤 번호를 내린다. 둘 다 inverse는 `restore-footnote`(본문 문단 원문 두 벌 + 다른 각주 번호 attribute 목록, 문단은 section 안 `hp:p` 순번으로
  찾는다)라 실행 취소가 원래 bytes를 되살린다. 쪽마다 새로 매기기(`ON_PAGE`)는 번호가 쪽 배치에 달려 있어 거부한다. 지우기는 [각주 지우기]
  (caret이 그 각주 본문에 있을 때, capability focus의 `footnotePath`)와, 본문 문단 범위가 번호 표시를 품을 때(`planReplaceSelection`이 글자
  command 뒤에 뒤 각주부터 `delete-footnote`를 붙인다)다. 리본 `편집` 탭의 `각주` group이 넣기·지우기 단추이고 capability `footnote`
  (본문 문단 글자 사이 접힌 caret, `FOOTNOTE_POSITION`)가 넣기를 연다. 저장 정책은 `note-structure`(`NOTE_STRUCTURE_CHANGED`, 재열기 권장)다.
- **복구 기록 version 4**: `insert-footnote`·`delete-footnote`는 version 4 기록에서만 받는다(replay 검사는 실제 `#hp:t:N` anchor·0 이상 offset,
  `#hp:footNote:K` 경로 모양을 본다). 글상자·메모 글자와 subList 모양·문단 나눔은 형식이 같지만 이전 앱이 replay하면 거부하므로 같은 때 올렸다.
  version 1~3 기록은 그대로 읽는다.

### 미주·표 셀·글상자 안 각주, 쪽마다 매기는 각주, 번호 문단 Enter, 메모 모양 (2026-10-20 2차)

위 절에서 막았던 것 가운데 다음을 열었다(같은 날 2차). 바뀐 점만 적는다.

- **미주 만들기·지우기**: `footnote_patch.ts`가 종류(`NoteKind`: `hp:footNote`·`hp:footNotePr`·`FOOTNOTE`·`각주` style ↔ `hp:endNote`·
  `hp:endNotePr`·`ENDNOTE`·`미주` style)를 받는다. `insert-endnote`·`delete-endnote`(`${sectionPath}#hp:endNote:K`)는 각주와 같은 계획·적용·
  번호 다시 매기기(미주 모양의 이어 매기기·구역마다 새로 매기기)를 쓰고, inverse는 `restore-footnote`에 `noteKind: 'endnote'`를 붙여 미주 번호
  목록을 되돌린다. `instId`는 각주·미주를 함께 센 section 최댓값 + 1이다. 미주 본문은 전처럼 decoder가 구역 끝 `note-list` block으로 모은다
  (`hp:endNotePr` 위치). capability는 미주 목록 묶음에 `endnotePath`를 붙이고(`focus.endnotePath`), 새 capability `endnote`가 넣기를 연다.
  IPC는 새 channel 없이 `editing:insertFootnote`의 `noteKind: 'endnote'`와 `editing:deleteFootnote`의 미주 경로로 받는다. 리본 group 이름은
  `각주·미주`이고 [미주 넣기]·[미주 지우기]가 더해졌다.
- **넣을 수 있는 자리**(`noteHostViolation`): 본문 문단, 표 셀 문단(깊이 무관), 글자만 든 글상자 문단이고, 셀·글상자를 거슬러 올라 `hs:sec`
  직속 문단에 닿아야 한다. 머리말·꼬리말(그 안 글상자·표 포함)은 한/글도 각주·미주를 넣지 못하므로 거부하고 capability 사유는
  `NOTE_IN_HEADER_FOOTER`다. 각주·미주·메모 본문과 캡션 등 그 밖의 subList는 `FOOTNOTE_POSITION`이다. capability는 subList 묶음이 든 자리의
  차단 이유를 물려받아(`embeddedSublistGroups`의 `noteBlock`) 머리말 안 글상자도 막는다. 글상자 글은 이제 글자만 든 각주·미주를 품어도
  "글자만 든 subList"로 본다(`isPlainSubList(…, allowNotes)`: `hp:ctrl` 안 `hp:footNote`·`hp:endNote`와 그 `hp:subList`(글자와 번호 control
  뿐)). decoder·`style_patch`·`paragraph_patch`·`footnote_patch`가 이 규칙 하나(`paragraph_structure.ts`)를 같이 쓴다. 그래서 각주를 넣은
  글상자도 계속 글자·모양·Enter를 받고 그 안 각주 본문도 anchor가 있다. capability는 글상자 문단 안 번호 표시의 각주도 묶음으로 모은다.
  범위 삭제가 품는 번호 표시도 같은 자리 규칙으로 각주·미주 모두 지운다(`notesWithinSelection`, 종류마다 뒤에서부터).
- **쪽마다 새로 매기기(`ON_PAGE`)**: 거부하지 않는다. 한/글은 저장된 `number`·`autoNum num`이 아니라 번호 매기기 종류로 열 때 번호를
  다시 매기고(rhwp #6872 조사: 한/글이 모르는 번호 종류를 쓴 저장본은 저장 번호와 달리 이어 매긴 번호로 보였다), viewer도 쪽을 나눈 뒤
  쪽마다 다시 매긴다. 그래서 새 각주에는 바로 앞 각주 번호 + 1(앞 각주가 다른 쪽이면 틀릴 수 있는 임시 값, 앞이 없으면 `newNum`)을 쓰고
  같은 구역 다른 각주 번호는 넣을 때도 지울 때도 바꾸지 않는다. 뒤 구역이 이어 매기면(`CONTINUOUS`) 그 구역 각주 번호는 앞 구역 각주가
  하나 늘고 준 만큼 올리고 내린다(구역마다 새로 매기는 구역 뒤에서도 같다. 새 각주 번호가 앞 구역 마지막 각주에서 이어 가는 규칙과 맞춘다). Windows 한/글 재열기에서 번호가 쪽마다 다시 매겨지는지는
  재열기 matrix에서 확인할 일이다.
- **번호가 든 각주·미주 첫 문단의 Enter**: 문단 구조 규칙에 예외 `numberRun`을 더했다. 각주·미주 subList의 첫 `hp:p`(`isNoteNumberParagraph`,
  decoder는 note 본문 첫 문단)에서만 첫 run의 `hp:t` 앞 번호 control(`isNoteNumberControl`: `hp:ctrl` 안 `hp:autoNum numType="FOOTNOTE|ENDNOTE"`
  하나와 `hp:autoNumFormat`뿐)을 받는다. 나눔은 번호 control 원문을 앞 문단 run 맨 앞에 남기고(`changedTextRun(…, keepNumber)`) 뒤 글자만 새
  문단으로 옮기며, 여러 문단 범위 치환도 시작 문단 번호를 남긴다. 다음 문단 맨 앞 Backspace는 번호 문단에 합치고, 번호 문단은 subList 첫
  문단이라 앞으로 합칠 문단이 없다. 복구 기록 replay 검사는 command가 가리키는 현재 문단이 각주·미주 본문 첫 `hp:p`이고, 교체 fragment
  첫 문단 첫 run의 번호 control이 정확히 하나이며 그 본문 종류와 같은 `numType`이고 원문이 바꾸기 전 fragment에 그대로 있을 때만,
  그리고 version 5 이상 기록에서만 이 예외를 준다(번호를 새로 들이거나 본문 문단으로 옮기거나 늘리는 fragment는 거부).
- **메모 글자·문단 모양**: `isStyleEditableParagraph`가 글자만 든 메모(`hp:fieldBegin type="MEMO"`) 본문 직속 문단을 받고, capability는 메모
  본문의 `characterStyle`·`paragraphStyle`을 연다(문단 나눔·병합은 계속 `SUBLIST_TEXT`). 메모 범위(`fieldBegin` 속성·`fieldEnd`)는 byte 그대로다.
- **복구 기록 version 5**: `insert-endnote`·`delete-endnote`는 version 5 기록에서만 받는다(replay 검사는 각주와 같은 모양 + `#hp:endNote:K`).
  표 셀·글상자 안 각주, `ON_PAGE` 각주, 번호 문단 Enter, 메모 모양은 형식이 같지만 이전 앱이 replay하면 거부하므로 함께 올렸다. version 1~4
  기록은 그대로 읽고, version 1~4 기록에 미주 command가 있으면 구조 오류(격리)다.

## 프로세스 책임

### Electron main

- `webContents.id`별 창 목록과 `OpenPathRouter`: macOS `open-file`, Windows·Linux 명령줄·
  `second-instance` 경로를 작업 폴더 기준 절대 경로로 바꿔 포커스된 창(없으면 최근 창, 창이 없으면 새 창)에 전달
- 요청한 창에 연결한 열기 대화상자와 창별 `DocumentPathRegistry` 허용목록
- IPC 보낸 쪽 검사(`ipc_guard.ts`): 모든 `handle`·`on` handler를 `createGuardedIpc`로만 등록해, `event.senderFrame`이 있고
  우리 창(`windowsById`) webContents의 최상위 main frame이며 URL이 renderer 원본(패키지·빌드는 `out/renderer/index.html` file
  경로, query·hash 무시. 개발 빌드가 `ELECTRON_RENDERER_URL`을 쓰면 그 dev server origin)일 때만 처리한다. 아니면 handle은
  `IPC_UNTRUSTED_SENDER` 오류, on은 무시하고 channel·이유마다 한 번 경고한다. `ipc_guard.test.ts`가 src/main의 직접 등록을 막는다.
  PDF 준비 알림(`pdf:ready`)도 요청마다 listener를 달지 않고 한 번 등록한 검사 listener가 requestId(UUID)·보낸 webContents로 찾는다.
- 창 보안 설정: `sandbox`·`contextIsolation`·`webSecurity`를 켜고 `nodeIntegration`(worker·subframe 포함)·
  `allowRunningInsecureContent`·`webviewTag`를 끈다. `will-attach-webview`는 막고, 새 창은 모두 거부(HTTPS만 외부 브라우저로),
  다른 문서로의 navigation은 막는다. 웹 권한 요청·확인은 모두 거절한다. preload는 context isolation일 때만 renderer가 쓰는
  API만 노출한다(쓰지 않던 `askOpenMode`·`dialog:askOpenMode` 제거).
- Windows·Linux는 기본 메뉴를 제거하고 단축키를 renderer가 처리(개발 빌드만 F12·Ctrl+Shift+I DevTools)
- 자체 HWPX UTI와 기존 한컴 HWPX UTI의 Finder 문서 연결
- HWPX 확장자와 패키지 필수 entry 검증
- HWP 200 MiB·CFB magic preflight와 byte 전달
- HWPX package index와 decoder worker 생성·취소·오류 전달(section 디코딩은 main thread에서 하지 않음)
- 창별 편집 session 목록·dirty 상태 거울·원본 경로, 저장 대화상자와 목적지 결정(`saveAsDestinationDecision`·원본 보호),
  닫기·문서 교체 dirty 확인. 편집 엔진(package·history·projection·Save As 검증)은 main thread에서 실행하지 않음
- renderer 준비 완료 후 `webContents.printToPDF` 실행과 파일 저장

### 원본 개체 자리 표시

viewer decoder(`src/core/parser/viewer_decoder.ts`)는 run 자식 가운데 글자(`hp:t`·탭·줄바꿈), 표, 그림만
그대로 모델로 옮긴다. 그 밖의 개체는 버리지 않고 `object-placeholder` content로 같은 문단 content 위치에 남긴다.
글자처럼 취급하지 않는 본문 개체는 원본 위치에 그린다(아래 "원본 위치 개체"). 수식은 script를 MathML로 조판한다(아래 "수식 조판").
회전·대칭은 그리기에만 적용하고 개체 자체의 그림(차트·OLE 그리기)은 재현하지 않으며, 상자 크기는 선언 크기를 참고하되 쪽보다 크면 줄인다(아래).
각주 본문은 번호 표시가 놓인 쪽 아래(아래 "쪽 아래 각주"), 미주 본문은 구역 끝 목록에 둔다.

| 원본 element | kind | 화면 |
| --- | --- | --- |
| `hp:equation` | `equation` | script를 해석하면 MathML 수식(아래 "수식 조판"), 못 하면 "수식" 상자 + `hp:script` 원문(고정폭) |
| `hp:chart`(`hp:switch` 안 차트, OLE 대체본 크기 사용) | `chart` | "차트" 상자 |
| `hp:ole` | `ole` | "OLE 개체" 상자 + `hp:shapeComment` |
| `hp:rect`·`hp:ellipse`·`hp:arc`·`hp:polygon`·`hp:curve`·`hp:container`(안에 `hp:drawText`) | `text-box` | "글상자" 상자 + 되살린 문단(글자만 든 글상자는 편집 가능, 본문 원본 위치 개체는 원본 선·면 색 상자, 사각형이 아닌 글상자는 도형 SVG를 글 뒤에) |
| 같은 도형(글 없음)·`hp:line`·`hp:connectLine`·`hp:textart` | `shape` | 사각형·타원·선·다각형·호·곡선·연결선·묶음 도형은 SVG(아래 "도형 SVG", 원본 위치·줄 안 모두), 글맵시와 그리지 못한 도형은 "도형"/"글맵시" 상자 |
| `hp:btn`·`hp:radioBtn`·`hp:checkBtn`·`hp:comboBox`·`hp:edit`·`hp:listBox`·`hp:scrollBar` | `form-control` | "양식 컨트롤" 상자 + caption·값 |
| `hp:video` | `video` | "동영상" 상자 |
| `hp:ctrl/hp:footNote`·`hp:endNote` | `footnote`·`endnote` | 본문 위 첨자 번호, 각주 본문은 쪽(단) 아래 각주 영역, 미주 본문은 구역 끝 `note-list` |
| `hp:ctrl/hp:fieldBegin type="MEMO"` | `memo` | 줄 안 "메모: …" 표시(글자만 든 메모는 편집 중 입력 칸) |
| `hp:dutmal` | `ruby` | HTML ruby(본말 + 덧말) |
| 그 밖의 run 자식 `hp:*`(`hp:compose` 포함) | `unknown` | "알 수 없는 개체" 상자 |

- 크기는 `hp:curSz`(가로·세로가 모두 0보다 크면) → `hp:sz` → `hp:orgSz` 순서의 HWPUNIT이다. 흐름은
  `hp:pos treatAsChar="1"`이면 `inline`, `textWrap`이 `IN_FRONT_OF_TEXT`·`BEHIND_TEXT`이면 자리를 차지하지 않는
  `floating`, 그 밖은 `block`이다(각주 안 개체와 크기를 모르는 글상자 안 개체에 쓰고, 그 밖의 글자처럼 취급하지 않는 개체는 아래
  "원본 위치 개체"를 따른다). 문단 `layoutHeight`는 줄 배치 캐시·표 높이와 함께 inline 최대 높이 + block 높이 합을
  반영하므로 무측정 첫 pagination도 자리를 잡고, 두 번째 pass는 DOM 실측을 쓴다.
- 선언 높이가 쪽 본문 높이의 85%(`OBJECT_PAGE_HEIGHT_RATIO`)를 넘으면 decoder가 너비·높이를 같은 비율로 줄이고 원래
  크기와 배율을 `fitted`에 남긴다. renderer는 이름표에 "(축소)"와 `data-object-fitted`를 붙이고, 되살린 글상자 글이 같은
  한도를 넘으면 layout effect에서 본문에 CSS `zoom`(`data-fit-scale`)을 걸어 글을 줄인다. `zoom`은 layout 크기도 줄이므로
  측정·pagination·PDF가 같은 높이를 보고 글자는 PDF에서도 추출된다. 한 문단이 쪽을 넘어 잘리거나 PDF에서 글이 빠지지 않게 하는
  표시상 조정이며 원본 크기는 저장할 때 그대로다.
- 그림(`hp:pic`, 2026-10-18)도 같은 한도·같은 함수(`fitObjectSize`)로 `hp:curSz`(없으면 `hp:sz`)를 가로세로 비율대로 줄이고
  `ViewerImage.fitted`를 남긴다. 원본 위치 그림은 배치 상자(`position`, `hp:sz` 기준)도 같은 한도로 줄여 `object_position.ts`가
  줄인 크기로 띠·글 옆 배치를 정한다. 줄 흐름 그림은 문단 `layoutHeight`에 inline 높이로 들어가고, 원본 줄 배치(`hp:lineseg`)에
  남은 줄이기 전 높이는 줄인 만큼 빼서 무측정 pagination도 줄인 크기를 쓴다. 그림에는 이름표가 없으므로 `data-object-fitted`만
  붙인다(verify_app `fittedObjects.declared`에 들어감). 너비는 줄이지 않고 CSS `max-width: 100%`·`object-fit: contain`에 맡긴다.
- 구역 끝 미주 목록은 미주 문단마다 `note-list` block 하나(`s<N>:notes`, `s<N>:notes:<순번>`)로 만들어
  pagination이 미주 사이에서 쪽을 나눌 수 있다. 이어지는 block은 `continuesKind`(같은 종류 제목·구분선 생략)와
  `continuesNote`(같은 미주의 다음 문단, 번호 생략)를 가진다. `hp:endNotePr` 위치(`END_OF_DOCUMENT`·`END_OF_SECTION`)와
  관계없이 구역마다 구역 끝에 둔다(문서 끝으로 옮기면 section별 증분 해석·pagination cache와 section별 편집 anchor 문맥이 깨진다).
- 쪽 아래 각주(2026-10-18): decoder는 구역 첫 문단의 `hp:secPr/hp:footNotePr`를 `ViewerSection.footnoteSettings`(번호 모양
  `autoNumFormat`, 구분선 `noteLine` 길이·종류·굵기·색, 간격 `noteSpacing` aboveLine·belowLine·betweenNotes, 번호 매기기
  `numbering`, 위치 `placement`)로 읽고 각주 본문을 번호 표시 자리 표시에 둔다(`paragraphFootnotes`가 표 셀·글상자 글 안 번호도 문서
  순서로 모은다). 번호는 원본 `hp:autoNum num`을 쓰되 `ON_SECTION`은 `newNum`부터 구역 각주 모양으로 센다. pagination
  (`paginateViewerSection`, `footnote_layout.ts`)은 block을 놓은 단(단이 하나면 쪽)마다 각주 영역 높이(aboveLine + 구분선 굵기 +
  belowLine + 각주 조각 높이 합 + 각주 사이 간격)를 본문 높이에서 뺀다. block과 그 각주가 함께 들어가지 않으면 block을 다음 단·쪽으로
  넘기고, 각주가 빈 쪽에도 들어가지 않을 만큼 길면 첫 조각이 들어갈 때 block을 두고 각주를 나눈다. 나머지는 다음 단·쪽 아래 처음에
  이어 놓고(`continued`), 남은 각주가 있는 동안 본문 block은 다음 단·쪽으로 간다. 나눌 자리(`ViewerNoteMetrics.breaks`)는 측정
  DOM(`footnote_measurement.ts`)이 각주마다 문단 경계와, 글자 run만 든 문단의 줄 경계(text node `getClientRects` 줄 조각에서 새 줄
  시작 글자를 이분 탐색하고 화면 PUA 대체 글자 offset을 원문 offset으로 되돌림)로 잰다. 측정 전에는 decoder 줄 배치 높이로 문단
  경계에서만 나눈다. 측정값은 section `LayoutMeasurements.noteMetrics`에 들어 section 단위 pagination cache와 함께 바뀐 section만
  다시 잰다. `ON_PAGE` 번호는 쪽을 다 나눈 뒤 쪽 안 첫 조각 순서로 다시 매겨 쪽 object의 본문 번호 표시(표 셀·글상자 안 포함)와
  각주 조각을 함께 바꾼다(원본 section은 그대로).
- 각주 조각(`ViewerPageFootnote.pieces`)의 문단 조각은 `whole`(원본 문단, 편집 입력 칸), `head`(줄 경계에서 나눈 앞 줄: 보기·PDF는
  앞 줄 글자만, 편집 중에는 원본 문단 전체를 조각 높이로 잘라 그 자리에서 입력), `rest`(이어지는 줄: 편집 anchor를 지운 읽기 전용
  글자)다. 그래서 같은 `hp:t`의 입력 칸은 문서 전체에 하나뿐이다(머리말처럼 되풀이된 anchor가 생기지 않는다). 이어지는 조각은 번호
  칸을 `visibility: hidden`으로 남겨 본문 폭이 측정 때와 같다. renderer는 단이 하나면 각주 영역을 쪽 본문 아래 끝(꼬리말 위)에
  절대 위치로, 다단이면 단마다(다단 영역이 여럿이면 마지막 영역의 단마다) 단 아래 끝에, `beneathText`면 본문 바로 뒤에 그린다. 구분선 길이 `-1`은 단 너비의 1/3, 양수는 그 길이다.
  `MERGED_COLUMN`·`RIGHT_MOST_COLUMN`도 단마다 둔다.
- `sourcePath`는 `${sectionPath}#${element}:${section 안 같은 이름 element의 문서 순서 번호}`다.
- 개체가 든 글상자·메모 본문과 필드 subList 문단은 `sectionPath` 없이 해석하므로 source anchor가 없다(읽기 전용). 글자만 든 글상자·메모
  본문은 2026-10-20부터, 각주·미주 본문은 2026-10-14부터 section 안 `hp:t` 순번 anchor를 받아 그 자리에서 글자를 고칠 수 있다(위 "표 앞·뒤
  caret과 subList 글자"·"글상자·메모 글자, subList 모양·문단 구조, 각주 만들기·지우기"). 자리 표시는
  `isObjectPlaceholder`로 편집 capability(`editing_capability.ts`)와 renderer `isEditableTextParagraph`에서 건너뛰므로
  같은 문단 글자 run의 편집 가능 여부는 자리 표시를 넣기 전과 같다(편집 coverage 수치 불변).
- 누름틀·하이퍼링크 등 본문 run에 글이 그대로 있는 필드는 자리 표시를 만들지 않는다.
- 구역마다 종류별 개수를 `HWPX_OBJECT_PLACEHOLDER_<KIND>` 진단으로 남기고, corpus 요약은 `placeholders`(종류별 개수)를
  manifest 기대값과 정확히 비교한다(그려 낸 수식도 원본 개체라 센다). renderer는 `countIncompleteObjectPlaceholders`(MathML로 그린
  수식을 뺀 개수)로 안내 배너("이 문서에는 화면에 완전히 표시되지
  않는 개체가 N개 있습니다 (…)")·상태 막대를 만들고, PDF 내보내기 요청에 개수를 실어 보내면 main이 저장 위치를 묻기 전에
  `dialog.showMessageBox`(창에 연결)로 [그래도 내보내기]/[취소]를 묻는다. E2E 경로(`HAN_FLOW_PDF_EXPORT_PATH`)는 묻지 않는다.

### 도형 SVG (2026-10-20)

decoder `shape_decoder.ts`(`decodeShapeStyle`)가 도형을 화면 모델로 읽고 renderer `ShapeView.tsx`가 SVG로 그린다(화면과 PDF가 같은 벡터).
좌표는 개체 상자 왼쪽 위 기준 HWPUNIT이고 SVG `viewBox`가 CSS px로 바꾼다. 도형 원본 좌표는 원래 크기(`hp:orgSz`) 기준이라 그리는 크기
(원본 위치는 배치 상자, 줄 안은 선언 크기)로 늘인다.

| 원본 | 모델 | 그리기 |
| --- | --- | --- |
| `hp:rect`·`hp:ellipse`·`hp:line`·`hp:polygon` | `points`(선·다각형) | `rect`·`ellipse`·`line`·`polygon`(묶음 안 사각형은 `ratio` 곡률을 둥근 모서리 path로) |
| `hp:arc type` `NORMAL`·`PIE`·`CHORD` | `path`·`closed` | 중심(`hc:center`)과 두 축 끝점(`hc:ax1`·`hc:ax2`)으로 만든 4분의 1 타원(`center + u·cosθ + v·sinθ`, 아핀 변환한 3차 Bézier). 부채꼴은 중심으로, 활꼴은 두 끝점으로 닫는다 |
| `hp:curve`(`hp:seg type x1 y1 x2 y2`) | `path` | 이어지는 `CURVE` 조각 셋 = 3차 Bézier 하나(한/글이 조절 다각형으로 저장), 남는 둘은 2차, 하나·`LINE`은 직선. 끝점이 시작점과 같으면 닫아 채운다 |
| `hp:connectLine type` | `path` | `STRAIGHT_*` 직선, `STROKE_*` 꺾인 점(`hp:controlPoints`)을 지나는 꺾은선, `ARC_*` 꺾인 점을 지나는 곡선(Catmull-Rom → Bézier). `*_ONEWAY`는 끝, `*_BOTH`는 양쪽 화살표(선 모양에 화살표가 없을 때) |
| `hp:container` | `parts` | 안쪽 도형마다 path(묶음 상자 좌표로 평탄화, 아래) |

- 선(`hp:lineShape`): 색·굵기(화면에서 0.5pt 이상)·모양(`DASH`·`DOT`·`DASH_DOT`·`DASH_DOT_DOT`·`LONG_DASH`는 굵기 배수 점선, `CIRCLE`은
  둥근 점, 이중선·물결선은 실선 근사)·끝 모양(`ROUND`·`FLAT`)·투명도(`alpha` 0~255 → `stroke-opacity`). 열린 선(선·호·곡선·연결선)의 시작
  (`headStyle`)·끝(`tailStyle`) 화살표는 끝점과 그 앞 조절점 방향으로 path를 직접 그린다(화살·오목 화살·창은 끝점이 꼭짓점, 마름모·원·사각형은
  끝점이 가운데, `EMPTY_*`·`headfill="0"`은 흰 속). 크기(`headSz` `폭_길이`, SMALL·MEDIUM·LARGE)는 280·420·600 HWPUNIT + 선 굵기 × 2다.
- 채우기(`hc:fillBrush`): 단색(`hc:winBrush faceColor`), 무늬(`hatchStyle` 6종, 바탕 `faceColor`·선 `hatchColor`, 400 HWPUNIT 간격
  `pattern`), 그러데이션(`hc:gradation`: `LINEAR`는 0도가 왼쪽→오른쪽인 `linearGradient`를 `angle`만큼 시계 방향으로, `RADIAL`·`CONICAL`·
  `SQUARE`는 중심(`centerX`·`centerY` %)에서 퍼지는 `radialGradient`로 근사, 색은 같은 간격). 투명도는 `fill-opacity`. 그림 채우기(`hc:imgBrush`)는
  그리지 않는다. SVG id는 React `useId`에서 만든다.
- 묶음(`hp:container`): 안쪽 도형의 놓임(`childPlacement`) = 위치(`hp:offset`, 부모 원래 크기 좌표) × 회전 중심(`hp:rotationInfo centerX`·
  `centerY`) 둘레의 회전·대칭(`hp:flip`, 대칭 뒤 회전) × 원래 → 현재 크기 배율. 묶음 상자 배율(원래 → 그리는 크기)부터 안쪽 묶음을 차례로
  곱해 내려가 각 도형 path를 묶음 상자 좌표로 옮긴다(아핀 변환이라 Bézier가 그대로 옮겨지고 선 굵기는 바뀌지 않는다). `hp:renderingInfo`
  행렬(이동 × (크기 × 회전)…)은 위치·크기가 없는 안쪽 도형에만 쓴다(한/글 최상위 그림의 행렬은 `hp:offset`을 상쇄하는 등 의미가 일정하지 않아
  위치·크기를 우선했다). 깊이 16·도형 2000개까지. 글이 든 묶음은 전처럼 묶음 상자 전체의 글상자로 그리고 도형은 글 뒤 SVG로 그린다.
- 그림(`hp:pic`): `pictureCrop`이 자르기(`hp:imgClip` 왼쪽·위·오른쪽·아래, 원본 그림 크기 `hp:imgDim` 비율)와 그릴 자리(`hp:imgRect` 네
  꼭짓점, `hp:orgSz` 비율)를 0~1 비율로 읽는다(경계가 뒤집혔거나 `hp:imgDim`이 없으면 자르지 않는다. 한/글이 `hp:imgDim` 없이 저장한
  뒤집힌 경계가 실제 문서에 있다). renderer `CroppedPicture`는 넘친 부분을 숨긴 상자 안에 그림 전체를 `1/보이는 비율`로 늘여 옮긴다.
  `pictureFilter`는 `hc:img bright`·`contrast`(-100~100)·`effect`(`GRAY_SCALE`, `BLACK_WHITE`는 회색조 + 대비 4배)·`alpha`를 CSS
  filter·불투명도로, 테두리(`hp:lineShape`)는 상자 안쪽 선으로 그린다. 그림 효과(`hp:effects` 그림자·네온·반사·부드러운 가장자리)는 그리지
  않는다. 그림 회전 안 함(`rotateimage="0"`)은 테두리 틀만 돌리고 그림은 대칭만 한다(원본 위치 그림은 감싼 회전 상자 없이 `PictureView`가 틀과
  그림을 따로 돌린다).
- E2E: verify_app이 `vectorShapes`(도형 SVG의 path `getBBox`·화살표·채우기·점선, 자른 그림 상자와 그 안 그림 위치, 회전 안 함 그림과 테두리
  상자, 줄 간격 종류 문단의 줄 높이, 밀린 개체)를 낸다. verify:matrix `createShapeHwpx`가 기대값(`SHAPE_FIXTURE_EXPECTED`, path 상자 HWPUNIT
  60 안)과 비교하고, verify_pdf `HAN_FLOW_PDF_PIXEL_PROBES`로 PDF를 96dpi로 다시 그린 PPM의 몇 자리 색(묶음 사각형·그러데이션·자른 그림
  두 쪽·밀린 사각형 새 자리와 빈 원래 자리)을 확인한다. 줄 간격 문단을 고쳐 저장한 뒤 다시 열어도 같아야 한다. 단위 test
  `tests/parser/shape_decoder.test.ts`, `tests/renderer/shape_view.test.ts`.

### 수식 조판 (MathML)

- `src/core/document/equation_script.ts`가 `hp:script`(한컴 수식 script, eqn 계열)를 토큰 → MathML 나무(`MathElement`)로 바꾼다.
  `over`·`atop`·`choose`(중위, 바로 앞·뒤 요소), `sqrt`·`root … of …`, `^`·`_`·`sup`·`sub`, `left … right …`, `matrix`·`pmatrix`·
  `bmatrix`·`dmatrix`(`&`·`#`), `cases`, `pile`·`lpile`·`rpile`, `eqalign`, `sum`·`prod`·`int`·`oint`·`lim`과 `from`·`to`(또는 `_`·`^`)
  한계, 그리스 문자·기호·화살표 이름(`equation_symbols.ts`), `rm`·`it`·`bold`(묶음 끝까지), `~`·`` ` `` 공백, 따옴표 글, 줄(`#`)을
  읽는다. 기호 표·대소문자 규칙·붙여 쓴 명령 나누기·첨자 operand 규칙은 rhwp `src/renderer/equation/`(MIT)를 참고했다.
- 짝이 안 맞는 괄호, `ladder`·`longdiv`·`benzene` 같은 미지원 명령, LaTeX 명령, 깊은 중첩·아주 긴 script(16,384자·토큰 4,000개 초과, 영문 단어 256자 초과)는 `ok: false`이고 decoder는
  `equation`을 붙이지 않는다. 이런 수식만 전처럼 script 글자 상자이고 안내 배너·진단(`HWPX_OBJECT_PLACEHOLDER_EQUATION`)에 남는다.
- decoder는 해석 결과와 `baseUnit`(글자 크기)·`textColor`·`baseLine`을 `ViewerObjectPlaceholder.equation`에 둔다. renderer
  `EquationView`는 선언 크기(`hp:sz`) 상자 안에 `<math>`를 그리고 layout effect에서 (1) 늘일 괄호·근호를 옆 내용 높이에 맞춰 CSS
  transform으로 늘이고 (2) 수식 전체를 상자에 맞춰 `zoom`(0.2~1.5배)하고 기준선이 상자의 `baseLine`% 높이에 오게 놓는다. 글자처럼
  취급한 수식 상자는 아래 `100 - baseLine`%를 본문 기준선 아래에 둔다. `data-object-kind="equation"`은 그대로라 원문 개체 census가 같다.
- 글꼴 MATH 표(Cambria Math 등)를 일부러 쓰지 않는다(`Times New Roman`·`Liberation Serif`·`DejaVu Serif`…). Chromium MathML은 MATH 표가
  있으면 근호·늘인 괄호·큰 연산자를 DOM 글자에 없는 glyph로 그려 PDF 추출 글자 수가 화면과 어긋나고 OS마다 모양이 달라진다. 그래서
  근호는 `√` 글자(`mo`)와 윗줄 상자, 괄호는 `stretchy="false"` `mo`를 transform으로 늘이고, 변수는 `mathvariant="normal"` + CSS 기울임(수학
  기울임 글자 U+1D44E… 대신 보통 글자)이다. 화면 글자와 PDF 추출 글자가 같아 verify_pdf의 쪽별 글자 수 비교가 그대로 통과한다.
- HWP 5.0 수식은 `@rhwp/core` SVG가 그린다(이 경로와 무관).

### 원본 위치 개체

`hp:pos treatAsChar="0"`인 그림(`ViewerImage`)·표(`ViewerTable`)·개체 자리 표시는 decoder가 `position: ViewerObjectPosition`
(배치 `textWrap`·`textFlow`, 기준 `vertRelTo` PAPER·PAGE·PARA / `horzRelTo` PAPER·PAGE·COLUMN·PARA, 맞춤 TOP·CENTER·BOTTOM·
INSIDE·OUTSIDE / LEFT·CENTER·RIGHT·INSIDE·OUTSIDE, offset, `flowWithText`, `zOrder`, 크기, `hp:outMargin`)를 붙인다. offset은
32비트 부호 없는 음수(예: 4294964867)를 부호 있는 값으로 바꾸고(`signedHwpUnit`), 크기는 한/글이 쪽 배치에 쓰는 `hp:sz`를 먼저 쓴다
(도형 `hp:curSz`는 글상자 글에 맞춰 더 클 수 있다). 도형·글상자는 `shape`(아래 "도형 SVG", 글상자 안쪽 여백·세로 맞춤)도 붙인다.

renderer는 `ParagraphView`에 `objectFrame`(용지·단·쪽 번호)을 넘길 때 이 위치를 쓴다. 본문 최상위 문단은 놓인 쪽·단, 머리말·꼬리말
문단은 쪽 본문 폭(`decorationFrame`), 표 셀·글상자 문단은 칸 기준 가상 용지(아래 "칸 안 개체")를 받는다. 각주·미주 문단은 받지 않아
개체를 줄 흐름 안에 둔다. 배치 방식은 `object_position.ts`의 `objectPlacement`가 정한다.

| 배치 | 조건 | 화면 | 쪽 나눔 |
| --- | --- | --- | --- |
| `band` | 문단 기준 + 자리 차지 | 문단 앞 흐름 안 블록(왼쪽 margin = 원본 가로 위치 − 문단 왼쪽, 위 padding = 세로 offset, 아래 padding = 아래 바깥 여백, 높이 = `hp:sz`) | 측정 DOM이 문단 높이에 넣는다. 흐름 안 표는 계속 행 단위로 나뉜다 |
| `wrap` | 문단 기준 + 글 옆(SQUARE·TIGHT·THROUGH) | 문단 앞 float. 글이 흐를 쪽(`wrapTextSide`)의 반대쪽에 띄우고, 흐를 쪽이 없으면(`none`) float가 문단 폭을 다 차지한다. 문단은 `display: flow-root` | 측정 DOM이 문단 높이에 넣는다. 표는 나누지 않는다 |
| `overlay` | 문단 기준 + 글 앞·뒤 | 문단(`position: relative`) 기준 절대 위치 | 영향 없음 |
| `page` | 용지·쪽 기준 | 쪽 layer(`PageObjectLayer`, `.viewer-page` 기준 절대 위치) | 글 앞·뒤가 아니면 개체 띠(`pageObjectBand`, 바깥 여백 포함)를 비운다(아래 "쪽 띠") |

- 글 옆 배치의 흐를 쪽(`wrapTextSide`, 2026-10-20): 개체 왼쪽·오른쪽 빈 폭(문단 범위 기준, 바깥 여백 뺀 값)과 `textFlow`로 정한다.
  `LEFT_ONLY`·`RIGHT_ONLY`는 그쪽, `LARGEST_ONLY`는 넓은 쪽이고, `BOTH_SIDES`도 넓은 쪽으로 근사한다(CSS 줄 상자는 왼쪽 float와 오른쪽
  float 사이 빈 곳 하나에만 놓이므로 한 줄을 개체 양옆 두 조각으로 나누지 못하고, `shape-outside`도 float 한쪽 모양만 바꾼다. Chromium에는
  CSS Exclusions(`wrap-flow: both`)가 없다. 줄을 JS로 직접 나눠 그리면 편집 입력 칸이 한 문단에 둘이 되고 PDF 글자 순서·측정 DOM도 바뀌어야
  해서 2026-10-20 검토 뒤 보류했다. 한쪽 끝에 붙은 개체는 한/글도 한쪽에만 흐르므로 같다). 빈 폭이 `WRAP_MIN_TEXT_WIDTH`(2835, 약 1cm)보다
  좁은 쪽에는 흘리지 않는다. `TIGHT`·`THROUGH`는 개체 상자를 쓰는 `SQUARE`다.

- 위치 계산(`objectX`·`objectY`): 기준 영역 안에서 왼쪽·위 맞춤은 offset만큼 안쪽, 오른쪽·아래 맞춤은 끝에서 offset만큼 안쪽, 가운데는
  가운데에서 offset만큼 오른쪽·아래다. 안쪽·바깥쪽 가로 맞춤은 홀수 쪽(1쪽부터)에서 왼쪽·오른쪽, 짝수 쪽에서 반대이고 세로는 위·아래로
  본다. 문단 기준 세로는 문단 위 끝 + offset이며 흐름 안(`band`·`wrap`)은 음수 offset을 0으로 둔다. `flowWithText`면 쪽 본문 안으로,
  모든 개체는 용지 안으로 옮긴다(쪽 overflow·PDF 잘림 방지). 쪽 본문은 한/글 본문 영역(아래 "쪽 본문·머리말·꼬리말·쪽 번호")이라
  용지·쪽 기준 위치를 옮기지 않는다(2026-10-20 전에는 본문이 위쪽 여백에서 시작해 용지 기준 위치를 머리말 여백만큼 올렸다).
- 회전·대칭(2026-10-20): decoder `objectTransform`이 `hp:rotationInfo angle`(도, -180 초과 180 이하로 맞춤)·`centerX`·`centerY`(상자
  비율, 상자 밖이면 가운데)와 `hp:flip`을 그림(`ViewerImage.transform`)·자리 표시(`ViewerObjectPlaceholder.transform`, 도형·글상자 포함)에
  붙인다. renderer는 원본 위치 개체를 감싼 `.viewer-object-transform`(`data-object-rotation`), 줄 안 그림·자리 표시는 요소 자체에 CSS
  `rotate() scaleX(-1) scaleY(-1)`(제 좌표에서 대칭한 뒤 시계 방향 회전, rhwp SVG와 같은 결과)을 건다. transform은 layout 상자를 바꾸지
  않으므로 자리·띠·글 옆 흐름·측정은 회전 전 상자다.
- 쌓임 순서(2026-10-20): `objectZIndex`가 `zOrder`(0~9997로 자름)를 글 앞 개체는 `1 + zOrder`, 글 뒤 개체는 `zOrder - 9999`(언제나
  음수)로 바꾼다. `.viewer-page`가 stacking context라 문단 안·쪽 layer·칸 layer 개체가 같은 쪽 안에서 원본 순서로 쌓인다(머리말·꼬리말
  칸은 `z-index: 1`이라 그 안 문단 기준 개체는 칸 안에서만). 표 앞·뒤 caret은 `z-index: 10001`.
- 겹침 허용 안 함(`allowOverlap="0"`, 2026-10-20): `resolveObjectY`가 같은 쪽(칸)에 문서 순서로 먼저 놓인 겹침 허용 안 함 개체와 상자가
  겹치는 뒤 개체를 앞 개체 아래 끝으로 민다(밀린 자리가 다른 개체와 겹치면 다시 민다. 밀어서 용지(`flowWithText`면 쪽 본문) 아래를 넘으면
  원래 자리). 한/글처럼 글과 어울리거나 자리를 차지하는 용지·쪽 기준 개체만 따지고(글 앞·뒤 개체는 늘 겹칠 수 있음), 문단 기준 개체는
  글 흐름에 따라 자리가 바뀌어 따지지 않는다. 가로 겹침은 쪽 나눔과 화면이 같은 값을 쓰도록 쪽 본문 폭 기준 가로 위치로 본다. pagination은
  쪽마다 놓인 개체 자리(`pagePlaced`)로 띠를 잡고(block이 다음 쪽으로 넘어가면 그 쪽 자리로 다시 잡는다), `PageObjectLayer`·칸 layer가 같은
  순서로 그린다(밀린 개체는 `data-object-nudged`). 한/글이 저장한 용지·쪽 기준 위치는 보통 이미 겹치지 않아 실제 문서에서는 드물게 쓰인다.
- 쪽 띠: pagination(`paginateViewerSection`의 `page` 인자)은 block을 놓을 때 그 block의 용지·쪽 기준 개체 띠를 그 쪽 띠 목록에
  더한다. 결과는 `ViewerPage.bands`(쪽 본문 기준, 합친 띠)다.
  - 다단이 없는 구역(`simpleFlow`, 2026-10-20): 쪽 위 block을 위에서부터 띠 사이로 흘린 끝 위치(`flowBlockEnd`)를 사용 높이로 쓴다.
    띠는 글이 닿을 때만 자리를 쓰므로 띠 위에서 끝나는 쪽은 덜 채우지 않는다. 띠가 새로 생기면 그 쪽 block을 처음부터 다시 흘린다
    (쪽 DOM의 float는 앞 block에도 걸리기 때문이다). 글 옆 배치는 띠에 `wrap`(float 쪽·폭: 쪽 본문 끝에서 개체 먼 쪽 끝까지)을
    붙여 개체 쪽만 비운다(`pageObjectBand`의 `sideWrap`). 가로 기준이 문단(pagination은 문단 여백을 모른다)·안쪽·바깥쪽 맞춤(쪽
    번호를 모른다)이거나 남은 폭이 본문 폭의 `PAGE_WRAP_MIN_TEXT_RATIO`(1/5)보다 좁으면 폭 전체 띠다. block 흐름(`blockBandFlowKind`):
    글만 든 문단(`text`)은 글 옆 띠 안에서 남은 폭 비율 × `PAGE_WRAP_FLOW_SAFETY`(0.85) 속도로 흐르고 폭 전체 띠는 건너뛴다. 표·그림만
    든 문단(`box`)은 띠와 겹치지 않는 자리에 통째로 놓는다(CSS 표는 float 옆에 들어가지 않으면 float 아래로 간다). 글과 표·그림이
    섞였거나 글 옆 개체를 품은 `flow-root` 문단(`mixed`)은 띠 옆에서 문단 전체가 좁아지는 경우와 아래로 밀리는 경우 가운데 늦은 쪽이다.
    어림이 모자라면 글이 쪽 아래 여백으로 넘치므로 안전 계수로 넉넉히 잡는다(쪽 끝이 한/글과 몇 줄 다를 수 있다). 표 첫 조각은 아직
    지나지 않은 띠 높이만큼 덜 채운다. 겹친 띠는 같은 쪽 float면 넓은 쪽, 그 밖은 폭 전체로 합친다.
  - 다단 구역: 합친 띠 높이(겹친 부분은 한 번)의 늘어난 만큼 지금 단 사용 높이에 더하고, 다음 단은 띠 높이에서 시작한다(띠 폭 전체).
  - block과 늘어난 띠가 함께 들어가지 않으면 block(과 띠)을 다음 단·쪽으로 넘긴다.
  renderer(`PageBandSpacers`)는 같은 띠를 본문 DOM에서 비운다: 본문 위 끝에 닿은 폭 전체 띠는 본문 앞 빈 블록, 가운데 띠는 폭 0
  float(띠 위까지)와 폭 전체 float(띠 높이), 아래 끝에 닿은 폭 전체 띠는 pagination이 덜 채우므로 DOM이 없다. 글 옆 띠는 위·아래
  끝에 닿아도 개체 쪽 끝에서 `wrap.width`만큼의 좁은 float(`data-band-wrap`)로 두고, 그때는 모든 띠 float가 `clear: both`다. 다단이면
  단마다 같은 띠를 두고, 한 쪽에 다단 영역이 여럿이면 띠를 영역 기준으로 옮기고 자른다. 측정 DOM에는 쪽 기준 개체와 띠가 없어 문단
  높이가 쪽과 무관하다. section pagination cache는 쪽 크기·본문 여백 값도 비교한다.
- 칸 안 개체(2026-10-20): 표 셀·글상자 문단은 `containerObjectFrame`으로 칸을 가상 용지로 받는다. 표 셀은 셀(안쪽 여백 포함, 높이는
  선언 높이)을 용지로, 안쪽 여백 안을 쪽 본문·단으로 보고 글상자는 안쪽 여백 안 글 영역(`.viewer-object-body`)을 용지로 본다. 칸에는
  쪽 번호가 없어 안쪽·바깥쪽 맞춤은 홀수 쪽이다. 문단 기준 개체는 본문처럼 칸 안 문단에 `band`·`wrap`·`overlay`로 그리고, 용지·쪽
  기준 개체는 칸 요소(`position: relative`) 맨 앞의 `ContainerObjectLayer`가 칸 기준 절대 위치(`data-object-container`)에 그리며, 글
  앞·뒤가 아니면 같은 띠(`blockObjectBands`의 `sideWrap`)를 칸 글 흐름에서 비운다. 칸은 글이 늘면 함께 늘어나므로 칸 아래 끝 띠도
  float로 둔다(`bodyHeight` 무한). 칸 기준 개체가 든 글상자 글 영역은 글 영역 높이로 늘려(글은 위 맞춤) 기준 상자로 쓴다. 칸 안 개체는
  측정 DOM에도 같은 방식으로 그려지므로 셀 행 높이 측정에 든다. decoder는 모든 문단에서 흐름 밖 개체(용지·쪽 기준·글 앞·뒤)를 문단
  `layoutHeight`에서 뺀다.
- 머리말·꼬리말 개체(2026-10-20): 머리말·꼬리말 문단은 쪽 본문 폭의 `objectFrame`을 받아 문단 기준 개체는 머리말 문단 안에, 용지·쪽
  기준 개체는 쪽 위 절대 위치(`PageObjectLayer`, `data-object-container="header"|"footer"`)에 그린다. 본문 띠는 만들지 않는다(본문 글과
  겹칠 수 있다). verify_app의 겹침 검사는 머리말·꼬리말 개체를 글 앞·뒤처럼 본다.
- 쌓임: `.viewer-page`는 `isolation: isolate`라 글 뒤 개체(`z-index: -1`)가 쪽 배경 위·본문 글 아래에 그려지고, 그 밖의 개체는
  `z-index: 1`이다. 표가 아닌 글 앞·뒤·쪽 기준 개체는 `pointer-events: none`이라 밑의 본문 글 선택·caret을 가리지 않는다. 쪽 기준 표는
  쪽 layer에서도 같은 `editing` props로 그려 셀 글자 편집이 그대로다(표 앞·뒤 caret은 문단에 남는다).
- 그리기: 그림은 상자 크기 그대로, 글상자는 원본 선·면 색·안쪽 여백·세로 맞춤 상자(`TextBoxView`, 높이 `hp:sz` 이상, 쪽 높이 한도를
  넘으면 자리 표시처럼 `zoom`으로 줄임)에 읽기 전용 문단, 사각형·타원·선·다각형은 SVG(`ShapeView`, 선 굵기 0.5pt 이상, 굵기 절반만큼
  상자를 넓혀 높이 0인 선도 그림), 그 밖의 개체는 자리 표시 상자를 원본 크기로 그린다. 종류·개수 집계(`data-object-kind`)는 그대로다.
- E2E: verify_app은 원본 위치 개체마다 쪽·배치·종류·칸(`container`)과 용지 기준 상자(CSS px, 배율 제외)를 `positionedObjects`로 내고, 자리 차지·글 옆
  개체가 비운 자리에 본문 글이 들어오면(`textOverlap`) 실패로 본다(저장본 재열기 포함). 글 옆 배치 개체는 같은 높이에서 개체 옆으로 흐른
  글 줄이 있는지(`textBeside`)도 낸다. verify:matrix는 `createObjectLayoutHwpx`의 쪽 위 표(셀 선언 높이)·셀 안 그림·글상자 안 그림·머리말
  안 그림·쪽 기준 글 옆 그림을 `OBJECT_LAYOUT_EXPECTED`와 1.5px 안에서 비교하고 글 옆 그림 옆에 글이 흐르는지, 문단 편집→Save As→재열기
  뒤 같은 자리인지 본다. verify:matrix는 `createFloatingObjectHwpx`의
  용지 기준 글상자·쪽 아래 그림·쪽 위 표 상자를 generator 기대값(`FLOATING_OBJECT_EXPECTED`)과 1.5px 안에서 비교하고, 문단 편집·쪽 위
  표 셀 편집→Save As→재열기 뒤에도 같은 자리인지 본다.
- 다단 E2E: verify_app은 쪽마다 다단 영역(`.viewer-column-flow`)의 위 끝·높이, 단(흐름 순번)의 용지 기준 왼쪽 끝·폭·글자와 구분선
  위치를 `columnLayouts`로 낸다. verify:matrix는 `createColumnLayoutHwpx`의 글자가 기대한 쪽·영역·단에 있고 단 범위·구분선·단 기준
  그림이 `COLUMN_LAYOUT_EXPECTED`와 1.5px 안에서 같은지, 화면/PDF 글자 수와 둘째 단 문단 편집(`HAN_FLOW_VERIFY_EDIT_TARGET=column`)
  →Save As→재열기 뒤 같은 배치인지 본다.

### 쪽 본문·머리말·꼬리말·쪽 번호 (2026-10-20)

한/글은 위에서부터 위쪽 여백(`hp:margin top`)·머리말 띠(`header`)·본문, 아래에서부터 아래쪽 여백(`bottom`)·꼬리말 띠(`footer`)·본문
순서로 용지를 나눈다(rhwp `PageAreas`와 사용자 문서 줄 배치로 확인: doc5-d04 둘째 구역 마지막 줄 끝 75464 / 본문 높이 75686). decoder
`viewerPageGeometry`는 `ViewerDocument.page.margin.top`·`bottom`을 본문 여백(위쪽 + 머리말, 아래쪽 + 꼬리말)으로, `headerOffset`·
`footerOffset`을 띠 높이로 읽는다(여백 합이 용지보다 크면 띠 0). 그래서 pagination·쪽 DOM padding·각주 영역·원본 위치 개체는 모두 한/글
본문 영역을 쓴다. `page_number.ts`의 `pageDecorationLayout`이 머리말 띠(위쪽 여백 아래)·꼬리말 띠(본문 아래)를, `pageNumberPlacement`·
`pageNumberAnchor`가 쪽 번호 자리를 정한다: 아래쪽은 꼬리말 띠 아래 끝(띠가 0이면 아래쪽 여백 가운데, rhwp `footer_page_number_y`와
같은 기준), 위쪽은 머리말 띠 위 끝(띠가 0이면 위쪽 여백 가운데), 가로는 본문 왼쪽·가운데·오른쪽, `INSIDE_*`·`OUTSIDE_*`는 표시
번호 홀짝, `NONE`은 그리지 않는다. renderer `PageNumberView`는 그 점에 맞춰 `translate`로 상자를 놓고, `HeaderFooterView`는 띠 위
끝에서 글을 시작한다(꼬리말은 용지 아래 끝에 붙인 최소 높이 상자라 띠와 아래쪽 여백보다 긴 글은 위로 늘어나 용지 밖으로 나가지 않는다).

### 구역마다 쪽 크기·방향·여백 (2026-10-20)

쪽 설정은 구역(`hp:secPr/hp:pagePr`)마다 따로다. decoder `sectionPageGeometries`가 section마다 `viewerPageGeometry`를 정하고(그
section에 `hp:pagePr`가 없으면 앞 section 것을 같은 object로 잇고, 앞에 없으면 문서 첫 `hp:pagePr`), `ViewerSection.page`에 둔다.
`ViewerDocument.page`는 문서 첫 쪽 설정(구역 0과 같은 object)으로, 구역 쪽 설정이 없는 모델·test와 측정 style 표지가 쓴다. 모든
소비자는 `viewerSectionPage(document, sectionIndex)`로 읽는다.

- 용지 방향: 한/글은 가로 방향이어도 `width`·`height`에 세로 용지 크기를 쓰고 `landscape="NARROWLY"`로 표시한다(세로는 `WIDELY`,
  공개 corpus `ext-hwpxlib-page-size`의 B4 가로 문서 줄 배치 폭 86172가 돌린 용지 본문 폭과 같음). decoder는 `NARROWLY`면 긴 쪽을
  너비로 돌린다(`landscape: true`). 여백은 돌린 용지의 위·아래·왼쪽·오른쪽 그대로다.
- 제본 여백(`hp:margin gutter`): `gutterType="LEFT_ONLY"`는 왼쪽, `TOP_BOTTOM`은 위쪽 여백에 더한다. `LEFT_RIGHT`(맞쪽)는 홀수 쪽 왼쪽에
  더하고 `mirrorMargins`를 켜며, renderer는 짝수 쪽(문서 쪽 순서, 다단 `MIRROR`와 같은 기준)에 `viewerPageFrameAt`으로 왼쪽·오른쪽
  여백을 바꾼다. 본문 폭·높이는 홀짝이 같으므로 pagination·측정은 구역 쪽 설정 하나를 쓴다.
- section 해석(`decodeViewerSection`)은 그 구역 쪽 설정을 받아 자리 표시·그림 높이 한도(`objectHeightLimit`)를 정한다.
- pagination(`paginateViewerDocument`·`paginateViewerSectionsIncremental`)은 구역마다 그 쪽 설정의 본문 높이·쪽 틀(용지·쪽 기준 개체
  띠, 단 너비)을 쓰고, section pagination cache는 구역 쪽 크기·여백 값을 비교한다.
- renderer: 측정 DOM(`MeasurementSection`)은 구역 쪽 설정의 본문 폭으로 재고, 쪽 DOM은 쪽마다 `viewerPageFrameAt(구역 쪽 설정, 쪽 번호)`로
  쪽 상자 크기·padding·단 위치·각주 영역·머리말·꼬리말 띠·쪽 번호·원본 위치 개체 틀을 정한다. 문단·표·개체가 읽는 render style의
  `page`는 `renderStylesForPage`로 그 쪽 설정으로 바꾼다(문서 쪽 설정과 값이 같으면 같은 object, 같은 값이면 같은 파생 object라 memo가
  유지된다). 가상화는 쪽마다 높이가 달라도 되게 HWP 고정 쪽과 같은 `fixedPageVirtualRange`(쪽 높이 누적 offset)를 쓴다.
- PDF: 쪽 크기가 모두 같으면 전처럼 첫 쪽 용지 크기 하나로 인쇄하고, 다르면 쪽 크기마다 CSS named page(`hwpxPagePrintCss`)를
  `.viewer-page[data-page-index]`에 붙여 `preferCSSPageSize`로 인쇄한다(HWP 고정 쪽과 같은 방식). verify_pdf가 쪽마다 PDF 용지 크기를
  화면 쪽 상자와 비교한다.
- E2E: verify_app은 쪽마다 쪽 상자 크기·본문 padding(`pageBoxes`, 저장본은 `reopenedPageBoxes`)과 머리말 왼쪽 끝을 낸다. verify:matrix
  `createSectionPageHwpx`(A4 세로 2쪽·A4 가로 1쪽·B5 맞쪽 2쪽)가 쪽마다 상자 크기·padding(맞쪽 짝수 쪽 바꿈)·쪽 번호 아래 끝·머리말 자리,
  가로 구역 세로 본문보다 넓은 표(overflow 없음)·용지 오른쪽 아래 기준 글상자, PDF 쪽마다 용지 크기(pt), B5 둘째 단 편집→Save As→재열기를
  확인한다. 단위 test `tests/layout/section_page_setup.test.ts`.

줄 간격 종류(2026-10-20): decoder `lineSpacingOf`가 `hh:lineSpacing type`을 `ViewerParaStyle.lineSpacingType`으로 읽는다. 백분율(`PERCENT`,
기본)은 값 그대로, 고정 값(`FIXED`)·여백만 지정(`BETWEEN_LINES`)·최소(`AT_LEAST`)는 HWPUNIT 길이라 문단 여백과 같은 단위 규칙(HwpUnitChar
`hp:case`는 그대로, `hp:default`·직접 저장은 2배)으로 읽는다. renderer `paragraphLineHeight`가 CSS 줄 높이로 바꾼다: 백분율은 배수(100% 미만은
100%), 고정 값은 px(모든 줄 같은 높이), 여백만 지정은 `calc(1em + 여백)`, 최소는 `max(1em, 값)`이고, 뒤 둘은 글자 run마다 같은 식을 주어
(`ParagraphSpanLineHeight` context, 편집 입력 칸은 style) 줄 상자가 그 줄의 가장 큰 글자로 정해진다. 빈 문단 한 줄·표 셀 반 줄 간격·표만 든
문단 아래 줄 간격도 같은 식(`leading` = 줄 높이 − 글자 크기)을 쓴다. 쪽 나눔·줄 단위 쪽 나눔은 측정 DOM이 같은 문단 요소로 잰 높이·줄 경계를
쓰므로 따로 근사하지 않는다. 리본은 백분율이 아닌 줄 간격을 "고정 24pt"처럼 보여 주고 −·＋는 160%에서 시작해 백분율로 바꾼다(편집 코어는
늘 `PERCENT`로 적는다). 문단 요소에 `data-line-spacing="종류 값"`(백분율 제외)을 붙인다.

줄 높이 바탕(2026-10-20): CSS 줄 상자는 문단 요소 글자 크기 × 줄 간격(strut)보다 낮아지지 않는다. 문단 요소가 기본 16px를 물려받으면
10pt 160% 줄이 한/글(1000 + 600)보다 20% 커지므로, `paragraphStrutCss`가 문단 글자 run 가운데 가장 작은 글자 모양을 문단 요소에 준다.
글자만 든 문단(빈 문단 포함)은 `min-height: 줄 간격 em`(그 글자 크기 한 줄), 표 셀 첫·마지막 문단은 반 줄 간격(`(줄 간격 - 1) / 2 em`)을
위·아래 margin에서 빼 셀 높이가 한/글(안쪽 여백 + 글자 높이)과 같고(`cellEdges`), 표만 든 본문 문단(표 옆 글자는 공백뿐)은 표 아래에
`(줄 간격 - 1) em` padding을 두고 공백을 접는다(한/글 줄 배치 `vertsize + spacing`). 편집 중 공백뿐인 표 앞·뒤 글자도 흐름 밖 caret
칸에 둔다. 측정 DOM도 같은 문단 요소를 쓰므로 두 pass가 같은 높이를 본다.

E2E: verify_app은 쪽마다 쪽 번호·머리말·꼬리말 상자와 그 상자에 본문 글·그림이 들어왔는지(`pageDecorations`, 편집 중 잘린 줄은 뺌)를
내고, 쪽 번호가 본문과 겹치면 실패로 본다.

### 본문 줄 단위 쪽 나눔 (2026-10-20)

- 측정: 줄 경계는 pagination이 나누려 한 문단만 잰다. `paginateViewerSection`이 쪽(단)에 다 들어가지 않는 글자 문단(`lineSplittable`)의
  줄 경계가 측정값에 없으면 id를 모으고(`SectionPagination.wantedLineBreaks`, 다음 문단과 함께·배분 다단도 요청), renderer layout effect가
  측정 DOM에서 그 문단만 각주와 같은 방식(`measureParagraphLineBreaks`: text node `getClientRects` 줄 조각 + 새 줄 시작 글자 이분 탐색 + 화면
  PUA 대체 offset 되돌림)으로 재서(`measureWantedLineBreaks`) 그 section 측정값의 `lineBreaks[block id]`(`{ y: 문단 위 끝 기준 HWPUNIT,
  position: { content, offset } }[]`, 한 줄이면 빈 배열)에 더한다. 그 section만 다시 나눈다. 편집으로 section을 다시 잴 때는 앞 측정에서 잰
  문단을 함께 재고, 측정 style 표지마다 문단 id·모양·글자·측정 상자 크기를 key로 한 cache(최대 5만 개)에서 글자가 그대로인 문단은 다시
  찾지 않는다(작은 쪽마다 문단이 나뉘는 합성 문서에서 입력마다 수백 문단을 다시 재던 비용).
- pagination(`placeLineSplit`): block이 지금 단에 다 들어가지 않으면 남은 높이 안 가장 늦은 경계(`chooseLineBreak`)에서 나눠 앞 조각을
  놓고 다음 단·쪽으로 가 나머지를 잇는다(한 쪽보다 길면 되풀이). 외톨이줄 보호(`breakSetting.widowOrphan`)면 앞 조각·남은 줄 모두 2줄
  이상, 들어갈 줄이 없으면 다음 단·쪽으로 넘기고, 빈 단에도 들어가지 않으면 들어가는 만큼(최소 한 줄) 놓는다. 나누지 않는 경우: 줄 경계
  없음(측정 전·글자 run 밖 content가 든 문단), 문단 보호(`keepLines`), 아직 지나지 않은 쪽 기준 개체 띠(한 단 흐름), 단 너비가 다른 다단
  (줄 경계는 첫 단 너비로 잰 값). `keepWithNext`(한 단 구역)는 다음 문단 첫 줄(외톨이줄 보호면 두 줄, 나눌 수 없으면 전체)이 같은 쪽에
  들어가지 않으면 이 문단을 먼저 넘기고, `pageBreakBefore`는 문단 `pageBreak`처럼 쪽을 나눈다. decoder는 `hh:breakSetting`을
  `ViewerParaStyle.breakSetting`과 본문 최상위 문단 `ViewerParagraph.breakSetting`에 둔다.
- 원본 줄 배치: 한/글이 쪽 사이에서 나눈 문단은 뒤 줄 `vertpos`가 처음으로 되돌아간다. `layoutTop`은 첫 줄, `layoutLastTop`은 마지막 줄
  세로 위치이고 원본 쪽 시작 판정은 "이 문단 첫 줄 < 앞 문단 마지막 줄"이라 나뉜 문단 자체는 새 쪽을 강제하지 않는다. 무측정 높이
  (`layoutHeight`)는 되돌아간 줄 묶음 높이를 더한다.
- 조각(`lineSplitBlock`): `ViewerParagraph.lineSplit`(`part: head|rest`, `source`, `continues`, 경계 index `from`·`to`, 앞 조각
  `clipHeight`)과 `sliceNoteParagraph`로 자른 글자(편집 anchor 없음), id `${원본 id}@line${from + 1}`, `layoutHeight` = 경계 차이. 보기·
  PDF·측정은 조각 글자만 그리고, 뒤 조각은 첫 줄 들여쓰기·문단 위 간격을, 이어지는 조각은 문단 아래 간격을 빼며 양쪽 맞춤이면
  `text-align-last: justify`다. 편집 중 앞 조각은 `ParagraphView`가 원본 문단 전체를 같은 문단 요소의 높이 `clipHeight`(`border-box`, `overflow: hidden`,
  `.viewer-line-split-clip`)로 잘라 그 자리에서 입력받는다(쪽 아래 각주 앞 조각과 같은 방식, 같은 `hp:t` 입력 칸은 문서에 하나). 쪽 DOM에서 앞
  조각은 원본 문단과 같은 React key라 입력 중 문단이 쪽 끝에서 나뉘거나 합쳐져도 입력 칸을 새로 만들지 않는다.
- 배분 다단(`balance`): 단 너비가 같고 줄 경계가 있으면 영역 block을 줄 단위(`balanceUnits`: 외톨이줄 보호면 처음·끝 두 줄은 한 단위,
  문단 보호·줄 경계 없는 block은 통째)로 펴서 `balancedColumnStarts`로 나누고 같은 문단의 이어진 줄을 다시 조각으로 묶는다
  (`joinBalanceUnits`, 전체면 원본 문단). 너비가 다른 다단은 예전처럼 문단 단위다.
- E2E: verify_app `lineSplits`(쪽·조각·원본 id·글자 수), 편집 대상 `line-split`. verify:matrix `createPageFlowHwpx`가 쪽 번호 자리·겹침,
  머리말·꼬리말 띠, 90도 회전 그림 상자(`PAGE_FLOW_EXPECTED`, 1.5px), 겹친 글상자 쌓임 순서, 쪽 사이·배분 다단의 줄 단위 조각, 화면/PDF 글자
  수, 나뉜 문단 앞 조각 편집→Save As→재열기를 본다.

### Decoder worker

모든 HWPX section 디코딩은 heap 한도(`maxOldGenerationSizeMb` 1024)와 wall-clock timeout(120초)을
건 worker thread에서 실행한다. 두 한도는 worker 요청마다 따로 적용한다. section이 20개 이상이거나
section 하나의 압축 전 크기가 2MiB 이상이면 첫 section 모델을 먼저 보내고 전체 모델은 별도 worker
요청으로 완성하며, 그 밖의 문서는 한 번의 worker 요청으로 전체를 디코딩한다. load ID가
바뀌면 이전 worker를 종료하며 늦게 도착한 결과는 renderer가 무시한다. worker 오류가 발생해도
이미 표시한 첫 section은 유지하고 상태 표시줄에 나머지 페이지 오류를 노출한다.

### 편집 worker

HWPX 편집 엔진은 편집 session(=창)마다 worker thread 하나(`src/main/editing_worker.ts`)에서 실행한다.
worker가 `HwpxSourcePackage`(모든 entry 압축 해제), source tree cache(`package_trees.ts`), `HwpxEditHistory`,
transaction 적용, 증분 projection(`viewer_projection.ts`의 `ViewerProjectionCache`), Save As(임시 파일 쓰기·fsync·
재개봉 비교·viewer 디코딩·link/rename 게시)를 모두 소유한다(`src/main/editing_engine.ts`). main의
`EditingSessionManager`는 IPC 계약을 그대로 두고 요청을 structured clone 메시지(`editing_worker_protocol.ts`)로
넘기며, 응답에 실린 revision·savepoint·undo/redo·dirty 상태를 창별로 거울처럼 들고 있어 닫기 확인·원본 보호 목록을
동기적으로 답한다. package·history는 worker 밖으로 나오지 않고, renderer가 쓰는 projection과 상태만 돌아온다.
projection은 session 시작·refresh·fallback이면 전체 `ViewerDocument`(`projectionId`와 함께), 그 밖의 command·실행 취소·
다시 실행이면 바로 앞 projection에 대한 patch(`ViewerDocumentPatch`: `baseProjectionId`·`projectionId`·바뀐 section
`{ index, section }`·header.xml이 바뀌었을 때만 style map·문서 진단)다. 저장 목적지 결정(`saveAsDestinationDecision`, 원본·다른 session 원본 보호, 심볼릭 링크 거부)과
대화상자는 main에 남고, 결정된 목적지·교체 확인 여부·보호 경로·임시 파일 UUID만 worker에 넘긴다.

- 격리 방식: Node `worker_threads`. 별도 V8 heap에 `resourceLimits`(`maxOldGenerationSizeMb` 1536,
  `maxYoungGenerationSizeMb` 64, `EDITING_ENGINE_RESOURCE_LIMITS`)를 걸 수 있고, 초과하면 app abort 대신
  `ERR_WORKER_OUT_OF_MEMORY`로 끝나 구분할 수 있다. `terminate()`는 동기 무한 loop도 멈추며, fs 접근과 build·Jest
  실행 방식이 decoder worker와 같다. Electron `utilityProcess`는 process 단위 격리를 주지만 Electron 밖(Jest)에서
  실제 경로를 실행할 수 없고 process 기동 비용이 크며, 필요한 heap 한도·강제 종료·fs 접근을 `worker_threads`가 모두
  충족해 쓰지 않았다.
  같은 process 안 thread이므로 native crash(V8·zlib 결함)는 app 전체에 미치고, ZIP entry `Buffer`는 V8 heap 밖
  메모리라 `resourceLimits`에 잡히지 않는다. 그 크기는 `HwpxSourcePackage`의 entry 개수·개별·전체 압축 해제 한도로 묶는다.
- 요청별 wall-clock 한도(`EDITING_ENGINE_TIMEOUTS_MS`): 편집 시작 120초, command(text·style·문단·표·refresh·
  loss policy) 60초, 실행 취소·다시 실행 60초, 저장 180초. 넘으면 worker를 terminate하고
  `EDITING_ENGINE_TIMEOUT`, worker 비정상 종료는 `EDITING_ENGINE_CRASHED`, heap 한도 초과는
  `EDITING_RESOURCE_EXHAUSTED`로 끝낸다(recovery `restart-session`, 한국어 안내). 그 session은 즉시 지워져 dirty 확인·원본
  보호 목록에서도 빠지고, renderer는 편집 모드를 닫되 마지막 문서 화면은 그대로 두고 보기 모드로 돌아간다.
- 저장 중 강제 종료: 목적지는 검증을 마친 임시 파일을 hard link(새 파일)·rename(교체 확인)으로만 게시하므로 반쯤 쓴 목적지는
  생기지 않는다. worker의 `finally`가 돌지 못해 남은 임시 파일은 main이 worker 종료를 기다린 뒤 미리 정한 UUID 경로
  (`saveTemporaryPath`)로 지운다. 게시(link·rename)가 성공하면 worker는 응답 전에 같은 id로 `{ progress: 'published' }`
  (`EditingWorkerProgress`)를 보낸다. 그 뒤(임시 이름 정리·폴더 fsync 중) timeout이 나면 main은 "저장 파일은 만들지 않았다"가
  아니라 저장 파일은 이미 만들었지만 마무리를 확인하지 못했다고 안내한다.
- 순서: main은 창별 queue(`enqueue`)로 한 창의 요청을 하나씩 보내고 worker도 도착 순서대로 처리한다. 다른 창의 session은
  각자 worker에서 병렬로 돈다. 편집을 끝내거나 창을 닫거나 다른 문서로 교체하면 worker를 종료하고 대기 요청은
  `EDITING_SESSION_EXPIRED`로 끝낸다. `stop`은 창별 세대를 올리고 기록 삭제·worker 종료가 끝나면 resolve하는 Promise를
  돌려준다. 아직 끝나지 않은 `start`·`recover`는 worker를 기다린 뒤 세대가 바뀌었으면(그 사이 창이 닫힘) 새 worker를 끝내고
  session을 만들지 않는다(`start`는 기록을 만들기 전이고, `recover`는 옛 기록을 그대로 두거나 이미 옮긴 새 기록을 남긴다).
  timeout·crash·OOM으로 끝난 session의 저장하지 않은 편집은 아래 복구 기록에서 되살린다.
- 증분 projection(`src/core/parser/viewer_projection.ts`): worker는 마지막으로 보낸 projection의 package·section별 해석
  결과·header style map·그림 resource를 들고 있고, 새 package와 entry bytes를 비교해(`changedEntryPathsSince`, command
  종류를 믿지 않으므로 실행 취소·다시 실행도 같은 규칙) 바뀐 entry만 다시 해석한다. section 해석(`decodeViewerSection`)은
  그 section XML, header의 `styleCharacterIds`·문단 style `heading`, 그 구역 쪽 설정(쪽 크기와 그에서 온 자리 표시 높이 한도)에만 달려 있다.
  각주·미주 번호, 목록 번호(`applyParagraphMarkers`), 개체 순번, `hp:t`·문단(빈 문단 anchor) 순번은 모두 section 안에서
  세고, 쪽 번호 이어 세기(`startNum`)·머리말·꼬리말 상속은 renderer가 쪽 목록에서 매번 다시 정한다(`page_decorations.ts`).
  - section XML이 바뀌면 그 section만 다시 해석한다. 그 section의 `hp:pagePr`가 바뀌면 그 쪽 설정을 잇는(`hp:pagePr`가 없는) 뒤
    section도 XML은 그대로지만 다시 해석한다(section마다 해석에 쓴 쪽 설정을 들고 값으로 비교한다).
  - header.xml이 바뀌면 style map을 다시 읽고, `heading`(목록 번호·글머리표) 또는 `charPrIDRef`(빈 문단
    caret 글자 모양)가 바뀐 문단 style id를 `paraPrIDRef`·`styleIDRef`로 참조하는 section도 다시 해석한다. 글자·문단·셀
    모양 command는 새 id만 더하므로 보통 편집한 section만 해당한다.
  - 글자·문단·셀 모양 definition(`charStyles`·`paraStyles`·`cellStyles`)은 id별로 앞 header와 비교해 바뀐 것만
    patch에 담는다(`styleChanges`, 지운 id는 null). section 해석 결과는 이 definition 내용과 무관하므로 다시 해석하지 않고,
    바뀐 id를 참조하는 section 위치만 `restyledSections`로 알린다. 참조 id는 해석 결과(`ViewerSection`)의 본문·표 셀·머리말·
    꼬리말·각주·미주 문단 `charStyleId`·`paraStyleId`와 셀 `borderFillId`로 정한다(`sectionStyleIds`, section object별
    cache). 기존 id의 definition이 바뀌면 그 id를 쓰는 section 모두가 해당하고(모든 section이 쓰면 모두), 글꼴 목록
    (`fonts`)이 바뀌면 글꼴 이름이 여러 글자 모양에 번지므로 style map 전체(`styles`)를 보낸다.
  - 전체 다시 해석(전체 문서 응답): entry 목록(경로·순서)이 바뀌었을 때, section·header 밖 entry(그림·manifest 등)가
    바뀌었을 때, 문서 첫 쪽 설정(첫 `hp:pagePr`, `ViewerDocument.page`)이 바뀌었을 때. 둘째 구역부터의 쪽 설정 변경은 위처럼
    그 구역들만 다시 해석한다. refresh(충돌 복구)도 처음부터 해석한다.
  - 동치 검사(`tests/parser/viewer_projection.test.ts`): 공개 corpus 38종에 golden 회귀와 같은 command 표본을
    적용·되돌리기·다시 적용·되돌리기한 4,049단계에서 patch를 앞 문서에 적용한 결과가 같은 package의
    `decodeViewerDocument`와 `toStrictEqual`로 같다(80 section large-progressive는 10단계마다와 마지막, 나머지는 매 단계 비교:
    3,893회). patch에 없는 section·style map·쪽·resource는 앞 문서 object를 그대로 쓰고, `styleChanges`에 없는 id의
    style object도 그대로이며, 바뀐 id를 쓰는 section은 모두 patch나 `restyledSections`에 있다. header 목록 번호 정의 변경,
    section별 style definition 변경(새 글자 모양·기존 글자/문단 모양·셀 테두리·글꼴 목록), 쪽 크기·그림 entry fallback은
    따로 검사한다.
- renderer 적용: renderer는 마지막 `projectionId`와 문서를 ref로 들고, patch의 `baseProjectionId`가 같으면
  `applyViewerDocumentPatch`로 바뀐 section만 새 object로 바꾼다. `styleChanges`는 앞 style map을 복사해 바뀐 id만 바꾸거나
  지우고, `restyledSections`의 section은 내용은 같은 얕은 복사로 새 object가 되어 측정·쪽 나눔 cache가 그 section만 다시 한다. 다르거나(응답을 놓친 경우) section 수·위치가 맞지 않으면
  (`ViewerDocumentPatchMismatchError`, `applyViewerDocumentPatchIfCurrent`) 편집 실패로 다루지 않고 patch를 버린 뒤 refresh로
  전체 문서를 받아 다시 맞춘다. revision·selection 처리(`reconcileEditingSelection`)는 전과 같다.
- main thread에 남은 일: IPC 요청 검증과 경로 허용목록, worker 응답의 structured clone 역직렬화와 renderer IPC 직렬화(편집
  결과는 patch라 작다), 저장 목적지 `lstat`/`stat`, 대화상자. large-progressive(80 section, 5 MiB 그림)의 keystroke 하나
  commit은 전체 projection 경로(매번 전체 해석 + 전체 문서 clone, 결과 12.8 MB) p50 679ms에서 worker 증분 경로 p50 7.3ms
  (main 점유 0.75ms, 결과 75 KB)가 됐다(`HAN_FLOW_BENCHMARK=1 npx jest --runInBand
  tests/performance/editing_worker_benchmark.test.ts`, Linux x64 Jest 기준). 실행 취소·다시 실행은 p50 16ms다.

### 편집 복구 기록

저장하지 않은 편집은 worker 메모리에만 있으므로 앱 강제 종료·OS 종료·worker 중단(timeout·crash·OOM)에 대비해 session마다
복구 기록을 쓴다(`src/main/recovery_journal.ts`).

- 위치·권한: `app.getPath('userData')/recovery/<sessionId>/journal.hfj`. 폴더 0o700, 파일 0o600. session id는 소문자 UUID만
  받고 경로가 복구 폴더 바로 아래인지 확인한다(`recoveryJournalDirectory`). 폴더·파일이 링크이거나 일반 파일이 아니면 열지 않는다.
- 형식(version 4): 한 줄에 record 하나, `<JSON byte 길이>:<CRC-32 8자리 hex>:<JSON>\n`(CRC는 ZIP과 같은 `crc32` helper).
  첫 record는 header(형식·version, 앱 version, 원본 절대 경로, 원본 크기·수정 시각·SHA-256, session 시작 시각)다. 원본 지문은
  worker가 원본을 한 번 읽은 bytes로 계산하고 package도 그 bytes에서 연다(`readFileWithFingerprint`, 2026-10-18). 열린 handle의
  크기·수정 시각이 읽기 전후로 다르면 편집을 시작하지 않는다. 예전에는 package와 SHA-256이 파일을 따로 읽어 그 사이 바뀐 파일이면
  지문과 편집하는 내용이 어긋날 수 있었다. 그 뒤
  record는 history 순서대로 `commit`(history가 받아들인 forward `EditTransaction` 그대로: command·selection·inputType·
  compositionId·timestamp), `undo`, `redo`, `saved`(Save As 성공 지점)이며 모두 적용 뒤 package revision과 시각을 담는다.
  문서 bytes는 쓰지 않는다(command 안의 입력 글자·XML 조각만). version 2는 표 구조 command를 변경 조각(`patch-table-fragment`)으로
  담는다. version 1(표 원문 두 벌 `replace-table-fragment`) 기록도 그대로 읽어 replay하고, 복구한 뒤 이어 쓰는 새 기록은 version 2
  header로 쓴다. version 1 기록에 version 2 command가 있으면 구조 오류다. version 1만 아는 앱은 version 2 기록을 다른 version으로
  보고 손대지 않는다. version 3(2026-10-14)은 글자 command·selection이 표 앞·뒤 합성 caret anchor(`#hp:p:N:table-before|after`)를
  가리킬 수 있다. 각주·미주·머리말·꼬리말 글자는 일반 `#hp:t:N` anchor라 형식이 같지만, 같은 때 넓힌 편집 범위를 이전 앱이 replay하지
  않도록 함께 올렸다. version 1·2 기록도 읽어 replay하되 그 기록에 표 앞·뒤 anchor가 있으면 구조 오류(격리)이고, 복구한 뒤 이어 쓰는
  기록은 그때 version 3이었다. version 2까지만 아는 앱은 version 3 기록을 손대지 않는다. version 4(2026-10-20)는 각주 만들기·지우기
  command(`insert-footnote`·`delete-footnote`)를 담을 수 있다. 글상자·메모 글자와 각주·머리말·글상자의 글자·문단 모양·문단 나눔은 형식이
  같지만 이전 앱이 replay하면 거부하므로 함께 올렸다. version 5(2026-10-20 2차)는 미주 만들기·지우기 command(`insert-endnote`·`delete-endnote`)를
  담을 수 있고, 표 셀·글상자 안 각주·쪽마다 매기는 각주·번호 문단 Enter·메모 모양을 함께 올렸다. version 1~4 기록에 미주 command가 있으면
  구조 오류(격리)다. version 1~3 기록도 읽어 replay하되 그 기록에 각주 command가 있으면 구조 오류(격리)이고,
  복구한 뒤 이어 쓰는 기록은 version 4다. version 3까지만 아는 앱은 version 4 기록을 손대지 않는다. 같은 200 KiB 표 행 추가·실행 취소 반복은 전에는 약 146번째 편집에서 64 MiB 한도에 닿았고, 지금은 약 1.1만 번이 든다.
- 쓰는 곳: main. worker의 `EditingEngine`이 commit·undo·redo·markSaved를 할 때 record를 쌓고 같은 응답 message에 실어 보내면
  (`EditingWorkerResponse.journal`, 실패 응답 포함) `EditingSessionManager`가 `RecoveryJournalWriter`에 넘긴다. main에 두는
  이유는 worker가 timeout·OOM으로 강제 종료돼도 이미 응답한 편집은 main에 있어 하나도 잃지 않기 때문이다(worker 안에서 쓰면 마지막
  flush 뒤 편집을 worker와 함께 잃는다). 중단을 일으킨 요청은 응답이 없어 기록되지 않으므로 replay가 같은 중단을 되풀이하지 않는다.
- 내리는 정책: session이 dirty일 때만 파일이 있다. 처음 dirty가 되면 header와 지금까지의 모든 record로 파일을 만들고, 그 뒤로는
  덧붙인다. 저장 직후·원래 상태로 되돌려 dirty가 아니면 파일을 지우고 record는 메모리에 둔다(다시 dirty가 되면 처음부터 다시 쓴다).
  디스크 쓰기는 `write` + `fdatasync`(새 파일이면 폴더 fsync)이고, 쉬고 있다가 들어온 첫 편집은 바로, 빠르게 입력하는 동안은
  마지막 flush 뒤 500ms(`RECOVERY_FLUSH_INTERVAL_MS`)가 찰 때 모아서 내린다. 창 blur, Save As 전, 닫기 확인 전에는 바로 내린다.
  최악의 손실 구간은 앱 process 강제 종료·OS 종료 때 약 0.5초 + fdatasync 시간의 입력과, 그때 worker가 아직 응답하지 않은
  요청(기록은 응답에 실려 오므로)이다. worker 중단은 중단을 일으킨 요청 말고는 손실이 없다.
  쓰기는 비동기 fs라 main event loop를 막지 않는다.
- 지우는 때: 정상 종료(`stop`: 편집 끝내기·창 닫기·다른 문서 열기는 모두 저장 또는 [저장하지 않음]을 거친다), Save As 뒤 dirty가
  아니게 됐을 때(위 규칙), 복구 대화상자의 [버리기]. worker 중단·앱 강제 종료에서는 남긴다(`retain`). 편집 session이 있는 창의
  `close`는 한 번 막고, renderer에 남은 입력을 반영하게 한 뒤(위 문서 교체·종료 절) dirty면 닫기 확인([저장]·[저장하지 않음])을 거친 뒤, `stop`(기록 삭제·worker 종료)이 끝나고 나서 창을
  닫고 앱 종료를 이어 간다. 창이 다 닫힌 뒤 `will-quit`에서 종료를 미루면 Electron 44가 끝나지 않으므로 창 단계에서 기다린다.
  닫기 확인 없이 사라진 창(renderer 비정상 종료 등)은 `window-all-closed`가 `whenStopped`를 기다린다. 그래서 버린 편집이
  다음 실행에서 복구 제안으로 돌아오지 않는다
  (`verify_app.mjs`가 편집 E2E마다 정상 종료 뒤 남은 기록 0개를 확인한다).
- 저장 지점: Save As 뒤에도 session은 원본 package 위에서 계속 편집하므로 새 기준 파일로 기록을 다시 시작하지 않고 `saved`
  record를 남긴다. replay가 같은 지점에서 `markSaved`를 불러 savepoint·dirty·저장 이전으로의 실행 취소까지 그대로 되살린다.
- 읽기: main은 기록 목록·제안에 첫 record(header)만 읽는다(`readRecoveryJournalHeader`, 파일 앞 최대 256 KiB). 63 MiB 기록
  하나를 목록에 올리는 데 전체를 해석하던 때는 약 0.8초 main을 막았고, header만 읽으면 수 ms다(합성 기록, Linux 컨테이너).
  전체 record의 길이·CRC·구조는 [복구]를 고른 뒤 편집 worker가 확인한다(`decodeRecoveryJournalFor`: main이 제안 때 본 header와
  같아야 한다). 마지막 줄이 길이·CRC·줄바꿈 중 하나라도 맞지 않으면 쓰다 끊긴 꼬리로 보고 버린다. 깨진 record 뒤에 줄이 더 있으면
  손상이다. header 손상·링크·크기(64 MiB) 초과는 목록을 읽을 때, 중간 손상·구조 오류·record 수(100,000)·record 하나(16 MiB) 한도
  초과는 [복구] 때 worker가 찾아내며, 어느 쪽이든 실행하지 않고 `quarantine-<id>-<시각>` 폴더로 옮긴다. 파일은 `O_NOFOLLOW`로
  열고(Windows는 연 handle의 fstat으로 다시 확인) 일반 파일인지 본다. 다른 형식 version은 손대지 않는다(그 version 앱이 열 수 있다). `commit` record의
  command는 편집 엔진이 forward transaction에 넣는 종류(`FORWARD_EDIT_COMMAND_TYPES`)만 받는다. inverse 전용 `restore-*`는
  구조 오류다. 쓰는 쪽도 한도에 닿거나 디스크 쓰기에 실패하면 기록을 멈춘다. 한도 초과는 최신 상태를 담지 못하는 파일을 지우고
  (앞부분만 복구하면 사용자가 모르는 옛 상태가 되므로), 쓰기 실패는 이미 내린 앞부분을 남긴다. 어느 쪽이든 조용히 멈추지 않고
  `onJournalStopped` → `editing:recoveryJournalStopped`로 그 창의 renderer에 알려, 그 session 동안 상태 막대에
  "복구 기록 중단 · 저장 필요"(자세한 이유는 tooltip)를 계속 표시한다.
- 복구(`EditingSessionManager.recover`): main이 기록 파일 bytes를 읽고(header만 해석) 새 worker로 원본을 열어 그 지문(SHA-256
  포함)이 header와 같을 때만(다르면 `RecoverySourceChangedError`, 기록 보관) 기록 bytes를 담은 `replay` 요청을 보낸다. worker가
  전체 기록을 해석·검증하고 편집 수와 끊긴 꼬리 여부를 결과에 담는다. worker는 live 편집과 같은 `commitSynchronized`·`undo`·`redo`·`markSaved` 경로로 record를
  차례로 적용하고 단계마다 기록된 revision과 비교한다. history grouping은 transaction timestamp로 정해지므로 같은 묶음이
  다시 만들어진다. replay는 planner를 거치지 않으므로 commit마다 먼저 `assertReplayableTransaction`(`replay_guard.ts`)으로
  live 편집이 만들 수 있는 모양인지 본다. forward command 종류만 받고, 글자 command는 대상이 그 section의 `#hp:t:N`·빈 문단·표 앞뒤
  합성 anchor이고 범위가 0 이상 정수(`from <= to`)이며 실행 취소 전용 option(`restoreSelfClosingTag`·`insertSource`·`removeCreatedText`)이
  없어야 하고, 문단 fragment 교체는 교체 fragment가 `hp:p`만 이어 붙인
  것이고 각 문단이 문단 구조 command 공통 규칙(`paragraphStructureViolation`)을 통과해야 하며, 표 fragment 교체는 `hp:tbl`
  하나이고 바꾸기 전 표에 없던 element 이름을 들이거나 표 뼈대·단순 텍스트 셀 element가 아닌 것(그림·수식·중첩 표·제어 등)의
  개수를 늘리지 않아야 한다. 표 변경 조각은 기록에 표 원문이 없으므로 transaction의 유일한 command여야 하고, 필드 모양(길이 정수, SHA-256 hex 64자,
  `[offset, 지울 길이, 넣을 원문]` 조각 배열)을 먼저 확인한 뒤 replay 직전 package의
  현재 표에 길이·SHA-256을 맞춰 조각을 적용한 결과에 같은 표 규칙을 건다. replay는 worker의 heap 한도와 `replay` timeout(300초) 안에서 돌고, 실패·timeout·crash한 기록은
  격리한다. 성공하면 새 session 기록을 디스크에 내린 뒤 옛 기록을 지운다.
- 묻는 때(`index.ts`): 앱 시작(첫 창 load 뒤 남은 기록 목록, 시작하며 여는 문서의 기록은 제외), HWPX 문서를 열었을 때 같은 원본
  경로의 기록(가장 최근 하나), 편집 엔진이 중단된 직후(renderer가 "편집 세션 종료"로 보기 모드로 돌아간 뒤). 창을 부모로 한 대화상자가
  "저장하지 않은 편집 내용이 있습니다. 복구하시겠습니까?"와 마지막 변경 시각(기록 파일 수정 시각)·기록 크기를 보여 주고
  [복구][버리기][나중에]를 받는다. 편집 수와 끊긴 꼬리 여부는 전체 기록을 해석해야 알 수 있어 [복구] 뒤 상태 막대에 알린다.
  제안 전에는 원본을 `lstat`으로 크기·수정 시각만 비교하고 hash하지 않는다(내용 비교는 [복구] 때 worker가 위 지문으로 한다).
  원본이 바뀌었거나 없으면 복구할 수 없다고 알리고 [나중에][버리기]만 준다. 기록 header의 원본 경로는 앱 밖에서 바뀔 수 있으므로,
  앱 시작 목록에서는 local 경로가 아닌 기록(Windows의 UNC `\\server\share`·장치 경로 `\\?\`·`\\.\`·드라이브 상대 경로·대체
  데이터 stream, 다른 OS의 상대 경로)을 `lstat` 전에 건너뛰어 원격 공유에 접속하지 않는다(`isLocalRecoverySourcePath`). 그 문서를
  사용자가 직접 열면 문서 열기 쪽에서 묻는다. 연결된 network drive 문자는 문자열로 구분할 수 없어 local로 본다. [복구]는 main이 `recovery:start`로 원본 경로와 기록
  ID를 보내고, renderer가 원본을 열고(배경 로딩까지 끝난 뒤) `editing:recover`를 부른다. main은 자기가 보낸 기록만 받는다.
  사용 중인 기록(열린 session·복구 중인 기록 `activeJournalIds`, 대화상자를 띄운 기록, 창에 복구를 보낸 기록 `journalsInUse`)은
  목록·제안에서 빼고, `recover`도 복구 중인 기록을 다른 창이 다시 집으면 거부하므로 두 창이 같은 기록을 동시에 복구하지 않는다.
  결과는 편집 모드·dirty 상태이고 사용자가 확인한 뒤 다른 이름으로 저장한다. replay 실패는 격리 위치를 알리고 [보관][버리기]를 준다.
  E2E는 `HAN_FLOW_E2E_RECOVERY_ACTION`(recover·discard·later)으로 답한다.
- 보관 기한: 격리한 기록, [나중에]로 남긴 기록, 다른 형식 version 기록, 묻기 전 기록은 마지막으로 바뀐 뒤(기록 파일 수정 시각,
  격리 폴더는 이름의 격리 시각과 폴더 수정 시각 중 늦은 쪽) 30일(`RECOVERY_RETENTION_MS`)이 지나면 지운다(`pruneRecoveryJournals`).
  첫 창 load 뒤 시작 복구 제안 앞에서 비동기로 돌아 시작을 막지 않고, 열린 session·복구 중인 기록과 다른 이름은 건드리지 않으며,
  링크는 따라가지 않고 링크만 지운다. 그 전까지는 앱 시작 때마다·문서를 열 때 계속 묻는다.
- 한계: 창마다 session·기록이 따로라 여러 창이 같은 원본을 편집하다 함께 중단되면 기록이 여러 개 남고, 문서를 열 때는 가장
  최근 기록 하나만 묻는다(나머지는 앱 시작 때 묻는다). 복구는 같은 원본 bytes에만 하므로 원본을 다른 프로그램이 고친 뒤에는 복구할
  수 없다. 다른 앱 version이 만든 같은 형식 version 기록은 replay의 revision 검사로만 일치를 확인한다.

### 편집 화면 갱신(renderer)

- 편집 patch가 section만 바꾸면 style map·쪽·resource object가 그대로라 측정·조판 입력(`renderStyles`)도 그대로다.
  측정 DOM은 section마다 memo한 `MeasurementSection`이라 바뀐 section만 다시 그린다. 글꼴 목록이 바뀔 때만 글꼴을 다시 찾는다.
- 글자·문단·셀 모양 command처럼 style definition을 바꾼 patch도 바뀐 id만 새 style object다. 찾은 글꼴 이름을 넣은 글자 모양
  (`resolveCharStyles`)도 원본 object와 찾은 글꼴이 그대로면 앞 object를 다시 쓴다. 측정값은 style object 대신 측정값 표지
  (`MeasurementStylesTracker`, `src/renderer/src/measurement_styles.ts`)와 함께 둔다. 적용한 patch가 알린 id(`styleChanges`)만
  object가 바뀌면 표지를 그대로 두고(그 id를 쓰는 section은 이미 새 object다), 쪽 크기·resource가 바뀌거나 patch가 알리지 않은 id가
  바뀌면(찾은 글꼴 변경, 글꼴 목록이 바뀐 patch의 style map 전체) 새 표지를 만들어 모든 section을 다시 잰다. `MeasurementSection`
  memo도 section·너비·표지만 비교한다.
- 측정값(`DocumentLayoutMeasurements`)은 section마다 그 측정에 쓴 section object와 함께 둔다. 같은 style이고 글꼴이 모두
  준비돼 있으면 layout effect에서 바뀐 section만 그리기 전에 바로 재고(`measureDocumentLayout`), 글꼴을 내려받는 중이면
  `fonts.ready` 다음 frame에 다시 잰다. 전체 문서로 바뀌면(열기·편집 시작·refresh) 전처럼 측정값을 비우고 모두 다시 잰다.
- pagination은 section마다 새 쪽에서 시작하고 다단·원본 줄 위치 상태도 section마다 처음부터 세므로
  (`paginateViewerSection`) 문서 쪽 목록은 section별 결과를 이어 붙인 것과 같다. `paginateViewerSectionsIncremental`은
  section·위치·구역 쪽 크기·여백·측정 object가 그대로인 section의 쪽 object를 다시 쓴다(`tests/layout/section_pagination.test.ts`가
  이전 문서 단위 구현과 38종 fixture에서 비교). 쪽 번호·머리말·꼬리말 decoration은 쪽 목록에서 매번 다시 정하고, 가상화
  범위는 쪽마다 그 구역 용지 높이로 센다.
- 편집 capability·문단 구조·자리 표시 개수는 section object별 `WeakMap` cache로 바뀐 section만 다시 센다.
- 머리말·꼬리말 입력 칸은 쪽마다 같은 anchor로 되풀이된다. `HeaderFooterView`는 마지막으로 focus를 받은 쪽(`activeDecorationPage`)에만
  `desiredSelection`을 넘겨 여러 쪽의 입력 칸이 focus를 다투지 않게 하고, 다른 쪽 칸은 projection으로 같은 글자를 함께 받는다.
- 그림 data URL은 resource object마다 한 번만 만든다. 전에는 render마다 5 MiB base64를 이어 붙여 React가 이전 `src`와
  글자 단위로 비교했고, 그림이 든 꼬리말이 있는 쪽마다 수십 ms가 들었다.
- 패키지 앱 측정(`xvfb-run -a npm run benchmark:edit-latency`, large-progressive 15,004쪽, Linux x64 xvfb):
  한 글자 입력 event부터 편집 결과가 DOM에 반영될 때까지 p50 989ms → 31ms(p95 2,084ms → 44ms), 다음 frame까지
  p50 1,224ms → 41ms. 요청 왕복(편집 요청 시작부터 결과 도착) p50 594ms → 12ms, 결과 도착부터 DOM 반영 p50 310ms → 18ms.
- 글자 모양 측정(`HAN_FLOW_EDIT_LATENCY_MODE=bold`, 같은 문서 15,003쪽): 문단 글자 전체를 골라 [굵게]와 [실행 취소]를 번갈아
  20번 누른다(같은 모양 definition이 있으면 command가 그 id를 다시 쓰므로 켜고 끄기만으로는 header가 처음 한 번만 바뀐다).
  누른 때부터 측정 DOM을 다시 재고 쪽을 다시 나눈 때(`han-flow:layout-measured` 표시)까지 p50/p95 401.8/464.5·361.0/437.4ms →
  40.7/56.8·37.1/45.3ms(같은 컨테이너 두 번씩), DOM 반영 p50 219.1·209.5ms → 40.9·37.2ms, 다시 잰 section 80 → 1.

### HWP Web Worker

renderer adapter는 HWP를 열 때 rhwp 전용 module Worker를 만들고 WASM과 검증된 HWP byte를
transfer한다. document 생성, 페이지 정보, SVG와 text layout 생성은 UI thread 밖에서만
실행한다. open은 30초, page SVG·text layout은 요청마다 15초 제한을 두며, 제한을 넘기거나
새 문서를 열면 Worker 자체를 종료해 동기 WASM 작업도 계속 실행되지 않게 한다.

모든 요청과 응답은 증가하는 ID로 연결한다. 늦은 응답은 버리고 Worker crash·timeout이면
진행 중 요청을 같은 분류 오류로 끝낸 뒤 열린 문서 상태와 cache를 무효화한다. Worker가
반환한 SVG는 script·event·외부 resource 검사와 5천만 문자 상한을 통과해야 하며, text
layout도 JSON parse 전에 같은 크기 상한을 적용하고 run·문자·좌표 범위를 다시 검사한다.

### Renderer

- HWPX `ViewerDocument`를 읽기 전용 flow page로 표시
- HWP `FixedPageDocument`의 세로·가로 용지와 section index를 보존
- HWP WASM과 약 7 MB asset을 `.hwp`를 열 때만 지연 로딩
- HWP 첫 페이지 SVG를 먼저 생성하고 짧은 유휴 구간 뒤 나머지 페이지를 순차 생성
- HWP SVG의 실행 요소·event attribute·외부 resource를 거부한 뒤 blob image로 표시
- SVG image가 표시된 뒤 React text layer를 붙여 검색(macOS `⌘F`, 그 밖 `Ctrl+F`)·선택·접근성 제공
- `pageNum`을 본문 밖 머리말·꼬리말 띠의 쪽 번호 decoration으로 표시(위 "쪽 본문·머리말·꼬리말·쪽 번호")
- 구역별 `header/footer`를 페이지 위·아래 decoration으로 표시하고 `BOTH/EVEN/ODD` 선택
- 폰트 대체, 페이지 overflow, 로딩 시간 진단
- 시스템 함초롬체의 한글·영문 family 별칭 해석(글꼴 파일은 번들하지 않음)
- 50페이지 이하는 전체 DOM 렌더
- 50페이지 초과는 viewport 주변 page만 mount
- 트랙패드 pinch와 modifier(`⌘` 또는 `Ctrl`)+`+`/`-`/`0`을 50–200% zoom 상태로 통합
- 단축키 modifier는 preload가 노출한 `process.platform`으로 정한다. macOS는 `metaKey`, 그 밖은
  `ctrlKey`(Alt·Win 조합 제외)를 쓰고 Windows·Linux에는 `Ctrl+Y` redo를 더한다.
- `contentEditable`의 `historyUndo`·`historyRedo` 기본 동작은 막고 main history로 보낸다.
- package bytes와 history는 소유하지 않는다. HWPX 편집 surface는 `plaintext-only` 입력을 main
  편집 session의 transaction으로만 보내고, HWP fixed page는 편집하지 않는다.
- 글꼴 대체는 platform별 체인(Windows 맑은 고딕·바탕, macOS Apple 글꼴, Linux Noto)과 한/영 alias를 쓴다.

첫 화면은 OWPML `lineseg`와 셀 선언 높이를 사용하는 결정적 pagination으로 즉시 표시한다.
동시에 화면 밖 측정 레이어가 원본 block과 표 행을 현재 resolved font로 한 번 렌더링해 CSS
높이를 HWPUNIT으로 되돌린다. 두 번째 pagination은 실측 행이 남은 공간에 들어갈 때만 경험적
표 분할을 생략하고 `lineseg vertpos`가 되감기는 원본 페이지 경계를 적용한다. 실측 높이가
더 크면 내용 보존을 위해 행 단위 분할이 원본 경계보다 우선한다.

측정 모드의 `measurable` 표시는 top-level 문단에서 `TableView`와 각 셀의 `ParagraphView`까지
전파한다. 따라서 셀 문단은 페이지 전체 폭이 아니라 실제 colgroup과 셀 너비에서 줄바꿈된 DOM
높이를 가지며, 일반 화면 렌더에는 측정용 data attribute를 노출하지 않는다.

`cell_fragment`의 순수 함수는 셀 위·아래 padding과 문단별 실측 높이를 사용해 head/tail 후보를
계산한다. 첫 문단이 남은 공간에 들어가지 않거나 모든 문단이 들어가면 분할하지 않으며, 문단
참조와 순서를 그대로 보존한다. rowSpan 참여 행, 이전 rowSpan에 덮인 행, 동시에 둘 이상의 셀이
넘치는 행과 단일 초대형 문단은 기존 행 단위 pagination 또는 overflow 진단으로 fallback한다.
측정값이 있는 두 번째 pagination pass에서만 `fragmentTableBlock`에 연결하고, 무측정 첫 pass는
기존 행 단위 결과를 유지한다.

표 셀은 한/글처럼 선언 높이(`hp:cellSz height`, 안쪽 여백 포함)를 최소 높이로 그린다(2026-10-20, `cellMinimumHeight`). 표 칸에는
`min-height`가 듣지 않으므로 `td`의 `height`(행 최소 높이로 쓰인다)와 `box-sizing: border-box`를 쓰고, 내용이 길면 행이 늘어난다.
한 쪽 본문보다 높은 선언 높이는 쪽 본문 높이에서 되풀이 머리글 행 높이를 뺀 값의 90%(`cellHeightLimit`, 표 테두리·표 아래 줄 간격 자리)로 줄인다(내용이 짧은 행이 쪽을 넘치지 않게). 무측정 첫 pagination은 원래 선언
높이를 행 높이로 쓰고(`declaredRowHeight`), 측정 DOM의 행 높이(`tableRowHeights`)도 같은 셀 높이를 재므로 두 pass가 같은 높이를 본다.
내용은 남은 자리에 들어가지만 선언 높이가 들어가지 않는 행은 `findSplittableCell`이 넘치는 셀을 찾지 못해 나누지 않고 다음 쪽으로 간다.

원본 셀은 결정적 `sourceCellId`를 가지며 pagination이 만들 continuation cell은 `splitTop`과
`splitBottom`을 사용할 수 있다. renderer는 잘린 위·아래 border와 padding을 제거하고 fragment의
원본 선언 높이를 해제하며 vertical-align을 top으로 고정한다. flag가 없는 원본 셀의 스타일은
기존과 동일하다. `full`, `head`, `tail`, 양쪽이 잘린 중간 조각은 서로 다른 React key를 사용한다.

부분 행은 원본 행의 DOM 실측값을 다시 참조하지 않고 `fragmentHeight`를 명시해 pagination 높이를
결정한다. `rowSpan > 1`인 셀이 하나라도 있는 표는 표 전체에서 셀 분할을 비활성화하고 기존 행
단위 pagination으로 fallback한다. 단 하나의 셀이 넘칠 때 head를 현재 fragment에 넣고 tail을
다음 fragment로 넘긴다. 짧은 이웃 셀의 내용은 head에만 두고 tail에는 빈 placeholder를 남겨
열 구조와 배경을 유지하며, 여러 페이지에 걸치면 잘린 padding을 다시 더하지 않고 반복 분할한다.
테두리 두께는 현재 문단 수용량 계산에 포함하지 않으므로 공개 fixture와 production 문서의 실제
overflow 진단으로 검증한다.

### PDF export

renderer는 PDF 준비 요청을 받으면 page virtualization을 잠시 해제하고 폰트와 이미지 decode,
React paint가 끝날 때까지 기다린다. print media에서는 toolbar, status bar, page shadow와 page
gap을 제거한다. HWPX는 쪽 크기가 모두 같으면 HWPUNIT 용지 크기를 inch로 변환한 단일 custom page size를, 구역마다
다르면 HWP처럼 쪽 크기별 CSS named page(`hwpxPagePrintCss`)와 `preferCSSPageSize`를 사용한다.
HWP fixed page는 각 article에 고유한 CSS named page와 px 용지 크기를 부여하고
`preferCSSPageSize`로 인쇄한다. 인쇄 flex container는 좌측 원점에 정렬해 가로 page가 첫 세로
page 폭을 기준으로 가운데 정렬되어 잘리는 것을 막는다. main process는 0 margin과 background
인쇄 옵션으로 `printToPDF`를 실행하고 완료 또는 오류 후 화면 가상화를 복원한다.
쪽 번호는 화면과 PDF가 동일한 DOM을 사용하므로 두 출력에서 같은 위치와 값을 유지한다.
pagination 결과는 block 배열과 함께 section index와 section 내부 page index를 보존한다.
renderer는 이를 이용해 `startNum page > 0`에서 번호를 재시작하고, 새 정의가 없는 section은
앞 section의 쪽 번호와 header/footer를 이어받는다. header/footer의 `subList` 문단은 본문과
같은 문단·표·이미지 renderer를 쓰되 절대 위치 decoration으로 배치해 본문 pagination에는
영향을 주지 않는다.

## 대형 문서 로딩

```text
package index
  ├─ small document → worker(full document) → render
  └─ large document → worker(first section) → first paint
                    └→ worker(full document) → load ID 확인 → model 교체
                                              → viewport virtualization
```

현재 첫 단계도 image resource를 포함해 이미지 누락 없이 표시한다. 다음 최적화 후보는 첫
section에서 실제 참조한 resource만 먼저 읽는 것과, section 단위 모델을 순차적으로 합치는
방식이다. 정확도를 잃는 lazy loading은 도입하지 않는다.

## v1 품질 관문

- 공개 synthetic fixture 기반 parser/layout 회귀 테스트
- private 실사용 fixture와 reference PDF 시각 비교
- `npm test`, `npm run build`, `npm run package:mac`
- `npm run benchmark:decoder` 대형 문서 기준선
- `npm run verify:app -- <fixture.hwpx>` production 앱 smoke test
- `npm run verify:matrix` 공개 fixture production 회귀 matrix
- `npm run verify:pdf -- <fixture.hwp|fixture.hwpx>` 화면/PDF pagination·용지 크기와 Poppler 재렌더
- `npm run release:check -- <fixture.hwpx>` v1 RC 통합 관문
- 화면/PDF 페이지 수, overflow, font substitution 진단
- 선언 높이와 실제 DOM 높이를 결합한 2-pass pagination 회귀 테스트

production 번들의 반복 가능한 검증이 필요할 때만 `HAN_FLOW_E2E=1`을 설정한다. 이 모드에서는
개발용 visual capture, 앱 성능 측정과 고정 PDF 출력 경로를 패키지 앱에서도 사용할 수 있다. 환경 변수가
없는 일반 패키지 실행은 항상 OS 저장 대화상자를 사용한다. overflow는 세로뿐 아니라
가로 `scrollWidth`도 검사하며, 표는 본문 너비를 넘지 않도록 축소한다.

visual E2E 상태는 본문 문자열을 기록하지 않고 페이지 수, 이미지 decode 상태, 페이지별
비공백 글자 수, overflow와 timing만 출력한다. HWP 검색 검증도 query 본문이나 일치 문장을
기록하지 않고 결과 page·occurrence·highlight 수, 선택 글자 수와 접근성 node 수만 남긴다.
E2E가 시작된 뒤 `app.getAppMetrics()`의 process working set을 50ms 간격으로 합산하고 현재값,
동시 sampled peak와 process별 lifetime peak 합계를 숫자로만 기록한다. macOS에서는 shared
page가 여러 process working set에 중복될 수 있으므로 고유 물리 메모리가 아니라 동일 환경의
회귀 지표로 사용한다.
같은 페이지별 글자 수를 Poppler PDF 추출 결과와 비교해 화면 pagination과 `printToPDF`
pagination이 일치하는지 검증한다.
`verify:app`은 별도 Electron user-data에서 패키지를 실행해 single-instance 충돌을 피하고,
JSON 상태를 읽은 뒤 임시 파일과 user-data를 제거한다.
`verify:matrix`는 공개 생성기를 재사용해 기본, cell continuation, 80-section progressive
fixture를 각각 격리 실행한다. 대형 문서는 전체 page count보다 mount된 `.viewer-page` 수가
작아야 통과하므로 50페이지 초과 virtualization 회귀도 함께 잡는다.
verify_app은 HWPX 원문 개체 census(`source_object_census.mjs`)를 화면 자리 표시 수와 비교한다. 모든 쪽이 mount되지 않은
virtualization 문서는 예전에 비교를 건너뛰었지만(2026-10-18 전), 지금은 visual state가 화면을 화면 높이 + 3쪽씩 끝까지 넘기며 쪽마다
자리 표시를 한 번씩 세고(`objectCensus`, 빠진 쪽은 그 위치로 다시 감, 기본 180초 한도) 그 수로 비교한다(`compared-by-scrolling`).
모든 쪽을 확인하지 못하면 확인한 쪽 수와 함께 실패다(`incomplete-pages`). 합성 15,003쪽 문서는 Linux 컨테이너에서 약 1분 걸린다.
matrix에는 이미지 12개와 `rowSpan=2` 표, 필수 entry가 빠진 손상 package도 포함한다.
손상 입력은 오류 문구 자체를 수집하지 않고 사용자 오류가 비어 있지 않게 표시되는지만 검사한다.
편집 범위 합성 fixture(`createEditScopeHwpx`, 2쪽)로는 표 앞·뒤 caret, 각주·미주 본문, 머리말·꼬리말에 각각 입력→실행 취소·다시 실행→
Save As→재열기를 따로 실행한다. 각주 배치는 verify_app이 쪽마다 본문 번호 표시와 각주 첫 조각의 쪽이 다르면 실패로 보고
(`footnotePlacement`), 긴 각주 합성 fixture(`createLongFootnoteHwpx`)로 쪽을 넘어 이어지는 각주의 overflow 0·화면/PDF 글자 수와
나뉜 각주 앞 조각 입력→Save As→재열기를 확인한다. 머리말·꼬리말은 저장본의 두 쪽 모두에 글자가 있어야 하고, 칸 끝·처음의 방향 키(Shift 포함)가 다른 쪽의
같은 칸으로 caret을 옮기지 않아야 한다.
subList 편집 합성 fixture(`createSublistEditHwpx`, 1쪽, 2026-10-20)로는 글자만 든 글상자 글·메모 본문 입력, 번호와 같은 run의 각주 글자·글상자 글의
글자·문단 모양 probe(부분 굵게 run 분할·정렬·크기·색·줄 간격·문단 간격·들여쓰기와 실행 취소·다시 실행), [각주 넣기]→새 각주 입력→실행 취소
(입력·각주)·다시 실행→[각주 지우기]→실행 취소를 각각 Save As→재열기까지 실행하고 저장본의 글자와 글상자·메모·각주 수를 본다.
메모 본문에는 같은 글자·문단 모양 probe도 돈다(2026-10-20 2차). 각주·미주 넣기 합성 fixture(`createNoteEditHwpx`, 2쪽, 이어 매기기와 `ON_PAGE`
두 가지)로는 본문 caret의 [미주 넣기], 표 셀·글상자 caret의 [각주 넣기], `ON_PAGE` 구역 본문 caret의 [각주 넣기]를 각각 새 본문 입력→실행 취소·
다시 실행→번호가 든 새 본문 첫 문단 Enter(번호 표시 수 그대로, 뒤 글자가 새 문단 입력 칸)·실행 취소→지우기→실행 취소→Save As→재열기까지
실행하고 저장본의 각주·미주·글상자 수와 입력 글자를 본다.
HWPX core와 production matrix, 고정 HWP matrix의 실행 대상은 상위 `fixture_catalog.json`에서
동일한 fixture ID로 선택한다. 각 형식 manifest가 catalog와 어긋나면 GUI 실행 전에 실패한다.
Windows는 `release/win-unpacked/Han-Flow.exe`, Linux는 `release/linux-unpacked/han-flow`, macOS는 `.app` 내부 실행 파일을
기본 production 경로로 쓴다. root 실행이나 `HAN_FLOW_NO_SANDBOX=1`이면 패키지 앱에 `--no-sandbox`를 붙인다.

`verify:pdf`는 production 앱의 고정 PDF 출력과 visual state를 같은 격리 실행에서 수집한다.
Poppler `pdfinfo`, `pdftotext`, `pdftoppm`으로 페이지 수, 각 page MediaBox에 대응하는 용지
크기, 페이지별 비공백 글자 수와 대표 PNG 재렌더를 검사한다. HWPX는 화면과 PDF의 페이지별
글자 수가 같아야 한다. 사설 영역(PUA) 글자는 비교 글자 수에서 빼되 code point별로 화면(mount된 쪽)과 PDF 같은 쪽을 비교해,
PDF에서 빠진 글자는 한컴·기호 글꼴 PUA 표시 대체 표(`hancom_pua_display.ts`, script가 TS 원본에서 두 표를 그대로 읽음)에 있고 PDF 같은 쪽에
대체 문자열이 있거나, 이유와 함께 허용 목록(fixture manifest `expected.allowedPrivateUseLoss`·`HAN_FLOW_PDF_ALLOWED_PUA`)에 있을
때만 통과한다(`privateUseLosses`). 모든 문서 공통 허용 목록은 비어 있다. U+F028B(원 숫자 ③ 자리)는 rhwp 상류 표가 근거 문서에
리터럴 ③이 쓰여 의미를 확인하지 못했다며 일부러 빼 두어 Han-Flow 표에도 없다. HWP는 화면의 별도 text layer와 인쇄 SVG의 추출 경로가 다르므로 전체
98%, 각 page 96% 이상을 요구한다. 첫·중간·끝 page와 모든 가로 page를 PNG로 다시 만든다.

HWP 페이지 SVG는 `<img>`로 그리므로 Chromium PDF는 그 안의 글자를 원문 cluster(ActualText) 없이
기록하고, PDF ToUnicode를 글꼴 cmap에서만 만든다. Noto Sans/Serif CJK(함초롬바탕·돋움 대체 글꼴,
Linux CI의 `fonts-noto-cjk`)는 PDF에 Type 3 글꼴로 들어가며, `locl` GSUB가 고른 언어별 대체 glyph는
cmap에 없어 ToUnicode가 U+0000이 된다. 언어 선언이 없거나 영어 UI locale이면 ASCII 숫자가,
한국어이면 괄호·마침표·빗금이 화면과 PDF에 보이면서도 PDF 검색·복사·추출에서 빠진다.
`safeSvg`는 SVG root에 `font-feature-settings: "locl" 0`과 기본 `xml:lang="ko"`를 넣어 cmap 기본
glyph만 쓰게 한다. rhwp가 글자마다 `textLength`로 폭을 고정하므로 배치는 바뀌지 않는다. 공개 HWP
fixture는 이 경로의 숫자·문장 부호 줄을 담고 `verify:hwp-matrix`가 manifest의
`requiredPdfText`가 PDF 텍스트에 있는지 확인한다. rhwp가 가운뎃점(U+00B7)을 `<circle>`로 그리는
경우처럼 SVG에 글자로 남지 않는 문자는 여전히 추출되지 않으며 보존율 허용 범위에 포함된다.

rhwp는 SVG를 그릴 때 기호 글꼴(Wingdings) 사설 영역 글자(U+F020–U+F0FF, HWP가 `U+F000 + 글꼴 code`로 저장)를
`map_pua_bullet_char` 표로 표준 기호로 바꾸지만(예: U+F0E8 → ➔ U+2794), 쪽 글자 위치표(`getPageTextLayout`)는 원래
code point를 준다. 그래서 화면 글자 층에는 U+F0E8, SVG·PDF에는 ➔가 있어 선택·검색·복사 글자가 그린 기호와 달랐고
`verify:pdf`가 사설 영역 손실로 보았다(사용자 문서 1종, 4자. PDF를 다시 그린 PNG에서 기호가 그려져 있고 PDF 글자도 ➔로
추출됨을 확인). `parseRhwpTextLayout`(`rhwp_text_layout.ts`)이 같은 표(`SYMBOL_FONT_PUA_DISPLAY`, `@rhwp/core` 0.9.1이 SVG에
그리는 71개 항목. 0.7.19·상류 `1a76570e`는 48개)로 글자 층 run 글자를 바꾸므로 화면 글자·SVG·PDF가 같다. 바뀐 글자는 모두 code point 한
개이고(U+F06D·U+F0FA는 보조 평면), 글자 층은 run 단위 위치·폭만 쓴다. 한컴 PUA 표(`VERIFIED_HANCOM_PUA_DISPLAY`)는 rhwp SVG 글자와
다를 수 있어(0.9.1은 원 숫자를 원 도형 + 숫자 글자로 그림) HWP 글자 층에는 쓰지 않는다. HWPX 화면은 두 표를 모두 쓴다(`hancomPuaDisplayText`). 기호 글꼴 표는 글꼴 칸을 구분하지 않으므로 Symbol
글꼴의 같은 code point도 같은 기호로 바뀐다(rhwp가 그리는 것과 같다). `@rhwp/core`를 올리면 상류 표와 다시 비교한다.

visual state는 고정 지연 직후 바로 읽지 않는다. background decode가 끝나고 DOM measurement가
완료된 뒤 전체·mount page signature가 250ms 간격으로 3회 같을 때만 상태를 확정한다. 대형
문서의 partial model → full model → measured pagination 전환 중간값을 최종 결과로 오인하지
않기 위한 안정성 계약이다.

## v1 이후

### V2 importer 경계

```text
file path
  → format detector (extension + magic + format signature)
  → DocumentImporter
      ├─ HwpxImporter → current flow ViewerDocument
      └─ HwpImporter  → selected parser adapter
  → read-only page boundary
  → shared desktop viewer shell and PDF export
```

V2는 `.hwp` 레코드 parser 전체를 직접 만들지 않는다. 저장소 밖 기준 문서 삼쌍 비교와 품질 관문
결과 `@rhwp/core`를 production fixed-page engine, `kordoc`을 development-only semantic
oracle로 확정했다. 자동 fallback은 두지 않으며 결정 근거는
[ADR-0001](adr/0001-hwp-parser-roles.md)에 있다.

현재 비신뢰 HWP binary는 main이 200 MiB 제한, CFB 무결성, `FileHeader` signature와 5.x
version을 확인한 뒤 전용 Web Worker로 전달한다. 암호·배포용·DRM·비지원 version·손상
container는 구조화된 오류 코드와 사용자 문구로 거부한다. rhwp document 생성과 모든 페이지
작업은 renderer UI thread 밖에서 실행하고
timeout·새 load는 Worker 강제 종료로 처리한다. WASM 컴파일을 위해 CSP
`wasm-unsafe-eval`만 추가했으며 외부 script는 계속 허용하지 않는다. SVG는 검증 후 blob
image 경계에서 표시한다. `containsScripts`는 진단하되 Scripts, OLE와 외부 link는 실행하지
않는다. HWP 결과와 HWPX 결과는 main의 `DocumentImporter`가 format-neutral
`document:import` IPC 계약으로 반환하며 preload와 React loader는 형식별 IPC를 노출하지
않는다. HWPX background 완료·오류도 같은 document event namespace를 사용한다.
`document:import`와 `editing:start`는 main이 그 창에 건넨 경로(열기 대화상자, OS 파일 열기,
명령줄)와 preload가 `document:registerDroppedPath`로 등록한 끌어 놓은 파일만 받는다. 심볼릭 링크를
푼 실제 경로가 창별 허용목록에 없거나 일반 문서 파일이 아니면 `DOCUMENT_PATH_NOT_ALLOWED`로 거부한다.

현재 `@rhwp/core`의 페이지 표현이 우세해 read-only fixed-page variant를 추가했고 zoom,
virtualization과 진단 shell을 공유한다. 정제된 blob image 위에 renderer가 검증한 좌표형 text
run을 React로 렌더링한다. 따라서 SVG markup을 DOM에 주입하지 않으면서 검색·선택·접근성을
제공한다. 첫 page image의 `load`를 첫 화면 기준으로 삼고 text layer와 나머지 page는 그 뒤
불러온다. 과거 macOS arm64(Electron 28) 측정에서 Worker 격리 후 cold 20회 첫 화면 p95는
614ms였으며 현재 commit에서는 재측정하지 못했다. CSS named page 기반
mixed-orientation PDF도 page별 크기와
텍스트 보존, 대표 PNG 관문을 통과했다. 같은 과거 macOS 측정에서 실사용 기준 HWP aggregate
working set peak p95는 647.6MiB, HWPX 기준선은 438.3MiB였다. 격리 전 HWP p95보다
58.0MiB 증가한 비용은 다음 최적화 판단에 사용한다. 자세한 결정 기준과 출처는
[V2 HWP 5.0 조사와 도입 전략](hwp_v2_strategy.md)에 기록한다.

renderer에 bundle되는 `@rhwp/core`는 build-time dependency다. production `node_modules`에
같은 WASM을 다시 넣지 않고 Vite가 만든 단일 asset만 패키징한다. MIT license 원문은
`Contents/Resources/licenses/rhwp-MIT.txt`에, 배포 고지는 같은 디렉터리의
`THIRD_PARTY_NOTICES.md`에 포함한다. Han-Flow 자체 Apache-2.0 원문도
`Han-Flow-Apache-2.0.txt`로 함께 넣는다.

텍스트·표·이미지 편집과 안전한 HWPX 재저장은 V3 범위다. 사용자 배포·서명·공증은 V4
범위다. 기존 편집 prototype 코드는 현재 런타임 계약으로 간주하지 않는다.
