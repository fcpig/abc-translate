'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, Copy, Check, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { Button } from '@/components/ui/button'
import { translateText, getTranslationEngine, getTranslationTargetLang, setTranslationTargetLang as ipcSetTranslationTargetLang, setTranslationHomeLang, onTranslateTextStream } from '@/services/ipc'
import { useTranslatePageStore } from '@/stores/translatePageStore'
import { useLanguageStore } from '@/stores/languageStore'
import { detectSpokenLanguage } from '@/lib/spokenLanguage'
import { useMessages } from '@/i18n/useMessages'
import { getTranslateTargetLangs, translateTargetLangLabel, defaultTargetLang } from '@/lib/translateTargetLangs'
import type { TranslationEngine } from '@/types'

export default function TranslatePage() {
  const t = useMessages()
  // 输入/输出放在全局 store，切换页面后返回不丢失
  const input = useTranslatePageStore((s) => s.input)
  const output = useTranslatePageStore((s) => s.output)
  const targetLang = useTranslatePageStore((s) => s.targetLang)
  const sourceLang = useTranslatePageStore((s) => s.sourceLang)
  const setInput = useTranslatePageStore((s) => s.setInput)
  const setOutput = useTranslatePageStore((s) => s.setOutput)
  const setTargetLang = useTranslatePageStore((s) => s.setTargetLang)
  const setSourceLang = useTranslatePageStore((s) => s.setSourceLang)

  const [translating, setTranslating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [modelMissing, setModelMissing] = useState(false)
  const [engine, setEngine] = useState<TranslationEngine>('opus')

  // 请求代际：取消时 +1，迟到结果比对不一致则丢弃
  const requestIdRef = useRef(0)
  // 当前流式请求的 request_id：匹配才接受 delta，取消/结束后置空
  const streamRequestIdRef = useRef<string | null>(null)
  // 翻译前的旧输出：取消/失败时恢复
  const prevOutputRef = useRef('')

  // 同步后端翻译引擎与目标语言（内存态，不做持久化）：
  // 先按当前 UI 语言设置 home，再读 target；返回值非法时回退默认目标并写回后端
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const home = useLanguageStore.getState().language
      const engine = await getTranslationEngine().catch(() => 'opus' as TranslationEngine)
      if (cancelled) return
      setEngine(engine)
      await setTranslationHomeLang(home).catch(() => {})
      const l = await getTranslationTargetLang().catch(() => null)
      if (cancelled || l === null) return
      const target = getTranslateTargetLangs(engine).includes(l) ? l : defaultTargetLang(home)
      setTargetLang(target)
      if (target !== l) ipcSetTranslationTargetLang(target).catch(() => {})
    })()
    return () => {
      cancelled = true
    }
  }, [setTargetLang])

  // 订阅 translate-text-stream：匹配的 delta 追加到输出区（opus 引擎不发此事件）
  useEffect(() => {
    let unlisten: UnlistenFn | null = null
    let cancelled = false
    onTranslateTextStream((e) => {
      if (e.request_id !== streamRequestIdRef.current) return
      setOutput(useTranslatePageStore.getState().output + e.delta)
    }).then((fn) => {
      if (cancelled) fn()
      else unlisten = fn
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [setOutput])

  const handleTargetLangChange = useCallback((lang: string) => {
    const prev = useTranslatePageStore.getState().targetLang
    setTargetLang(lang)
    ipcSetTranslationTargetLang(lang).catch(() => setTargetLang(prev))
  }, [setTargetLang])

  // 目标语言选项按引擎动态生成（全量，不排除 home；源语言==目标语言时后端返回原文）
  const targetLangOptions = useMemo(
    () =>
      getTranslateTargetLangs(engine).map((code) => ({
        code,
        name: translateTargetLangLabel(code, t),
      })),
    [engine, t]
  )

  const detectedSourceLang = useMemo(() => detectSpokenLanguage(input), [input])
  const inputIsZh = sourceLang === 'auto' ? detectedSourceLang === 'zh' : sourceLang === 'zh'
  const showSwap =
    !!input.trim() && ((targetLang === 'en' && inputIsZh) || (targetLang === 'zh' && (sourceLang === 'en' || (sourceLang === 'auto' && detectedSourceLang === 'en'))))

  const handleSwap = useCallback(() => {
    setInput(output)
    setOutput(input)
  }, [input, output, setInput, setOutput])

  const handleTranslate = useCallback(async () => {
    const text = input.trim()
    if (!text || translating) return
    const requestId = ++requestIdRef.current
    const streamId = crypto.randomUUID()
    streamRequestIdRef.current = streamId
    const prevOutput = useTranslatePageStore.getState().output
    prevOutputRef.current = prevOutput
    setTranslating(true)
    setModelMissing(false)
    setOutput('') // 流式期间从空开始累积 delta
    try {
      const direction = sourceLang === 'auto' ? 'auto' as const : `${sourceLang}-${targetLang}` as const
      const result = await translateText(text, direction, targetLang, streamId)
      if (requestId === requestIdRef.current) {
        setOutput(result) // 以 invoke 返回的完整译文为准收尾
      }
    } catch (e) {
      if (requestId !== requestIdRef.current) return // 已取消，静默丢弃
      setOutput(prevOutput) // 失败时丢弃已流入的部分译文，恢复原输出
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('未安装') || msg.includes('缺失') || msg.includes('not installed')) {
        setModelMissing(true)
      }
      toast.error(t.trTranslateFailed, { description: msg })
    } finally {
      if (streamRequestIdRef.current === streamId) {
        streamRequestIdRef.current = null
      }
      if (requestId === requestIdRef.current) {
        setTranslating(false)
      }
    }
  }, [input, translating, sourceLang, targetLang, setOutput, t])

  const handleCancel = useCallback(() => {
    // 前端取消：作废当前请求，迟到的翻译结果和流式 delta 直接忽略
    requestIdRef.current++
    streamRequestIdRef.current = null
    setOutput(prevOutputRef.current) // 丢弃已流入的部分译文，恢复翻译前输出
    setTranslating(false)
  }, [setOutput])

  const handleCopy = useCallback(async () => {
    if (!output) return
    try {
      await navigator.clipboard.writeText(output)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t.trCopyFailed)
    }
  }, [output, t])

  return (
    <div className="h-full flex flex-col bg-background px-5 pt-8 pb-5 gap-4 overflow-y-auto custom-scrollbar">
      <header className="flex shrink-0 flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">{t.trTitle}</h1>
        {showSwap && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={handleSwap} title={t.trSwapTitle}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
            {t.trSwap}
          </Button>
        )}
        {translating ? (
          <>
            <Button disabled className="min-w-[96px]">
              <Loader2 className="h-4 w-4 animate-spin" /> {t.trTranslating}
            </Button>
            <Button variant="outline" onClick={handleCancel} className="gap-1">
              <X className="h-4 w-4" />
              {t.comCancel}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={handleTranslate} disabled={!input.trim()} className="min-w-[96px]">
              {t.trTranslate}
            </Button>
            <span className="text-xs text-muted-foreground">{t.trShortcutHint}</span>
          </>
        )}
      </header>

      {/* 模型缺失提示 */}
      {modelMissing && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 shrink-0">
          <div className="text-sm font-medium text-amber-800">{t.trModelMissingTitle}</div>
          <div className="mt-0.5 text-sm text-amber-700">
            {t.trModelMissingPre}
            <Link href="/settings?tab=models#models-translate" className="text-primary underline">
              {t.trModelMissingLink}
            </Link>
            {t.trModelMissingPost}
          </div>
        </div>
      )}

      {/* 输入 / 输出 */}
      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex min-w-0 flex-col min-h-[212px] rounded-md border bg-card">
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 border-b">
            <select
              aria-label={t.trSourceLang}
              className="h-8 min-w-0 max-w-[75%] cursor-pointer rounded-md border border-primary/25 bg-background px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary"
              value={sourceLang}
              onChange={(event) => setSourceLang(event.target.value)}
            >
              <option value="auto">
                {t.trAutoDetect}{input.trim() && detectedSourceLang ? ' · ' + translateTargetLangLabel(detectedSourceLang, t) : ''}
              </option>
              {targetLangOptions.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground/70">
                {t.trCharCount.replace('{count}', String(input.length))}
              </span>
            </div>
          </div>
          <textarea
            className="flex-1 min-h-[160px] resize-none bg-transparent p-3 text-sm leading-relaxed focus:outline-none custom-scrollbar"
            placeholder={t.trInputPlaceholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                handleTranslate()
              }
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col min-h-[212px] rounded-md border bg-card">
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 border-b">
            <select
              aria-label={t.trTargetLang}
              className="h-8 min-w-0 max-w-[75%] cursor-pointer rounded-md border border-primary/25 bg-background px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary"
              value={targetLang}
              onChange={(event) => handleTargetLangChange(event.target.value)}
            >
              {targetLangOptions.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
            <div className="flex items-center gap-3">
              <button
                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 disabled:opacity-40"
                onClick={handleCopy}
                disabled={!output}
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? t.comCopied : t.comCopy}
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-[160px] p-3 text-sm leading-relaxed overflow-y-auto custom-scrollbar whitespace-pre-wrap">
            {output ? (
              // 流式期间 delta 已写入 output，直接可读
              output
            ) : translating ? (
              <span className="text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t.trTranslating}
              </span>
            ) : (
              <span className="text-muted-foreground/50">{t.trOutputPlaceholder}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
