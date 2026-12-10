'use client'

import { Button } from '@/components/ui/button'
import { useModelDownload } from '@/hooks/useModelDownload'

const modelIds = ['x-asr-480ms', 'hy-mt3-1.8b-q4_k_m']

export function LocalModelSetup({ showReady = false }: { showReady?: boolean }) {
  const { models, loading, progressMap, isModelBusy, startDownload, refresh } = useModelDownload()
  const required = models.filter((model) => modelIds.includes(model.id))
  if (loading) return null
  if (required.length !== modelIds.length) {
    return showReady ? <Button onClick={refresh}>重新检查模型</Button> : null
  }

  const missing = required.filter((model) => !model.installed)
  if (missing.length === 0) return showReady ? <p>本地模型已就绪</p> : null

  const busy = required.some(isModelBusy)
  const size = (missing.reduce((total, model) => total + model.size_bytes, 0) / 1e9).toFixed(2)
  return (
    <section className="border-b px-5 py-3" aria-label="本地模型">
      <p className="text-sm">下载中英识别和翻译模型后即可离线使用。待下载约 {size} GB。</p>
      <Button className="mt-2" size="sm" disabled={busy} onClick={() => {
        for (const model of missing) startDownload(model.id)
      }}>
        {busy ? '正在准备模型' : '确认下载'}
      </Button>
      <div aria-live="polite">
        {required.filter(isModelBusy).map((model) => (
          <p className="mt-1 text-xs" key={model.id}>
            {model.display_name} · {Math.round(progressMap[model.id]?.percent ?? 0)}%
          </p>
        ))}
      </div>
    </section>
  )
}
