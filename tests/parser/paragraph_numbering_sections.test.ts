import AdmZip from 'adm-zip'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ViewerDocument } from '../../src/core/document/viewer_document'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { ViewerProjectionCache } from '../../src/core/parser/viewer_projection'
import { createListMarkerHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 한/글은 문단 번호를 구역이 바뀌어도 이어서 매긴다(2026-12-05 한/글 확인). 목록 표본(글머리표 2·번호 2 문단)을 구역 두 개로 만들어
// 둘째 구역 번호가 3·4로 이어지는지, 첫 구역에 번호 문단을 더하면 다시 해석하지 않은 둘째 구역 번호도 바뀌어 patch에 들어가는지 본다.
function createTwoSectionListHwpx(directory: string): string {
  const path = createListMarkerHwpx(directory, 'two-section-list.hwpx')
  const zip = new AdmZip(path)
  zip.addFile('Contents/section1.xml', Buffer.from(zip.readAsText('Contents/section0.xml')))
  zip.writeZip(path)
  return path
}

const markers = (document: ViewerDocument, section: number): Array<string | undefined> =>
  document.sections[section].blocks.map((block) => block.marker)

describe('문단 번호를 구역 넘어 이어 매기기', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-numbering-sections-'))
  const fixture = createTwoSectionListHwpx(directory)

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  test('둘째 구역 번호가 첫 구역에 이어진다(글머리표는 그대로)', async () => {
    const document = await decodeViewerDocument(await HwpxSourcePackage.open(fixture))
    expect(document.sections).toHaveLength(2)
    const first = markers(document, 0)
    const second = markers(document, 1)
    expect(first.filter((marker) => /^\d/.test(marker ?? ''))).toEqual(['1.', '2.'])
    expect(second.filter((marker) => /^\d/.test(marker ?? ''))).toEqual(['3.', '4.'])
    expect(second.filter((marker) => marker && !/^\d/.test(marker))).toEqual(first.filter((marker) => marker && !/^\d/.test(marker)))
  })

  test('첫 구역에 번호 문단을 더하면 둘째 구역 번호도 patch로 바뀌고, 번호와 상관없는 편집은 둘째 구역을 보내지 않는다', async () => {
    const source = await HwpxSourcePackage.open(fixture)
    const { cache, result } = await ViewerProjectionCache.open(source)
    const section0 = source.readEntry('Contents/section0.xml').toString('utf8')

    // 번호 문단 하나를 첫 구역 끝에 더한다.
    const added = section0.replace('</hs:sec>', '<hp:p id="6" paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>번호 셋째 항목</hp:t></hp:run></hp:p></hs:sec>')
    expect(added).not.toBe(section0)
    const addedPackage = source.withEntry('Contents/section0.xml', Buffer.from(added))
    const updated = await cache.update(addedPackage)
    expect(updated.patch).toBeDefined()
    expect(updated.decodedSections).toBe(1)
    expect(updated.patch!.sections.map((entry) => entry.index)).toEqual([0, 1])
    const full = await decodeViewerDocument(addedPackage)
    expect(markers(updated.document, 1)).toEqual(markers(full, 1))
    expect(markers(updated.document, 1).filter((marker) => /^\d/.test(marker ?? ''))).toEqual(['4.', '5.'])
    expect(updated.document.sections[1]).not.toBe(result.document.sections[1])

    // 글자만 바꾸면 번호가 그대로라 둘째 구역은 보내지 않고 같은 object를 쓴다.
    const retexted = added.replace('번호 셋째 항목', '번호 셋째 항목 고침')
    const retextedPackage = addedPackage.withEntry('Contents/section0.xml', Buffer.from(retexted))
    const again = await cache.update(retextedPackage)
    expect(again.patch!.sections.map((entry) => entry.index)).toEqual([0])
    expect(again.document.sections[1]).toBe(updated.document.sections[1])
  })
})
