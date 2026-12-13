'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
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
import { requiredModelIds, modelDisplayName, stageText } from '@/lib/modelDisplay'

export function LocalModelSetup({ active }: { active: boolean }) {
  const t = useMessages()
  const { models, loading, progressMap, isModelBusy, startDownload, refresh } = useModelDownload()
  const [dismissed, setDismissed] = useState(true)
  const router = useRouter()
  const [starting, setStarting] = useState(false)
  const wasActive = useRef(active)

  useEffect(() => {
    if (active && !wasActive.current) refresh()
    wasActive.current = active
  }, [active, refresh])

  useEffect(() => {
    const show = () => {
      refresh()
      setDismissed(false)
    }
    window.addEventListener('show-model-setup', show)
    return () => window.removeEventListener('show-model-setup', show)
  }, [refresh])

  const required = models.filter((model) => requiredModelIds.includes(model.id))
  const missing = required.filter((model) => !model.installed || isModelBusy(model))

  useEffect(() => {
    if (loading || !active || required.length !== requiredModelIds.length || !missing.length) return
    try {
      const key = 'abc.recordingSetupShown'
      if (localStorage.getItem(key)) return
      localStorage.setItem(key, '1')
    } catch {
      // Still offer setup when persistent storage is unavailable.
    }
    setDismissed(false)
  }, [active, loading, required.length, missing.length])

  if (!active || loading || required.length !== requiredModelIds.length || missing.length === 0) {
    return null
  }

  const readyToDownload = missing.filter((model) => !isModelBusy(model))
  const busy = missing.find(isModelBusy)
  const stage = busy && progressMap[busy.id]
  const bytes = missing.reduce((total, model) => total + model.size_bytes, 0)
  const size = bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : Math.round(bytes / 1e6) + ' MB'

  async function downloadMissing() {
    setStarting(true)
    setDismissed(true)
    router.push('/settings?tab=models')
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
              {stage ? stageText(stage, t) : t.localSetupTitle}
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
            const status = model.installed && !isModelBusy(model) ? t.setInstalled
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
          <Button variant="outline" onClick={() => setDismissed(true)}>
            {t.localSetupLater}
          </Button>
          <Button disabled={starting || readyToDownload.length === 0} onClick={downloadMissing}>
            {t.localSetupDownload}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
