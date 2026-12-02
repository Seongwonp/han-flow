import { createHash, randomUUID } from 'crypto'
import { mkdir, rm, stat } from 'fs/promises'
import { extname, resolve } from 'path'
import {
  createHwpConversionReport,
  type HanflowOpenResult,
  type HwpCharacterCensusDiff,
  type HwpCharacterCountDiff,
  type HwpContentLossSummary,
  type HwpConversionMeasurement,
  type HwpConversionOptions
} from '../core/document/hwp_conversion'
import type { ViewerDocument, ViewerParagraph } from '../core/document/viewer_document'
import type {
  EditingPrepareHwpConversionResult,
  EditingStartConvertedResult,
  EditingStartResult
} from '../core/editing/editing_contract'
import { EditingOperationError } from '../core/editing/editing_error'
import { writeFileAtomically } from '../core/editing/save_as'
import { readHwpContainer } from './hwp_file'
import {
  fingerprintFile,
  RECOVERY_CONVERTED_FILE,
  recoveryConvertedPath,
  recoveryJournalDirectory,
  type RecoveryConversionOrigin
} from './recovery_journal'

/*
 * 보기 중인 `.hwp`를 HWPX로 변환해 편집하기(장기 계획 6.1~6.3, stage 1 W3). 변환은 renderer의 rhwp worker가 하고, main은
 *   1. `prepare`: 창이 지금 보고 있는 `.hwp`를 다시 읽어 크기·수정 시각·SHA-256을 한 번만 쓰는 token에 묶고 bytes를 준다.
 *   2. `startConverted`: renderer가 보낸 HWPX bytes를 믿지 않는 입력으로 다룬다. 크기 한도를 보고 복구 폴더
 *      `<userData>/recovery/<sessionId>/converted.hwpx`에 원자적으로 쓴 뒤 Han-Flow preflight·decoder(한도를 건 worker)로 열어
 *      진단·글자 수를 재고, 변환 판정이 `ok`일 때만 그 파일로 보통 편집 session을 연다. `blocked`면 변환본을 지운다.
 * 원본 `.hwp`에는 쓰지 않는다(편집 session의 보호 경로에도 넣는다). 보고서·기록에는 개수와 code만 담고 문서 글자는 담지 않는다.
 */

/** 변환본 HWPX 크기 한도. 원본 `.hwp` 한도(200 MiB)보다 조금 넉넉하게 둔다. */
export const MAX_CONVERTED_HWPX_BYTES = 256 * 1024 * 1024
/** prepare token 유효 시간. 변환 timeout(120초)과 Han-Flow 열기 시간을 넉넉히 덮는다. */
export const HWP_CONVERSION_TOKEN_TTL_MS = 10 * 60 * 1000
/** 복구 폴더 안 변환본 이름 */
export const CONVERTED_HWPX_FILE = RECOVERY_CONVERTED_FILE

const PLACEHOLDER_DIAGNOSTIC_PREFIX = 'HWPX_OBJECT_PLACEHOLDER_'

export interface HwpConversionSessionsOptions {
  /** 변환본을 둘 복구 폴더(`<userData>/recovery`) */
  directory: string
  /** 판정 `ok` 뒤 편집 session을 시작한다(`EditingSessionManager.startConverted`). */
  startConverted: (
    senderId: number,
    convertedPath: string,
    sessionId: string,
    origin: RecoveryConversionOrigin
  ) => Promise<EditingStartResult>
  /** 창이 이 경로를 읽어도 되는지 확인한다. 안 되면 예외. */
  authorize: (senderId: number, filePath: string) => Promise<void>
  /** 창이 지금 보고 있는 문서 경로 */
  currentDocumentPath: (senderId: number) => string | undefined
  /** Han-Flow preflight + decoder로 연다(main thread가 아니라 한도를 건 decoder worker에서). */
  openWithHanflow: (senderId: number, filePath: string) => Promise<ViewerDocument>
  conversionOptions?: HwpConversionOptions
  /** 변환본 크기 한도(기본 `MAX_CONVERTED_HWPX_BYTES`) */
  maxHwpxBytes?: number
  now?: () => number
  createId?: () => string
  samePath?: (left: string, right: string) => boolean
}

