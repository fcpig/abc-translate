const REPOSITORY = 'fcpig/abc-translate'
const RELEASE_TAG = 'windows-latest'

export const SOURCE_REPOSITORY_URL = `https://github.com/${REPOSITORY}`
export const WINDOWS_RELEASE_URL = `${SOURCE_REPOSITORY_URL}/releases/tag/${RELEASE_TAG}`

const RELEASE_API_URL = `https://api.github.com/repos/${REPOSITORY}/releases/tags/${RELEASE_TAG}`
// GitHub can replace spaces in the NSIS filename when it stores the asset.
const INSTALLER_NAME = /^abc[ ._-]+translate_(\d+\.\d+\.\d+)_x64-setup\.exe$/i

export type DesktopUpdate =
  | { kind: 'latest' }
  | { kind: 'available'; version: string; downloadUrl: string }
  | { kind: 'unavailable' }
  | { kind: 'networkError' }

function compareVersionCore(left: string, right: string): number {
  const [leftMajor, leftMinor, leftPatch] = left.split('.').map(Number)
  const [rightMajor, rightMinor, rightPatch] = right.split('.').map(Number)
  return leftMajor - rightMajor || leftMinor - rightMinor || leftPatch - rightPatch
}

export function checkWindowsUpdate(currentVersion: string) {
  return checkRelease(currentVersion, false)
}

export function checkMacUpdate(currentVersion: string) {
  return checkRelease(currentVersion, true)
}

async function checkRelease(currentVersion: string, mac: boolean): Promise<DesktopUpdate> {
  const current = /^(\d+\.\d+\.\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(currentVersion)
  if (!current) throw new Error('Invalid app version')

  let response: Response
  try {
    response = await fetch(mac ? `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30` : RELEASE_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    return { kind: 'networkError' }
  }
  if (response.status === 404) return { kind: 'unavailable' }
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)

  const data = await response.json()
  const releases = mac ? data : [data]
  if (!Array.isArray(releases)) return { kind: 'unavailable' }

  // Skip rolling Windows releases and previews when looking for a Mac installer.
  let latest: { version: string; name: string; tag: string } | undefined
  for (const release of releases) {
    if (release?.draft || release?.prerelease || !Array.isArray(release?.assets)) continue
    for (const asset of release.assets) {
      if (asset?.state !== 'uploaded' || !(asset.size > 0) || typeof asset.name !== 'string') continue
      const version = mac
        ? /^ABC-Translate-(\d+\.\d+\.\d+)-macOS-arm64\.dmg$/.exec(asset.name)?.[1]
        : INSTALLER_NAME.exec(asset.name)?.[1]
      if (!version || (mac && release.tag_name !== 'v' + version)) continue
      if (!latest || compareVersionCore(version, latest.version) > 0) {
        latest = { version, name: asset.name, tag: mac ? release.tag_name : RELEASE_TAG }
      }
    }
  }
  if (!latest) return { kind: 'unavailable' }

  const comparison = compareVersionCore(latest.version, current[1])
  if (comparison < 0 || (comparison === 0 && !current[2])) return { kind: 'latest' }

  return {
    kind: 'available',
    version: latest.version,
    downloadUrl: `${SOURCE_REPOSITORY_URL}/releases/download/${latest.tag}/${encodeURIComponent(latest.name)}`,
  }
}
