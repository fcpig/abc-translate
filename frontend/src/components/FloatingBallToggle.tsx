'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMessages } from '@/i18n/useMessages'
import { toggleFloatingBall, getFloatingBallState, onFloatingBallState } from '@/services/ipc'

/** 悬浮球开关：小圆点 + 文字，点亮表示悬浮球当前可见（启动默认显示）。
 *  放在实时转录页信息行右侧（顶栏已拥挤，见 AppShell 历史）。 */
export function FloatingBallToggle() {
  const [on, setOn] = useState(true)
  const [hintDismissed, setHintDismissed] = useState(false)
  const t = useMessages()

  // 初始同步一次真实可见性，并监听 Rust 侧广播（悬浮球菜单「隐藏」/窗口销毁时联动熄灭）
  useEffect(() => {
    getFloatingBallState().then(setOn).catch(() => {})
    let unlisten: (() => void) | undefined
    onFloatingBallState((payload) => {
      setOn(payload.visible)
      if (!payload.visible) setHintDismissed(false)
    })
      .then((fn) => { unlisten = fn })
      .catch(() => {})
    return () => { unlisten?.() }
  }, [])

  const toggle = async () => {
    try {
      const visible = await toggleFloatingBall()
      setOn(visible)
      if (!visible) setHintDismissed(false)
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex items-center gap-2">
      {!on && !hintDismissed && (
        <div className="flex max-w-[260px] items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground" role="status" aria-live="polite">
          <span>{t.floatingBallHiddenHint}</span>
          <button type="button" onClick={() => setHintDismissed(true)} aria-label={t.comClose} className="shrink-0 rounded p-1 hover:bg-primary/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="h-8 px-2 gap-1.5 text-xs shrink-0"
        onClick={toggle}
        title={on ? t.floatingBallHide : t.floatingBallShow}
      >
        <span
          className={`inline-block w-2.5 h-2.5 rounded-full transition-colors ${
            on ? 'bg-primary' : 'border border-muted-foreground/50'
          }`}
        />
        {t.floatingBall}
      </Button>
    </div>
  )
}
