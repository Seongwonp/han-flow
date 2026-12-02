/// <reference lib="webworker" />

import initRhwp, { HwpDocument, version as rhwpVersion } from '@rhwp/core'
import {
  characterCensus,
  diffCharacterCensus,
  parseContentLoss
} from '../../core/document/hwp_conversion'
import {
  HwpWorkerConversionMeasurement,
  HwpWorkerConvertPayload,
  HwpWorkerConvertResult,
  HwpWorkerOpenPayload,
  HwpWorkerOpenResult,
  HwpWorkerPagePayload,
  HwpWorkerRequest,
  HwpWorkerResponse
} from './hwp_worker_protocol'
import { rhwpSvgPageText } from './rhwp_svg_text'

const MAX_PAGE_COUNT = 10_000
let initialized = false
let activeDocument: HwpDocument | null = null

function installTextMeasurement(): void {
  const canvas = new OffscreenCanvas(1, 1)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('HWP 글꼴 측정기를 초기화할 수 없습니다.')
  ;(globalThis as typeof globalThis & {
    measureTextWidth?: (font: string, text: string) => number
  }).measureTextWidth = (font, text) => {
    context.font = font
    return context.measureText(text).width
  }
}

function parsePageInfo(document: HwpDocument, index: number) {
  const info = JSON.parse(document.getPageInfo(index)) as {
    width?: number
    height?: number
    sectionIndex?: number
  }
  const width = Number(info.width)
  const height = Number(info.height)
  if (![width, height].every((value) => Number.isFinite(value) && value > 0 && value < 100_000)) {
    throw new Error(`${index + 1}페이지의 용지 크기가 올바르지 않습니다.`)
  }
  return {
    index,
    sectionIndex: Number.isInteger(info.sectionIndex) && Number(info.sectionIndex) >= 0
      ? Number(info.sectionIndex)
      : 0,
    width,
    height
  }
}

async function ensureRhwp(wasm: ArrayBuffer): Promise<void> {
  if (initialized) return
  await initRhwp(new Uint8Array(wasm))
  initialized = true
}

async function openDocument(payload: HwpWorkerOpenPayload): Promise<HwpWorkerOpenResult> {
  activeDocument?.free()
  activeDocument = null
  installTextMeasurement()
  const wasmStartedAt = performance.now()
  await ensureRhwp(payload.wasm)
  const wasmInitMs = performance.now() - wasmStartedAt
  const parseStartedAt = performance.now()
  const document = new HwpDocument(new Uint8Array(payload.bytes))
  const parseMs = performance.now() - parseStartedAt
  const pageCount = document.pageCount()
  const sectionCount = document.getSectionCount()
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_PAGE_COUNT) {
    document.free()
    throw new Error(`지원할 수 없는 HWP 페이지 수입니다: ${pageCount}`)
  }
  const pageInfoStartedAt = performance.now()
  try {
    const pages = Array.from({ length: pageCount }, (_, index) => parsePageInfo(document, index))
    activeDocument = document
    return {
      pageCount,
      sectionCount,
      pages,
      timings: {
        wasmInitMs,
        parseMs,
        pageInfoMs: performance.now() - pageInfoStartedAt
      }
    }
  } catch (error) {
    document.free()
    throw error
  }
}

/** code를 정해 둔 Worker 오류. 응답의 `error.code`로 그대로 나간다. */
class HwpWorkerCodedError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

/** 쪽마다 SVG를 그려 공백 아닌 글자 census를 만든다. 글자는 이 Worker 메모리에서 세기만 하고 밖으로 내보내지 않는다. */
function pageCensus(document: HwpDocument): Map<string, number>[] {
  const pages: Map<string, number>[] = []
  for (let index = 0; index < document.pageCount(); index += 1) {
    pages.push(characterCensus(rhwpSvgPageText(document.renderPageSvg(index))))
  }
  return pages
}

/** `exportHwpxWithReport()` 한 번: bytes와 손실 보고서 JSON을 받고 export 객체를 해제한다. */
function exportWithReport(document: HwpDocument): { bytes: Uint8Array, contentLoss: string } {
  const exported = document.exportHwpxWithReport()
  try {
    const contentLoss = exported.contentLoss()
    if (!exported.hasBytes()) throw new Error('rhwp가 HWPX bytes를 만들지 않았습니다.')
    return { bytes: exported.takeBytes(), contentLoss }
  } finally {
    exported.free()
  }
}

/**
 * 원본 열기 → 쪽별 census → HWPX 내보내기(손실 보고서) → 변환본 다시 열기 → census → 두 문서 해제.
 * 원본을 못 열면 `HWP_PARSE_FAILED`로 실패하고, 내보내기·다시 열기 실패는 측정값으로 돌려준다(판정은 main에서).
 * 보기용 `activeDocument`는 건드리지 않는다(변환은 별도 Worker에서 돈다).
 */
