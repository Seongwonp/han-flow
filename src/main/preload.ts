import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  EditingCharacterStyleRequest,
  EditingCellStyleRequest,
  EditingCommitRequest,
  EditingDeleteFootnoteRequest,
  EditingFindRequest,
  EditingReplaceRequest,
  EditingDeleteTableRowRequest,
  EditingDeleteTableColumnRequest,
  EditingInsertFootnoteRequest,
  EditingInsertTableColumnRequest,
  EditingMergeTableCellRightRequest,
  EditingMergeParagraphRequest,
  EditingInsertTableRowRequest,
  EditingParagraphStyleRequest,
  EditingRangeCommitRequest,
  EditingSplitParagraphRequest,
  EditingSplitTableCellRequest,
  EditingPrepareHwpConversionRequest,
  EditingPrepareHwpConversionResult,
  EditingStartConvertedRequest,
  EditingStartConvertedResult,
  EditingStartRequest
} from '../core/editing/editing_contract'
import { EditingIpcResult, unwrapEditingIpcResult } from '../core/editing/editing_error'
import { EDITING_FLUSH_INPUT_CHANNEL, EDITING_INPUT_FLUSHED_CHANNEL } from './window_close'

const invokeEditing = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args).then((result: EditingIpcResult<T>) =>
    unwrapEditingIpcResult(result)
  )

