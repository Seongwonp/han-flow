import { HwpWorkerClient, HwpWorkerError, HwpWorkerFactory } from './hwp_worker_client'
import {
  HwpWorkerConversionMeasurement,
  HwpWorkerConvertPayload,
  HwpWorkerConvertResult
} from './hwp_worker_protocol'

/**
 * `.hwp` → HWPX 변환을 rhwp Worker에 맡기는 adapter.
 *
 * 쪽 보기 Worker(`rhwp_fixed_page_adapter.ts`)와 다른 **별도 Worker**를 변환마다 새로 띄우고 끝나면 닫는다. 그래서 변환이
 * 제한 시간을 넘기거나 Worker가 죽어도 열린 보기 문서는 그대로다. rhwp 호출은 모두 `rhwp_worker.ts` 안에 있고, 여기서는 결과
 * 모양만 확인한다. 실패는 `HwpWorkerError` code(`HWP_TIMEOUT`·`HWP_WORKER_CRASHED`·`HWP_PARSE_FAILED`·
 * `HWP_CONVERSION_INVALID_RESULT`·`HWP_CANCELLED` 등)로 알리고, 내보내기·다시 열기 실패는 측정값(`exportOk`·`reloadOk`)으로 돌려준다.
 */

/** 변환 한 번의 제한 시간. 쪽마다 두 번 그려 세므로 보기 열기(30초)보다 넉넉히 둔다. */
export const HWP_CONVERSION_TIMEOUT_MS = 120_000

export interface RhwpConversionResult {
  /** 변환본 HWPX bytes. 내보내기에 실패했으면 null. */
  hwpx: Uint8Array | null
  /** rhwp 쪽 측정값. `hanflow`는 main이 변환본을 열어 본 뒤 채운다. */
  measurement: HwpWorkerConversionMeasurement
}

export interface RhwpConversionAdapterOptions {
  createWorker: HwpWorkerFactory
  /** rhwp WASM bytes를 읽는다. 변환마다 사본을 Worker로 transfer한다. */
  loadWasm: () => Promise<Uint8Array>
  timeoutMs?: number
}

export interface RhwpConversionAdapter {
  /** 원본 bytes는 복사해서 넘기므로 호출한 쪽 buffer는 그대로 남는다. 새 변환을 시작하면 진행 중인 변환은 취소된다. */
  convert(bytes: Uint8Array): Promise<RhwpConversionResult>
  /** 진행 중인 변환을 `HWP_CANCELLED`로 끝내고 변환 Worker를 닫는다. */
  cancel(): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0
const isCountOrNull = (value: unknown): boolean => value === null || isCount(value)

function isCountDiff(value: unknown): boolean {
  return isRecord(value) && ['before', 'after', 'missing', 'extra'].every((key) => isCount(value[key]))
}

function invalid(reason: string): HwpWorkerError {
  return new HwpWorkerError('HWP_CONVERSION_INVALID_RESULT', `HWP 변환 Worker의 결과가 올바르지 않습니다(${reason}).`)
}

/** Worker 결과를 확인해 `RhwpConversionResult`로 바꾼다. 모양이 틀리면 `HWP_CONVERSION_INVALID_RESULT`. */
export function validateConversionResult(value: unknown): RhwpConversionResult {
  if (!isRecord(value) || !isRecord(value.measurement)) throw invalid('측정값 없음')
  const hwpx = value.hwpx
  if (hwpx !== null && !(hwpx instanceof ArrayBuffer)) throw invalid('변환본 형식')
  const m = value.measurement
  if (typeof m.rhwpVersion !== 'string' || typeof m.exportOk !== 'boolean' || typeof m.reloadOk !== 'boolean') {
    throw invalid('측정값 형식')
  }
  if (!isCount(m.sourceBytes) || !isCount(m.pagesBefore) || !isCountOrNull(m.pagesAfter) || !isCountOrNull(m.outputBytes)) {
    throw invalid('측정값 수치')
  }
  if (m.exportMs !== null && !(typeof m.exportMs === 'number' && Number.isFinite(m.exportMs) && m.exportMs >= 0)) {
    throw invalid('측정값 수치')
  }
  if (m.exportOk !== (hwpx !== null) || (hwpx !== null && m.outputBytes !== hwpx.byteLength)) {
    throw invalid('변환본 크기')
  }
  if (m.reloadOk && (!m.exportOk || m.pagesAfter === null)) throw invalid('다시 열기')
  const characters = m.characters
  if (characters !== null && !(
    isCountDiff(characters)
    && isRecord(characters)
    && Array.isArray(characters.pages)
    && characters.pages.every(isCountDiff)
  )) {
    throw invalid('글자 census')
  }
  const loss = m.contentLoss
  if (loss !== null && !(isRecord(loss) && typeof loss.readable === 'boolean' && isCount(loss.count) && isRecord(loss.byCode))) {
    throw invalid('손실 보고서')
  }
  return {
    hwpx: hwpx === null ? null : new Uint8Array(hwpx),
    measurement: { ...(m as unknown as HwpWorkerConversionMeasurement), hanflow: null }
  }
}

export function createRhwpConversionAdapter(options: RhwpConversionAdapterOptions): RhwpConversionAdapter {
  const client = new HwpWorkerClient(options.createWorker)
  const timeoutMs = options.timeoutMs ?? HWP_CONVERSION_TIMEOUT_MS
  let generation = 0
  const cancelled = () => new HwpWorkerError('HWP_CANCELLED', '더 최신 HWP 변환 요청이 있어 이전 변환을 취소했습니다.')

  return {
    async convert(bytes) {
      const current = ++generation
      const wasm = await options.loadWasm()
      if (current !== generation) throw cancelled()
      const documentBytes = bytes.slice().buffer as ArrayBuffer
      const wasmBytes = wasm.slice().buffer as ArrayBuffer
      const payload: HwpWorkerConvertPayload = { bytes: documentBytes, wasm: wasmBytes }
      client.start()
      try {
        const result = await client.request<HwpWorkerConvertResult>(
          'convert-hwpx',
          payload,
          timeoutMs,
          [documentBytes, wasmBytes]
        )
        return validateConversionResult(result)
      } finally {
        // 더 최신 변환이 이미 새 Worker를 띄웠으면 그 Worker는 건드리지 않는다.
        if (current === generation) client.stop()
      }
    },
    cancel() {
      generation += 1
      client.stop(cancelled())
    }
  }
}
