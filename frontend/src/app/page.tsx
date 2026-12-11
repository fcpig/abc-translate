'use client'

import { RecorderControls, RecorderInfo } from '@/components/recorder/RecorderPanel'
import { TranscriptPanel } from '@/components/recorder/TranscriptPanel'
import { FloatingBallToggle } from '@/components/FloatingBallToggle'
import { useAppStore } from '@/state'
import { cn } from '@/lib/utils'

export default function HomePage() {
  const isRecording = useAppStore((s) => s.isRecording)

  return (
    <div className={cn('relative grid h-full bg-background', isRecording
      ? 'grid-cols-[auto_minmax(0,1fr)]'
      : 'grid-rows-[auto_minmax(0,1fr)]')}>
      <div className={cn('px-5 pb-2', isRecording
        ? 'overflow-y-auto pt-8 custom-scrollbar'
        : 'pt-16')}>
        <RecorderControls />
      </div>

      <div className={cn('flex min-h-0 flex-col pr-5 pb-5', !isRecording && 'pl-5')}>
        <div className={cn('flex items-start gap-3', isRecording
          ? 'shrink-0 justify-between pt-8 pb-3'
          : 'absolute right-5 top-5')}>
          {isRecording && <div className="min-w-0 flex-1"><RecorderInfo /></div>}
          <FloatingBallToggle />
        </div>
        <TranscriptPanel />
      </div>
    </div>
  )
}
