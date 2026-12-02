/**
 * ZIP local·central header의 DOS 수정 시각만 0으로 바꾼다. Save As의 ZIP writer는 쓰는 시각을 기록하므로(2초 단위)
 * 두 저장 사이에 2초 경계를 넘으면 그 필드만 달라진다. 나머지 byte(순서·압축 결과·CRC·내용)는 그대로 비교한다.
 */
export function withoutZipTimestamps(buffer: Buffer): Buffer {
  const bytes = Buffer.from(buffer)
  let eocd = bytes.length - 22
  while (eocd >= 0 && bytes.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1
  if (eocd < 0) throw new Error('ZIP 끝 레코드를 찾지 못했습니다.')
  let offset = bytes.readUInt32LE(eocd + 16)
  for (let index = 0; index < bytes.readUInt16LE(eocd + 10); index += 1) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP central header가 아닙니다.')
    bytes.writeUInt32LE(0, offset + 12)
    const local = bytes.readUInt32LE(offset + 42)
    if (bytes.readUInt32LE(local) !== 0x04034b50) throw new Error('ZIP local header가 아닙니다.')
    bytes.writeUInt32LE(0, local + 10)
    offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
  return bytes
}
