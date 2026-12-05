import assert from 'node:assert/strict'
import test from 'node:test'
import { mostFrequentHangulWord, replaceLossless, summarizeReplace } from '../corpus/replace_flow.mjs'

test('가장 흔한 두 글자 한글 낱말은 앞뒤가 한글이 아닌 두 음절만 센다', () => {
  assert.deepEqual(mostFrequentHangulWord(['사과 사과나무 배', '(사과) 배']), { word: '사과', count: 2 })
  assert.equal(mostFrequentHangulWord(['가 나 다', 'abc']), undefined)
  // 같은 수면 먼저 나온 낱말.
  assert.deepEqual(mostFrequentHangulWord(['하늘 바다', '바다 하늘']), { word: '하늘', count: 2 })
})

test('무손실은 바꾼 section만, 바꾼 곳이 든 최상위 문단 수만큼만 바뀔 때 통과다', () => {
  const expected = new Map([['Contents/section0.xml', new Set([1, 4])]])
  const diff = (changedEntries, extra = {}) => ({
    entries: 10, unchangedEntryPercent: 90, addedEntries: [], removedEntries: [], changedEntries, ...extra
  })
  const section = (removed, added, path = 'Contents/section0.xml') => ({ path, paragraphs: { removed, added } })
  assert.equal(replaceLossless(diff([section(2, 2)]), expected).ok, true)
  assert.equal(replaceLossless(diff([section(3, 3)]), expected).ok, false)
  assert.equal(replaceLossless(diff([section(2, 2), { path: 'Contents/header.xml' }]), expected).extraEntries, 1)
  assert.equal(replaceLossless(diff([section(2, 2)], { addedEntries: ['x'] }), expected).ok, false)
})

test('집계는 찾은 수 = 바꾼 수 + 건너뛴 수와 사유 합계를 낸다', () => {
  const summary = summarizeReplace([
    { ok: true, countsOk: true, replace: { found: 5, replaced: 4, skipped: 1, reasons: { MULTI_RUN: 1 } } },
    { ok: false, countsOk: true, replace: { found: 3, replaced: 1, skipped: 2, reasons: { MULTI_RUN: 1, READ_ONLY: 1 } } }
  ])
  assert.equal(summary.passed, 1)
  assert.deepEqual([summary.found, summary.replaced, summary.skipped], [8, 5, 3])
  assert.deepEqual(summary.reasons, { MULTI_RUN: 2, READ_ONLY: 1 })
  assert.match(summary.line, /통과 1\/2 · 찾음 8 = 바꿈 5 \+ 건너뜀 3/)
})
