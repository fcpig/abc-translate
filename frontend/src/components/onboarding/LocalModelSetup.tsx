'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useModelDownload } from '@/hooks/useModelDownload'
import { useMessages } from '@/i18n/useMessages'
import { initialModelDownloads, requiredModelIds, modelDisplayName, stageText } from '@/lib/modelDisplay'

export function LocalModelSetup({ active }: { active: boolean }) {
  const t = useMessages()
  const { models, loading, progressMap, isModelBusy, startDownload, cancelDownload, refresh } = useModelDownload()
  const [dismissed, setDismissed] = useState(false)
  const [starting, setStarting] = useState(false)
  const wasActive = useRef(active)

  useEffect(() => {
    if (active && !wasActive.current) refresh()
    wasActive.current = active
  }, [active, refresh])

  const required = models.filter((model) => requiredModelIds.includes(model.id))
  const missing = required.filter((model) => !model.installed)

  useEffect(() => {
    if (!active || loading) return
    let ids: string[]
    try {
      ids = initialModelDownloads(models, localStorage)
    } catch {
      return // Without persistent storage, leave downloading under user control.
    }
    for (const id of ids) void startDownload(id)
  }, [active, loading, models, startDownload])

  if (!active || loading || required.length !== requiredModelIds.length || missing.length === 0) {
    return null
  }

  const readyToDownload = missing.filter((model) => !isModelBusy(model))
  const bytes = missing.reduce((total, model) => total + model.size_bytes, 0)
  const size = bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : Math.round(bytes / 1e6) + ' MB'

  async function downloadMissing() {
    setStarting(true)
    try {
      await Promise.all(readyToDownload.map((model) => startDownload(model.id)))
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={!dismissed} onOpenChange={(open) => setDismissed(!open)}>
      {dismissed && (
        <div className="flex shrink-0 justify-end border-t px-4 py-1.5">
          <DialogTrigger asChild>
            <Button variant="ghost" size="sm">
              {missing.some(isModelBusy) ? t.setDownloadingPending : t.localSetupTitle}
            </Button>
          </DialogTrigger>
        </div>
      )}
      <DialogContent hideClose className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.localSetupTitle}</DialogTitle>
          <DialogDescription>{t.localSetupDescription.replace('{size}', size)}</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border" aria-live="polite">
          {required.map((model) => {
            const progress = progressMap[model.id]
            const status = model.installed ? t.setInstalled
              : progress ? stageText(progress, t)
              : isModelBusy(model) ? t.setDownloadingPending : t.localSetupMissing

            return (
              <li key={model.id} className="flex items-baseline justify-between gap-3 px-3 py-2.5 text-sm">
                <span>{modelDisplayName(model.id, t, model.display_name)}</span>
                <span className="max-w-[45%] shrink-0 text-right text-xs text-muted-foreground">{status}</span>
              </li>
            )
          })}
        </ul>
        <Link
          href="/settings?tab=models"
          className="w-fit text-sm underline underline-offset-4"
          onClick={() => setDismissed(true)}
        >
          {t.localSetupManage}
        </Link>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => {
            for (const model of missing) {
              if (model.downloading || progressMap[model.id]?.stage === 'downloading') {
                void cancelDownload(model.id)
              }
            }
            setDismissed(true)
          }}>
            {missing.some(isModelBusy) ? t.comCancel : t.localSetupLater}
          </Button>
          <Button disabled={starting || readyToDownload.length === 0} onClick={downloadMissing}>
            {starting || readyToDownload.length === 0 ? t.setDownloadingPending : t.localSetupDownload}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
