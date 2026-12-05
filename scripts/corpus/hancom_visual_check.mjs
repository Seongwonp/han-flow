import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hancomBatch } from './hancom_roundtrip.mjs'
import { comparePdfs } from './pdf_visual_diff.mjs'

// rhwp 나란히 비교(`rhwp_side_by_side.mjs`) 결과 폴더의 시작 파일과 저장본을 한/글로 PDF 저장한 뒤 쪽별 시각 차이를 잰다(장기 계획 N4).
// - 원본 대비: 각 엔진 저장본 PDF ↔ 시작 파일 PDF. S0(편집 없이 저장)은 0에 가까워야 한다.
// - 엔진 사이: 같은 시나리오의 rhwp 저장본 PDF ↔ Han-Flow 저장본 PDF. 둘 다 같은 편집을 바르게 했다면 0에 가까워야 한다.
// 픽셀 비율과 쪽 수만 남긴다.
//
// 사용: node scripts/corpus/hancom_visual_check.mjs <side_by_side 폴더> [--dpi 50]

async function main() {
  const argv = process.argv.slice(2)
  const directory = resolve(argv[0] ?? '')
  const dpiIndex = argv.indexOf('--dpi')
  const dpi = dpiIndex >= 0 ? Number(argv[dpiIndex + 1]) : 50
  const report = JSON.parse(await readFile(join(directory, 'rhwp_side_by_side.json'), 'utf8'))
  const jobs = []
  for (const document of report.documents) {
    if (!document.scenarios) continue
    const folder = join(directory, document.id)
    jobs.push({ input: join(folder, 'start.hwpx'), pdf: join(folder, 'start.pdf') })
    for (const row of document.scenarios) {
      for (const engine of ['rhwp', 'hanflow']) {
        if (!row[engine]?.applied) continue
        jobs.push({ input: join(folder, `${row.scenario}.${engine}.hwpx`), pdf: join(folder, `${row.scenario}.${engine}.pdf`) })
      }
    }
  }
  const results = await hancomBatch(jobs)
  const made = new Set(jobs.filter((_, index) => results[index]?.pdf).map((job) => job.pdf))
  console.log(`한/글 PDF ${made.size}/${jobs.length}`)

  const out = []
  for (const document of report.documents) {
    if (!document.scenarios) continue
    const folder = join(directory, document.id)
    const startPdf = join(folder, 'start.pdf')
    if (!made.has(startPdf)) {
      out.push({ id: document.id, error: '시작 파일 PDF 없음' })
      continue
    }
    const rows = []
    for (const row of document.scenarios) {
      const entry = { scenario: row.scenario }
      for (const engine of ['rhwp', 'hanflow']) {
        const pdf = join(folder, `${row.scenario}.${engine}.pdf`)
        if (!made.has(pdf)) continue
        const diff = await comparePdfs(startPdf, pdf, { dpi })
        entry[engine] = { pages: diff.pagesB, startPages: diff.pagesA, maxDiffPercent: diff.maxDiffPercent, changedPages: diff.pages.filter((page) => (page.diffPercent ?? 100) > 0.05).length }
      }
      const rhwpPdf = join(folder, `${row.scenario}.rhwp.pdf`)
      const hanflowPdf = join(folder, `${row.scenario}.hanflow.pdf`)
      if (made.has(rhwpPdf) && made.has(hanflowPdf)) {
        const between = await comparePdfs(rhwpPdf, hanflowPdf, { dpi })
        entry.between = { maxDiffPercent: between.maxDiffPercent, changedPages: between.pages.filter((page) => (page.diffPercent ?? 100) > 0.05).length, pagesRhwp: between.pagesA, pagesHanFlow: between.pagesB }
      }
      rows.push(entry)
      const format = (value) => value ? `${value.maxDiffPercent}%/${value.changedPages}쪽` : '-'
      console.log(`${document.id} ${row.scenario} 원본 대비 rhwp ${format(entry.rhwp)} · Han-Flow ${format(entry.hanflow)} · 엔진 사이 ${format(entry.between)}`)
    }
    out.push({ id: document.id, scenarios: rows })
  }
  await writeFile(join(directory, 'hancom_visual_check.json'), `${JSON.stringify({ schemaVersion: 1, measuredAt: new Date().toISOString(), dpi, documents: out }, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
