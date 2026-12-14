import assert from 'node:assert/strict'
import test from 'node:test'
import { documentShape, paragraphKind } from '../corpus/stage2_hancom.mjs'

const S = 'Contents/section0.xml'
const text = (id) => ({ type: 'text', text: 'x', sourceAnchor: { sectionPath: S, textNodeId: id } })

// R003 O1: 번호 문단(문단 모양 heading NUMBER)을 Enter로 나누면 한/글은 새 문단에도 번호를 붙이고 뒤 번호를 다시 매겨 읽은 글이
// 바뀐다(글자 +3). Enter 시나리오는 글이 그대로여야 하므로 머리 글자가 붙은 문단(본문·표 칸)을 후보에서 뺄 수 있게 모은다.
test('documentShape는 머리 글자(번호·글머리표) 문단의 글자 anchor를 모은다', () => {
  const cellParagraph = { marker: '•', content: [text('c1')] }
  const document = {
    sections: [{
      blocks: [
        { marker: '1.', content: [text('a1'), text('a2')] },
        { content: [text('b1'), { type: 'table', columnCount: 1, rows: [{ cells: [{ column: 0, paragraphs: [cellParagraph, { content: [text('c2')] }] }] }] }] }
      ]
    }]
  }
  const shape = documentShape(document)
  assert.deepEqual([...shape.markedAnchors].sort(), [`${S}|a1`, `${S}|a2`, `${S}|c1`])
  assert.deepEqual(shape.cellOf.get(`${S}|c1`), { table: 0, row: 0, column: 0 })
})

// 2단계 C5: 경계 합치기(M1·M2)는 이웃 문단 종류로, 글자 없는 표 행 추가(T5)는 셀에 원문 `hp:t`가 없는 표로 대상을 고른다.
test('paragraphKind는 빈 문단·빈 hp:t·개체·글자 문단을 가르고 documentShape는 개체 수와 글자 없는 표를 센다', () => {
  const paragraph = (...content) => ({ content })
  assert.equal(paragraphKind(paragraph(text(`${S}#hp:p:3:empty`))), 'empty')
  assert.equal(paragraphKind(paragraph({ ...text('t1'), text: '' })), 'empty-text')
  assert.equal(paragraphKind(paragraph(text('t2'), text('t3'))), 'text')
  assert.equal(paragraphKind(paragraph(text(`${S}#hp:p:4:object-before`), { type: 'object-placeholder', kind: 'equation' })), 'object')
  assert.equal(paragraphKind(paragraph(text('t4'), { type: 'image' })), 'image')
  assert.equal(paragraphKind(paragraph({ type: 'note-list', notes: [] })), 'other')
  const textless = { type: 'table', columnCount: 1, rows: [{ cells: [{ column: 0, paragraphs: [paragraph(text(`${S}#hp:p:6:empty`))] }] }] }
  const filled = { type: 'table', columnCount: 1, rows: [{ cells: [{ column: 0, paragraphs: [paragraph(text('t5'))] }] }] }
  const shape = documentShape({ sections: [{ blocks: [paragraph(textless), paragraph(filled, { type: 'image' })] }] })
  assert.deepEqual(shape.tables.map((table) => table.hasText), [false, true])
  assert.deepEqual(shape.objects, { table: 2, image: 1 })
  assert.deepEqual(shape.lists.map((list) => [list.structure, list.paragraphs.length]), [['TOP_LEVEL_TEXT', 2], ['TABLE_CELL_TEXT', 1], ['TABLE_CELL_TEXT', 1]])
})
