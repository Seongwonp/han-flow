import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadGenerator } from '../corpus/corpus_runtime.mjs'
import { compareHwpxBytes } from '../corpus/lossless_diff.mjs'

const AdmZip = createRequire(import.meta.url)('adm-zip')

function rewrite(bytes, changes) {
  const zip = new AdmZip(bytes)
  for (const [path, change] of Object.entries(changes)) {
    if (change === null) zip.deleteFile(path)
    else zip.updateFile(path, Buffer.from(change(zip.readAsText(path))))
  }
  return zip.toBuffer()
}

test('무손실 비교는 바뀐 entry·최상위 문단 수만 세고 본문을 남기지 않는다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-lossless-diff-'))
  try {
    const path = loadGenerator().createCompatibilityHwpx(directory, 'lossless.hwpx')
    const original = await readFile(path)

    const same = compareHwpxBytes(original, original)
    assert.equal(same.unchangedEntries, same.entries)
    assert.equal(same.unchangedEntryPercent, 100)
    assert.deepEqual(same.changedEntries, [])

    // 문단 하나의 글자만 바꾸면 section entry 하나, 사라진 문단 1·새 문단 1이다.
    const edited = rewrite(original, { 'Contents/section0.xml': (xml) => xml.replace('<hp:t>A</hp:t>', '<hp:t>AB</hp:t>') })
    const one = compareHwpxBytes(original, edited)
    assert.equal(one.changedEntries.length, 1)
    assert.equal(one.changedEntries[0].path, 'Contents/section0.xml')
    assert.equal(one.changedEntries[0].changedSpanBytesAfter - one.changedEntries[0].changedSpanBytesBefore, 1)
    // 표 셀 글자는 그 표를 품은 최상위 문단 하나를 바꾼다.
    assert.deepEqual(
      { removed: one.changedEntries[0].paragraphs.removed, added: one.changedEntries[0].paragraphs.added },
      { removed: 1, added: 1 }
    )
    assert.equal(JSON.stringify(one).includes('AB'), false)

    // 빠진 entry는 따로 센다.
    const optional = new AdmZip(original).getEntries().map((entry) => entry.entryName).find((name) => !/^(mimetype|Contents\/|META-INF\/)/u.test(name) && !name.endsWith('/'))
    assert.ok(optional)
    const removed = compareHwpxBytes(original, rewrite(original, { [optional]: null }))
    assert.deepEqual(removed.removedEntries, [optional])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
