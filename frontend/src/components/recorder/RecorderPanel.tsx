'use client'

import { recordingModelsReady } from '@/lib/modelDisplay'
import Link from 'next/link'
import { startWaitProgress } from '@/lib/waitProgress'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { Mic, Square, Pause, Play, MicOff, Speaker, Languages, Captions, X, Info, AlertTriangle } from 'lucide-react'
import { useAppStore } from '@/state'
import { DEFAULT_ASR_MODEL, useRecorder, type RecordingStartError } from '@/hooks/useRecorder'
import { useAudioLevel } from '@/hooks/useAudioLevel'
import {
  sherpaOnnxGetModels,
  onModelDownloadProgress,
  getDownloadableModels,
  getDefaultAudioDevices,
  apiGetTranscriptConfig,
  apiSaveTranscriptConfig,
  switchAsrModel,
  setLanguagePreference,
  setMicMute as ipcSetMicMute,
  openSystemSoundSettings,
  getTranslationEnabled,
  getTranslationTargetLang,
  getTranslationEngine,
  setTranslationEnabled as ipcSetTranslationEnabled,
  setTranslationTargetLang as ipcSetTranslationTargetLang,
  setTranslationEngine as ipcSetTranslationEngine,
  setTranslationHomeLang,
  toggleSubtitleWindow,
  getRemoteEnabled,
  apiGetSettings,
  apiSaveSetting,
  onAudioSilenceWarning,
  onAudioSilenceCleared,
} from '@/services/ipc'
import type { SilenceWarning } from '@/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AudioSpectrumBars } from './AudioSpectrumBars'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RecordingSetupDialog } from './RecordingSetupDialog'
import { useMessages } from '@/i18n/useMessages'
import { useLanguageStore } from '@/stores/languageStore'
import { getTranslateTargetLangs, translateTargetLangLabel, defaultTargetLang } from '@/lib/translateTargetLangs'
import { availableTranslationEngines } from '@/lib/translationEngines'
import { useRemoteModelChoice, remoteModelDisplayName, formatModelPrice } from '@/lib/remoteModelChoice'
import { useAsrModelOptions } from '@/components/models/AsrModelPicker'
import { languageLabel, LOCAL_ASR_LANGUAGE_SUPPORT } from '@/lib/asrLanguages'
import { pickLangSegment } from '@/lib/langSegment'
import { cn } from '@/lib/utils'
import type { TranslationEngine, DownloadableModelInfo } from '@/types'

function formatDuration(totalSeconds: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

/** 初始化模型列表和录音配置。 */
function useRecorderInit() {
  const setModels = useAppStore((s) => s.setModels)
  const setSelectedModel = useAppStore((s) => s.setSelectedModel)
  const [translationModels, setTranslationModels] = useState<DownloadableModelInfo[] | null>(null)
  const [modelCheck, setModelCheck] = useState<'checking' | 'ready' | { detail: string }>('checking')

  const refreshModels = useCallback(async () => {
    setModelCheck('checking')
    try {
      const [asr, downloads] = await Promise.all([sherpaOnnxGetModels(), getDownloadableModels()])
      setModels(asr)
      setTranslationModels(downloads)
      setModelCheck('ready')
    } catch (error) {
      setModelCheck({ detail: error instanceof Error ? error.message : String(error) })
    }
  }, [setModels])

  useEffect(() => {
    void refreshModels()
    // 恢复正在录制的会话信息。新会话在启动时写入实际使用的模型。
    apiGetTranscriptConfig().then((config) => {
      const { asrModelStatus } = useAppStore.getState()
      if (config?.model && asrModelStatus === 'idle') setSelectedModel(config.model)
    }).catch(() => {})

    getDefaultAudioDevices()
      .then((d) => useAppStore.getState().setDefaultDevices(d))
      .catch(() => {})

    // 同步后端翻译开关状态
    getTranslationEnabled()
      .then((v) => useAppStore.getState().setTranslateEnabled(v))
      .catch(() => {})
    // 先按当前 UI 语言设置翻译 home（后端据此决定默认目标语言，不重置当前 target），再读 target
    const home = useLanguageStore.getState().language
    Promise.all([
      getTranslationEngine().catch(() => null),
      setTranslationHomeLang(home).catch(() => {}),
    ])
      .then(([engine]) => {
        if (engine) useAppStore.getState().setTranslationEngine(engine)
        return getTranslationTargetLang().catch(() => null)
      })
      .then((l) => {
        if (l === null) return
        const engine = useAppStore.getState().translationEngine
        // 后端同步来的值若已不在可选项内（引擎变化），回退默认目标并写回后端
        const target = getTranslateTargetLangs(engine).includes(l) ? l : defaultTargetLang(home)
        useAppStore.getState().setTranslateTargetLang(target)
        if (target !== l) ipcSetTranslationTargetLang(target).catch(() => {})
      })
  }, [refreshModels, setSelectedModel])

  // 引导或设置下载完模型后，重新检查是否可开始录音。
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    onModelDownloadProgress((p) => {
      if (['done', 'cancelled', 'error'].includes(p.stage)) void refreshModels()
    }).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [refreshModels])

  return { modelCheck, refreshModels, translationModels }
}

