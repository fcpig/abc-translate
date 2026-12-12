import { useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { UnlistenFn } from '@tauri-apps/api/event'
import { useAppStore } from '@/state'
import {
  startRecording as ipcStartRecording,
  stopRecording as ipcStopRecording,
  pauseRecording as ipcPauseRecording,
  resumeRecording as ipcResumeRecording,
  onRecordingStarted,
  onRecordingStopped,
  onRecordingPaused,
  onRecordingResumed,
  onRecordingShutdownProgress,
  onMicMuteChanged,
  onDefaultDeviceChanged,
  onWaitingForAudioDevice,
  apiSaveTranscriptConfig,
  sherpaOnnxLoadModel,
  getRecordingState,
  setLanguagePreference,
  setMicMute as ipcSetMicMute,
} from '@/services/ipc'
import { useMessages } from '@/i18n/useMessages'
import { useRemoteModelChoiceStore } from '@/stores/remoteModelChoiceStore'
import { recordDiagEvent } from '@/lib/frontendDiag'
import { markRecordingStart, markRecordingStop } from '@/lib/lastRecordingWindow'
import { DEFAULT_LOCAL_MODELS } from '@/lib/modelDisplay'
import { toast } from 'sonner'

export const DEFAULT_ASR_MODEL = DEFAULT_LOCAL_MODELS.asr

/** 「远程模型」在前端的占位名。真实远程模型 id 由 useRemoteModelChoice 解析，
 *  这里只是让 UI 有一个稳定的「走远程」标记（后端识别 qwen3-asr-remote 前缀）。 */
export const REMOTE_ASR_PLACEHOLDER = 'qwen3-asr-remote'

function generateRecordingTitle(base: string): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${base}_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`
}

export interface StartOptions {
  modelName: string
  micDeviceName?: string | null
  systemDeviceName?: string | null
  language?: string
}

export interface RecordingStartError {
  stage: 'model' | 'setup' | 'audio'
  detail: string
}

export function useRecorder() {
  const router = useRouter()
  const {
    isRecording,
    isPaused,
    isProcessing,
    shutdownProgress,
    shutdownStage,
    setRecording,
    setPaused,
    setProcessing,
    clearTranscripts,
    setMeetingName,
    setMeetingFolderPath,
    setAsrModelStatus,
    setAsrLanguage,
    setMicMuted,
    setDefaultDevices,
    setLatestRecordingId,
    setShutdownProgress,
  } = useAppStore()

  // 事件监听只在挂载时注册一次，用 ref 让回调始终拿到当前语言的文案
  const t = useMessages()
  const tRef = useRef(t)
  useEffect(() => {
    tRef.current = t
  })

  const unlisteners = useRef<UnlistenFn[]>([])
  const startingRef = useRef(false)
  const stopFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 停止收尾进度在全局 AppState，切页后返回仍与后端生命周期一致。

  const clearStopFallback = useCallback(() => {
    if (stopFallbackRef.current) {
      clearTimeout(stopFallbackRef.current)
      stopFallbackRef.current = null
    }
  }, [])

  useEffect(() => {
    let disposed = false
    const registerEvents = async () => {
      const u1 = await onRecordingStarted((payload) => {
        setAsrLanguage(payload.language || 'auto')
        markRecordingStart()
        recordDiagEvent('recording_started')
        setRecording(true)
        setProcessing(false)
        // set_mic_mute 需要活动录音：录音管理器已就绪后，把开始前的静音选择
        // （子窗口与主窗口共享的 store 状态）下发到音频管线
        const muted = useAppStore.getState().isMicMuted
        ipcSetMicMute(muted).catch(() => {})
      })

      const u2 = await onRecordingStopped((payload) => {
        clearStopFallback()
        markRecordingStop()
        recordDiagEvent('recording_stopped')
        setShutdownProgress(null)
        setRecording(false)
        setPaused(false)
        setProcessing(false)
        if (payload.folder_path) setMeetingFolderPath(payload.folder_path)

        // 清屏仅影响展示。历史以 Rust 已提交的录音为准。
        if (!payload.recording_id) {
          toast.error(tRef.current.recSaveFailed, { description: payload.error ?? undefined })
          return
        }
        setLatestRecordingId(payload.recording_id)
        if (payload.status === 'recoverable') {
          toast.warning(tRef.current.recAudioRecoverable, { duration: 10000 })
        } else if (payload.status === 'completed') {
          toast.success(tRef.current.recSavedToHistory)
        } else {
          toast.error(tRef.current.recAudioSaveError, { duration: 10000 })
        }
        setTimeout(() => router.push('/history'), 400)
      })

      const u3 = await onRecordingPaused(() => setPaused(true))
      const u4 = await onRecordingResumed(() => setPaused(false))
      const u5 = await onMicMuteChanged((payload) => setMicMuted(payload.muted))
      const u6 = await onDefaultDeviceChanged((payload) => {
        setDefaultDevices({
          microphone: payload.microphone ?? null,
          speaker: payload.system_audio ?? null,
        })
        const m = tRef.current
        toast.info(m.recDeviceSwitched, {
          description: m.recDeviceSwitchedDesc
            .replace('{mic}', payload.microphone ?? m.recNone)
            .replace('{sys}', payload.system_audio ?? m.recNone),
        })
      })
      const u7 = await onWaitingForAudioDevice(() => {
        toast.warning(tRef.current.recDeviceDisconnected, {
          description: tRef.current.recWaitingForDevice,
          duration: 5000,
        })
      })
      const u8 = await onRecordingShutdownProgress((p) => {
        // 停止收尾进度（2026-10-16，A2）：按钮显示「正在保存… N%」。
        // stage=complete 或 recording-stopped 到达时清空。
        if (p.stage === 'complete') setShutdownProgress(null)
        else setShutdownProgress(typeof p.progress === 'number' ? p.progress : null, p.stage)
      })
      // 若在 await 注册过程中组件已卸载，立即释放已注册的监听，避免泄漏
      if (disposed) {
        const arr = [u1, u2, u3, u4, u5, u6, u7, u8]
        arr.forEach((u) => { try { u() } catch {} })
        return
      }
      unlisteners.current = [u1, u2, u3, u4, u5, u6, u7, u8]

      // 与后端同步状态（防止组件重挂载后丢失事件）
      try {
        const state = await getRecordingState()
        setRecording(!!state.is_recording)
        setPaused(!!state.is_paused)
        if (state.is_stopping) setProcessing(true)
        else if (!state.is_recording && !state.is_active) setProcessing(false)
      } catch (e) {
        console.warn('[useRecorder] 状态同步失败:', e)
      }
    }
    registerEvents()
    return () => {
      disposed = true
      unlisteners.current.forEach((u) => {
        try {
          u()
        } catch {
          // 忽略重复 unlisten 的竞态错误
        }
      })
      unlisteners.current = []
      clearStopFallback()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 按本次模型和设备配置开始录音，将失败阶段交给录音页展示。 */
  const startRecording = useCallback(
    async (options: StartOptions): Promise<RecordingStartError | undefined> => {
      if (startingRef.current) return
      startingRef.current = true
      setProcessing(true)
      setAsrModelStatus('loading')
      let stage: RecordingStartError['stage'] = 'setup'
      try {
        let modelToUse = options.modelName || DEFAULT_ASR_MODEL
        // 前端「远程模型」占位名统一映射到后端识别的 qwen3-asr-remote
        if (modelToUse === 'remote') {
          modelToUse = 'qwen3-asr-remote'
        }
        // 远程时把「当前真实选择」一并传给后端（2026-09-28 竞态修复）：
        // 全局 store 是前端唯一权威内存副本，选择器改选后这里立刻能读到，
        // 而后端 remote_asr_config.json 的异步持久化可能还没落盘 ——
        // 不显式传，引擎会拿旧模型跑整场录音（UI 显示与计费模型对不上）。
        const isRemoteModel = modelToUse.startsWith('qwen3-asr-remote')
        const remoteAsrModel = isRemoteModel
          ? useRemoteModelChoiceStore.getState().values.asr || null
          : null

        // 先写语言偏好：SenseVoice 引擎在模型加载时读取该偏好构造识别器
        if (options.language) {
          await setLanguagePreference(options.language)
        }
        stage = 'model'
        await sherpaOnnxLoadModel(modelToUse)
        stage = 'setup'
        await apiSaveTranscriptConfig(
          modelToUse.startsWith('x-asr-')
            ? 'x-asr'
            : isRemoteModel
              ? 'remote-qwen3-asr'
              : 'sherpaonnx',
          modelToUse,
          null,
          remoteAsrModel
        )
        setAsrModelStatus('loaded')
        // 回写实际使用的模型名，保持左侧栏信息框显示与当前引擎一致
        useAppStore.getState().setSelectedModel(modelToUse)

        const title = generateRecordingTitle(tRef.current.recDefaultTitle)
        setMeetingName(title)
        stage = 'audio'
        clearTranscripts()
        await ipcStartRecording(title, options.micDeviceName, options.systemDeviceName)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        setRecording(false)
        setProcessing(false)
        setAsrModelStatus(stage === 'audio' ? 'loaded' : 'error')
        return { stage, detail: msg }
      } finally {
        startingRef.current = false
      }
    },
    [setProcessing, setAsrModelStatus, setMeetingName, clearTranscripts, setRecording]
  )

  const stopRecording = useCallback(async () => {
    clearStopFallback()
    recordDiagEvent('stop_clicked')
    // 硬兜底定时器必须在 await **之前**启动（2026-10-16，A2/C8 —— P1-③ 第 4 项）：
    // 后端停止流程最长可能走 ~30s（等转写收尾 + drain 翻译 + 补译总预算 + 保存合并），
    // 旧实现把定时器放在 await 之后，等待期间它根本不存在 —— 界面永远灰着停在
    // 「停止录音」，用户以为死机（10-13 关窗事故的直接观感）。
    stopFallbackRef.current = setTimeout(() => {
      stopFallbackRef.current = null
      // 只提示，不解除 processing：后端仍在 stopping/saving 时禁止重复停止或新录音。
      recordDiagEvent('stop_fallback_fired')
      toast.warning(tRef.current.recStopStillSaving, { duration: 8000 })
    }, 15000)
    try {
      setProcessing(true)
      // 停止录音不需要保存路径（数据由 Rust 侧落盘到会议目录）。
      // 这里**必须**传空串：旧代码传 POSIX 占位符 '/dev/null'，在 Windows 上它是
      // 「驱动器相对路径」，Rust 侧取 parent() 得到 `\dev` → 每次停止录音都会在盘根
      // 创建多余的 C:\dev 目录（盘根不可写时还会让已经成功的停止动作报错）。
      await ipcStopRecording('')
      setAsrModelStatus('idle')
      // 正常路径由 recording-stopped 事件清定时器（这里不再补第二个 15s 定时器）
    } catch (e) {
      clearStopFallback()
      setShutdownProgress(null)
      console.error('停止录音失败:', e)
      setProcessing(false)
      toast.error(tRef.current.recStopFailed, { description: e instanceof Error ? e.message : String(e) })
    }
  }, [setProcessing, setAsrModelStatus, clearStopFallback])

  const togglePause = useCallback(async () => {
    try {
      if (isPaused) {
        await ipcResumeRecording()
      } else {
        await ipcPauseRecording()
      }
    } catch (e) {
      toast.error(tRef.current.recActionFailed, { description: e instanceof Error ? e.message : String(e) })
    }
  }, [isPaused])

  const shutdownMessage = shutdownStage === 'finishing_translations'
    ? t.recStopTranslations
    : shutdownStage === 'finalizing'
      ? t.recStopFinalizing
      : null

  return { isRecording, isPaused, isProcessing, shutdownProgress, shutdownMessage, startRecording, stopRecording, togglePause }
}

/** 录音计时：每秒以 Rust 侧真实时长为准（active_duration 已扣除暂停，采样时钟驱动）。
 *  不在前端数 tick —— 窗口被遮挡/最小化时 WebView 会节流 setInterval，朴素计数会越落越慢；
 *  轮询真值即使被节流，下一次触发也会自动对齐。 */
export function useRecordingTimer() {
  const isRecording = useAppStore((s) => s.isRecording)
  const setRecordingDuration = useAppStore((s) => s.setRecordingDuration)

  useEffect(() => {
    if (!isRecording) {
      setRecordingDuration(0)
      return
    }
    const tick = () => {
      getRecordingState()
        .then((st) => {
          const secs = st.active_duration ?? st.recording_duration
          if (secs != null) setRecordingDuration(Math.floor(secs))
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [isRecording, setRecordingDuration])
}