interface PreparedConversion {
  senderId: number
  originalPath: string
  size: number
  mtimeMs: number
  sha256: string
  preparedAt: number
}

function invalidRequest(message: string): EditingOperationError {
  return new EditingOperationError('EDITING_INVALID_REQUEST', message)
}

function defaultSamePath(left: string, right: string): boolean {
  const a = resolve(left)
  const b = resolve(right)
  return process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isMs = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

function parseCountDiff(value: unknown): HwpCharacterCountDiff | undefined {
  if (!isRecord(value)) return undefined
  const { before, after, missing, extra } = value
  if (!isCount(before) || !isCount(after) || !isCount(missing) || !isCount(extra)) return undefined
  return { before, after, missing, extra }
}

function parseCensus(value: unknown): HwpCharacterCensusDiff | null | undefined {
  if (value === null) return null
  const total = parseCountDiff(value)
  if (!total || !isRecord(value) || !Array.isArray(value.pages) || value.pages.length > 100_000) return undefined
  const pages = value.pages.map(parseCountDiff)
  if (pages.some((page) => page === undefined)) return undefined
  return { ...total, pages: pages as HwpCharacterCountDiff[] }
}

function parseContentLoss(value: unknown): HwpContentLossSummary | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || typeof value.readable !== 'boolean' || !isRecord(value.byCode)) return undefined
  const { binaryContentEmptied, controlOmitted, metadataReduced } = value.byCode
  if (
    !(value.schemaVersion === null || isCount(value.schemaVersion)) ||
    !isCount(value.count) ||
    !isCount(value.unknownEntries) ||
    !isCount(binaryContentEmptied) ||
    !isCount(controlOmitted) ||
    !isCount(metadataReduced)
  ) {
    return undefined
  }
  return {
    readable: value.readable,
    schemaVersion: value.schemaVersion as number | null,
    count: value.count,
    byCode: { binaryContentEmptied, controlOmitted, metadataReduced },
    unknownEntries: value.unknownEntries
  }
}

/**
 * renderer가 보낸 측정값을 형식대로 다시 만든다. 모르는 field는 버리고, `sourceBytes`·`outputBytes`는 main이 아는 값으로,
 * `hanflow`는 null로 둔다(main이 직접 잰다). 형식이 틀리면 undefined.
 */
export function parseRendererMeasurement(
  value: unknown,
  sourceBytes: number,
  outputBytes: number
): HwpConversionMeasurement | undefined {
  if (!isRecord(value)) return undefined
  const characters = parseCensus(value.characters)
  const contentLoss = parseContentLoss(value.contentLoss)
  if (
    typeof value.rhwpVersion !== 'string' ||
    !/^[\x20-\x7e]{1,64}$/.test(value.rhwpVersion) ||
    !(value.exportMs === null || isMs(value.exportMs)) ||
    typeof value.exportOk !== 'boolean' ||
    typeof value.reloadOk !== 'boolean' ||
    !isCount(value.pagesBefore) ||
    !(value.pagesAfter === null || isCount(value.pagesAfter)) ||
    characters === undefined ||
    contentLoss === undefined
  ) {
    return undefined
  }
  return {
    rhwpVersion: value.rhwpVersion,
    sourceBytes,
    outputBytes,
    exportMs: value.exportMs as number | null,
    exportOk: value.exportOk,
    reloadOk: value.reloadOk,
    pagesBefore: value.pagesBefore,
    pagesAfter: value.pagesAfter as number | null,
    characters,
    contentLoss,
    hanflow: null
  }
}

/**
 * Han-Flow가 연 문서의 진단 수와 공백 아닌 글자 수. 글자는 본문·표 셀·머리말·꼬리말 문단만 센다(글상자·각주 본문 제외,
 * `scripts/corpus/public_corpus.mjs` `summarizeViewerDocument`와 같은 범위). 글자 자체는 남기지 않는다.
 */
