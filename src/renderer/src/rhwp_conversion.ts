import rhwpWasmUrl from '@rhwp/core/rhwp_bg.wasm?url'
import { createRhwpConversionAdapter, RhwpConversionAdapter } from './rhwp_conversion_adapter'

/**
 * 앱에서 쓰는 HWPX 변환 adapter. 쪽 보기와 다른 이름의 Worker를 쓴다(`han-flow-hwp-converter`).
 * Vite가 Worker·WASM 주소를 묶어야 해서 test가 읽는 `rhwp_conversion_adapter.ts`와 파일을 나눈다.
 */
export function createAppRhwpConversionAdapter(
  loadLocalAsset: (url: string) => Promise<Uint8Array>
): RhwpConversionAdapter {
  return createRhwpConversionAdapter({
    createWorker: () => new Worker(
      new URL('./rhwp_worker.ts', import.meta.url),
      { type: 'module', name: 'han-flow-hwp-converter' }
    ),
    loadWasm: () => loadLocalAsset(rhwpWasmUrl)
  })
}
