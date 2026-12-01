import AdmZip from 'adm-zip'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { editingCapabilities } from '../../src/core/editing/editing_capability'
import { planSplitParagraph } from '../../src/core/editing/paragraph_patch'
import { applyReplaceTextCommand, listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createCompatibilityHwpx } from '../fixtures/public/create_synthetic_hwpx'

const sectionPath = 'Contents/section0.xml'
const NB = ' '
const FW = ' '

// 한/글은 묶음 빈칸·고정폭 빈칸을 `hp:t` 안 `<hp:nbSpace/>`·`<hp:fwSpace/>`로 저장한다(시험지 등 실제 문서에 흔하다).
function createFixture(directory: string): string {
  const path = createCompatibilityHwpx(directory, 'inline-space.hwpx')
  const zip = new AdmZip(path)
  const section = zip.readAsText(sectionPath)
  const next = section.replace('<hp:t>A</hp:t>', '<hp:t>문항<hp:nbSpace/>1<hp:fwSpace/>번</hp:t>')
  expect(next).toContain('<hp:nbSpace/>')
  zip.updateFile(sectionPath, Buffer.from(next))
  zip.writeZip(path)
  return path
}

describe('hp:t 안의 묶음 빈칸·고정폭 빈칸', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-inline-space-'))
  const fixture = createFixture(directory)

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  test('화면은 U+00A0·U+2007로 보이고 편집 anchor가 열린다', async () => {
    const source = await HwpxSourcePackage.open(fixture)
    const anchor = listHwpxTextAnchors(source, sectionPath).find((candidate) => candidate.text === `문항${NB}1${FW}번`)
    expect(anchor).toBeDefined()
    const document = await decodeViewerDocument(source)
    const texts = JSON.stringify(document)
    expect(texts).toContain(JSON.stringify(`문항${NB}1${FW}번`).slice(1, -1))
    const caret = { sectionPath, anchorTextNodeId: anchor!.textNodeId, anchorOffset: 2, focusTextNodeId: anchor!.textNodeId, focusOffset: 2 }
    const capability = editingCapabilities(document, caret)
    expect(capability.text).toEqual({ available: true })
  })

  test('빈칸을 지우지 않은 편집은 원문 element를 그대로 두고, 빈칸을 지운 편집도 실행 취소로 원래 bytes가 된다', async () => {
    const source = await HwpxSourcePackage.open(fixture)
    const anchor = listHwpxTextAnchors(source, sectionPath).find((candidate) => candidate.text === `문항${NB}1${FW}번`)!
    const appended = applyReplaceTextCommand(source, {
      type: 'replace-text', revision: source.revision, sectionPath, textNodeId: anchor.textNodeId, from: 6, to: 6, insert: ' 정답'
    })
    expect(appended.package.readEntry(sectionPath).toString('utf8')).toContain('<hp:t>문항<hp:nbSpace/>1<hp:fwSpace/>번 정답</hp:t>')

    // 묶음 빈칸·숫자·고정폭 빈칸(offset 2–5)을 지우고 되돌린다.
    const removed = applyReplaceTextCommand(source, {
      type: 'replace-text', revision: source.revision, sectionPath, textNodeId: anchor.textNodeId, from: 2, to: 5, insert: '-'
    })
    expect(removed.package.readEntry(sectionPath).toString('utf8')).toContain('<hp:t>문항-번</hp:t>')
    const undone = applyReplaceTextCommand(removed.package, removed.inverse)
    expect(undone.package.readEntry(sectionPath)).toEqual(source.readEntry(sectionPath))

    // 빈칸 뒤에서 Enter로 문단을 나눌 수 있다(빈칸 element는 앞 문단에 원문 그대로 남는다).
    const caret = { sectionPath, anchorTextNodeId: anchor.textNodeId, anchorOffset: 3, focusTextNodeId: anchor.textNodeId, focusOffset: 3 }
    expect(() => planSplitParagraph(source, caret)).not.toThrow()
  })
})
