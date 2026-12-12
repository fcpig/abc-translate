import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMacUpdate, checkWindowsUpdate } from '../src/lib/windowsRelease.ts'

function installer(name) {
  return { name, state: 'uploaded', size: 1024 }
}

test('finds the highest official x64 installer on the fixed Windows Release', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    assets: [
      installer('ABC.Translate_0.10.0_x64-setup.exe'),
      installer('ABC Translate_0.9.0_x64-setup.exe'),
      installer('ABC.Translate_9.0.0_arm64-setup.exe'),
      installer('ABC.Translate_9.0.0-rc.1_x64-setup.exe'),
      { ...installer('ABC.Translate_9.0.0_x64-setup.exe'), state: 'starter', size: 0 },
    ],
  }))

  assert.deepEqual(await checkWindowsUpdate('0.9.0'), {
    kind: 'available',
    version: '0.10.0',
    downloadUrl: 'https://github.com/fcpig/abc-translate/releases/download/windows-latest/ABC.Translate_0.10.0_x64-setup.exe',
  })
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://api.github.com/repos/fcpig/abc-translate/releases/tags/windows-latest')
  assert.deepEqual(await checkWindowsUpdate('0.10.0+local'), { kind: 'latest' })
  assert.deepEqual(await checkWindowsUpdate('0.11.0'), { kind: 'latest' })
  assert.equal((await checkWindowsUpdate('0.10.0-rc.1')).kind, 'available')
})

test('does not report unavailable release assets as up to date', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  assert.deepEqual(await checkWindowsUpdate('0.2.2'), { kind: 'unavailable' })

  fetch.mock.mockImplementation(async () => Response.json({ assets: [] }))
  assert.deepEqual(await checkWindowsUpdate('0.2.2'), { kind: 'unavailable' })

  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }))
  await assert.rejects(checkWindowsUpdate('0.2.2'), /403/)
})

test('reports connection failures and timeouts separately from release errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(await checkWindowsUpdate('0.2.2'), { kind: 'networkError' })

  fetch.mock.mockImplementation(async () => { throw new DOMException('Timed out', 'TimeoutError') })
  assert.deepEqual(await checkWindowsUpdate('0.2.2'), { kind: 'networkError' })
})

test('Mac updates require a matching stable version tag and ARM64 DMG', async (t) => {
  const mac = (v) => ({ tag_name: 'v' + v, assets: [installer('ABC-Translate-' + v + '-macOS-arm64.dmg')] })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...mac('1.0.0'), prerelease: true }, { ...mac('2.0.0'), draft: true },
    { ...mac('3.0.0'), tag_name: 'windows-latest' }, mac('0.6.0'),
  ]))
  assert.deepEqual(await checkMacUpdate('0.5.0'), {
    kind: 'available', version: '0.6.0',
    downloadUrl: 'https://github.com/fcpig/abc-translate/releases/download/v0.6.0/ABC-Translate-0.6.0-macOS-arm64.dmg',
  })
  assert.deepEqual(await checkMacUpdate('0.6.0'), { kind: 'latest' })
  fetch.mock.mockImplementation(async () => Response.json([]))
  assert.deepEqual(await checkMacUpdate('0.5.0'), { kind: 'unavailable' })
})
