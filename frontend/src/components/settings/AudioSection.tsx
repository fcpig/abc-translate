'use client'

import { useEffect, useState } from 'react'
import { getDefaultAudioDevices, openSystemSoundSettings, listAudioDevices, sherpaOnnxGetModels } from '@/services/ipc'
import type { AudioDevice, DefaultDevicesInfo } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsSection } from './SettingsSection'
import { useMessages } from '@/i18n/useMessages'
import { useAppStore } from '@/state'
import { useAsrModelOptions } from '@/components/models/AsrModelPicker'
import { AudioTestDialog } from '@/components/recorder/AudioTestDialog'
import { REMOTE_ASR_PLACEHOLDER } from '@/hooks/useRecorder'

export function AudioSection() {
  const t = useMessages()
  const [devices, setDevices] = useState<DefaultDevicesInfo>({ microphone: null, speaker: null })
  const [testOpen, setTestOpen] = useState(false)
  const [testDevices, setTestDevices] = useState<AudioDevice[]>([])
  const [testModel, setTestModel] = useState('')
  const [testMic, setTestMic] = useState('')
  const [testSpeaker, setTestSpeaker] = useState('')
  const { defaultChoice, isValid, label, remoteAsr } = useAsrModelOptions('realtime')
  const activeTestModel = isValid(testModel) ? testModel : defaultChoice()
  const isRecording = useAppStore((s) => s.isRecording)
  const isProcessing = useAppStore((s) => s.isProcessing)

  const openAudioTest = () => {
    sherpaOnnxGetModels().then(useAppStore.getState().setModels).catch(() => {})
    listAudioDevices().then((devices) => setTestDevices(devices ?? [])).catch(() => setTestDevices([]))
    setTestOpen(true)
  }

  useEffect(() => {
    getDefaultAudioDevices()
      // 后端异常/返回 null 时保持空对象——直接 setDevices(null) 会让下方
      // devices.microphone 渲染期抛 TypeError，整个 tab 进错误边界
      .then((d) => setDevices(d ?? { microphone: null, speaker: null }))
      .catch(() => {})
  }, [])

  return (
    <SettingsSection title={t.setAudio}>
      <div className="flex gap-4">
        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t.setMicrophone}</span>
          <Input readOnly value={devices.microphone || t.setNoDevice} />
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t.setSystemAudio}</span>
          <Input readOnly value={devices.speaker || t.setNoDevice} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => openSystemSoundSettings().catch(() => {})}>
          {t.setOpenSoundSettings}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t.setDeviceHint}
        </span>
        <Button variant="outline" onClick={openAudioTest} disabled={isRecording || isProcessing}>
          {t.recAudioSelfTest}
        </Button>
      </div>
      <AudioTestDialog
        open={testOpen}
        onOpenChange={setTestOpen}
        modelName={activeTestModel === 'remote' ? REMOTE_ASR_PLACEHOLDER : activeTestModel}
        modelDisplayName={label(activeTestModel)}
        asrValue={activeTestModel}
        onAsrChange={setTestModel}
        remoteAsrValue={remoteAsr.value}
        onRemoteAsrChange={remoteAsr.set}
        devices={testDevices}
        micDevice={testMic}
        systemDevice={testSpeaker}
        onMicDeviceChange={setTestMic}
        onSystemDeviceChange={setTestSpeaker}
      />
    </SettingsSection>
  )
}
