'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { open } from '@tauri-apps/plugin-dialog'
import {
  sherpaOnnxGetModelsDirectory,
  deleteModel,
  clearAllModelBackends,
  setModelsDirectoryCustom,
} from '@/services/ipc'
import type { DownloadableModelInfo } from '@/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsSection } from './SettingsSection'
import { useMessages } from '@/i18n/useMessages'
import { requiredModelIds, DEFAULT_LOCAL_MODELS, modelDisplayName, formatSize, stageText } from '@/lib/modelDisplay'
import { useModelDownload } from '@/hooks/useModelDownload'
import { SourceLinksPanel } from '@/components/models/SourceLinks'

const disclosureClass = 'w-fit cursor-pointer rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring'

export function ModelDownloadCard() {
  const t = useMessages()
  const [modelsDir, setModelsDir] = useState('')
  const {
    models,
    loading,
    progressMap,
    failures,
    refresh,
    startDownload,
    cancelDownload,
    importModel,
    importModelFolder,
    isModelBusy,
  } = useModelDownload()

  useEffect(() => {
    sherpaOnnxGetModelsDirectory()
      .then(setModelsDir)
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (loading) return
    const id = window.location.hash.slice(1)
    if (id.startsWith('models-')) document.getElementById(id)?.scrollIntoView()
  }, [loading])

  const handleDelete = async (model: DownloadableModelInfo) => {
    const name = modelDisplayName(model.id, t, model.display_name)
    if (!window.confirm(t.setDeleteConfirm.replace('{name}', name))) return
    try {
      await deleteModel(model.id)
      toast.success(t.setModelDeleted)
    } catch (e) {
      toast.error(t.setDeleteFailed.replace('{error}', String(e)))
    } finally {
      refresh()
    }
  }

  const handleClearMemory = async () => {
    try {
      await clearAllModelBackends()
      toast.success(t.setMemoryCleared)
    } catch (e) {
      toast.error(t.setClearFailed.replace('{error}', String(e)))
    }
  }

  const handleChangeModelsDir = async () => {
    try {
      const selected = await open({ directory: true, title: t.setModelDir })
      const dir = typeof selected === 'string' ? selected : selected?.[0]
      if (!dir) return
      const effective = await setModelsDirectoryCustom(dir)
      setModelsDir(effective)
      toast.success(t.setModelDirChanged)
      refresh()
    } catch (e) {
      toast.error(t.setModelDirChangeFailed.replace('{error}', String(e)))
    }
  }

  const pending = models.filter(m => requiredModelIds.includes(m.id) && !m.installed && !isModelBusy(m))
  const [starting, setStarting] = useState(false)
  const downloadRequired = async () => {
    setStarting(true)
    try {
      await Promise.all(pending.map(m => startDownload(m.id)))
    } finally {
      setStarting(false)
    }
  }

  const groups = [
    { key: 'asr', title: t.setGroupAsr, required: true },
    { key: 'translate', title: t.setGroupTranslate, required: true },
    { key: 'summary', title: t.setGroupSummary, required: false },
  ] as const

  return (
    <>
    <SettingsSection title={t.setAsrModels}>
      {pending.length > 0 && (
        <Button className="mb-3" size="sm" disabled={starting} onClick={downloadRequired}>
          {t.localSetupDownload}
        </Button>
      )}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">{t.comLoading}</p>
      ) : (
        <div className="divide-y divide-border/60">
          {groups.map(({ key, title, required }) => {
            const id = DEFAULT_LOCAL_MODELS[key]
            const model = models.find((entry) => entry.id === id)
            const name = modelDisplayName(id, t, model?.display_name)
            const size = model && formatSize(model.size_bytes)
            const busy = model && isModelBusy(model)
            const progress = progressMap[id]

            return (
              <section
                key={id}
                id={'models-' + key}
                aria-labelledby={'model-title-' + key}
                className="scroll-mt-4 py-4 first:pt-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h3 id={'model-title-' + key} className="text-sm font-semibold">{title}</h3>
                      <span className="text-xs text-muted-foreground">
                        {required ? t.setModelRequired : t.setModelOptional}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {name}{size && <span className="whitespace-nowrap tabular-nums"> · {size}</span>}
                    </p>
                    {!required && <p className="mt-1 text-xs text-muted-foreground">{t.setSummaryModelOptional}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!model ? (
                      <span className="text-xs text-muted-foreground">{t.setNoModels}</span>
                    ) : model.installed && !busy ? (
                      <>
                        <Badge variant="success">{t.setInstalled}</Badge>
                        {!required && (
                          <Button variant="ghost" size="sm" onClick={() => handleDelete(model)}>
                            {t.comDelete}
                          </Button>
                        )}
                      </>
                    ) : busy ? progress?.stage === 'downloading' && (
                      <Button variant="outline" size="sm" onClick={() => cancelDownload(id)}>
                        {t.comCancel}
                      </Button>
                    ) : !required && (
                      <Button size="sm" variant="outline" onClick={() => startDownload(id)}>
                        {t.comDownload}
                      </Button>
                    )}
                  </div>
                </div>

                {!busy && !model?.installed && failures[id] != null && (
                  <p role="alert" className="mt-2 break-words text-xs text-destructive">
                    {failures[id] === 'MODEL_NETWORK_RESTRICTED' ? t.setDownloadRestricted : failures[id] || t.setDownloadFailed}
                  </p>
                )}
                {model && !model.installed && (
                  <details className="mt-2">
                    <summary className={disclosureClass}>{t.setModelDownloadOptions}</summary>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => importModel(id)}>
                        {t.setImport}
                      </Button>
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => importModelFolder(id)}>
                        {t.setImportFolder}
                      </Button>
                    </div>
                    <SourceLinksPanel
                      model={model}
                      disabled={!!busy}
                      onUseSource={(index) => startDownload(id, index)}
                    />
                  </details>
                )}

                {busy && (
                  <div className="mt-2">
                    <progress
                      className="block h-1.5 w-full overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
                      aria-labelledby={'model-title-' + key}
                      max={100}
                      value={progress?.stage === 'downloading' && progress.percent > 0 ? progress.percent : undefined}
                    />
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {progress ? stageText(progress, t) : t.setDownloadingPending}
                    </p>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </SettingsSection>
    <SettingsSection title={t.setModelDir}>
      <div className="space-y-3">
        <div>
          <label htmlFor="local-model-directory" className="sr-only">{t.setModelDir}</label>
          <div className="mt-1 flex items-center gap-2">
            <Input id="local-model-directory" readOnly className="min-w-0 flex-1" value={modelsDir} />
            <Button variant="outline" size="sm" className="shrink-0" disabled={models.some(isModelBusy)} onClick={handleChangeModelsDir}>
              {t.setModelDirChange}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleClearMemory}>
            {t.setClearMemory}
          </Button>
          <span className="text-xs text-muted-foreground">{t.setClearMemoryHint}</span>
        </div>
      </div>
    </SettingsSection>
    </>
  )
}
