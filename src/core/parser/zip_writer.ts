import * as zlib from 'zlib'

/**
 * HWPX package를 ZIP으로 쓴다(Save As가 쓰는 `HwpxSourcePackage.toBuffer`).
 *
 * entry 순서·경로·압축 방식(0 저장, 8 deflate)은 그대로 쓰고, 날짜는 쓰는 시각이다. 크기 0인 deflate entry도 올바른 빈 deflate
 * stream(2 byte)으로 쓴다. 전에 쓰던 adm-zip 0.6은 크기 0인 entry를 압축 방식과 상관없이 압축 data 0 byte로 써서, 크기 0인
 * deflate entry(rhwp가 HWP를 변환한 HWPX의 빈 `Scripts/sourceScripts` 등)가 든 문서를 저장하면 저장 검증의 streaming 압축 해제가
 * "unexpected end of file"로 실패했다. HWPX 크기 한도(entry 1만 개, 합계 512MB)는 ZIP64가 필요 없는 범위다.
 */
export interface ZipWriterEntry {
  path: string
  type: 'file' | 'directory'
  compressionMethod: 0 | 8
  bytes: Buffer
  crc32: number
}

const LOCAL_FILE_HEADER = 0x04034b50
const CENTRAL_DIRECTORY_HEADER = 0x02014b50
const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const UTF8_NAME_FLAG = 0x0800
const MAX_ZIP32 = 0xffffffff

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  }
}

export function writeZip(entries: readonly ZipWriterEntry[], now = new Date()): Buffer {
  if (entries.length > 0xffff) throw new Error('ZIP entry가 너무 많습니다.')
  const { time, date } = dosDateTime(now)
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const directory = entry.type === 'directory'
    const path = directory && !entry.path.endsWith('/') ? `${entry.path}/` : entry.path
    const name = Buffer.from(path, 'utf8')
    const data = directory ? Buffer.alloc(0) : entry.bytes
    const method = directory ? 0 : entry.compressionMethod
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data
    const crc = directory ? 0 : entry.crc32 >>> 0
    const flags = /[^\x00-\x7f]/u.test(path) ? UTF8_NAME_FLAG : 0
    const versionNeeded = method === 8 ? 20 : 10
    if (compressed.length > MAX_ZIP32 || data.length > MAX_ZIP32 || offset > MAX_ZIP32) {
      throw new Error(`ZIP entry가 너무 큽니다: ${path}`)
    }

    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL_FILE_HEADER, 0)
    local.writeUInt16LE(versionNeeded, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    parts.push(local, name, compressed)

    const header = Buffer.alloc(46)
    header.writeUInt32LE(CENTRAL_DIRECTORY_HEADER, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(versionNeeded, 6)
    header.writeUInt16LE(flags, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt16LE(time, 12)
    header.writeUInt16LE(date, 14)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(compressed.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(name.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE(directory ? 0x10 : 0, 38)
    header.writeUInt32LE(offset, 42)
    central.push(header, name)

    offset += local.length + name.length + compressed.length
  }
  const centralBuffer = Buffer.concat(central)
  if (offset > MAX_ZIP32 || centralBuffer.length > MAX_ZIP32) throw new Error('ZIP이 너무 큽니다.')
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END_OF_CENTRAL_DIRECTORY, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...parts, centralBuffer, end])
}
