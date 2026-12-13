'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Pencil, RefreshCw } from 'lucide-react'
import {
  apiGetRecordings,
  getDownloadableModels,
  apiGetRecording,
  apiSaveRecordingTitle,
  startRetranscription,
  cancelRetranscription,
} from '@/services/ipc'
import type { RecordingDetails, RecordingListItem } from '@/types'
import { useAppStore } from '@/state'
import { HistoryList } from '@/components/history/HistoryList'
import { RecordingDetail } from '@/components/history/RecordingDetail'
import { ImportButton } from '@/components/history/ImportButton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DEFAULT_LOCAL_MODELS } from '@/lib/modelDisplay'
import { useMessages } from '@/i18n/useMessages'
import { useHistoryFormat } from '@/components/history/format'
import { useRetranscriptionStore } from '@/stores/retranscriptionStore'

export default function HistoryPage() {
  const t = useMessages()
  const fmt = useHistoryFormat()
  const [recordings, setRecordings] = useState<RecordingListItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [details, setDetails] = useState<RecordingDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')

  // 离线（重）识别状态在**全局 store**（见 stores/retranscriptionStore.ts）：
  // 切页面不会丢进度，后台任务照常进行、完成后照常有提示与刷新。
  const activeMeetingId = useRetranscriptionStore((s) => s.meetingId)
  const rProgress = useRetranscriptionStore((s) => s.progress)
  const rMessage = useRetranscriptionStore((s) => s.message)
  const rPartials = useRetranscriptionStore((s) => s.partials)
  const rStopping = useRetranscriptionStore((s) => s.stopping)
  const completionTick = useRetranscriptionStore((s) => s.completionTick)
  const lastResult = useRetranscriptionStore((s) => s.lastResult)
  const startRetrans = useRetranscriptionStore((s) => s.start)
  const setRetransStopping = useRetranscriptionStore((s) => s.setStopping)

  // 录音停止跳转到本页时待自动选中的记录 id（从 store 消费一次后清空）
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null)

  const STATUS_BADGE_MAP: Record<string, { text: string; variant: 'success' | 'warning' | 'destructive' }> = {
    completed: { text: t.histStatusCompleted, variant: 'success' },
    done: { text: t.histStatusCompleted, variant: 'success' },
    pending: { text: t.histStatusPending, variant: 'warning' },
    processing: { text: t.histStatusProcessing, variant: 'warning' },
    failed: { text: t.histStatusFailed, variant: 'destructive' },
    error: { text: t.histStatusFailed, variant: 'destructive' },
  }

  const SOURCE_LABEL_MAP: Record<string, string> = {
    import: t.histSourceImport,
    record: t.histSourceRecord,
    recording: t.histSourceRecord,
  }

  const refresh = useCallback(async () => {
    try {
      setRecordings(await apiGetRecordings())
    } catch {
      toast.error(t.histLoadListFailed)
    }
  }, [t])

  useEffect(() => {
    refresh()
    // 消费「刚保存的录音」id：录音停止后 useRecorder 会跳转过来并带上该 id
    const latest = useAppStore.getState().latestRecordingId
    if (latest) {
      useAppStore.getState().setLatestRecordingId(null)
      setPendingSelectId(latest)
    }
  }, [refresh])

  // 列表加载完成后选中新记录
  useEffect(() => {
    if (pendingSelectId && recordings.some((r) => r.id === pendingSelectId)) {
      setSelectedId(pendingSelectId)
      setPendingSelectId(null)
    }
  }, [recordings, pendingSelectId])

  const loadDetails = useCallback(async (id: string) => {
    setLoading(true)
    try {
      const d = await apiGetRecording(id)
      setDetails(d)
    } catch {
      setDetails(null)
      toast.error(t.histLoadDetailFailed)
    } finally {
      setLoading(false)
    }
  }, [t])

  // 切换录音时重置编辑态并加载详情
  useEffect(() => {
    setEditingTitle(false)
    if (selectedId) {
      loadDetails(selectedId)
    } else {
      setDetails(null)
    }
  }, [selectedId, loadDetails])

  // 离线识别完成（可能发生在别的页面）：刷新列表；若完成的是当前录音，顺带刷新详情。
  // 用 ref 跳过首次挂载，避免无谓刷新。
  const lastTickRef = useRef(completionTick)
  useEffect(() => {
    if (completionTick === lastTickRef.current) return
    lastTickRef.current = completionTick
    refresh()
    if (lastResult?.meetingId && lastResult.meetingId === selectedId) {
      loadDetails(lastResult.meetingId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completionTick])

  const handleSaveTitle = async () => {
    setEditingTitle(false)
    if (!details) return
    const title = titleDraft.trim()
    if (!title || title === details.title) return
    try {
      await apiSaveRecordingTitle(details.id, title)
      setDetails({ ...details, title })
      refresh()
      toast.success(t.histTitleSaved)
    } catch {
      toast.error(t.histSaveTitleFailed)
    }
  }

  const handleRetranscribe = async () => {
    if (!details) return
    if (!details.folder_path) {
      toast.error(t.histRetranscribeNoFolder)
      return
    }
    const model = DEFAULT_LOCAL_MODELS.asr
    try {
      const models = await getDownloadableModels()
      if (!models.some(m => m.id === model && m.installed && !m.downloading)) {
        window.dispatchEvent(new Event('show-model-setup'))
        return
      }
      if (useRetranscriptionStore.getState().meetingId) return
      startRetrans(details.id, model, t.setModelNameXAsr)
      await startRetranscription(details.id, details.folder_path, model, 'x-asr', 'auto')
    } catch (e) {
      const current = useRetranscriptionStore.getState()
      if (current.meetingId === details.id) current.conclude()
      toast.error(t.histRetranscribeStartFailed, { description: String(e) })
    }
  }

  const retranscribing = activeMeetingId !== null && activeMeetingId === selectedId
  const otherRecordingBusy = activeMeetingId !== null && activeMeetingId !== selectedId

  const statusBadge = details?.status
    ? STATUS_BADGE_MAP[details.status] ?? { text: details.status, variant: 'secondary' as const }
    : null

  return (
    <div className="h-full flex flex-col gap-3 p-5 overflow-hidden">
      {/* 页头：左侧标题；右侧为选中录音的信息与操作 */}
      <header className="flex items-start justify-between gap-4 shrink-0 min-h-[52px]">
        <div className="shrink-0 pt-1">
          <h1 className="text-lg font-semibold tracking-tight">{t.histPageTitle}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">{t.histPageSubtitle}</p>
        </div>

        {details && !loading && (
          <div className="flex flex-col items-end gap-1.5 min-w-0">
            {/* 标题 + 元信息 */}
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {editingTitle ? (
                <Input
                  autoFocus
                  className="h-8 w-[260px]"
                  value={titleDraft}
                  // 标题会变成导出文件名（Rust 侧 sanitize_filename 截到 80 字符），
                  // 这里先限制长度，避免用户以为能随便写超长标题
                  maxLength={80}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveTitle()
                    if (e.key === 'Escape') setEditingTitle(false)
                  }}
                  onBlur={handleSaveTitle}
                />
              ) : (
                <>
                  <h2 className="text-sm font-semibold truncate max-w-[320px]">{details.title}</h2>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    title={t.histEditTitle}
                    onClick={() => {
                      setTitleDraft(details.title)
                      setEditingTitle(true)
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                </>
              )}
              <span className="text-xs text-muted-foreground">
                {details.asr_engine ? ` · ${t.histRealtimeEngineLabel}：${details.asr_engine}` : ''}
              </span>
              {statusBadge && <Badge variant={statusBadge.variant}>{statusBadge.text}</Badge>}
            </div>
            {retranscribing && rMessage && (
              <p className="text-xs text-muted-foreground">{rMessage}</p>
            )}
            {/* 正在识别的是**另一条**录音：给出全局提示（切页面也能看到），
                否则用户回到本页会以为任务停了 */}
            {otherRecordingBusy && (
              <p className="text-[11px] text-primary/80 text-right">
                {t.histRetranscribeOtherBusy}
                {rProgress != null ? ` ${Math.round(rProgress)}%` : ''}
              </p>
            )}
          </div>
        )}
      </header>

      {/* 重新转写进度 */}
      {retranscribing && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted shrink-0">
          <div className="h-full bg-primary transition-all" style={{ width: `${rProgress ?? 0}%` }} />
        </div>
      )}

      {/* 左右双栏 */}
      <div className="flex-1 min-h-0 flex gap-4">
        <div className="w-[260px] shrink-0 min-h-0 flex flex-col">
          <HistoryList
            recordings={recordings}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMerged={(id) => {
              refresh()
              setSelectedId(id)
            }}
            footer={
              <ImportButton
                onImported={(id) => {
                  refresh()
                  setSelectedId(id)
                }}
              />
            }
          />
        </div>
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {selectedId ? (
            <RecordingDetail
              details={details}
              loading={loading}
              onChanged={() => {
                if (selectedId) loadDetails(selectedId)
              }}
              recognitionAction={details?.folder_path && (
                retranscribing ? (
                  <Button variant="destructive" size="sm" disabled={rStopping} onClick={() => {
                    setRetransStopping(true)
                    cancelRetranscription().catch(() => setRetransStopping(false))
                  }}>
                    {rStopping ? t.histRetranscribeStopping : t.histRetranscribeStop}
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" className="gap-1.5"
                    disabled={otherRecordingBusy} onClick={handleRetranscribe}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t.histRetranscribe}
                  </Button>
                )
              )}
              liveSegments={retranscribing ? rPartials : undefined}
              retranscribing={retranscribing}
              retranscribeMessage={rMessage}
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-1 rounded-lg border bg-card shadow-sm">
              <div className="text-sm font-medium text-muted-foreground">{t.histNoSelection}</div>
              <div className="text-xs text-muted-foreground/70">{t.histNoSelectionHint}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
