import { HwpWorkerError } from '../../src/renderer/src/hwp_worker_client'
import {
  HwpWorkerConversionMeasurement,
  HwpWorkerConvertPayload,
  HwpWorkerRequest,
  HwpWorkerResponse
} from '../../src/renderer/src/hwp_worker_protocol'
import {
  HWP_CONVERSION_TIMEOUT_MS,
  createRhwpConversionAdapter
} from '../../src/renderer/src/rhwp_conversion_adapter'

class FakeWorker {
  onmessage: ((event: MessageEvent<HwpWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  sent: HwpWorkerRequest[] = []
  transfers: Transferable[][] = []
  terminated = false

  postMessage(message: HwpWorkerRequest, transfer: Transferable[] = []): void {
    this.sent.push(message)
    this.transfers.push(transfer)
  }

  terminate(): void {
    this.terminated = true
  }

  respond(response: HwpWorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<HwpWorkerResponse>)
  }
}

function measurement(overrides: Partial<HwpWorkerConversionMeasurement> = {}): HwpWorkerConversionMeasurement {
  return {
    rhwpVersion: '0.9.1',
    sourceBytes: 3,
    outputBytes: 2,
    exportMs: 5,
    exportOk: true,
    reloadOk: true,
    pagesBefore: 1,
    pagesAfter: 1,
    characters: { before: 2, after: 2, missing: 0, extra: 0, pages: [{ before: 2, after: 2, missing: 0, extra: 0 }] },
    contentLoss: {
      readable: true,
      schemaVersion: 1,
      count: 0,
      byCode: { binaryContentEmptied: 0, controlOmitted: 0, metadataReduced: 0 },
      unknownEntries: 0
    },
    hanflow: null,
    ...overrides
  }
}

function setup() {
  const workers: FakeWorker[] = []
  const adapter = createRhwpConversionAdapter({
    createWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
    loadWasm: async () => new Uint8Array([9, 9])
  })
  return { adapter, workers }
}

async function sentRequest(workers: FakeWorker[]): Promise<{ worker: FakeWorker, request: HwpWorkerRequest }> {
  for (let attempt = 0; attempt < 10 && !workers[0]?.sent.length; attempt += 1) await Promise.resolve()
  const worker = workers[0]
  return { worker, request: worker.sent[0] }
}

test('변환 Worker에 원본 사본과 WASM을 transfer로 넘기고 변환본·측정값을 돌려준 뒤 Worker를 끝낸다', async () => {
  const { adapter, workers } = setup()
  const source = new Uint8Array([1, 2, 3])
  const pending = adapter.convert(source)
  const { worker, request } = await sentRequest(workers)
  expect(request.operation).toBe('convert-hwpx')
  const payload = request.payload as HwpWorkerConvertPayload
  expect(new Uint8Array(payload.bytes)).toEqual(source)
  expect(new Uint8Array(payload.wasm)).toEqual(new Uint8Array([9, 9]))
  expect(worker.transfers[0]).toEqual([payload.bytes, payload.wasm])
  expect(payload.bytes).not.toBe(source.buffer)
  worker.respond({ id: request.id, ok: true, result: { hwpx: new Uint8Array([7, 8]).buffer, measurement: measurement() } })
  const result = await pending
  expect(result.hwpx).toEqual(new Uint8Array([7, 8]))
  expect(result.measurement).toEqual(measurement())
  expect(worker.terminated).toBe(true)
})

test('내보내기 실패는 예외가 아니라 측정값으로 받는다', async () => {
  const { adapter, workers } = setup()
  const pending = adapter.convert(new Uint8Array([1]))
  const { worker, request } = await sentRequest(workers)
  const failed = measurement({ exportOk: false, reloadOk: false, outputBytes: null, exportMs: null, pagesAfter: null, characters: null, contentLoss: null })
  worker.respond({ id: request.id, ok: true, result: { hwpx: null, measurement: failed } })
  await expect(pending).resolves.toEqual({ hwpx: null, measurement: failed })
})

test('Worker가 Han-Flow 점검 값을 보내도 hanflow는 비워 둔다', async () => {
  const { adapter, workers } = setup()
  const pending = adapter.convert(new Uint8Array([1]))
  const { worker, request } = await sentRequest(workers)
  const sent = { ...measurement(), hanflow: { ok: true, diagnostics: 0, characters: 2 } }
  worker.respond({ id: request.id, ok: true, result: { hwpx: new ArrayBuffer(2), measurement: sent } })
  expect((await pending).measurement.hanflow).toBeNull()
})

test('모양이 틀린 변환 결과는 HWP_CONVERSION_INVALID_RESULT로 거절한다', async () => {
  const { adapter, workers } = setup()
  const pending = adapter.convert(new Uint8Array([1]))
  const { worker, request } = await sentRequest(workers)
  // 내보내기 성공이라면서 변환본 bytes가 없다
  worker.respond({ id: request.id, ok: true, result: { hwpx: null, measurement: measurement() } })
  await expect(pending).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_CONVERSION_INVALID_RESULT' })
  expect(worker.terminated).toBe(true)
})

test('원본을 읽지 못한 Worker 오류 code를 그대로 보존한다', async () => {
  const { adapter, workers } = setup()
  const pending = adapter.convert(new Uint8Array([1]))
  const { worker, request } = await sentRequest(workers)
  worker.respond({ id: request.id, ok: false, error: { code: 'HWP_PARSE_FAILED', message: '손상된 HWP 문서입니다.' } })
  await expect(pending).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_PARSE_FAILED' })
  expect(worker.terminated).toBe(true)
})

test('변환이 제한 시간을 넘으면 HWP_TIMEOUT으로 끝내고 변환 Worker만 종료한다', async () => {
  jest.useFakeTimers()
  try {
    const { adapter, workers } = setup()
    const pending = adapter.convert(new Uint8Array([1]))
    const { worker } = await sentRequest(workers)
    jest.advanceTimersByTime(HWP_CONVERSION_TIMEOUT_MS)
    await expect(pending).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_TIMEOUT' })
    expect(worker.terminated).toBe(true)
    expect(HWP_CONVERSION_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000)
  } finally {
    jest.useRealTimers()
  }
})

test('변환 Worker가 죽으면 HWP_WORKER_CRASHED로 알리고 다음 변환은 새 Worker로 한다', async () => {
  const { adapter, workers } = setup()
  const pending = adapter.convert(new Uint8Array([1]))
  const { worker } = await sentRequest(workers)
  worker.onerror?.({ message: 'wasm trap' } as ErrorEvent)
  await expect(pending).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_WORKER_CRASHED' })
  const next = adapter.convert(new Uint8Array([1]))
  for (let attempt = 0; attempt < 10 && !workers[1]?.sent.length; attempt += 1) await Promise.resolve()
  expect(workers).toHaveLength(2)
  const [request] = workers[1].sent
  workers[1].respond({ id: request.id, ok: true, result: { hwpx: new ArrayBuffer(2), measurement: measurement() } })
  await expect(next).resolves.toMatchObject({ measurement: { exportOk: true } })
})

test('새 변환을 시작하면 진행 중인 변환을 HWP_CANCELLED로 취소한다', async () => {
  const { adapter, workers } = setup()
  const first = adapter.convert(new Uint8Array([1]))
  await sentRequest(workers)
  const second = adapter.convert(new Uint8Array([2]))
  await expect(first).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_CANCELLED' })
  adapter.cancel()
  await expect(second).rejects.toMatchObject<HwpWorkerError>({ code: 'HWP_CANCELLED' })
})