export function hanflowOpenResult(document: ViewerDocument): HanflowOpenResult {
  let characters = 0
  const visit = (paragraphs: readonly ViewerParagraph[]): void => {
    for (const paragraph of paragraphs) {
      for (const item of paragraph.content) {
        if (item.type === 'text') characters += (item.text.match(/\S/gu) ?? []).length
        else if (item.type === 'table') {
          for (const row of item.rows) for (const cell of row.cells) visit(cell.paragraphs)
        }
      }
    }
  }
  for (const section of document.sections) {
    visit(section.blocks)
    for (const header of section.headers) visit(header.paragraphs)
    for (const footer of section.footers) visit(footer.paragraphs)
  }
  return {
    ok: true,
    diagnostics: document.diagnostics.length,
    placeholderDiagnostics: document.diagnostics.filter((diagnostic) =>
      diagnostic.code?.startsWith(PLACEHOLDER_DIAGNOSTIC_PREFIX)
    ).length,
    characters
  }
}

/** 변환본이 쓰일 경로. 폴더 이름은 편집 session id(=복구 기록 id)다. */
export function convertedHwpxPath(directory: string, sessionId: string): string {
  return recoveryConvertedPath(directory, sessionId)
}

export class HwpConversionSessions {
  private readonly prepared = new Map<string, PreparedConversion>()
  /** 변환본을 쓰고 점검하는 중인(아직 편집 session이 아닌) 복구 폴더. 남은 기록을 찾을 때 건너뛴다. */
  private readonly starting = new Set<string>()
  private readonly now: () => number
  private readonly createId: () => string
  private readonly samePath: (left: string, right: string) => boolean

  constructor(private readonly options: HwpConversionSessionsOptions) {
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? randomUUID
    this.samePath = options.samePath ?? defaultSamePath
  }