async function convertDocument(payload: HwpWorkerConvertPayload): Promise<HwpWorkerConvertResult> {
  installTextMeasurement()
  await ensureRhwp(payload.wasm)
  const measurement: HwpWorkerConversionMeasurement = {
    rhwpVersion: rhwpVersion(),
    sourceBytes: payload.bytes.byteLength,
    outputBytes: null,
    exportMs: null,
    exportOk: false,
    reloadOk: false,
    pagesBefore: 0,
    pagesAfter: null,
    characters: null,
    contentLoss: null,
    hanflow: null
  }
  let original: HwpDocument | null = null
  let reloaded: HwpDocument | null = null
  try {
    let before: Map<string, number>[]
    try {
      original = new HwpDocument(new Uint8Array(payload.bytes))
      const pageCount = original.pageCount()
      if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_PAGE_COUNT) {
        throw new Error(`지원할 수 없는 HWP 페이지 수입니다: ${pageCount}`)
      }
      before = pageCensus(original)
    } catch (error) {
      throw new HwpWorkerCodedError('HWP_PARSE_FAILED', error instanceof Error ? error.message : String(error))
    }
    measurement.pagesBefore = before.length

    let exported: { bytes: Uint8Array, contentLoss: string }
    const exportStartedAt = performance.now()
    try {
      exported = exportWithReport(original)
    } catch {
      return { hwpx: null, measurement } // EXPORT_FAILED
    }
    measurement.exportMs = Math.round(performance.now() - exportStartedAt)
    measurement.exportOk = true
    measurement.outputBytes = exported.bytes.byteLength
    measurement.contentLoss = parseContentLoss(exported.contentLoss)
    // takeBytes() 결과가 더 큰 buffer의 일부일 수 있어 정확한 크기의 buffer로 옮긴다.
    const hwpx = exported.bytes.slice().buffer as ArrayBuffer

    try {
      reloaded = new HwpDocument(exported.bytes)
      const after = pageCensus(reloaded)
      measurement.pagesAfter = after.length
      measurement.characters = diffCharacterCensus(before, after)
      measurement.reloadOk = true
    } catch {
      measurement.pagesAfter = null
      measurement.characters = null // RELOAD_FAILED
    }
    return { hwpx, measurement }
  } finally {
    original?.free()
    reloaded?.free()
  }
}

function pageIndex(payload: HwpWorkerPagePayload): number {
  const index = Number(payload.index)
  if (!activeDocument) throw new Error('열린 HWP 문서가 없습니다.')
  if (!Number.isInteger(index) || index < 0 || index >= activeDocument.pageCount()) {
    throw new Error('HWP 페이지 번호가 올바르지 않습니다.')
  }
  return index
}

async function handle(request: HwpWorkerRequest): Promise<unknown> {
  switch (request.operation) {
    case 'open':
      return openDocument(request.payload as HwpWorkerOpenPayload)
    case 'render-page':
      return activeDocument!.renderPageSvg(pageIndex(request.payload as HwpWorkerPagePayload))
    case 'text-layout':
      return activeDocument!.getPageTextLayout(pageIndex(request.payload as HwpWorkerPagePayload))
    case 'convert-hwpx':
      return convertDocument(request.payload as HwpWorkerConvertPayload)
  }
}

function failureCode(request: HwpWorkerRequest, reason: unknown): string {
  if (reason instanceof HwpWorkerCodedError) return reason.code
  if (request.operation === 'open') return 'HWP_PARSE_FAILED'
  if (request.operation === 'convert-hwpx') return 'HWP_CONVERSION_FAILED'
  return 'HWP_OPERATION_FAILED'
}

/** 변환본 bytes는 복사하지 않고 transfer로 넘긴다. */
function transferList(result: unknown): Transferable[] {
  const hwpx = (result as Partial<HwpWorkerConvertResult> | null)?.hwpx
  return hwpx instanceof ArrayBuffer ? [hwpx] : []
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<HwpWorkerRequest>) => void) | null
  postMessage: (message: HwpWorkerResponse, transfer?: Transferable[]) => void
}

scope.onmessage = (event) => {
  const request = event.data
  void handle(request).then(
    (result) => scope.postMessage(
      { id: request.id, ok: true, result },
      request.operation === 'convert-hwpx' ? transferList(result) : []
    ),
    (reason) => scope.postMessage({
      id: request.id,
      ok: false,
      error: {
        code: failureCode(request, reason),
        message: reason instanceof Error ? reason.message : String(reason)
      }
    })
  )
}
