import * as CFB from 'cfb'
import {
  HwpFileError,
  MAX_HWP_BYTES,
  validateHwpContainer
} from '../../src/main/hwp_file'

interface FixtureOptions {
  signature?: string
  version?: [number, number, number, number]
  flags?: number
  includeFileHeader?: boolean
}

function hwpFixture({
  signature = 'HWP Document File',
  version = [2, 3, 0, 5],
  flags = 0,
  includeFileHeader = true
}: FixtureOptions = {}): Uint8Array {
  const container = CFB.utils.cfb_new()
  if (includeFileHeader) {
    const header = Buffer.alloc(256)
    header.write(signature, 0, 'ascii')
    header.set(version, 32)
    header.writeUInt32LE(flags, 36)
    CFB.utils.cfb_add(container, 'FileHeader', header)
  }
  CFB.utils.cfb_add(container, 'BodyText/Section0', Buffer.from('public fixture'))
  return CFB.write(container, { type: 'buffer' })
}

function expectCode(bytes: Uint8Array, code: string): void {
  expect(() => validateHwpContainer(bytes)).toThrow(expect.objectContaining({ code }))
}

test('HWP 5.x FileHeader의 version과 안전한 flag를 반환한다', () => {
  const result = validateHwpContainer(hwpFixture({
    flags: (1 << 0) | (1 << 3)
  }))
  expect(result).toEqual({
    version: '5.0.3.2',
    flags: {
      compressed: true,
      encrypted: false,
      distribution: false,
      containsScripts: true,
      drm: false
    }
  })
})

test('CFB가 아니거나 손상된 container를 분류한다', () => {
  expectCode(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]), 'HWP_NOT_CFB')
  expectCode(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'HWP_CORRUPTED')
})

test('FileHeader 누락, signature와 지원 version을 구분한다', () => {
  expectCode(hwpFixture({ includeFileHeader: false }), 'HWP_MISSING_FILE_HEADER')
  expectCode(hwpFixture({ signature: 'Not an HWP document' }), 'HWP_NOT_HWP5')
  expectCode(hwpFixture({ version: [0, 0, 0, 4] }), 'HWP_UNSUPPORTED_VERSION')
})

test.each([
  ['HWP_ENCRYPTED', 1 << 1, '암호로 보호된 HWP 문서는 아직 열 수 없습니다.'],
  ['HWP_DISTRIBUTION', 1 << 2, '배포용 HWP 문서는 아직 열 수 없습니다.'],
  ['HWP_DRM', 1 << 4, 'DRM으로 보호된 HWP 문서는 열 수 없습니다.']
])('%s flag를 WASM 전달 전에 거부한다', (code, flags, message) => {
  expect(() => validateHwpContainer(hwpFixture({ flags })))
    .toThrow(expect.objectContaining<HwpFileError>({ code, message }))
})

test('CFB 머리의 FAT 섹터 수를 필요량보다 크게 선언한 옛 한/글 파일도 연다', () => {
  // 옛 한/글은 FAT 섹터 수(offset 44)를 실제 필요량보다 크게 저장한다(실제 문서 12종 가운데 7종). 상한을 두면 정상 파일이 열리지 않으므로
  // 선언값으로 거부하지 않는다. cfb는 FAT를 파일 안에서만 읽으므로 선언이 파일 섹터 수보다 커도 읽는 양은 파일 크기 안이다.
  const base = Buffer.from(hwpFixture())
  const sectorSize = 1 << base.readUInt16LE(30)
  const fileSectors = Math.floor((base.length - sectorSize) / sectorSize)
  for (const declared of [base.readUInt32LE(44) + 3, fileSectors, fileSectors + 1, 63]) {
    const inflated = Buffer.from(base)
    inflated.writeUInt32LE(declared, 44)
    expect(validateHwpContainer(new Uint8Array(inflated)).version).toBe('5.0.3.2')
  }
})

test('200 MiB를 넘는 입력은 WASM에 전달하기 전에 거부한다', () => {
  expect(() => validateHwpContainer(hwpFixture(), MAX_HWP_BYTES + 1))
    .toThrow(expect.objectContaining({ code: 'HWP_FILE_SIZE' }))
})
