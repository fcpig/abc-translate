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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SettingsSection } from './SettingsSection'
import { useMessages } from '@/i18n/useMessages'
import { DEFAULT_LOCAL_MODELS, modelDisplayName, formatSize, stageText, modelGroup, modelDesc } from '@/lib/modelDisplay'
import { useModelDownload } from '@/hooks/useModelDownload'
import { SourceLinksPanel } from '@/components/models/SourceLinks'
import { useSummaryModelStore } from '@/stores/summaryModelStore'

/** 设置页 Section 1：ASR 模型目录展示 + 模型下载 / 导入 / 取消 / 删除管理 */
export function ModelDownloadCard() {
  const t = useMessages()
  const summaryModelId = useSummaryModelStore((s) => s.modelId)
  const setSummaryModelId = useSummaryModelStore((s) => s.setModelId)
  const [modelsDir, setModelsDir] = useState('')
  // 每个模型行的"链接"面板展开状态（下载源直链，可复制到外部下载器）
  const [linksOpen, setLinksOpen] = useState<Record<string, boolean>>({})
  const {
    models,
    loading,
    progressMap,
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

  const hasModelGroups = models.length > 0
  useEffect(() => {
    if (loading || !hasModelGroups) return
    const id = window.location.hash.slice(1)
    if (id.startsWith('models-')) document.getElementById(id)?.scrollIntoView()
  }, [loading, hasModelGroups])

  const handleDelete = async (m: DownloadableModelInfo) => {
    if (!window.confirm(t.setDeleteConfirm.replace('{name}', modelDisplayName(m.id, t, m.display_name)))) return
    try {
      await deleteModel(m.id)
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
      if (!selected) return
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

  // 单个模型行（含一句话描述与下载进度条）
  const renderModel = (m: DownloadableModelInfo, choices?: DownloadableModelInfo[]) => {
    const progress = progressMap[m.id]
    const isDownloading = isModelBusy(m)
    const desc = modelDesc(m.id, t)
    const name = modelDisplayName(m.id, t, m.display_name)
    return (
      <div key={choices ? 'summary' : m.id} className="py-3 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 basis-52">
            {choices && choices.length > 1 ? (
              <Select value={m.id} onValueChange={setSummaryModelId}>
                <SelectTrigger aria-label={t.setGroupSummary} className="max-w-xs">
                  <SelectValue>{name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {choices.map((choice) => (
                    <SelectItem key={choice.id} value={choice.id}>
                      {modelDisplayName(choice.id, t, choice.display_name)} · {' '}
                      {choice.installed ? t.setInstalled : isModelBusy(choice) ? t.setDownloading : formatSize(choice.size_bytes)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="text-sm font-medium">{name}</div>
            )}
            {formatSize(m.size_bytes) && (
              <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                {formatSize(m.size_bytes)}
              </div>
            )}
            {desc && <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>}
          </div>
          {m.installed ? (
            <Badge variant="success">{t.setInstalled}</Badge>
          ) : isDownloading ? (
            <Badge variant="warning">{t.setDownloading}</Badge>
          ) : (
            <Badge variant="secondary">{t.setNotInstalled}</Badge>
          )}
          {m.installed ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={() => handleDelete(m)}
            >
              {t.comDelete}
            </Button>
          ) : isDownloading ? (
            <Button variant="outline" size="sm" onClick={() => cancelDownload(m.id)}>
              {t.comCancel}
            </Button>
          ) : (
            <>
              {/* 不同模型可并行下载/导入；仅同一模型互斥（后端校验） */}
              <Button variant="outline" size="sm" onClick={() => importModel(m.id)}>
                {t.setImport}
              </Button>
              <Button variant="outline" size="sm" onClick={() => importModelFolder(m.id)}>
                {t.setImportFolder}
              </Button>
              <Button size="sm" onClick={() => startDownload(m.id)}>
                {t.comDownload}
              </Button>
            </>
          )}
          {/* 链接面板对所有行可用：未安装可选源下载，已安装也可复制链接 */}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => setLinksOpen((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
          >
            {t.setLinks}
          </Button>
        </div>

        {/* 下载源直链面板（共享组件，与首启向导同款） */}
        {linksOpen[m.id] && (
          <SourceLinksPanel
            model={m}
            disabled={m.installed || isDownloading}
            onUseSource={(i) => startDownload(m.id, i)}
          />
        )}

        {/* 下载/导入进度条 */}
        {isDownloading && (
          <div className="mt-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.min(100, Math.max(0, progress?.percent ?? 0))}%` }}
              />
            </div>
            <div className="mt-1 text-xs tabular-nums text-muted-foreground">
              {progress ? stageText(progress, t) : t.setDownloadingPending}
            </div>
          </div>
        )}
      </div>
    )
  }

  const groups = (
    [
      { key: 'asr', title: t.setGroupAsr },
      { key: 'translate', title: t.setGroupTranslate },
      { key: 'summary', title: t.setGroupSummary },
    ] as const
  )
    .map((group) => {
      const items = models.filter((model) => modelGroup(model.id) === group.key)
      const defaultModel = items.find((model) => model.id === DEFAULT_LOCAL_MODELS[group.key])
      const selectedModel = group.key === 'summary'
        ? items.find((model) => model.id === summaryModelId)
        : defaultModel
      return { ...group, items, model: selectedModel ?? defaultModel ?? items[0] }
    })
    .filter((g) => g.items.length > 0)

  return (
    <SettingsSection title={t.setAsrModels}>
      {/* 模型目录 */}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">{t.setModelDir}</span>
        <div className="flex items-center gap-2">
          <Input readOnly className="flex-1 min-w-0" value={modelsDir} placeholder={t.comLoading} />
          <Button variant="outline" size="sm" className="shrink-0" onClick={handleChangeModelsDir}>
            {t.setModelDirChange}
          </Button>
        </div>
        <span className="text-xs text-muted-foreground/70">{t.setModelDirHint}</span>
      </div>

      {/* 一键清除模型内存 */}
      <div className="mt-3 flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={handleClearMemory}>
          {t.setClearMemory}
        </Button>
        <span className="text-xs text-muted-foreground">{t.setClearMemoryHint}</span>
      </div>

      {/* 可下载模型列表（按类别分组） */}
      <div className="mt-4">
        {loading ? (
          <div className="py-3 text-xs text-muted-foreground">{t.comLoading}</div>
        ) : models.length === 0 ? (
          <div className="py-3 text-sm text-muted-foreground">{t.setNoModels}</div>
        ) : (
          groups.map((g) => (
            <div id={'models-' + g.key} key={g.key} className="mb-4 scroll-mt-4 last:mb-0">
              <h3 className="text-xs font-semibold text-muted-foreground mb-1">{g.title}</h3>
              {g.key === 'summary' && (
                <p className="mb-2 text-xs text-muted-foreground">{t.setSummaryModelOptional}</p>
              )}
              {renderModel(g.model, g.key === 'summary' ? g.items : undefined)}
              {g.key !== 'summary' && g.items.length > 1 && (
                <details className="mt-2">
                  <summary className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                    {t.setMoreLocalModels}
                  </summary>
                  <div className="mt-2 divide-y divide-border/60">
                    {g.items.filter((model) => model.id !== g.model.id).map((model) => renderModel(model))}
                  </div>
                </details>
              )}
            </div>
          ))
        )}
      </div>

      <div className="mt-4 rounded-md border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-muted-foreground">
        {t.setModelNote1}
        <br />
        {t.setModelNote2}
      </div>
    </SettingsSection>
  )
}
