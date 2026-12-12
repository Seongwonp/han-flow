import type { ReactNode, RefObject, UIEventHandler, WheelEventHandler } from 'react'
import type { RendererEditingSession } from './renderer_state'
import {
  ObjectPlaceholderCounts,
  objectPlaceholderDetailLines,
  objectPlaceholderNotice,
  totalObjectPlaceholders
} from '../../core/document/object_placeholder'
import type { HwpConversionReport } from '../../core/document/hwp_conversion'
import { hwpConversionReportSections } from './hwp_conversion_report'

interface ViewerStageProps {
  stageRef: RefObject<HTMLElement>
  loading: boolean
  error: string | null
  errorCode: string | null
  hasDocument: boolean
  onChooseFile: () => void
  onWheel: WheelEventHandler<HTMLElement>
  onScroll: UIEventHandler<HTMLElement>
  children?: ReactNode
}

export function ViewerStage({
  stageRef,
  loading,
  error,
  errorCode,
  hasDocument,
  onChooseFile,
  onWheel,
  onScroll,
  children
}: ViewerStageProps) {
  return <section ref={stageRef} className="viewer-stage" onWheel={onWheel} onScroll={onScroll}>
    {loading && <div className="viewer-empty">문서를 해석하는 중…</div>}
    {error && <div className="viewer-empty viewer-error" data-error-code={errorCode ?? undefined}>{error}<button onClick={onChooseFile}>다른 파일 열기</button></div>}
    {!loading && !error && !hasDocument && <div className="viewer-empty"><div className="viewer-drop-icon">한</div><h1>HWP 또는 HWPX를 여기에 놓으세요</h1><p>읽기 전용으로 안전하게 엽니다.</p><button onClick={onChooseFile}>파일 선택</button><p className="viewer-notice">본 제품은 한글과컴퓨터의 한/글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.</p></div>}
    {children}
  </section>
}

interface ViewerPageStackProps {
  stackRef?: RefObject<HTMLDivElement>
  kind: 'hwp' | 'hwpx'
  totalPages: number
  documentLoading: boolean
  layoutMeasured: boolean
  zoom: number
  virtualized: boolean
  editing?: boolean
  /** 화면에 반영된 편집 revision(E2E 입력 지연 측정이 DOM 반영 시점을 읽는다). */
  editingRevision?: number
  topSpacer: number
  bottomSpacer: number
  children: ReactNode
}

export function ViewerPageStack({
  stackRef,
  kind,
  totalPages,
  documentLoading,
  layoutMeasured,
  zoom,
  virtualized,
  editing,
  editingRevision,
  topSpacer,
  bottomSpacer,
  children
}: ViewerPageStackProps) {
  const className = [
    'viewer-pages',
    kind === 'hwp' && 'viewer-fixed-pages',
    editing && 'viewer-editing-host',
    virtualized && 'viewer-pages-virtualized'
  ].filter(Boolean).join(' ')

  return <div
    ref={stackRef}
    className={className}
    data-document-format={kind}
    data-total-pages={totalPages}
    data-document-loading={documentLoading}
    data-layout-measured={layoutMeasured}
    data-editing-revision={editingRevision}
    style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
  >
    {virtualized && <div className="viewer-page-spacer" style={{ height: topSpacer }} />}
    {children}
    {virtualized && <div className="viewer-page-spacer" style={{ height: bottomSpacer }} />}
  </div>
}

/** 단 하나의 가로 범위(쪽 본문 왼쪽 기준 CSS px). */
export interface ViewerColumnBox { left: number; width: number }
/** 단 사이 구분선(쪽 본문 왼쪽 기준 CSS px, 선 한가운데). */
export interface ViewerColumnRule { x: number; width: number; style: string; color: string }

interface ViewerColumnFlowProps {
  /** 같은 너비 단 사이 간격(`rects`가 없을 때). */
  gap?: number
  /** 단마다의 내용(흐름 순서, 0번이 첫 단). DOM도 이 순서라 글 읽기·선택·PDF 글 순서가 흐름 순서다. */
  columns: ReactNode[][]
  /** 단마다의 가로 범위(흐름 순서). 있으면 단을 이 자리에 놓는다(서로 다른 너비, 오른쪽부터 놓는 배치). */
  rects?: ViewerColumnBox[]
  /** 단 사이 구분선. */
  rules?: ViewerColumnRule[]
  /** 영역 높이(CSS 길이). 같은 쪽에 뒤 영역이 이어지는 영역, 구분선·각주가 있는 영역에 준다. */
  height?: string
  /** 단마다 아래에 둘 각주 영역. 있으면 단을 영역 높이로 늘려 각주를 단 아래 끝에 붙인다. */
  footers?: ReactNode[]
  /** 각주를 단 아래 끝이 아니라 본문 바로 아래에 둔다(`hp:placement beneathText`). */
  footersBeneathText?: boolean
  /** 쪽 안 다단 영역 순번(위에서부터). */
  regionIndex?: number
}

