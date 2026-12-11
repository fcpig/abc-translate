'use client'

import type { ReactElement } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useMessages } from '@/i18n/useMessages'

interface RecordingSetupDialogProps {
  trigger: ReactElement
  onConfirm: () => void
}

export function RecordingSetupDialog({ trigger, onConfirm }: RecordingSetupDialogProps) {
  const t = useMessages()

  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="w-[calc(100%-2rem)] max-w-sm" hideClose>
        <DialogHeader>
          <DialogTitle>{t.recSetupTitle}</DialogTitle>
          <DialogDescription>{t.recSetupDesc}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:space-x-0">
          <DialogClose asChild>
            <Button variant="outline">{t.comCancel}</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button onClick={onConfirm}>{t.recConfirmStart}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