  /** 창이 지금 보고 있는 `.hwp`를 다시 읽어 한 번만 쓰는 token에 묶는다. 같은 창의 앞 token은 버린다. */
  async prepare(senderId: number, filePath: unknown): Promise<EditingPrepareHwpConversionResult> {
    if (typeof filePath !== 'string' || extname(filePath).toLowerCase() !== '.hwp') {
      throw invalidRequest('.hwp 변환 요청 형식이 올바르지 않습니다.')
    }
    await this.options.authorize(senderId, filePath)
    this.assertCurrentDocument(senderId, filePath)
    const before = await stat(filePath)
    const { bytes } = await readHwpContainer(filePath)
    const after = await stat(filePath)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || after.size !== bytes.byteLength) {
      throw new EditingOperationError('EDITING_UNSUPPORTED', '원본 문서를 읽는 동안 파일이 바뀌었습니다. 다시 시도해 주세요.')
    }
    this.forget(senderId)
    const token = this.createId()
    this.prepared.set(token, {
      senderId,
      originalPath: resolve(filePath),
      size: after.size,
      mtimeMs: after.mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      preparedAt: this.now()
    })
    return { token, bytes }
  }

  /**
   * 변환본을 쓰고 점검하는 중인 복구 폴더 id. 아직 편집 session도 기록도 없어 기록 검색이 "변환본만 남은 폴더"로 보고 지우지
   * 않도록 사용 중 목록에 넣는다(`journalsInUse`).
   */
  inFlightSessionIds(): string[] {
    return [...this.starting]
  }

  /** 창이 닫히거나 다른 문서를 열면 그 창의 token을 버린다. */
  forget(senderId: number): void {
    for (const [token, prepared] of this.prepared) {
      if (prepared.senderId === senderId) this.prepared.delete(token)
    }
  }

  /** 받은 HWPX를 변환본으로 쓰고 Han-Flow로 열어 판정한다. `ok`일 때만 편집 session을 시작한다. */
  async startConverted(senderId: number, request: unknown): Promise<EditingStartConvertedResult> {
    if (!isRecord(request) || typeof request.token !== 'string' || !(request.hwpx instanceof Uint8Array)) {
      throw invalidRequest('변환본 편집 시작 요청 형식이 올바르지 않습니다.')
    }
    const prepared = this.takeToken(senderId, request.token)
    this.assertCurrentDocument(senderId, prepared.originalPath)
    const hwpx = request.hwpx
    const maxBytes = this.options.maxHwpxBytes ?? MAX_CONVERTED_HWPX_BYTES
    if (hwpx.byteLength === 0 || hwpx.byteLength > maxBytes) {
      throw new EditingOperationError(
        'EDITING_UNSUPPORTED',
        `변환한 HWPX 크기는 1 byte 이상 ${Math.floor(maxBytes / 1024 / 1024)} MiB 이하여야 합니다.`
      )
    }
    const measurement = parseRendererMeasurement(request.measurement, prepared.size, hwpx.byteLength)
    if (!measurement) throw invalidRequest('변환 측정값 형식이 올바르지 않습니다.')
    // 변환하는 동안 원본이 바뀌었으면 이 변환본은 지금 원본의 변환이 아니다.
    const current = await fingerprintFile(prepared.originalPath).catch(() => undefined)
    if (
      !current ||
      current.size !== prepared.size ||
      current.mtimeMs !== prepared.mtimeMs ||
      current.sha256 !== prepared.sha256
    ) {
      throw new EditingOperationError(
        'EDITING_UNSUPPORTED',
        '변환하는 동안 원본 문서가 바뀌었습니다. 문서를 다시 열어 주세요.'
      )
    }

    const sessionId = this.createId()
    const convertedPath = convertedHwpxPath(this.options.directory, sessionId)
    const sessionDirectory = recoveryJournalDirectory(this.options.directory, sessionId)
    const removeConverted = () => rm(sessionDirectory, { recursive: true, force: true })
    this.starting.add(sessionId)
    try {
      return await this.checkAndStart(senderId, prepared, measurement, hwpx, sessionId, convertedPath, removeConverted)
    } finally {
      this.starting.delete(sessionId)
    }
  }

  private async checkAndStart(
    senderId: number,
    prepared: PreparedConversion,
    measurement: HwpConversionMeasurement,
    hwpx: Uint8Array,
    sessionId: string,
    convertedPath: string,
    removeConverted: () => Promise<void>
  ): Promise<EditingStartConvertedResult> {
    const sessionDirectory = recoveryJournalDirectory(this.options.directory, sessionId)
    try {
      await mkdir(sessionDirectory, { recursive: true, mode: 0o700 })
      await writeFileAtomically(convertedPath, hwpx)
    } catch (reason) {
      await removeConverted().catch(() => undefined)
      throw reason
    }

    let report: ReturnType<typeof createHwpConversionReport>
    try {
      let hanflow: HanflowOpenResult
      try {
        hanflow = hanflowOpenResult(await this.options.openWithHanflow(senderId, convertedPath))
      } catch {
        // 오류 문구는 문서에서 온 값을 담을 수 있어 보고서에 넣지 않는다.
        hanflow = { ok: false, diagnostics: 0, placeholderDiagnostics: 0, characters: 0 }
      }
      report = createHwpConversionReport({ ...measurement, hanflow }, this.options.conversionOptions)
      if (report.verdict !== 'ok') {
        await removeConverted()
        return { outcome: 'blocked', report }
      }
      const origin: RecoveryConversionOrigin = {
        originalPath: prepared.originalPath,
        originalSize: prepared.size,
        originalMtimeMs: prepared.mtimeMs,
        originalSha256: prepared.sha256,
        converter: '@rhwp/core',
        converterVersion: measurement.rhwpVersion,
        convertedAt: this.now()
      }
      const started = await this.options.startConverted(senderId, convertedPath, sessionId, origin)
      return { outcome: 'started', report, ...started }
    } catch (reason) {
      await removeConverted().catch(() => undefined)
      throw reason
    }
  }

  private takeToken(senderId: number, token: string): PreparedConversion {
    const prepared = this.prepared.get(token)
    if (!prepared || prepared.senderId !== senderId) {
      throw invalidRequest('변환을 준비하지 않았거나 이미 쓴 요청입니다.')
    }
    // 한 번만 쓴다. 이후 검사가 실패해도 다시 쓰지 못한다.
    this.prepared.delete(token)
    if (this.now() - prepared.preparedAt > HWP_CONVERSION_TOKEN_TTL_MS) {
      throw invalidRequest('변환 준비가 만료되었습니다. 다시 시도해 주세요.')
    }
    return prepared
  }

  private assertCurrentDocument(senderId: number, filePath: string): void {
    const current = this.options.currentDocumentPath(senderId)
    if (!current || !this.samePath(current, filePath)) {
      throw invalidRequest('이 창에서 보고 있는 .hwp 문서만 변환해 편집할 수 있습니다.')
    }
  }
}
