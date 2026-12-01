import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import sharp from 'sharp'

// PDF 두 개의 쪽별 시각 차이(장기 계획 N4). `pdftoppm`(poppler)으로 쪽마다 회색조 raster를 만들고, 밝기 차이가
// `threshold`를 넘는 픽셀 비율을 잰다. 쪽 크기가 다르면 그 쪽은 크기 불일치로 센다. 문서 내용은 남기지 않는다.
//
// 사용: node scripts/corpus/pdf_visual_diff.mjs <a.pdf> <b.pdf> [--dpi 50]

const execFileAsync = promisify(execFile)

async function rasterize(pdfPath, directory, prefix, dpi) {
  await execFileAsync('pdftoppm', ['-gray', '-png', '-r', String(dpi), pdfPath, join(directory, prefix)], { windowsHide: true, maxBuffer: 1024 * 1024 })
  return (await readdir(directory)).filter((name) => name.startsWith(`${prefix}-`) && name.endsWith('.png')).sort((left, right) => {
    const number = (name) => Number(/-(\d+)\.png$/u.exec(name)?.[1] ?? 0)
    return number(left) - number(right)
  }).map((name) => join(directory, name))
}

async function grayPixels(path) {
  const { data, info } = await sharp(path).greyscale().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/**
 * @returns {Promise<{ pagesA: number, pagesB: number, pages: { page: number, sizeMismatch?: boolean, diffPercent?: number, inkA?: number, inkB?: number }[], maxDiffPercent: number }>}
 */
export async function comparePdfs(pathA, pathB, { dpi = 50, threshold = 48 } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-pdf-diff-'))
  try {
    const [pagesA, pagesB] = await Promise.all([rasterize(pathA, directory, 'a', dpi), rasterize(pathB, directory, 'b', dpi)])
    const pages = []
    for (let index = 0; index < Math.max(pagesA.length, pagesB.length); index++) {
      if (!pagesA[index] || !pagesB[index]) {
        pages.push({ page: index + 1, missing: !pagesA[index] ? 'a' : 'b' })
        continue
      }
      const [left, right] = await Promise.all([grayPixels(pagesA[index]), grayPixels(pagesB[index])])
      if (left.width !== right.width || left.height !== right.height) {
        pages.push({ page: index + 1, sizeMismatch: true })
        continue
      }
      let different = 0
      let inkA = 0
      let inkB = 0
      for (let pixel = 0; pixel < left.data.length; pixel++) {
        if (Math.abs(left.data[pixel] - right.data[pixel]) > threshold) different += 1
        if (left.data[pixel] < 128) inkA += 1
        if (right.data[pixel] < 128) inkB += 1
      }
      const total = left.data.length
      pages.push({
        page: index + 1,
        diffPercent: Math.round((different / total) * 10000) / 100,
        inkA: Math.round((inkA / total) * 10000) / 100,
        inkB: Math.round((inkB / total) * 10000) / 100
      })
    }
    const maxDiffPercent = Math.max(0, ...pages.map((page) => page.diffPercent ?? 100))
    return { pagesA: pagesA.length, pagesB: pagesB.length, pages, maxDiffPercent }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const dpiIndex = argv.indexOf('--dpi')
  const dpi = dpiIndex >= 0 ? Number(argv[dpiIndex + 1]) : 50
  const files = argv.filter((value, index) => index !== dpiIndex && index !== dpiIndex + 1)
  if (files.length !== 2) throw new Error('사용: pdf_visual_diff.mjs <a.pdf> <b.pdf> [--dpi 50]')
  console.log(JSON.stringify(await comparePdfs(resolve(files[0]), resolve(files[1]), { dpi }), null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
