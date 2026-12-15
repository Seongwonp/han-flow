import AdmZip from 'adm-zip'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { editingCapabilities, listEditingAnchorContexts } from '../../src/core/editing/editing_capability'
import { emptyParagraphAnchorId, objectCaretAnchorId, tableCaretAnchorId } from '../../src/core/editing/empty_paragraph_anchor'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { MergeParagraphDirection, planMergeParagraph } from '../../src/core/editing/paragraph_patch'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { createEditorSelection, EditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { EditTransaction } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { RECOVERY_JOURNAL_VERSION } from '../../src/main/recovery_journal'
import {
  createParagraphMergeHwpx,
  PARAGRAPH_MERGE_ORDINALS as P,
  PARAGRAPH_MERGE_TEXTS as T
} from '../fixtures/public/create_synthetic_hwpx'

// 빈 문단 Backspace·Delete와 그림·표·개체만 든 문단과의 경계 합치기(2단계, 2026-12-14). 편집 코어(`planMergeParagraph`)와
// capability(`structureGate`)가 같은 결정(`paragraphMergeDecision`)을 내리고, 실행 취소는 원래 bytes를 그대로 되살린다.

const sectionPath = 'Contents/section0.xml'
const externalDirectory = join(__dirname, '../fixtures/public/external')

function caret(textNodeId: string, offset = 0): EditorSelection {
  return createEditorSelection(sectionPath, textNodeId, offset)
}

const attempt = (action: () => unknown): string | undefined => {
  try {
    action()
    return undefined
  } catch (error) {
    return (error as Error).message
  }
}

describe('빈 문단·개체 문단 경계 병합', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-paragraph-merge-'))
  let source: HwpxSourcePackage
  let original: string

  beforeAll(async () => {
    source = await HwpxSourcePackage.open(createParagraphMergeHwpx(directory))
    original = source.readEntry(sectionPath).toString('utf8')
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const textId = (text: string): string => {
    const anchor = listHwpxTextAnchors(source, sectionPath).find((candidate) => candidate.text === text)
    if (!anchor) throw new Error(`anchor가 없습니다: ${text}`)
    return anchor.textNodeId
  }
  /** 원문에서 `text`가 든 `hp:p` 원문(안쪽 문단 없는 문단만). */
  const paragraphSource = (xml: string, marker: string): string => {
    const at = xml.indexOf(marker)
    const start = xml.lastIndexOf('<hp:p ', at)
    return xml.slice(start, xml.indexOf('</hp:p>', at) + '</hp:p>'.length)
  }

  /** 계획을 만들어 적용하고, 실행 취소·다시 실행이 bytes를 그대로 되돌리는지 본 뒤 결과 section XML과 selection을 돌려준다. */
  function merge(selection: EditorSelection, direction: MergeParagraphDirection) {
    const plan = planMergeParagraph(source, selection, direction)
    const transaction: EditTransaction = {
      id: `merge-${direction}`,
      baseRevision: source.revision,
      commands: [plan.command],
      selectionBefore: selection,
      selectionAfter: plan.selectionAfter,
      inputType: direction === 'previous' ? 'deleteContentBackward' : 'deleteContentForward',
      timestamp: 1
    }
    // 복구 기록 replay 검사(지금 version)도 받는다(version 올림 없음).
    expect(() => assertReplayableTransaction(transaction, source, RECOVERY_JOURNAL_VERSION)).not.toThrow()
    const history = new HwpxEditHistory(source)
    history.commit(transaction)
    const merged = history.package.readEntry(sectionPath).toString('utf8')
    const selectionAfter = history.selection!
    history.undo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(original)
    expect(history.selection).toEqual(selection)
    history.redo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(merged)
    history.undo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(original)
    return { merged, selectionAfter, after: history, plan }
  }

  test('빈 문단 Backspace는 그 문단을 지우고 caret을 앞 문단 끝으로, Delete는 뒤 문단 맨 앞으로 옮긴다(이웃 문단 bytes 그대로)', () => {
    const empty = emptyParagraphAnchorId(sectionPath, P.empty)
    const emptySource = paragraphSource(original, '<hp:run charPrIDRef="0"/>')
    const withoutEmpty = original.replace(`${emptySource}\n  `, '')
    const backspace = merge(caret(empty), 'previous')
    expect(backspace.merged).toBe(withoutEmpty)
    expect(backspace.selectionAfter).toEqual(caret(textId(T.a), T.a.length))
    const del = merge(caret(empty), 'next')
    expect(del.merged).toBe(withoutEmpty)
    expect(del.selectionAfter).toEqual(caret(textId(T.b), 0))
    // 이웃 글자 문단에서 빈 문단 쪽으로 Delete·Backspace해도 빈 문단만 사라진다(caret 그대로).
    const fromPrevious = merge(caret(textId(T.a), T.a.length), 'next')
    expect(fromPrevious.merged).toBe(withoutEmpty)
    expect(fromPrevious.selectionAfter).toEqual(caret(textId(T.a), T.a.length))
    const fromNext = merge(caret(textId(T.b)), 'previous')
    expect(fromNext.merged).toBe(withoutEmpty)
    expect(fromNext.selectionAfter).toEqual(caret(textId(T.b)))
  })

  test('글자 없는 hp:t만 든 문단도 빈 문단으로 지우고 이웃 문단(번호 문단 모양 포함)은 bytes 그대로 둔다', async () => {
    // 한/글은 빈 문단을 `<hp:t></hp:t>` 하나로 자주 저장한다. 합치면 뒤 문단이 앞 빈 문단 모양을 받아 번호가 사라진다(2026-12-15 한/글 확인).
    const bSource = paragraphSource(original, T.b)
    const emptyText = bSource.replace(/<hp:run[\s\S]*<\/hp:p>$/, '<hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p>')
    const xml = original.replace(bSource, `${emptyText}${bSource}`)
    const zip = new AdmZip(readFileSync(createParagraphMergeHwpx(directory)))
    zip.updateFile(sectionPath, Buffer.from(xml, 'utf8'))
    const path = join(directory, 'empty-text.hwpx')
    writeFileSync(path, zip.toBuffer())
    const saved = { source, original }
    source = await HwpxSourcePackage.open(path)
    original = source.readEntry(sectionPath).toString('utf8')
    try {
      const bId = textId(T.b)
      const emptyId = bId.replace(/(\d+)$/, (n) => String(Number(n) - 1))
      const del = merge(caret(emptyId), 'next')
      expect(del.merged).toBe(original.replace(emptyText, ''))
      expect(del.selectionAfter).toEqual(caret(emptyId, 0))
      const backspace = merge(caret(bId), 'previous')
      expect(backspace.merged).toBe(original.replace(emptyText, ''))
      expect(backspace.selectionAfter).toEqual(caret(emptyId, 0))
    } finally {
      ;({ source, original } = saved)
    }
  })

  test('표 셀 안 빈 문단도 지우고, 쪽 나누기가 걸린 빈 문단은 거부한다', () => {
    const cellEmpty = emptyParagraphAnchorId(sectionPath, P.cellEmpty)
    const result = merge(caret(cellEmpty), 'previous')
    expect(result.merged).toBe(original.replace('<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"/></hp:p>', ''))
    expect(result.selectionAfter).toEqual(caret(textId(T.cellFirst), T.cellFirst.length))
    const broken = emptyParagraphAnchorId(sectionPath, P.pageBreakEmpty)
    expect(attempt(() => planMergeParagraph(source, caret(broken), 'previous'))).toBe('쪽·단 나누기가 걸린 빈 문단은 아직 지우거나 합치지 않습니다.')
    expect(attempt(() => planMergeParagraph(source, caret(textId(T.f)), 'previous'))).toBe('쪽·단 나누기가 걸린 빈 문단은 아직 지우거나 합치지 않습니다.')
  })

  test('그림만 든 문단과 이웃 글자 문단을 합치면 그림 원문은 그대로 옮기고 앞 문단 모양을 쓴다', () => {
    const pictureSource = paragraphSource(original, 'id="8201"')
    const picture = pictureSource.slice(pictureSource.indexOf('<hp:run'), pictureSource.indexOf('<hp:linesegarray'))
    const bSource = paragraphSource(original, T.b)
    const cSource = paragraphSource(original, T.c)
    // 글자 나 끝 Delete: 나 문단(문단 모양 1)에 그림 run이 붙는다.
    const deleteAtB = merge(caret(textId(T.b), T.b.length), 'next')
    expect(deleteAtB.merged).toContain(`<hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>${T.b}</hp:t></hp:run>${picture}</hp:p>`)
    expect(deleteAtB.merged).not.toContain(pictureSource)
    expect(deleteAtB.selectionAfter).toEqual(caret(textId(T.b), T.b.length))
    // 그림 앞 caret Backspace: 같은 결과, caret은 나 문단 끝.
    const backspaceAtPicture = merge(caret(objectCaretAnchorId(sectionPath, P.picture, 'before')), 'previous')
    expect(backspaceAtPicture.merged).toBe(deleteAtB.merged)
    expect(backspaceAtPicture.selectionAfter).toEqual(caret(textId(T.b), T.b.length))
    // 글자 다 맨 앞 Backspace: 그림 문단(문단 모양 0) 뒤에 다 글자가 붙고 caret은 그대로.
    const backspaceAtC = merge(caret(textId(T.c)), 'previous')
    expect(backspaceAtC.merged).toContain(`<hp:p paraPrIDRef="0">${picture}<hp:run charPrIDRef="0"><hp:t>${T.c}</hp:t></hp:run></hp:p>`)
    expect(backspaceAtC.selectionAfter).toEqual(caret(textId(T.c)))
    // 그림 뒤 caret Delete: 같은 결과, caret은 다 문단 맨 앞.
    const deleteAtPicture = merge(caret(objectCaretAnchorId(sectionPath, P.picture, 'after')), 'next')
    expect(deleteAtPicture.merged).toBe(backspaceAtC.merged)
    expect(deleteAtPicture.selectionAfter).toEqual(caret(textId(T.c)))
    expect(bSource).not.toBe(cSource)
  })

  test('표만 든 문단과 이웃 글자 문단을 합치고, 표가 든 두 문단은 거부한다', () => {
    const tableSource = paragraphSource(original, 'id="merge-table"')
    const tableParagraph = original.slice(original.lastIndexOf('<hp:p ', original.indexOf('id="merge-table"')), original.indexOf(`<hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>${T.d}`))
    const tableRun = tableParagraph.slice(tableParagraph.indexOf('<hp:run'), tableParagraph.lastIndexOf('<hp:linesegarray'))
    expect(tableSource.length).toBeGreaterThan(0)
    const deleteAtC = merge(caret(textId(T.c), T.c.length), 'next')
    expect(deleteAtC.merged).toContain(`<hp:p paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>${T.c}</hp:t></hp:run>${tableRun}</hp:p>`)
    expect(deleteAtC.selectionAfter).toEqual(caret(textId(T.c), T.c.length))
    const backspaceAtTable = merge(caret(tableCaretAnchorId(sectionPath, P.table, 'before')), 'previous')
    expect(backspaceAtTable.merged).toBe(deleteAtC.merged)
    expect(backspaceAtTable.selectionAfter).toEqual(caret(textId(T.c), T.c.length))
    const backspaceAtD = merge(caret(textId(T.d)), 'previous')
    expect(backspaceAtD.merged).toContain(`<hp:p paraPrIDRef="3">${tableRun}<hp:run charPrIDRef="0"><hp:t>${T.d}</hp:t></hp:run></hp:p>`)
    expect(backspaceAtD.selectionAfter).toEqual(caret(textId(T.d)))
    const deleteAtTable = merge(caret(tableCaretAnchorId(sectionPath, P.table, 'after')), 'next')
    expect(deleteAtTable.merged).toBe(backspaceAtD.merged)
    expect(deleteAtTable.selectionAfter).toEqual(caret(textId(T.d)))
    // 표 둘을 한 문단에 넣지 않는다.
    expect(attempt(() => planMergeParagraph(source, caret(tableCaretAnchorId(sectionPath, P.firstTable, 'after')), 'next')))
      .toBe('표가 든 두 문단은 아직 합치지 않습니다.')
    expect(attempt(() => planMergeParagraph(source, caret(tableCaretAnchorId(sectionPath, P.secondTable, 'before')), 'previous')))
      .toBe('표가 든 두 문단은 아직 합치지 않습니다.')
  })

  test('그림으로 끝나는 글자 문단: 글자 끝 Delete는 병합이 아니고, 뒤 문단 맨 앞 Backspace는 그림 뒤에 글자를 붙인다', () => {
    expect(attempt(() => planMergeParagraph(source, caret(textId(T.objectLead), T.objectLead.length), 'next')))
      .toBe('다음 문단 병합은 문단 맨 끝에서만 지원합니다.')
    const result = merge(caret(textId(T.e)), 'previous')
    expect(result.merged).toContain(`id="8202"`)
    expect(result.merged).toMatch(new RegExp(`<hp:p paraPrIDRef="3"><hp:run charPrIDRef="0"><hp:t>${T.objectLead}</hp:t><hp:pic id="8202"[^]*?</hp:pic></hp:run><hp:run charPrIDRef="0"><hp:t>${T.e}</hp:t></hp:run></hp:p>`))
    expect(result.selectionAfter).toEqual(caret(textId(T.e)))
  })

  test('capability의 Backspace·Delete gate와 편집 코어의 수락·거부가 모든 anchor에서 같다', async () => {
    const { checked, opened } = await agreement(source)
    expect(checked).toBeGreaterThan(20)
    expect(opened).toBeGreaterThan(10)
  })

  test('공개 corpus 전체에서도 capability가 연 Backspace·Delete는 코어가 받고, 막은 것은 코어도 거부한다', async () => {
    let total = 0
    const names = readdirSync(externalDirectory).filter((name) => name.endsWith('.hwpx'))
    for (const name of names) {
      const { checked } = await agreement(await HwpxSourcePackage.open(join(externalDirectory, name)))
      total += checked
    }
    expect(total).toBeGreaterThan(200)
  })
})

/** 본문·표 셀·subList anchor마다 capability 경계 병합 gate와 편집 코어 결과를 맞춰 본다. */
async function agreement(source: HwpxSourcePackage): Promise<{ checked: number; opened: number }> {
  {
    const document = await decodeViewerDocument(source)
    const contexts = listEditingAnchorContexts(document).filter((context) => context.sectionPath === sectionPath)
    let opened = 0
    let checked = 0
    for (const context of contexts) {
      const capability = editingCapabilities(document, caret(context.textNodeId))
      if (!capability.paragraphStructure.available) continue
      // 같은 문단의 첫·마지막 anchor에서만 본다(구조 규칙을 통과한 여러 run 문단은 renderer가 첫·마지막 입력 칸에서만 병합을 연다).
      const own = contexts.filter((candidate) => candidate.paragraphId === context.paragraphId)
      for (const direction of ['previous', 'next'] as const) {
        if (direction === 'previous' ? own[0] !== context : own[own.length - 1] !== context) continue
        const gate = direction === 'previous' ? context.structureGate?.mergePrevious : context.structureGate?.mergeNext
        const offset = direction === 'previous' ? 0 : context.text.length
        const core = attempt(() => planMergeParagraph(source, caret(context.textNodeId, offset), direction))
        const coreOpen = core === undefined
        checked += 1
        if (!gate) opened += 1
        // 인접 문단이 없는 끝 문단은 capability가 열어도 코어는 적용 없음으로 끝낸다.
        if (!gate && core === '병합할 인접 문단이 없습니다.') continue
        expect({ id: context.textNodeId, direction, open: !gate, core }).toEqual({ id: context.textNodeId, direction, open: coreOpen, core })
      }
    }
    return { checked, opened }
  }
}