/** 단 범위를 왼쪽부터 늘어놓은 grid track(단 사이 간격도 track이다)과 단마다 놓을 track 번호(1부터). */
export function columnGridTracks(rects: readonly ViewerColumnBox[]): { template: string; tracks: number[] } {
  const order = rects.map((rect, index) => ({ rect, index })).sort((left, right) => left.rect.left - right.rect.left)
  const sizes: string[] = []
  const tracks: number[] = Array.from({ length: rects.length }, () => 1)
  let cursor = 0
  for (const { rect, index } of order) {
    const gap = rect.left - cursor
    if (gap > 0.01) sizes.push(`${+gap.toFixed(3)}px`)
    sizes.push(`${+Math.max(rect.width, 0).toFixed(3)}px`)
    tracks[index] = sizes.length
    cursor = rect.left + rect.width
  }
  return { template: sizes.join(' '), tracks }
}

export function ViewerColumnFlow({ gap = 0, columns, rects, rules, height, footers, footersBeneathText = false, regionIndex }: ViewerColumnFlowProps) {
  const withFooters = Boolean(footers?.some(Boolean))
  const grid = rects?.length === columns.length ? columnGridTracks(rects) : undefined
  return <div
    className={`viewer-column-flow${withFooters ? ' viewer-column-flow-with-footnotes' : ''}`}
    data-column-count={columns.length}
    data-column-region={regionIndex}
    style={{
      gridTemplateColumns: grid ? grid.template : `repeat(${columns.length}, minmax(0, 1fr))`,
      ...(grid ? {} : { columnGap: gap }),
      ...(height !== undefined ? { height } : {}),
      ...(rules?.length ? { position: 'relative' as const } : {})
    }}
  >
    {columns.map((column, index) => <div
      className="viewer-column"
      data-column-index={index}
      key={index}
      style={grid ? { gridColumn: grid.tracks[index], gridRow: 1 } : undefined}
    >
      {column}
      {footers?.[index] && <div className={`viewer-column-footnotes${footersBeneathText ? '' : ' viewer-column-footnotes-bottom'}`}>{footers[index]}</div>}
    </div>)}
    {rules?.map((rule, index) => <div
      className="viewer-column-rule"
      aria-hidden="true"
      key={`rule${index}`}
      style={{ left: rule.x - rule.width / 2, width: rule.width, borderLeft: `${rule.width}px ${rule.style} ${rule.color}` }}
    />)}
  </div>
}

interface ViewerStatusBarProps {
  hasDocument: boolean
  title: string
  pageCount: number
  formatLabel: string
  editing: RendererEditingSession | null
  editingStatusText: string | null
  editingStatusClass: string
  editingSelectionNotice: string | null
  /** 이 편집 session의 복구 기록이 멈췄다는 안내(main의 `editing:recoveryJournalStopped`). session이 끝날 때까지 계속 보인다. */
  recoveryJournalNotice?: string | null
  progress?: { loaded: number; total: number } | null
  backgroundError: string | null
  hasEffectiveDocument: boolean
  substitutionCount: number
  overflowPages: number[]
  virtualized: boolean
  openTiming?: string
  openTimingSlow?: boolean
  pdfStatus: string | null
  /** 원본처럼 그리지 못해 자리 표시로 보여 주는 개체 수. 0이면 표시하지 않는다. */
  objectPlaceholderCount?: number
  onShowObjectPlaceholders?: () => void
  /** `.hwp` 변환 session이고 변환 보고서가 있으면 true. 상태 막대에 [변환 보고서] 단추를 둔다. */
  conversionReportAvailable?: boolean
  onShowConversionReport?: () => void
  /** 조판 뒤 rhwp 보기와 Han-Flow 편집 쪽 수가 다를 때 한 줄 알림(막지 않는다). */
  conversionPageNotice?: { code: string; text: string } | null
}

