'use client'

import Link from 'next/link'
import { Settings2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useMessages } from '@/i18n/useMessages'
import { TranslateModelPicker } from './TranslateModelPicker'
import type { TranslationEngine } from '@/types'

interface ModelPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  engine: TranslationEngine
  onChange: (engine: 'opus' | 'hymt2') => void
}

export function ModelPickerDialog({ open, onOpenChange, engine, onChange }: ModelPickerDialogProps) {
  const t = useMessages()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[80vh] overflow-y-auto custom-scrollbar">
        <DialogHeader>
          <DialogTitle>{t.trPickModel}</DialogTitle>
        </DialogHeader>

        <TranslateModelPicker
          engine={engine}
          onChange={(next) => {
            onChange(next)
            onOpenChange(false)
          }}
        />

        <div className="flex justify-end border-t pt-3">
          <Link
            href="/settings?tab=models#models-translate"
            onClick={() => onOpenChange(false)}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {t.setGroupTranslate}
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  )
}
