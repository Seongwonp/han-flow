import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { exportWithReport, installTextMeasure, loadRhwp, rhwpSidecarEntries, sha256 } from '../corpus/hwp_to_hwpx_spike.mjs'

const fixture = resolve(import.meta.dirname, '../../tests/fixtures/public/synthetic-layout.hwp')

test('공개 .hwp를 exportHwpxWithReport로 바꾸면 손실 보고서(schema 1)가 나오고 두 번 바꿔도 bytes가 같다', async () => {
  installTextMeasure()
  const { rhwp, version } = await loadRhwp()
  assert.match(version, /^\d+\.\d+\.\d+/)
  const bytes = new Uint8Array(await readFile(fixture))
  const first = new rhwp.HwpDocument(bytes)
  const second = new rhwp.HwpDocument(bytes)
  try {
    const exported = exportWithReport(first)
    assert.ok(exported.bytes.length > 0)
    const loss = JSON.parse(exported.contentLoss)
    assert.equal(loss.schemaVersion, 1)
    assert.equal(loss.outputFormat, 'hwpx')
    assert.equal(loss.count, loss.losses.length)
    assert.equal(sha256(exportWithReport(first).bytes), sha256(exported.bytes))
    assert.equal(sha256(exportWithReport(second).bytes), sha256(exported.bytes))
    assert.ok(rhwpSidecarEntries(exported.bytes).every((name) => name.startsWith('META-INF/rhwp-')))
  } finally {
    first.free()
    second.free()
  }
})
