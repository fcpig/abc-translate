'use client'

import { useEffect, useState, type MouseEvent } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { isTauri } from '@tauri-apps/api/core'
import { Button } from '@/components/ui/button'
import { useMessages } from '@/i18n/useMessages'
import { checkWindowsUpdate, SOURCE_REPOSITORY_URL, WINDOWS_RELEASE_URL, type WindowsUpdate } from '@/lib/windowsRelease'
import { openExternalUrl } from '@/services/ipc'

function openLinkInBrowser(event: MouseEvent<HTMLAnchorElement>) {
  if (!isTauri()) return
  event.preventDefault()
  void openExternalUrl(event.currentTarget.href).catch(() => {})
}

export function AboutSection() {
  const t = useMessages()
  const [isMac, setIsMac] = useState(false)
  const [currentVersion, setCurrentVersion] = useState<string>()
  const [update, setUpdate] = useState<WindowsUpdate | { kind: 'checking' | 'error' }>()

  useEffect(() => {
    setIsMac(navigator.userAgent.includes('Macintosh'))
    void getVersion().then(setCurrentVersion).catch(() => {})
  }, [])

  async function checkForUpdates() {
    setUpdate({ kind: 'checking' })
    try {
      const version = currentVersion ?? await getVersion()
      setCurrentVersion(version)
      setUpdate(await checkWindowsUpdate(version))
    } catch {
      setUpdate({ kind: 'error' })
    }
  }

  const status = {
    checking: t.setAboutChecking,
    latest: t.setAboutUpToDate,
    available: update?.kind === 'available' ? t.setAboutNewVersion.replace('{version}', update.version) : '',
    unavailable: t.setAboutReleaseUnavailable,
    networkError: t.setAboutNetworkError,
    error: t.setAboutCheckFailed,
  }

  return (
    <section className="max-w-2xl space-y-8 text-base leading-relaxed">
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">ABC Translate</h2>
        <p>{t.setAboutPurpose}</p>
      </div>
      <section className="space-y-4 border-t pt-6">
        <h3 className="font-semibold">{isMac ? 'macOS · Apple Silicon' : t.setAboutWindowsUpdates}</h3>
        <p className="text-muted-foreground">
          {t.setAboutVersion} <span className="tabular-nums">{currentVersion ?? '—'}</span>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {!isMac && <Button
            type="button"
            variant="outline"
            onClick={checkForUpdates}
            disabled={update?.kind === 'checking'}
          >
            {t.setAboutCheckUpdate}
          </Button>}
          {(isMac || update?.kind === 'available' || update?.kind === 'networkError' || update?.kind === 'error' || update?.kind === 'unavailable') && <Button asChild>
            <a
              href={isMac ? SOURCE_REPOSITORY_URL + '/releases' : WINDOWS_RELEASE_URL}
              target="_blank"
              rel="noreferrer"
              onClick={openLinkInBrowser}
            >
              {t.setAboutReleasePage}
            </a>
          </Button>}
        </div>
        {update && <p role="status" className="text-muted-foreground">{status[update.kind]}</p>}
      </section>
    </section>
  )
}