/** 静音、翻译和字幕开关启用时使用淡色底，保留主操作的视觉权重。 */
const SOFT_ACTIVE_BTN =
  'border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary shadow-none'

export function RecorderControls() {
  const stopPrompt = useAppStore(s => s.stopPrompt)
  const [discarding, setDiscarding] = useState(false)
  const { isRecording, isPaused, isProcessing, shutdownProgress, shutdownMessage, startRecording, stopRecording, togglePause } = useRecorder()
  const saving = isRecording && isProcessing
  const [savingEstimate, setSavingEstimate] = useState(10)
  useEffect(() => {
    if (!saving) {
      setSavingEstimate(10)
      return
    }
    return startWaitProgress(setSavingEstimate)
  }, [saving])
  const { modelCheck, refreshModels, translationModels } = useRecorderInit()
  const t = useMessages()

  const selectedModel = useAppStore((s) => s.selectedModel)
  const asrLanguage = useAppStore((s) => s.asrLanguage)
  const localModels = useAppStore((s) => s.models)
  const isMicMuted = useAppStore((s) => s.isMicMuted)
  const setMicMuted = useAppStore((s) => s.setMicMuted)
  const defaultDevices = useAppStore((s) => s.defaultDevices)
  const translateEnabled = useAppStore((s) => s.translateEnabled)
  const translateTargetLang = useAppStore((s) => s.translateTargetLang)
  const translationEngine = useAppStore((s) => s.translationEngine)
  const setTranslateEnabled = useAppStore((s) => s.setTranslateEnabled)
  const setTranslateTargetLang = useAppStore((s) => s.setTranslateTargetLang)
  const setTranslationEngine = useAppStore((s) => s.setTranslationEngine)

  const [hintDismissed, setHintDismissed] = useState(false)
  useEffect(() => {
    apiGetSettings().then((st) => setHintDismissed(!!st[MIC_HINT_DISMISSED_KEY])).catch(() => {})
  }, [])
  const dismissMicHint = () => {
    setHintDismissed(true)
    apiSaveSetting(MIC_HINT_DISMISSED_KEY, 'true').catch(() => {})
  }

  const [startError, setStartError] = useState<RecordingStartError>()
  const [subtitleVisible, setSubtitleVisible] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  // 信息卡 fixed 定位锚点（打开时按按钮位置计算一次）
  const infoBtnRef = useRef<HTMLButtonElement | null>(null)
  const [infoPos, setInfoPos] = useState<{ left: number; top: number } | null>(null)
  const [remoteEnabled, setRemoteEnabled] = useState(false)
  const home = useLanguageStore((s) => s.language)

  // 当前识别模型（录音信息区与热切换回落共用）
  const { remoteAsr } = useAsrModelOptions('realtime')
  // 录音中切换翻译模型：远程部分列出全部具体翻译模型（排除推理模型，与录音前设置弹窗同一口径）
  const remoteTranslate = useRemoteModelChoice('translate_rt', { excludeReasoning: true, usage: 'rt_translate' })

  // ── 录音中热切换流式 ASR 模型（流式↔流式：X-ASR / 远程流式）──
  const [asrSwitching, setAsrSwitching] = useState(false)
  const isRemoteAsrSelected = selectedModel === 'remote' || selectedModel.startsWith('qwen3-asr-remote')
  const currentAsrIsStreaming = isRemoteAsrSelected || selectedModel.startsWith('x-asr-')
  // 下拉选项：本地仅流式 X-ASR（SenseVoice 是 VAD 伪实时，不支持录音中切换）+ 远程流式
  const localStreamingModels = localModels.filter(
    (m) => m.name.startsWith('x-asr-') && m.status !== 'Missing'
  )
  const asrSwitchValue = isRemoteAsrSelected ? `remote:${remoteAsr.value}` : selectedModel
  const asrLanguageDisplay = asrLanguage === 'auto' ? t.recLangAuto : languageLabel(asrLanguage, home)

  // 热切换前先按「目标模型」判断语言支持。远程流式 provider 在
  // switch_streaming_asr_model 内部创建时就固化了 language；如果等切换完成后再
  // setLanguagePreference('auto')，当前会话已经用旧语言建好了，UI 与实际请求会不一致。
  const targetSupportedLanguages = (v: string): string[] => {
    if (v.startsWith('remote:')) {
      const id = v.slice('remote:'.length)
      return remoteAsr.models.find((m) => m.id === id)?.language_codes ?? []
    }
    if (v.startsWith('x-asr-')) return LOCAL_ASR_LANGUAGE_SUPPORT['x-asr'] ?? []
    return []
  }

  const handleAsrSwitch = async (v: string) => {
    if (asrSwitching) return
    const prevModel = selectedModel
    const prevRemoteId = remoteAsr.value
    const prevLanguage = useAppStore.getState().asrLanguage
    let languageReset = false
    setAsrSwitching(true)
    try {
      // 必须在持久化新模型/调用 switchAsrModel 之前完成：新 provider 创建时读的就是
      // 这个全局语言偏好。目标语言列表为空（目录未加载/模型未声明）时不冒险回落。
      const currentLanguage = prevLanguage
      const targetLanguages = targetSupportedLanguages(v)
      if (
        currentLanguage !== 'auto' &&
        targetLanguages.length > 0 &&
        !targetLanguages.includes(currentLanguage)
      ) {
        await setLanguagePreference('auto')
        useAppStore.getState().setAsrLanguage('auto')
        languageReset = true
      }
      // 先持久化新选择（后端切换命令读的就是这份配置）。
      // remoteAsr.set 内部已带 asr_mode 持久化（远端模型选择走全局 store），
      // 这里不再重复调 IPC，避免两份写入互相覆盖。
      // 但真实远程模型 id 仍随 apiSaveTranscriptConfig/switchAsrModel 显式传给后端
      // （2026-09-28 竞态修复：set 的持久化是异步的，切换命令不能赌它已落盘）。
      if (v.startsWith('remote:')) {
        const id = v.slice('remote:'.length)
        remoteAsr.set(id)
        await apiSaveTranscriptConfig('remote-qwen3-asr', 'qwen3-asr-remote', null, id)
      } else {
        await apiSaveTranscriptConfig('x-asr', v, null)
      }
      // 再触发后端热切换（录音管线不动，只重启转写子系统）
      await switchAsrModel(v.startsWith('remote:') ? v.slice('remote:'.length) : null)
      useAppStore.getState().setSelectedModel(v.startsWith('remote:') ? 'qwen3-asr-remote' : v)
      toast.success(t.recAsrSwitched)
      if (languageReset) toast.info(t.recLangResetByModel)
    } catch (e) {
      // 切换失败：回滚持久化配置与界面选择，仍在跑的旧引擎不受影响。
      // 语言也必须回滚：旧 provider 仍用切换前的语言，否则 UI 会显示 auto 但实际不是。
      if (languageReset) {
        await setLanguagePreference(prevLanguage).catch(() => {})
        useAppStore.getState().setAsrLanguage(prevLanguage)
      }
      try {
        if (prevModel === 'remote' || prevModel.startsWith('qwen3-asr-remote')) {
          if (prevRemoteId) remoteAsr.set(prevRemoteId)
          await apiSaveTranscriptConfig('remote-qwen3-asr', 'qwen3-asr-remote', null, prevRemoteId || null)
        } else {
          await apiSaveTranscriptConfig(prevModel.startsWith('x-asr-') ? 'x-asr' : 'sherpaonnx', prevModel, null)
        }
      } catch {}
      useAppStore.getState().setSelectedModel(prevModel)
      toast.error(t.recAsrSwitchFailed.replace('{error}', e instanceof Error ? e.message : String(e)))
    } finally {
      setAsrSwitching(false)
    }
  }

  useEffect(() => {
    getRemoteEnabled()
      .then(setRemoteEnabled)
      .catch(() => setRemoteEnabled(false))
  }, [])

  // 未加载完成时先显示全部引擎，加载后按已下载过滤
  const translationEngines = translationModels === null
    ? (['opus', 'hymt2'] as const)
    : availableTranslationEngines(translationModels)

  const handleSubtitleToggle = async () => {
    const next = !subtitleVisible
    setSubtitleVisible(next)
    try {
      setSubtitleVisible(await toggleSubtitleWindow())
    } catch {
      setSubtitleVisible(!next)
    }
  }

  const handleTranslateToggle = () => {
    const next = !translateEnabled
    setTranslateEnabled(next)
    ipcSetTranslationEnabled(next).catch(() => setTranslateEnabled(!next))
  }

  const handleTargetLangChange = (lang: string) => {
    const prev = translateTargetLang
    setTranslateTargetLang(lang)
    ipcSetTranslationTargetLang(lang).catch(() => setTranslateTargetLang(prev))
  }

  const handleEngineChange = (engine: TranslationEngine) => {
    const prev = translationEngine
    setTranslationEngine(engine)
    ipcSetTranslationEngine(engine).catch(() => setTranslationEngine(prev))
    // 切换引擎后若当前目标语言不再可用（如 hymt2 的日语切到 opus），回退默认目标
    if (!getTranslateTargetLangs(engine).includes(translateTargetLang)) {
      const fallback = defaultTargetLang(home)
      setTranslateTargetLang(fallback)
      ipcSetTranslationTargetLang(fallback).catch(() => {})
    }
  }

  // 翻译模型下拉：本地引擎（opus/hymt2）与自定义 API 原样；远程展开为具体模型（remote:<id>）。
  // 选远程项时先持久化远程子模型选择（全局 store，与其他使用处同步），再切引擎到 remote。
  const handleTranslateModelSelect = (v: string) => {
    if (v.startsWith('remote:')) {
      remoteTranslate.set(v.slice('remote:'.length))
      if (translationEngine !== 'remote') handleEngineChange('remote')
    } else {
      handleEngineChange(v as TranslationEngine)
    }
  }
  const translateModelValue =
    translationEngine === 'remote' ? `remote:${remoteTranslate.value}` : translationEngine
  const translateModelOptionValues = [
    ...(translationEngines.includes('opus') ? ['opus'] : []),
    ...(translationEngines.includes('hymt2') ? ['hymt2'] : []),
    ...(remoteEnabled ? remoteTranslate.models.map((m) => `remote:${m.id}`) : []),
  ]

  // 目标语言选项按引擎动态生成（全量，不排除 home）；zh/en 沿用既有文案，其余用语言名
  const targetLangOptions = getTranslateTargetLangs(translationEngine).map((code) => ({
    code,
    name:
      code === 'en'
        ? t.recTranslateToEn
        : code === 'zh'
          ? t.recTranslateToZh
          : translateTargetLangLabel(code, t),
  }))

  const modelReady = translationModels !== null && recordingModelsReady(translationModels)
  const canStart = modelCheck === 'ready' && !isProcessing

  const handleConfirmSetup = async () => {
    if (!canStart || !modelReady) return
    setStartError(undefined)
    // 兼容旧版存储的静音偏好，首次录音保持默认静音。
    try {
      const saved = localStorage.getItem('vox.recordingMicMute')
      setMicMuted(saved !== '0' && saved !== 'false')
    } catch {
      setMicMuted(true)
    }
    const error = await startRecording({ modelName: DEFAULT_ASR_MODEL, language: 'auto' })
    setStartError(error)
    if (error?.stage === 'model') void refreshModels()
  }

  const modelCheckFailed = typeof modelCheck === 'object'
  const modelMissing = modelCheck === 'ready' && !modelReady
  const issue = modelCheckFailed
    ? { title: t.recModelCheckFailed, message: t.recStartSetupHelp, detail: modelCheck.detail }
    : modelMissing
      ? { title: t.recNoModelTitle, message: t.recNoModelPost }
      : startError && {
        title: t.recStartFailed,
        message: startError.stage === 'model' ? t.recStartModelHelp
          : startError.stage === 'audio' ? t.recStartAudioHelp : t.recStartSetupHelp,
        detail: startError.detail,
      }

  const handleToggleMicMute = async () => {
    const next = !isMicMuted
    setMicMuted(next)
    try {
      await ipcSetMicMute(next)
    } catch {
      setMicMuted(!next)
    }
  }

  // 切换录音状态时收起信息展示卡
  useEffect(() => {
    setInfoOpen(false)
  }, [isRecording])

  // 打开信息卡时按按钮当前位置计算 fixed 坐标（贴按钮下方，右对齐到按钮左缘）
  useEffect(() => {
    if (!infoOpen) {
      setInfoPos(null)
      return
    }
    const rect = infoBtnRef.current?.getBoundingClientRect()
    if (rect) setInfoPos({ left: rect.left, top: rect.bottom + 4 })
  }, [infoOpen])

  // 信息展示卡数据（selectedModel 在 startRecording 时已回写为实际使用的模型）
  const isRemoteModel = selectedModel === 'remote' || selectedModel.startsWith('qwen3-asr-remote')
  const selectedRemoteAsr = remoteAsr.models.find((mm) => mm.id === remoteAsr.value)
  const infoModelDisplay = isRemoteModel
    ? selectedRemoteAsr
      ? remoteModelDisplayName(selectedRemoteAsr)
      : t.recRemoteModel
    : selectedModel === 'x-asr-960ms'
      ? t.recModelXAsr + t.mdLocalSuffix
      : selectedModel === 'sense-voice'
        ? t.recModelSenseVoice + t.mdLocalSuffix
        : selectedModel || t.recNoModel
  const infoModeLabel = isRemoteModel
    ? selectedRemoteAsr?.mode === 'streaming'
      ? t.recBadgeStreaming
      : t.recBadgeBatch
    : selectedModel.startsWith('x-asr-')
      ? t.recBadgeStreaming
      : t.recBadgeBatch
  // 支持语言：远程取网关目录下发的 languages（四段式按界面语言取段）；本地用既有文案
  const infoModelLangs = isRemoteModel
    ? pickLangSegment(selectedRemoteAsr?.languages?.trim() || '', home)
    : selectedModel.startsWith('x-asr-')
      ? t.recLangsXAsr
      : selectedModel === 'sense-voice'
        ? t.recLangsSenseVoice
        : ''
  // 模型简介：远程用网关显示名+计费说明；本地用既有介绍文案
  const infoModelDesc = isRemoteModel
    ? selectedRemoteAsr
      ? `${t.recBadgeRemote} · ${formatModelPrice(selectedRemoteAsr, t)}`
      : ''
    : selectedModel.startsWith('x-asr-')
      ? t.recXAsrDesc
      : selectedModel === 'sense-voice'
        ? t.recSenseVoiceDesc
        : ''
  const infoEngineLabel =
    translationEngine === 'opus'
      ? t.recEngineOpus
      : translationEngine === 'hymt2'
        ? t.recEngineHymt2
        : translationEngine === 'remote'
          ? t.recEngineRemote
          : t.recEngineCustomApi
  const finish = async (discard: boolean) => {
    useAppStore.setState({ stopPrompt: false })
    setDiscarding(discard)
    try {
      await stopRecording(discard)
    } finally {
      setDiscarding(false)
    }
  }

  const infoTargetLang =
    targetLangOptions.find((o) => o.code === translateTargetLang)?.name || translateTargetLang
  const infoRemoteStatus = !remoteEnabled
    ? t.recInfoRemoteDisabled
    : remoteAsr.models.length > 0
      ? t.recInfoRemoteOnline
      : t.recInfoRemoteOffline

  return (
    <div className="flex flex-col gap-3 shrink-0">
      {!isRecording && isProcessing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-5" role="status" aria-live="polite">
          <div className="flex max-w-sm items-center gap-3 rounded-xl bg-primary px-6 py-5 text-primary-foreground shadow-xl">
            <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
            <div><p className="font-semibold">{t.recPreparing}</p><p className="mt-1 text-sm">{t.recPreparingWait}</p></div>
          </div>
        </div>
      )}
      <Dialog open={isRecording && stopPrompt} onOpenChange={open => useAppStore.setState({ stopPrompt: open })}>
        <DialogContent className="max-w-sm" onOpenAutoFocus={event => {
          event.preventDefault()
          document.getElementById('save-current-recording')?.focus()
        }}>
          <DialogHeader>
            <DialogTitle>{t.recSaveQuestion}</DialogTitle>
            <DialogDescription>{t.recSaveChoiceHint}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => finish(true)}>{t.recDontSave}</Button>
            <Button id="save-current-recording" onClick={() => finish(false)}>{t.comSave}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* 主按钮 */}
      {isRecording ? (
        <Button size="sm" className="gap-2 w-[120px] font-medium px-3" onClick={() => window.dispatchEvent(new Event('request-recording-stop'))} disabled={isProcessing}>
          <Square className="h-4 w-4 fill-current" />
          {isProcessing
            ? discarding ? t.recDiscarding : `${t.recStopSaving} ${shutdownProgress === 100 ? 100 : savingEstimate}%`
            : t.recStop}
        </Button>
      ) : (
        <div className="flex w-full flex-col items-center gap-3 px-2">
          {!modelReady ? (
            <Button className="h-12 min-w-[200px] max-w-full px-6 text-base" disabled={!canStart}
              onClick={() => window.dispatchEvent(new Event('show-model-setup'))}>
              <Mic />{t.recStart}
            </Button>
          ) : <RecordingSetupDialog
            onConfirm={handleConfirmSetup}
            trigger={
              <Button className="h-12 min-w-[200px] max-w-full px-6 text-base" disabled={!canStart}>
                <Mic />
                {isProcessing ? t.recPreparing : t.recStart}
              </Button>
            }
          />}
          {modelCheck === 'checking' && !startError && (
            <p role="status" className="text-xs text-muted-foreground">{t.comLoading}</p>
          )}
          {issue && (
            <div role="alert" className="w-full max-w-md rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-medium">{issue.title}</p>
              <p className="mt-1">{issue.message}</p>
              {issue.detail && (
                <p className="mt-1 max-h-24 overflow-y-auto break-words text-xs">{issue.detail}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {(modelMissing || startError?.stage === 'model') && (
                  <Link href="/settings?tab=models" className="font-medium underline underline-offset-2">
                    {t.recNoModelLink}
                  </Link>
                )}
                {startError?.stage === 'audio' && (
                  <Link href="/settings?tab=audio" className="font-medium underline underline-offset-2">
                    {t.recAudioDevices}
                  </Link>
                )}
                {(modelMissing || modelCheckFailed) && (
                  <button type="button" onClick={() => void refreshModels()} className="font-medium underline underline-offset-2">
                    {t.comRetry}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {isRecording && isProcessing && !discarding && shutdownMessage && (
        <p className="max-w-[240px] text-xs text-muted-foreground">{shutdownMessage}</p>
      )}

      {isRecording && (
        <>
          <Button variant="outline" size="sm" className="gap-2 w-[120px] font-medium px-3" disabled={isProcessing} onClick={togglePause}>
            {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {isPaused ? t.recResume : t.recPause}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className={cn('gap-2 w-[120px] font-medium px-3', isMicMuted && SOFT_ACTIVE_BTN)}
            onClick={handleToggleMicMute}
          >
            {isMicMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {isMicMuted ? t.recMuted : t.recMute}
          </Button>
          {isMicMuted && !hintDismissed && (
            <div className="-mt-2 flex w-[120px] py-1 items-center rounded-md border border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-700 dark:bg-orange-950 dark:text-orange-200">
              <button type="button" onClick={handleToggleMicMute} className="min-w-0 flex-1 rounded-l-md pl-1 text-left text-xs leading-4 hover:bg-orange-500/15">
                {t.recMicMutedHint}
              </button>
              <button type="button" onClick={dismissMicHint} title={t.recMicMutedHintDismiss} aria-label={t.recMicMutedHintDismiss} className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-orange-500/15">
                <X className="size-4" />
              </button>
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            className={cn('gap-2 w-[120px] font-medium px-3', translateEnabled && SOFT_ACTIVE_BTN)}
            onClick={handleTranslateToggle}
            title={t.recTranslateTitle}
          >
            <Languages className="h-4 w-4" />
            {translateEnabled ? t.recTranslating : t.recTranslate}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className={cn('gap-2 w-[120px] font-medium px-3', subtitleVisible && SOFT_ACTIVE_BTN)}
            onClick={handleSubtitleToggle}
            title={t.recSubtitleTitle}
          >
            <Captions className="h-4 w-4" />
            {t.recSubtitle}
          </Button>
          {translateEnabled && (
            <div className="flex flex-col gap-1">
              <label htmlFor="translation-target" className="text-xs text-muted-foreground px-0.5">{t.recTargetLang}</label>
              <select id="translation-target"
                className="h-8 w-[120px] rounded-md border border-input bg-background px-2 text-xs shadow-sm focus:outline-none"
                value={translateTargetLang}
                onChange={(e) => handleTargetLangChange(e.target.value)}
                title={t.recTargetLang}
              >
                {targetLangOptions.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {/* 录音中热切换识别模型（仅流式模型可切；非流式录音中禁用并提示） */}
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground px-0.5">{t.recAsrSwitchLabel}</label>
            <select
              className="h-8 w-[120px] rounded-md border border-input bg-background px-2 text-xs shadow-sm focus:outline-none disabled:opacity-60"
              value={asrSwitchValue}
              disabled={asrSwitching || !currentAsrIsStreaming}
              title={currentAsrIsStreaming ? undefined : t.recAsrSwitchStreamingOnly}
              onChange={(e) => {
                const v = e.target.value
                if (v && v !== asrSwitchValue) void handleAsrSwitch(v)
              }}
            >
              {localStreamingModels.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name.startsWith('x-asr-') ? 'X-ASR' : m.name}
                  {t.mdLocalSuffix}
                </option>
              ))}
              {remoteEnabled &&
                remoteAsr.models.map((m) => (
                  <option key={m.id} value={`remote:${m.id}`}>
                    {remoteModelDisplayName(m)}
                  </option>
                ))}
              {/* 兜底：当前值不在选项里（如远程目录未加载完）时显示占位，避免 select 空白 */}
              {![...localStreamingModels.map((m) => m.name), ...remoteAsr.models.map((m) => `remote:${m.id}`)].includes(asrSwitchValue) && (
                <option value={asrSwitchValue}>{asrSwitchValue}</option>
              )}
            </select>
            {asrSwitching && <span className="text-xs text-muted-foreground px-0.5">{t.recAsrSwitching}</span>}
          </div>
          <div className="flex w-[120px] flex-col gap-1">
            <span className="px-0.5 text-xs text-muted-foreground">{t.recRecogLang}</span>
            <span className="truncate px-0.5 text-xs font-medium" title={asrLanguageDisplay}>
              {asrLanguageDisplay}
            </span>
          </div>
          {translateEnabled && (
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground px-0.5">{t.recTranslateModelLabel}</label>
              <select
                className="h-8 w-[120px] rounded-md border border-input bg-background px-2 text-xs shadow-sm focus:outline-none"
                value={translateModelValue}
                onChange={(e) => handleTranslateModelSelect(e.target.value)}
                title={t.recTranslateModelLabel}
              >
                {translationEngines.includes('opus') && <option value="opus">{t.recEngineOpus}</option>}
                {translationEngines.includes('hymt2') && <option value="hymt2">{t.recEngineHymt2}</option>}
                {/* 远程翻译模型逐个列出（display_name），不再是笼统的一个「远程模型」 */}
                {remoteEnabled && remoteTranslate.models.length > 0 && (
                  <optgroup label={t.recAsrGroupRemote}>
                    {remoteTranslate.models.map((m) => (
                      <option key={m.id} value={`remote:${m.id}`}>
                        {remoteModelDisplayName(m)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {/* 兜底：当前值不在选项里（如远程目录未加载完）时显示占位，避免 select 空白 */}
                {!translateModelOptionValues.includes(translateModelValue) && (
                  <option value={translateModelValue}>
                    {translationEngine === 'remote' ? t.recEngineRemote : translateModelValue}
                  </option>
                )}
              </select>
            </div>
          )}

          {/* 打开 Windows 音频设备设置页（仅录音中显示） */}
          <Button
            variant="outline"
            size="sm"
            className="gap-2 w-[120px] font-medium px-3"
            title={t.recOpenSoundTitle}
            onClick={() => openSystemSoundSettings().catch(() => {})}
          >
            <Speaker className="h-4 w-4" />
            {t.recAudioDevices}
          </Button>
        </>
      )}

      {/* 信息展示：录音开始后才出现，固定排在所有控制按钮最下面；悬浮卡显示当前会话详情。
          用 Portal 挂到 body（fixed 定位）——左栏容器是 overflow-y-auto，
          旧 absolute 方案超出栏宽的部分会被整体裁剪（2026-09-17 用户反馈「展示区域不全」的根因）。 */}
      {isRecording && (
        <div className="relative">
          <Button
            ref={infoBtnRef}
            variant="ghost"
            size="sm"
            className={cn(
              'gap-1.5 w-[120px] justify-start px-3 text-xs text-muted-foreground',
              infoOpen && 'bg-accent text-foreground'
            )}
            onClick={() => setInfoOpen((v) => !v)}
          >
            <Info className="h-3.5 w-3.5" />
            {t.recInfoToggle}
          </Button>
          {infoOpen && infoPos && createPortal(
            <div
              className="fixed z-[100] w-[280px] space-y-2 rounded-md border bg-popover p-3 text-[11px] text-muted-foreground shadow-xl"
              style={{ left: infoPos.left, top: infoPos.top }}
            >
              {/* 语音识别：模型名 + 流式/非流式 + 支持语言 + 模型简介 */}
              <div className="space-y-0.5">
                <p>
                  <span className="font-medium text-foreground">{t.recLabelAsr}</span>
                  {infoModelDisplay} · {infoModeLabel}
                </p>
                {infoModelLangs && (
                  <p className="text-muted-foreground/80">
                    <span className="font-medium text-foreground">{t.recLabelLangs}</span>
                    {infoModelLangs}
                  </p>
                )}
                {infoModelDesc && <p className="leading-relaxed text-muted-foreground/70">{infoModelDesc}</p>}
              </div>
              <div className="border-t border-border/50" />
              <p>
                <span className="font-medium text-foreground">{t.recTranslate}: </span>
                {translateEnabled ? `${infoEngineLabel} · ${infoTargetLang}` : t.recInfoTranslateOff}
              </p>
              <p className="break-all" title={defaultDevices.microphone || t.recNoDevice}>
                <span className="font-medium text-foreground">{t.recLabelMic}</span>
                {defaultDevices.microphone || t.recNoDevice}
              </p>
              <p className="break-all" title={defaultDevices.speaker || t.recNoDevice}>
                <span className="font-medium text-foreground">{t.recLabelSpeaker}</span>
                {defaultDevices.speaker || t.recNoDevice}
              </p>
              <p>
                <span className="font-medium text-foreground">{t.recInfoRemoteLabel}: </span>
                {infoRemoteStatus}
              </p>
            </div>,
            document.body
          )}
        </div>
      )}
    </div>
  )
}

/** 单路迷你电平条（原始 RMS，开方缩放便于观察） */
/**
 * 单路电平条。muted=true 时进入「已静音」外观：
 *   整体压暗 + 灰白 45° 斜纹铺满 + MicOff 图标。
 * 为什么用斜纹而不是单纯变色：变色在深色主题下容易被误读成「音量小」，
 * 斜纹是通用的「已屏蔽」符号语言，12px 宽度下也能一眼区分（2026-09-30 用户要求）。
 */
function LevelMeter({
  label,
  value,
  title,
  muted = false,
}: {
  label: string
  value: number
  title: string
  muted?: boolean
}) {
  const h = Math.min(1, Math.sqrt(Math.max(0, value)) * 1.5)
  return (
    <div className={cn('flex items-center gap-1', muted && 'opacity-60')} title={title}>
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <div className="h-5 w-1.5 rounded-sm bg-muted overflow-hidden flex flex-col-reverse">
        {muted ? (
          // 满格斜纹：表示「这条路被切断了」，与音量大小无关
          <div
            className="w-full"
            style={{
              height: '100%',
              backgroundImage:
                'repeating-linear-gradient(45deg, rgba(115,115,125,0.75) 0 2px, rgba(0,0,0,0) 2px 4px)',
            }}
          />
        ) : (
          <div className="w-full bg-primary transition-[height] duration-75" style={{ height: `${h * 100}%` }} />
        )}
      </div>
      {muted && <MicOff className="h-3 w-3 shrink-0 text-primary" />}
    </div>
  )
}

/** 用户点过「不再显示」后置 true，之后不再展示麦克风静音提示 */
const MIC_HINT_DISMISSED_KEY = 'recorder.micHintDismissed'

/**
 * 录音中「连续没有声音」提醒（后端 simple_level_monitor 检测，30 秒无声推一次、
 * 有声音后推 cleared）。以前录了 9 分钟全是静音界面也毫无提示，用户只能事后发现没字。
 */
function useSilenceWarning() {
  const [warning, setWarning] = useState<SilenceWarning | null>(null)

  useEffect(() => {
    let disposed = false
    const unlistens: Array<() => void> = []
    const keep = (p: Promise<() => void>) =>
      p.then((fn) => (disposed ? fn() : unlistens.push(fn))).catch(() => {})
    keep(onAudioSilenceWarning((w) => setWarning(w)))
    keep(onAudioSilenceCleared(() => setWarning(null)))
    return () => {
      disposed = true
      unlistens.forEach((fn) => fn())
    }
  }, [])

  return { warning, dismiss: () => setWarning(null) }
}

function SilenceWarningBanner({
  warning,
  isMicMuted,
  onUnmute,
  onDismiss,
}: {
  warning: SilenceWarning
  isMicMuted: boolean
  onUnmute: () => void
  onDismiss: () => void
}) {
  const t = useMessages()
  const playing = warning.playing_device
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div className="min-w-0 flex-1 space-y-0.5 text-xs leading-relaxed">
        <div className="font-medium">
          {t.recSilenceTitle.replaceAll('{n}', String(warning.silent_secs))}
        </div>
        <div>{t.recSilenceBody}</div>
        {playing && (
          <div>
            {t.recSilencePlayingHint
              .replaceAll('{dev}', playing)
              .replaceAll('{sys}', warning.system_device ?? '')}
          </div>
        )}
        {isMicMuted ? (
          <div>{t.recSilenceMicMuted}</div>
        ) : (
          warning.mic_device && (
            <div>{t.recSilenceMicNoSignal.replaceAll('{mic}', warning.mic_device)}</div>
          )
        )}
      </div>
      <div className="flex shrink-0 flex-col items-stretch gap-1">
        <button
          type="button"
          className="whitespace-nowrap rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] hover:bg-amber-100"
          onClick={() => openSystemSoundSettings().catch(() => {})}
        >
          {t.recSoundSettings}
        </button>
        {isMicMuted && (
          <button
            type="button"
            className="whitespace-nowrap rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] hover:bg-amber-100"
            onClick={onUnmute}
          >
            {t.recSilenceUnmute}
          </button>
        )}
        <button
          type="button"
          className="whitespace-nowrap rounded px-2 py-0.5 text-[11px] text-amber-700 hover:bg-amber-100"
          onClick={onDismiss}
        >
          {t.recSilenceDismiss}
        </button>
      </div>
    </div>
  )
}

/** 右栏上方的录音计时、双路电平和实时频谱。 */
export function RecorderInfo() {
  const isPaused = useAppStore((s) => s.isPaused)
  const recordingDuration = useAppStore((s) => s.recordingDuration)
  const audioLevels = useAppStore((s) => s.audioLevels)
  const isMicMuted = useAppStore((s) => s.isMicMuted)
  const setMicMuted = useAppStore((s) => s.setMicMuted)
  const t = useMessages()
  useAudioLevel()
  const silence = useSilenceWarning()

  /** 点提示语直接取消静音（省得用户去找按钮）。失败则回滚，避免状态与后端不一致。 */
  const handleUnmuteMic = async () => {
    setMicMuted(false)
    try {
      await ipcSetMicMute(false)
    } catch {
      setMicMuted(true)
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
    <div className="flex gap-3 items-center h-8 w-full">
      <span className="sh-rec-dot text-primary shrink-0" />
      <span className="font-mono text-2xl font-semibold tracking-wider leading-none tabular-nums">
        {formatDuration(recordingDuration)}
      </span>
      {isPaused && <Badge variant="warning">{t.recPaused}</Badge>}
      {/* 顺序：系统音频在左、麦克风在右 —— 这样静音提示紧挨着麦克风条（2026-09-30 用户要求） */}
      <div className="flex items-center gap-2 shrink-0">
        <LevelMeter label={t.recSysShort} value={audioLevels.system} title={t.recSysLevelTitle} />
        <LevelMeter
          label={t.recMicShort}
          value={audioLevels.mic}
          title={isMicMuted ? t.recMuted : t.recMicLevelTitle}
          muted={isMicMuted}
        />
      </div>
      {/* 能量条：ml-auto 整体靠右与计时/指示灯拉开间距；flex-1 加宽、max-w 限宽、min-w 防窄窗口溢出 */}
      <div className="ml-auto flex-1 min-w-[100px] max-w-[380px] h-full rounded-md border bg-muted/40 px-1.5 py-0.5">
        <AudioSpectrumBars />
      </div>
    </div>
    {silence.warning && (
      <SilenceWarningBanner
        warning={silence.warning}
        isMicMuted={isMicMuted}
        onUnmute={handleUnmuteMic}
        onDismiss={silence.dismiss}
      />
    )}
    </div>
  )
}
