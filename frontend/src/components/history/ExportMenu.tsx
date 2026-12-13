'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ChevronDown, Download } from 'lucide-react'
import { apiExportRecording, openExportFolder } from '@/services/ipc'
import { useMessages } from '@/i18n/useMessages'
import { Button } from '@/components/ui/button'

type ExportFormat = 'txt' | 'srt' | 'markdown' | 'audio'

const FORMAT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: 'audio', label: 'MP3' },
  { value: 'txt', label: 'TXT' },
  { value: 'srt', label: 'SRT' },
  { value: 'markdown', label: 'Markdown' },
]

interface ExportMenuProps {
  recordingId: string
  /** 导出哪份结果：实时识别 / 离线识别 */
  source: 'realtime' | 'offline_asr'
  disabled?: boolean
  hasAudio?: boolean
}

/** 按音频和文本可用性提供导出选项 */
export function ExportMenu({ recordingId, source, disabled, hasAudio }: ExportMenuProps) {
  const t = useMessages()
  const [open, setOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // 点击外部关闭菜单
  useEffect(() => {
    if (!open) return
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [open])

  const handleExport = async (format: ExportFormat) => {
    setOpen(false)
    setExporting(true)
    try {
      const result = await apiExportRecording(recordingId, format, source)
      toast.success(t.histExported.replace('{path}', result.path), {
        duration: 6000,
        actionButtonStyle: { pointerEvents: 'auto' },
        action: {
          label: t.histOpenFolder,
          onClick: () => void openExportFolder(result.path).catch(() => toast.error(t.histOpenFolderFailed)),
        },
      })
    } catch (error) {
      toast.error(t.histExportFailed, { description: String(error) })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={(disabled && !hasAudio) || exporting}
        onClick={() => setOpen((v) => !v)}
      >
        <Download className="h-3.5 w-3.5" />
        {exporting ? t.histExporting : t.comExport}
        <ChevronDown className="h-3 w-3 opacity-60" />
      </Button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-max min-w-[120px] rounded-md border bg-popover p-1 shadow-md">
          {FORMAT_OPTIONS.filter((opt) => opt.value === 'audio' ? hasAudio : !disabled).map((opt) => (
            <button
              key={opt.value}
              className="w-full rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
              onClick={() => handleExport(opt.value)}
            >
              {opt.value === 'txt' ? t.histBilingualTxt : opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