// Custom APIs for renderer
const api = {
  platform: process.platform,
  getFonts: () => ipcRenderer.invoke('system:getFonts'),
  openFile: () => ipcRenderer.invoke('dialog:openFile'),
  openNewWindow: () => ipcRenderer.invoke('window:openNew'),
  // Electron 32부터 File.path가 제거되어 drag-and-drop 경로는 webUtils로만 얻을 수 있다.
  // main은 renderer가 임의로 지정한 경로를 읽지 않으므로, 끌어 놓은 파일 경로를 main 허용목록에 등록한다.
  // IPC는 보낸 순서대로 처리되므로 이어지는 document:import는 이 등록이 끝난 뒤 확인된다.
  getPathForFile: (file: File): string => {
    const filePath = webUtils.getPathForFile(file)
    if (filePath) {
      void ipcRenderer.invoke('document:registerDroppedPath', filePath).catch(() => undefined)
    }
    return filePath
  },
  onOpenFile: (listener: (payload: { filePath: string; receivedAt: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { filePath: string; receivedAt: number }) => listener(payload)
    ipcRenderer.on('file:open', handler)
    return () => ipcRenderer.removeListener('file:open', handler)
  },
  onDocumentComplete: (listener: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on('document:complete', handler)
    return () => ipcRenderer.removeListener('document:complete', handler)
  },
  onDocumentError: (listener: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on('document:error', handler)
    return () => ipcRenderer.removeListener('document:error', handler)
  },
  onPreparePdf: (listener: (requestId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string) => listener(requestId)
    ipcRenderer.on('pdf:prepare', handler)
    return () => ipcRenderer.removeListener('pdf:prepare', handler)
  },
  onFinishPdf: (listener: (requestId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string) => listener(requestId)
    ipcRenderer.on('pdf:finish', handler)
    return () => ipcRenderer.removeListener('pdf:finish', handler)
  },
  pdfReady: (requestId: string) => ipcRenderer.send('pdf:ready', requestId),
  exportPdf: (options: { width: number; height: number; preferCssPageSize?: boolean; objectPlaceholders?: Record<string, number> }) => ipcRenderer.invoke('pdf:export', options),
  reportBenchmark: (timing: unknown) => ipcRenderer.invoke('benchmark:complete', timing),
  importDocument: (request: { filePath: string; loadId: string }) => ipcRenderer.invoke('document:import', request),
  startEditing: (request: EditingStartRequest) => invokeEditing('editing:start', request),
  // 보기 중인 .hwp를 변환해 편집: main이 원본 bytes와 한 번만 쓰는 token을 주고, 변환본을 받아 점검한 뒤 session을 연다.
  prepareHwpConversion: (request: EditingPrepareHwpConversionRequest) =>
    invokeEditing<EditingPrepareHwpConversionResult>('editing:prepareHwpConversion', request),
  startConvertedEditing: (request: EditingStartConvertedRequest) =>
    invokeEditing<EditingStartConvertedResult>('editing:startConverted', request),
  // 변환 전에 한 번 보여 주는 안내(main 대화상자). [변환해 편집]이면 confirmed: true.
  confirmHwpConversion: () => invokeEditing<{ confirmed: boolean }>('editing:confirmHwpConversion'),
  // main이 [복구]를 고른 기록을 알려 준다. renderer는 원본을 연 뒤 recoverEditing으로 기록을 replay한다.
  // .hwp 변환 session이면 filePath는 복구 폴더의 변환본(HWPX)이고 originalPath가 원본 .hwp다(제목용).
  onRecoveryStart: (listener: (payload: { filePath: string; journalId: string; originalPath?: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { filePath: string; journalId: string; originalPath?: string }) => listener(payload)
    ipcRenderer.on('recovery:start', handler)
    return () => ipcRenderer.removeListener('recovery:start', handler)
  },
  recoverEditing: (request: { journalId: string }) => invokeEditing('editing:recover', request),
  // 편집 session의 복구 기록이 한도 초과·쓰기 실패로 멈췄다. renderer는 그 session 동안 상태 막대에 계속 알린다.
  onRecoveryJournalStopped: (listener: (payload: { sessionId: string; message: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { sessionId: string; message: string }) => listener(payload)
    ipcRenderer.on('editing:recoveryJournalStopped', handler)
    return () => ipcRenderer.removeListener('editing:recoveryJournalStopped', handler)
  },
  // 창 닫기·앱 종료 전에 main이 입력 칸에 남은 글자를 commit하라고 묻는다. 반영이 끝나면 같은 요청 id로 답한다.
  onFlushEditingInput: (listener: (requestId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string) => listener(requestId)
    ipcRenderer.on(EDITING_FLUSH_INPUT_CHANNEL, handler)
    return () => ipcRenderer.removeListener(EDITING_FLUSH_INPUT_CHANNEL, handler)
  },
  editingInputFlushed: (requestId: string) => ipcRenderer.send(EDITING_INPUT_FLUSHED_CHANNEL, requestId),
  commitEditing: (request: EditingCommitRequest) => invokeEditing('editing:commit', request),
  commitRangeEditing: (request: EditingRangeCommitRequest) =>
    invokeEditing('editing:commitRange', request),
  splitParagraphEditing: (request: EditingSplitParagraphRequest) =>
    invokeEditing('editing:splitParagraph', request),
  mergeParagraphEditing: (request: EditingMergeParagraphRequest) =>
    invokeEditing('editing:mergeParagraph', request),
  applyCharacterStyle: (request: EditingCharacterStyleRequest) =>
    invokeEditing('editing:applyCharacterStyle', request),
  applyParagraphStyle: (request: EditingParagraphStyleRequest) =>
    invokeEditing('editing:applyParagraphStyle', request),
  applyCellStyle: (request: EditingCellStyleRequest) =>
    invokeEditing('editing:applyCellStyle', request),
  insertTableRowAfter: (request: EditingInsertTableRowRequest) =>
    invokeEditing('editing:insertTableRowAfter', request),
  deleteTableRow: (request: EditingDeleteTableRowRequest) =>
    invokeEditing('editing:deleteTableRow', request),
  insertTableColumnAfter: (request: EditingInsertTableColumnRequest) =>
    invokeEditing('editing:insertTableColumnAfter', request),
  deleteTableColumn: (request: EditingDeleteTableColumnRequest) =>
    invokeEditing('editing:deleteTableColumn', request),
  mergeTableCellRight: (request: EditingMergeTableCellRightRequest) =>
    invokeEditing('editing:mergeTableCellRight', request),
  splitTableCell: (request: EditingSplitTableCellRequest) =>
    invokeEditing('editing:splitTableCell', request),
  insertFootnote: (request: EditingInsertFootnoteRequest) =>
    invokeEditing('editing:insertFootnote', request),
  deleteFootnote: (request: EditingDeleteFootnoteRequest) =>
    invokeEditing('editing:deleteFootnote', request),
  findEditingText: (request: EditingFindRequest) => invokeEditing('editing:findText', request),
  replaceEditingText: (request: EditingReplaceRequest) => invokeEditing('editing:replaceText', request),
  undoEditing: (sessionId: string) => invokeEditing('editing:undo', sessionId),
  redoEditing: (sessionId: string) => invokeEditing('editing:redo', sessionId),
  refreshEditing: (sessionId: string) => invokeEditing('editing:refresh', sessionId),
  saveEditingAs: (sessionId: string) => invokeEditing('editing:saveAsDialog', sessionId),
  resolveDirtyEditing: (sessionId: string) => invokeEditing('editing:resolveDirty', sessionId),
  stopEditing: () => invokeEditing('editing:stop'),
  readRhwpWasm: (assetUrl: string) => ipcRenderer.invoke('resource:readRhwpWasm', assetUrl)
}

// context isolation이 꺼진 환경에서는 renderer 전역에 API를 직접 붙이지 않는다(main은 항상 isolation을 켠다).
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  console.error('context isolation이 꺼져 있어 Han-Flow API를 노출하지 않습니다.')
}
