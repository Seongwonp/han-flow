import assert from 'node:assert/strict'
import test from 'node:test'
import { occurrenceOffsets, pickEditOffset, replaceQueryCandidates, replacementFor, summarize } from '../corpus/rhwp_side_by_side.mjs'

test('편집 자리는 앞 공백을 건너뛴 공백 아닌 두 글자 자리다', () => {
  assert.equal(pickEditOffset('가나다라'), 0)
  assert.equal(pickEditOffset('  가나다라 '), 2)
  assert.equal(pickEditOffset('가 나 다 라'), undefined)
  assert.equal(pickEditOffset('가나다'), undefined)
  assert.equal(pickEditOffset('   '), undefined)
  assert.equal(pickEditOffset('가나다라\u{1F600}'), undefined)
})

test('출현 offset은 겹치지 않게 왼쪽부터 센다', () => {
  assert.deepEqual(occurrenceOffsets('가나가나가', '가나'), [0, 2])
  assert.deepEqual(occurrenceOffsets('aaaa', 'aa'), [0, 2])
  assert.deepEqual(occurrenceOffsets('abc', ''), [])
})

test('검색어 후보는 본문에만 2번 이상 나오는 서로 다른 두 글자다', () => {
  const body = ['사과 사과 배', '배추']
  const candidates = replaceQueryCandidates(body, [...body, '머리말'])
  assert.deepEqual(candidates.map((candidate) => [candidate.query, candidate.count]), [['사과', 2]])
  assert.deepEqual(replaceQueryCandidates(body, [...body, '표 사과']), [])
})

test('바꿀 글은 검색어와 글자가 겹치지 않는 같은 길이 글이다', () => {
  assert.equal(replacementFor('사과'), '가나')
  assert.equal(replacementFor('나비'), '다라')
  assert.equal(replacementFor('가라'), '마바')
})

test('요약은 해당 없음 시나리오를 문서 수에서 따로 센다', () => {
  const documents = [
    { scenarios: [{ scenario: 'S6', applicable: false, reason: 'x' }] },
    { scenarios: [{ scenario: 'S6', applicable: true, rhwp: { applied: true }, hanflow: { applied: false } }] }
  ]
  const summary = summarize(documents)
  assert.deepEqual(
    [summary['S6 rhwp'].documents, summary['S6 rhwp'].applicable, summary['S6 rhwp'].applied, summary['S6 hanflow'].applied],
    [2, 1, 1, 0]
  )
})
