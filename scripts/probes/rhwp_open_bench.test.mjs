import assert from 'node:assert/strict'
import test from 'node:test'
import { filterByKind, groupKeys, median, minimalContentHpf, parseArgs, percentile, selectLargest, stats, summarizeResults } from '../corpus/rhwp_open_bench.mjs'

test('중앙값은 짝수 개면 가운데 두 값의 평균이고 수가 아닌 값은 뺀다', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([undefined, null, 5, Number.NaN]), 5)
  assert.equal(median([]), null)
})

test('p95는 nearest-rank 백분위수다', () => {
  const values = Array.from({ length: 20 }, (_, index) => index + 1)
  assert.equal(percentile(values, 95), 19)
  assert.equal(percentile(values, 100), 20)
  assert.equal(percentile([7], 95), 7)
  assert.equal(percentile([], 95), null)
  assert.deepEqual(stats([1, 2, 3, undefined]), { n: 3, median: 2, p95: 3, max: 3 })
})

test('종류 거르기는 포함·제외를 함께 본다', () => {
  const documents = [{ id: 'R1', kinds: ['공문'] }, { id: 'R2', kinds: ['시험지', 'rhwp샘플'] }, { id: 'R3', kinds: ['시험지'] }]
  assert.deepEqual(filterByKind(documents, ['시험지']).map((d) => d.id), ['R2', 'R3'])
  assert.deepEqual(filterByKind(documents, [], ['rhwp샘플']).map((d) => d.id), ['R1', 'R3'])
  assert.deepEqual(filterByKind(documents, ['시험지'], ['rhwp샘플']).map((d) => d.id), ['R3'])
})

test('가장 큰 N개는 값 내림차순, 같으면 id 순이고 값 없는 항목은 뺀다', () => {
  const items = [{ id: 'b', size: 5 }, { id: 'a', size: 5 }, { id: 'c', size: 9 }, { id: 'd' }]
  assert.deepEqual(selectLargest(items, 2, (item) => item.size).map((item) => item.id), ['c', 'a'])
  assert.deepEqual(selectLargest(items, 10, (item) => item.size).map((item) => item.id), ['c', 'a', 'b'])
})

test('무리는 전체·형식·종류마다 만든다', () => {
  assert.deepEqual(groupKeys({ format: 'hwp', kinds: ['공문', '양식'] }), ['all', 'format:hwp', 'kind:공문', 'kind:양식'])
})

test('요약은 엔진별 성공·실패와 성공한 문서의 수치만 센다', () => {
  const results = [
    { format: 'hwpx', kinds: ['공문'], rhwp: { ok: true, parseMs: 10, pages: 2 }, hanflow: { ok: true, openDecodeMs: 30 } },
    { format: 'hwp', kinds: ['공문'], rhwp: { ok: true, parseMs: 20, pages: 4 }, hanflow: { ok: false, error: 'x', openDecodeMs: 999 } },
    { format: 'hwp', kinds: [], rhwp: { ok: false, error: 'y' } }
  ]
  const summary = summarizeResults(results)
  assert.equal(summary.all.documents, 3)
  assert.deepEqual([summary.all.rhwp.ok, summary.all.rhwp.failed], [2, 1])
  assert.deepEqual([summary.all.hanflow.ok, summary.all.hanflow.failed], [1, 1])
  assert.equal(summary.all.rhwp.parseMs.median, 15)
  assert.equal(summary.all.hanflow.openDecodeMs.max, 30)
  assert.equal(summary['format:hwp'].documents, 2)
  assert.equal(summary['kind:공문'].rhwp.pages.median, 3)
})

test('렌더 상한에서 잘린 문서는 모든 쪽 SVG 시간 통계에서 뺀다', () => {
  const summary = summarizeResults([
    { format: 'hwpx', rhwp: { ok: true, allPagesSvgMs: 100, renderTruncated: true, svgMsPerPage: 5 } },
    { format: 'hwpx', rhwp: { ok: true, allPagesSvgMs: 40, renderTruncated: false, svgMsPerPage: 4 } }
  ])
  assert.equal(summary.all.rhwp.allPagesSvgMs.n, 1)
  assert.equal(summary.all.rhwp.svgMsPerPage.n, 2)
})

test('flag를 읽고 잘못된 값은 거부한다', () => {
  const options = parseArgs(['--bundle', 'c', '--real', '--kind', '공문', '--exclude-kind', 'rhwp샘플', '--largest', '5', '--max-pages', '10'])
  assert.deepEqual([options.bundle, options.real, options.kinds, options.excludeKinds, options.largest, options.maxPages], ['C', true, ['공문'], ['rhwp샘플'], 5, 10])
  assert.throws(() => parseArgs(['--bundle', 'B']))
  assert.throws(() => parseArgs(['--largest-by', 'weight']))
  assert.throws(() => parseArgs(['--unknown']))
})

test('최소 OPF는 section entry만 번호 순으로 spine에 넣는다', () => {
  const hpf = minimalContentHpf(['mimetype', 'Contents/section10.xml', 'Contents/header.xml', 'Contents/section2.xml', 'Contents/section0.xml', 'BinData/a.png'])
  const order = [...hpf.matchAll(/href="(Contents\/section\d+\.xml)"/g)].map((match) => match[1])
  assert.deepEqual(order, ['Contents/section0.xml', 'Contents/section2.xml', 'Contents/section10.xml'])
  assert.equal([...hpf.matchAll(/<opf:itemref /g)].length, 3)
  assert.match(hpf, /href="Contents\/header\.xml"/)
})