export function ViewerStatusBar(props: ViewerStatusBarProps) {
  if (!props.hasDocument) return null
  const {
    title,
    pageCount,
    formatLabel,
    editing,
    editingStatusText,
    editingStatusClass,
    editingSelectionNotice,
    recoveryJournalNotice,
    progress,
    backgroundError,
    hasEffectiveDocument,
    substitutionCount,
    overflowPages,
    virtualized,
    openTiming,
    openTimingSlow,
    pdfStatus,
    objectPlaceholderCount,
    onShowObjectPlaceholders,
    conversionReportAvailable,
    onShowConversionReport,
    conversionPageNotice
  } = props

  return <footer className="viewer-status" title={title}>
    <span>{pageCount}페이지</span>
    <span>{formatLabel}</span>
    {editing && <span title="현재 package mutation revision과 마지막 저장 revision">편집 r{editing.revision} · 저장 r{editing.savedRevision}</span>}
    {editingStatusText && <span className={editingStatusClass}>{editingStatusText}</span>}
    {editingSelectionNotice && <span className="viewer-status-warn">{editingSelectionNotice}</span>}
    {recoveryJournalNotice && <span className="viewer-status-error" role="status" title={recoveryJournalNotice}>복구 기록 중단 · 저장 필요</span>}
    {progress && progress.loaded < progress.total && !backgroundError && <span>불러오는 중 {progress.loaded}/{progress.total}</span>}
    {backgroundError && <span className="viewer-status-error">나머지 페이지 오류</span>}
    {hasEffectiveDocument && <span className={substitutionCount ? 'viewer-status-warn' : ''}>글꼴 대체 {substitutionCount}</span>}
    <span className={overflowPages.length ? 'viewer-status-error' : ''}>{virtualized ? '보이는 페이지 넘침' : '페이지 넘침'} {overflowPages.length}{overflowPages.length ? ` (${overflowPages.join(', ')})` : ''}</span>
    {openTiming && <span className={openTimingSlow ? 'viewer-status-error' : ''}>열기 {openTiming}</span>}
    {pdfStatus && <span className={pdfStatus.startsWith('PDF 오류') ? 'viewer-status-error' : ''}>{pdfStatus}</span>}
    {Boolean(objectPlaceholderCount) && <button
      type="button"
      className="viewer-status-link viewer-status-warn"
      title="화면에 완전히 표시되지 않는 개체 자세히 보기"
      onClick={onShowObjectPlaceholders}
    >표시 못 한 개체 {objectPlaceholderCount}</button>}
    {conversionPageNotice && <span
      className="viewer-status-warn"
      data-note={conversionPageNotice.code}
      title="보기 화면(rhwp)과 편집 화면(Han-Flow)의 쪽 나눔이 다릅니다. 편집은 그대로 할 수 있습니다."
    >{conversionPageNotice.text}</span>}
    {conversionReportAvailable && <button
      type="button"
      className="viewer-status-link"
      title="HWPX 변환 점검 결과 보기"
      onClick={onShowConversionReport}
    >변환 보고서</button>}
  </footer>
}

interface ObjectPlaceholderBannerProps {
  counts: ObjectPlaceholderCounts
  expanded: boolean
  onToggleDetails: () => void
  onDismiss: () => void
}

/** 문서에 자리 표시 개체가 있을 때 본문 위에 띄우는 닫을 수 있는 안내. 인쇄·PDF에는 나오지 않는다. */
export function ObjectPlaceholderBanner({ counts, expanded, onToggleDetails, onDismiss }: ObjectPlaceholderBannerProps) {
  const notice = objectPlaceholderNotice(counts)
  if (!notice || !totalObjectPlaceholders(counts)) return null
  return <>
    <div className="viewer-object-banner" role="status" data-object-placeholder-total={totalObjectPlaceholders(counts)}>
      <span className="viewer-object-banner-text" title={notice}>{notice}</span>
      <button type="button" aria-expanded={expanded} onClick={onToggleDetails}>{expanded ? '접기' : '자세히'}</button>
      <button type="button" aria-label="안내 닫기" title="안내 닫기" onClick={onDismiss}>닫기</button>
    </div>
    {expanded && <ul className="viewer-object-banner-details">
      {objectPlaceholderDetailLines(counts).map((line) => <li key={line}>{line}</li>)}
      <li>원본 개체는 HWPX로 저장할 때 그대로 보존합니다. PDF에는 화면과 같은 자리 표시로 나옵니다.</li>
    </ul>}
  </>
}

interface HwpConversionReportPanelProps {
  report: HwpConversionReport
  /** 조판을 잰 뒤 Han-Flow 편집 쪽 수. 조판 전이면 없다. */
  layoutPages?: number
  onClose: () => void
}

/** 변환 보고서. 우리 점검 → 알림 → rhwp 자체 보고 순서이고 수치만 보인다. 인쇄·PDF에는 나오지 않는다. */
export function HwpConversionReportPanel({ report, layoutPages, onClose }: HwpConversionReportPanelProps) {
  return <section className="viewer-conversion-report" role="region" aria-label="변환 보고서">
    <div className="viewer-conversion-report-header">
      <strong>변환 보고서</strong>
      <button type="button" aria-label="변환 보고서 닫기" title="변환 보고서 닫기" onClick={onClose}>닫기</button>
    </div>
    {hwpConversionReportSections(report, layoutPages).map((section) => <div key={section.heading}>
      <div className="viewer-conversion-report-heading">{section.heading}</div>
      <ul>{section.lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>)}
  </section>
}
