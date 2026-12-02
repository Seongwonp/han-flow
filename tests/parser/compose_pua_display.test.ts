import { collectObjectPlaceholders } from '../../src/core/document/object_placeholder'
import { parseOrderedXml } from '../../src/core/parser/ordered_xml'
import { HwpxReadablePackage } from '../../src/core/parser/package_reader'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'

const SECTION = 'Contents/section0.xml'
const NS = 'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"'
const HEADER = '<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"><hh:refList>' +
  '<hh:charProperties><hh:charPr id="0" height="1000" textColor="#000000"/></hh:charProperties>' +
  '<hh:paraProperties><hh:paraPr id="0"><hh:align horizontal="LEFT"/></hh:paraPr></hh:paraProperties>' +
  '</hh:refList></hh:head>'
const PAGE = '<hp:secPr><hp:pagePr width="10000" height="10000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="0" footer="0"/></hp:pagePr></hp:secPr>'

/** 메모리 안 HWPX: 문단 하나에 글자 겹치기들을 넣는다. */
function packageOf(composeTexts: string[]): HwpxReadablePackage {
  const composes = composeTexts.map((text) => `<hp:compose composeText="${text}"/>`).join('')
  const section = `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${NS}>` +
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${PAGE}</hp:run></hp:p>` +
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${composes}</hp:run>` +
    '<hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hs:sec>'
  return {
    index: async () => ({ mimetype: 'application/hwp+zip', headerPath: 'Contents/header.xml', sectionPaths: [SECTION], sectionSizes: {}, resourcePaths: [] }),
    readOrderedXml: async (path) => parseOrderedXml(path === SECTION ? section : HEADER),
    readBuffer: async () => Buffer.alloc(0)
  }
}

describe('글자 겹치기 PUA 표시', () => {
  test('자릿수별 PUA 두 글자는 화면 글자만 두 자리 번호로 바꾼다', async () => {
    const texts = [
      String.fromCodePoint(0xf0289, 0xf0292),
      String.fromCodePoint(0xf02ba, 0xf02c5),
      String.fromCodePoint(0xf0289),
      'AO'
    ]
    const document = await decodeViewerDocument(packageOf(texts))
    expect(collectObjectPlaceholders(document).map((item) => [item.label, item.fallbackText])).toEqual([
      ['글자 겹치기', '⑩'],
      ['글자 겹치기', '[12]'],
      ['글자 겹치기', '①'],
      ['글자 겹치기', 'AO']
    ])
  })
})
