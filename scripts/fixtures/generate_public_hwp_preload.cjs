const { ipcRenderer } = require('electron')
const { readFile } = require('node:fs/promises')
const { dirname, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const RESULT_CHANNEL = 'han-flow:generate-public-hwp'

function expectOk(label, result) {
  const parsed = JSON.parse(result)
  if (!parsed.ok) throw new Error(`${label}: ${result}`)
  return parsed
}

function createPublicImageBytes() {
  return new Uint8Array(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X4nHCwAAAABJRU5ErkJggg==',
    'base64'
  ))
}

window.addEventListener('DOMContentLoaded', async () => {
  let documentModel
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D context를 만들 수 없습니다.')
    globalThis.measureTextWidth = (font, text) => {
      context.font = font
      return context.measureText(text).width
    }

    const modulePath = require.resolve('@rhwp/core')
    const rhwp = await import(pathToFileURL(modulePath).href)
    const wasm = await readFile(resolve(dirname(modulePath), 'rhwp_bg.wasm'))
    await rhwp.default(wasm)

    // createEmpty는 테스트용 최소 구조라 글자 모양 크기·장평이 0이다. rhwp 0.9부터 0 크기를 그대로 그려
    // 글자가 보이지 않으므로, 한/글 빈 문서 템플릿으로 다시 채워 실제 문서와 같은 기본 글자 모양을 쓴다.
    documentModel = rhwp.HwpDocument.createEmpty()
    documentModel.createBlankDocument()
    expectOk('머리말 생성', documentModel.createHeaderFooter(0, true, 0))
    expectOk(
      '머리말 텍스트',
      documentModel.insertTextInHeaderFooter(
        0,
        true,
        0,
        0,
        0,
        'HANFLOW-PUBLIC-HEADER · 공개 회귀 문서'
      )
    )

    const title = 'Han-Flow 공개 HWP 회귀 문서'
    expectOk('제목', documentModel.insertText(0, 0, 0, title))
    expectOk('문단 1', documentModel.insertParagraph(0, 0))
    const intro = '개인정보가 없는 합성 문서입니다. 본문, 표, 그림, 머리말과 두 쪽 레이아웃을 검증합니다.'
    expectOk('소개', documentModel.insertText(0, 1, 0, intro))

    expectOk('문단 2', documentModel.insertParagraph(0, 1))
    const table = expectOk(
      '표',
      documentModel.createTableEx(JSON.stringify({
        sectionIdx: 0,
        paraIdx: 2,
        charOffset: 0,
        rowCount: 3,
        colCount: 3,
        treatAsChar: true,
        colWidths: [14000, 14000, 14000]
      }))
    )
    const tableTexts = [
      '항목', '기대값', '검증 목적',
      '본문', '표시', '텍스트 보존',
      '그림', '1개', '리소스 연결'
    ]
    tableTexts.forEach((text, cellIndex) => {
      expectOk(
        `표 셀 ${cellIndex}`,
        documentModel.insertTextInCell(0, table.paraIdx, table.controlIdx, cellIndex, 0, 0, text)
      )
    })

    expectOk('문단 3', documentModel.insertParagraph(0, 2))
    const imageBytes = createPublicImageBytes()
    expectOk(
      '그림',
      documentModel.insertPictureEx(
        JSON.stringify({
          sectionIdx: 0,
          paraIdx: 3,
          charOffset: 0,
          width: 18000,
          height: 9000,
          naturalWidthPx: 240,
          naturalHeightPx: 120,
          extension: 'png',
          description: 'Han-Flow 공개 fixture 표식'
        }),
        imageBytes
      )
    )

    expectOk('문단 4', documentModel.insertParagraph(0, 3))
    const secondPage = 'HANFLOW-SECOND-PAGE · 강제 쪽 나누기 뒤의 두 번째 페이지 본문입니다.'
    expectOk('둘째 쪽 본문', documentModel.insertText(0, 4, 0, secondPage))
    expectOk('쪽 나누기', documentModel.insertPageBreak(0, 4, 0))
    expectOk('문단 5', documentModel.insertParagraph(0, 4))
    expectOk(
      '마무리 문장',
      documentModel.insertText(
        0,
        5,
        0,
        '검색, 선택, 접근성 텍스트 레이어와 PDF 내보내기 결과를 함께 확인합니다.'
      )
    )

    // 실제 HWP의 기본 글꼴인 함초롬바탕을 지정한다. createEmpty 문서는 글자 모양을 공유하므로 이
    // 서식은 문서 전체에 적용된다. 함초롬바탕이 없는 Linux에서는 rhwp fallback 목록의 Noto Serif
    // CJK KR로 그려지므로, 이 줄의 숫자·괄호·마침표·빗금(locl 대체 glyph 후보)이 PDF에서 추출되는지
    // verify:hwp-matrix가 manifest의 requiredPdfText로 확인한다.
    expectOk('문단 6', documentModel.insertParagraph(0, 5))
    const serifDigits = '규격 3.5cm×4.5cm (1급, 2급) 2016. 12. 30. 120g/㎡ [0]'
    expectOk('바탕 숫자 문장', documentModel.insertText(0, 6, 0, serifDigits))
    const serifFontId = documentModel.findOrCreateFontId('함초롬바탕')
    if (serifFontId < 0) throw new Error('함초롬바탕 글꼴 ID를 만들 수 없습니다.')
    expectOk(
      '바탕 숫자 글꼴',
      documentModel.applyCharFormat(0, 6, 0, serifDigits.length, JSON.stringify({ fontId: serifFontId }))
    )

    const verify = JSON.parse(documentModel.exportHwpVerify())
    const bytes = documentModel.exportHwp()
    ipcRenderer.send(RESULT_CHANNEL, {
      success: true,
      base64: Buffer.from(bytes).toString('base64'),
      diagnostics: {
        paragraphCount: documentModel.getParagraphCount(0),
        pageCount: documentModel.pageCount(),
        exportVerify: verify
      }
    })
  } catch (error) {
    ipcRenderer.send(RESULT_CHANNEL, {
      success: false,
      error: error instanceof Error ? error.message : String(error)
    })
  } finally {
    documentModel?.free()
  }
})
