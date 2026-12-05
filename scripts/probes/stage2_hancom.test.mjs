import assert from 'node:assert/strict'
import test from 'node:test'
import { documentShape } from '../corpus/stage2_hancom.mjs'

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
