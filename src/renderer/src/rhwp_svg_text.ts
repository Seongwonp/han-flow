/**
 * rhwp가 그린 쪽 SVG에서 `<text>` 요소의 글자만 꺼낸다. 변환 점검의 글자 census용이며
 * (`scripts/corpus/hwp_to_hwpx_spike.mjs`의 `pageCensus`와 같은 방식) 꺼낸 글자는 worker 메모리에서 세기만 하고 남기지 않는다.
 */

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (entity, name: string) => {
    if (name.startsWith('#')) {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
    }
    return NAMED_ENTITIES[name] ?? entity
  })
}

/** 쪽 SVG의 모든 `<text>` 내용(안쪽 tag 제거, 문자 참조 해제)을 문서 순서대로 이어 붙인다. */
export function rhwpSvgPageText(svg: string): string {
  let text = ''
  for (const match of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
    text += decodeXmlEntities(match[1].replace(/<[^>]+>/g, ''))
  }
  return text
}
