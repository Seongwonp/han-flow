import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFlowWithHancom, flowLossless, pickFlowTarget, summarizeFlow } from '../corpus/hwp_flow.mjs'

const saved = (id) => ({
  id, stage: 'saved', conversion: { verdict: 'ok', blockers: [] }, edit: { applied: true }, save: { ok: true },
  reopen: { ok: true, diagnosticsSame: true }, lossless: { ok: true }, convertedPath: `${id}.hwpx`, savedPath: `${id}.flow.hwpx`
})

test('편집 대상은 글이 있는 첫 본문 anchor, 없으면 표 셀 anchor다', () => {
  const contexts = [
    { structure: 'TOP_LEVEL_TEXT', text: '', emptyParagraph: true, textNodeId: 'empty' },
    { structure: 'TABLE_CELL_TEXT', text: '셀', textNodeId: 'cell' },
    { structure: 'TOP_LEVEL_TEXT', text: '표 앞', tableParagraph: true, textNodeId: 'table-paragraph' },
    { structure: 'TOP_LEVEL_TEXT', text: '각주', footnotePath: 'x', textNodeId: 'note' },
    { structure: 'TOP_LEVEL_TEXT', text: '본문', textNodeId: 'body' }
  ]
  assert.equal(pickFlowTarget(contexts).textNodeId, 'body')
  assert.equal(pickFlowTarget(contexts.slice(0, 4)).textNodeId, 'table-paragraph')
  assert.equal(pickFlowTarget(contexts.slice(0, 2)).textNodeId, 'cell')
  assert.equal(pickFlowTarget(contexts.slice(0, 1)), undefined)
})

test('무손실은 entry 변화 없이 바뀐 최상위 문단이 정확히 1개일 때만 통과다', () => {
  const diff = (paragraphs, extra = {}) => ({
    entries: 10, unchangedEntryPercent: 90, addedEntries: [], removedEntries: [],
    changedEntries: [{ path: 'Contents/section0.xml', paragraphs }], ...extra
  })
  assert.equal(flowLossless(diff({ removed: 1, added: 1 })).ok, true)
  assert.equal(flowLossless(diff({ removed: 1, added: 1 })).changedParagraphs, 1)
  assert.equal(flowLossless(diff({ removed: 2, added: 2 })).ok, false)
  assert.equal(flowLossless(diff({ removed: 1, added: 2 })).ok, false)
  assert.equal(flowLossless(diff({ removed: 1, added: 1 }, { addedEntries: ['x'] })).ok, false)
})

test('한/글 없이 집계하면 저장 단계까지 통과 수와 막힘 사유를 센다', () => {
  const entries = [
    saved('R001'),
    { id: 'R002', stage: 'convert', conversion: { verdict: 'blocked', blockers: ['PAGE_COUNT_CHANGED'] } },
    { ...saved('R003'), stage: 'lossless', lossless: { ok: false } }
  ]
  const summary = summarizeFlow(entries)
  assert.equal(summary.documents, 3)
  assert.equal(summary.converted, 2)
  assert.equal(summary.passed, 1)
  assert.equal(summary.hancomPassed, null)
  assert.deepEqual(summary.blockers, { PAGE_COUNT_CHANGED: 1 })
  assert.equal(summary.line, '변환 → 한 글자 편집 → 저장 통과 1/3 (한/글 열기는 아직)')
})

test('한/글 단계는 쪽 수가 같고 글자가 정확히 1 늘어야 통과다', async () => {
  const entries = [saved('R001'), saved('R002'), saved('R003'), { id: 'R004', stage: 'edit' }]
  const batch = async (jobs) => {
    assert.equal(jobs.length, 6)
    return [
      { opened: true, pages: 3, nonWhitespaceCharacters: 100 }, { opened: true, pages: 3, nonWhitespaceCharacters: 101 },
      { opened: true, pages: 3, nonWhitespaceCharacters: 100 }, { opened: true, pages: 4, nonWhitespaceCharacters: 101 },
      { opened: true, pages: 3, nonWhitespaceCharacters: 100 }, { opened: false, error: 'TIMEOUT' }
    ]
  }
  await checkFlowWithHancom(entries, batch)
  assert.deepEqual(entries.map((entry) => entry.stage), ['hancom', 'hancom-failed', 'hancom-failed', 'edit'])
  assert.equal(entries[2].hancom.characterDelta, null)
  const summary = summarizeFlow(entries, { hancom: true })
  assert.equal(summary.passed, 1)
  assert.equal(summary.lossless, 3)
  assert.equal(summary.line, '변환 → 한 글자 편집 → 저장 → 한/글 열기 통과 1/4')
})
