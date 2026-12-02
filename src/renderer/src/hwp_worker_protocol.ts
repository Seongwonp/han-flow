import {
  FixedPageDescriptor,
  FixedPageOpenTimings
} from '../../core/document/fixed_page_document'
import { HwpConversionMeasurement } from '../../core/document/hwp_conversion'

export type HwpWorkerOperation = 'open' | 'render-page' | 'text-layout' | 'convert-hwpx'

export interface HwpWorkerRequest {
  id: number
  operation: HwpWorkerOperation
  payload: unknown
}

export interface HwpWorkerSuccess {
  id: number
  ok: true
  result: unknown
}

export interface HwpWorkerFailure {
  id: number
  ok: false
  error: {
    code: string
    message: string
  }
}

export type HwpWorkerResponse = HwpWorkerSuccess | HwpWorkerFailure

export interface HwpWorkerOpenPayload {
  bytes: ArrayBuffer
  wasm: ArrayBuffer
}

export interface HwpWorkerOpenResult {
  pageCount: number
  sectionCount: number
  pages: FixedPageDescriptor[]
  timings: FixedPageOpenTimings
}

export interface HwpWorkerPagePayload {
  index: number
}

/** `convert-hwpx` 요청. `open`과 같이 원본 `.hwp` bytes와 rhwp WASM bytes를 넘긴다(둘 다 transfer). */
export type HwpWorkerConvertPayload = HwpWorkerOpenPayload

/**
 * Worker가 잰 변환 측정값. Han-Flow로 열어 보는 점검(`hanflow`)은 main이 나중에 채우므로 여기서는 늘 null이다.
 * 글자는 개수만 담고 문서 글자 자체는 Worker 밖으로 내보내지 않는다.
 */
export type HwpWorkerConversionMeasurement = Omit<HwpConversionMeasurement, 'hanflow'> & { hanflow: null }

/**
 * `convert-hwpx` 결과. 원본을 읽지 못하면 실패 응답(`HWP_PARSE_FAILED`)이고, 내보내기·다시 열기 실패는 예외가 아니라
 * 측정값(`exportOk`·`reloadOk` = false, 판정 code `EXPORT_FAILED`·`RELOAD_FAILED`)으로 돌려준다.
 * `hwpx`는 내보내기에 성공했을 때만 있고 transfer로 넘어온다.
 */
export interface HwpWorkerConvertResult {
  hwpx: ArrayBuffer | null
  measurement: HwpWorkerConversionMeasurement
}
