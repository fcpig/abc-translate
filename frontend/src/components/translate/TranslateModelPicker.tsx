'use client'

import { useEffect, useState } from 'react'
import { HardDrive } from 'lucide-react'
import { getDownloadableModels } from '@/services/ipc'
import { useMessages } from '@/i18n/useMessages'
import { availableTranslationEngines } from '@/lib/translationEngines'
import { ModelSelectCard } from '@/components/models/ModelSelectCard'
import type { DownloadableModelInfo, TranslationEngine } from '@/types'

interface TranslateModelPickerProps {
  engine: TranslationEngine
  onChange: (engine: 'opus' | 'hymt2') => void
}

export function TranslateModelPicker({ engine, onChange }: TranslateModelPickerProps) {
  const t = useMessages()
  const [translationModels, setTranslationModels] = useState<DownloadableModelInfo[] | null>(null)

  useEffect(() => {
    getDownloadableModels()
      .then(setTranslationModels)
      .catch(() => setTranslationModels([]))
  }, [])

  const localEngines = translationModels === null ? [] : availableTranslationEngines(translationModels)
  if (translationModels === null) return <p className="text-sm text-muted-foreground">{t.comLoading}</p>
  if (localEngines.length === 0) return <p className="text-sm text-muted-foreground">{t.trModelMissingTitle}</p>

  return (
    <div className="flex flex-col gap-3">
      {/* 本地引擎组 */}
      {localEngines.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5" />
            {t.recAsrGroupLocal}
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal">{t.recBadgeLocalFree}</span>
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {localEngines.includes('opus') && (
              <ModelSelectCard
                title={`OPUS-MT${t.mdLocalSuffix}`}
                description={t.trOpusDesc}
                badges={[{ text: t.recBadgeLocalFree, tone: 'local' }]}
                active={engine === 'opus'}
                onClick={() => onChange('opus')}
              />
            )}
            {localEngines.includes('hymt2') && (
              <ModelSelectCard
                title={`Hy-MT3 Q4_K_M${t.mdLocalSuffix}`}
                description={t.trHymt2Desc}
                badges={[{ text: t.recBadgeLocalFree, tone: 'local' }]}
                active={engine === 'hymt2'}
                onClick={() => onChange('hymt2')}
              />
            )}
          </div>
        </div>
      )}

    </div>
  )
}
