import { paragraphMergeShape, paragraphSplitAnalysis, ParagraphStructureAccess } from '../../src/core/editing/paragraph_structure'

interface Node {
  name?: string
  text?: string
  children?: Node[]
}

const access: ParagraphStructureAccess<Node> = {
  elementName: (node) => node.name,
  children: (node) => node.children ?? [],
  isBlank: (node) => (node.text ?? '').trim() === ''
}

const paragraph = (...runs: Node[][]): Node => ({
  name: 'hp:p',
  children: [...runs.map((children) => ({ name: 'hp:run', children })), { name: 'hp:linesegarray', children: [] }]
})
const t = (text?: string): Node => ({ name: 'hp:t', children: text === undefined ? [] : [{ text }] })

describe('글자 없는 hp:t만 든 문단', () => {
  test('빈 hp:t만 든 문단은 빈 문단이라 지울 수 있다(합치면 이웃 문단 번호 모양이 바뀐다)', () => {
    expect(paragraphMergeShape(paragraphSplitAnalysis(paragraph([t()]), access)).removable).toBe(true)
    expect(paragraphMergeShape(paragraphSplitAnalysis(paragraph([t()], [t()]), access)).removable).toBe(true)
    expect(paragraphMergeShape(paragraphSplitAnalysis(paragraph([]), access)).removable).toBe(true)
  })

  test('공백이라도 글자가 있으면 빈 문단이 아니다', () => {
    expect(paragraphMergeShape(paragraphSplitAnalysis(paragraph([t(' ')]), access)).removable).toBe(false)
    expect(paragraphMergeShape(paragraphSplitAnalysis(paragraph([t(), t('가')]), access)).removable).toBe(false)
  })
})
