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
  const [currentVersion, setCurrentVersion] = useState<string>()
  const [update, setUpdate] = useState<WindowsUpdate | { kind: 'checking' | 'error' }>()

  useEffect(() => {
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
    error: t.setAboutCheckFailed,
  }

  return (
    <section className="space-y-5 text-sm">
      <div className="space-y-2">
        <h2 className="font-semibold">ABC Translate</h2>
        <p>{t.setAboutPurpose}</p>
        <a
          className="underline"
          href={SOURCE_REPOSITORY_URL}
          target="_blank"
          rel="noreferrer"
          onClick={openLinkInBrowser}
        >
          {t.setAboutSourceCode}
        </a>
      </div>
      <section className="space-y-2 border-t pt-4">
        <h3 className="font-semibold">{t.setAboutWindowsUpdates}</h3>
        <p className="text-muted-foreground">
          {t.setAboutVersion} <span className="tabular-nums">{currentVersion ?? '—'}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={checkForUpdates}
            disabled={update?.kind === 'checking'}
          >
            {t.setAboutCheckUpdate}
          </Button>
          <Button asChild size="sm" variant={update?.kind === 'available' ? 'default' : 'ghost'}>
            <a
              href={update?.kind === 'available' ? update.downloadUrl : WINDOWS_RELEASE_URL}
              target="_blank"
              rel="noreferrer"
              onClick={openLinkInBrowser}
            >
              {update?.kind === 'available' ? t.setAboutDownload : t.setAboutReleasePage}
            </a>
          </Button>
        </div>
        <p role="status" className="text-muted-foreground">{update && status[update.kind]}</p>
      </section>
    </section>
  )
}
