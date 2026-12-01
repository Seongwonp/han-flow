import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import AdmZip from 'adm-zip'
import { loadTypeScriptModule } from './corpus_runtime.mjs'

// 무손실 비교(장기 계획 N3). 편집 전·후 HWPX 두 개를 ZIP entry와 본문 문단 단위로 비교한다.
// - entry: 같은 이름 entry의 sha256이 같은 비율, 더하거나 빠진 entry
// - 바뀐 entry: 앞·뒤에서 같은 bytes 길이와 그 사이 바뀐 구간 크기
// - section XML: 최상위 문단(`hs:sec` 직속 `hp:p`)을 원문 표기로 비교해 사라진·새로 생긴 문단 수
//   (편집 한 건이면 보통 바뀐 문단 1개 = 사라진 1·새로 생긴 1, Enter는 사라진 1·새로 생긴 2)
// 보고서에는 이름·크기·개수만 남고 문서 본문은 남지 않는다. Han-Flow와 rhwp 저장본을 같은 기준으로 잴 때 쓴다.
//
// 사용: node scripts/corpus/lossless_diff.mjs <before.hwpx> <after.hwpx>

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function readEntries(path, bytes) {
  const zip = new AdmZip(bytes)
  const entries = new Map()
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    entries.set(entry.entryName, entry.getData())
  }
  if (!entries.size) throw new Error(`ZIP entry가 없습니다: ${path}`)
  return entries
}

function commonPrefix(left, right) {
  const limit = Math.min(left.length, right.length)
  let index = 0
  while (index < limit && left[index] === right[index]) index += 1
  return index
}

function commonSuffix(left, right, prefix) {
  const limit = Math.min(left.length, right.length) - prefix
  let index = 0
  while (index < limit && left[left.length - 1 - index] === right[right.length - 1 - index]) index += 1
  return index
}

let sourceTree
function topLevelParagraphs(bytes) {
  sourceTree ??= loadTypeScriptModule('src/core/editing/source_tree.ts')
  const tree = sourceTree.parseSourceTree(bytes.toString('utf8'))
  const root = tree.children.find((node) => node.kind === 'element' && node.name === 'hs:sec')
  if (!root) return undefined
  return root.children
    .filter((node) => node.kind === 'element' && node.name === 'hp:p')
    .map((node) => sourceTree.serializeSourceNode(tree, node))
}

function multisetDifference(before, after) {
  const counts = new Map()
  for (const item of after) counts.set(item, (counts.get(item) ?? 0) + 1)
  let removed = 0
  for (const item of before) {
    const count = counts.get(item) ?? 0
    if (count > 0) counts.set(item, count - 1)
    else removed += 1
  }
  const added = [...counts.values()].reduce((sum, count) => sum + count, 0)
  return { removed, added }
}

export function compareHwpxBytes(beforeBytes, afterBytes) {
  const before = readEntries('before', beforeBytes)
  const after = readEntries('after', afterBytes)
  const names = [...new Set([...before.keys(), ...after.keys()])]
  const report = {
    entries: before.size,
    unchangedEntries: 0,
    addedEntries: names.filter((name) => !before.has(name)),
    removedEntries: names.filter((name) => !after.has(name)),
    entryOrderChanged: [...before.keys()].filter((name) => after.has(name)).join('\n') !==
      [...after.keys()].filter((name) => before.has(name)).join('\n'),
    changedEntries: []
  }
  for (const name of names) {
    const left = before.get(name)
    const right = after.get(name)
    if (!left || !right) continue
    if (sha256(left) === sha256(right)) {
      report.unchangedEntries += 1
      continue
    }
    const prefix = commonPrefix(left, right)
    const suffix = commonSuffix(left, right, prefix)
    const changed = {
      path: name,
      sizeBefore: left.length,
      sizeAfter: right.length,
      unchangedPrefixBytes: prefix,
      unchangedSuffixBytes: suffix,
      changedSpanBytesBefore: left.length - prefix - suffix,
      changedSpanBytesAfter: right.length - prefix - suffix
    }
    if (/^Contents\/section\d+\.xml$/u.test(name)) {
      try {
        const leftParagraphs = topLevelParagraphs(left)
        const rightParagraphs = topLevelParagraphs(right)
        if (leftParagraphs && rightParagraphs) {
          changed.paragraphs = {
            before: leftParagraphs.length,
            after: rightParagraphs.length,
            ...multisetDifference(leftParagraphs, rightParagraphs)
          }
        }
      } catch (error) {
        changed.paragraphsError = String(error?.message ?? error).slice(0, 120)
      }
    }
    report.changedEntries.push(changed)
  }
  report.unchangedEntryPercent = Math.round((report.unchangedEntries / Math.max(names.length, 1)) * 1000) / 10
  return report
}

async function main() {
  const [beforePath, afterPath] = process.argv.slice(2)
  if (!beforePath || !afterPath) throw new Error('사용: lossless_diff.mjs <before.hwpx> <after.hwpx>')
  const report = compareHwpxBytes(await readFile(resolve(beforePath)), await readFile(resolve(afterPath)))
  console.log(JSON.stringify(report, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
