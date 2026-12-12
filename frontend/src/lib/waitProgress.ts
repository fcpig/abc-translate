// 仅估算等待进度，60 秒后保持 99%，实际完成由后端通知。
export function waitProgress(seconds: number) {
  const t = Math.min(60, Math.max(0, seconds))
  return Math.floor(10 + 267 * t / (60 + 2 * t))
}

export function startWaitProgress(update: (percent: number) => void) {
  const start = performance.now()
  update(10)
  const timer = window.setInterval(() => {
    const percent = waitProgress((performance.now() - start) / 1000)
    update(percent)
    if (percent === 99) window.clearInterval(timer)
  }, 500)
  return () => window.clearInterval(timer)
}
