import { rhwpSvgPageText } from '../../src/renderer/src/rhwp_svg_text'

test('rhwp 쪽 SVG의 text 요소 글자만 이어 붙이고 XML 문자 참조를 푼다', () => {
  const svg = '<svg><rect/><text x="1">가&amp;나</text><g><text><tspan>A&lt;B</tspan></text></g>'
    + '<text>&quot;&#39;&gt;&#xAC00;&#44032;</text><desc>제외</desc></svg>'
  expect(rhwpSvgPageText(svg)).toBe('가&나A<B"\'>가가')
})
