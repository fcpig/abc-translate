import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const { version } = JSON.parse(read('frontend/src-tauri/tauri.conf.json'))
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.equal(JSON.parse(read('frontend/package.json')).version, version)
for (const path of ['frontend/src-tauri/Cargo.toml', 'Cargo.lock']) {
  const app = read(path).split('name = "abc-translate"')[1]
  assert.equal(app?.match(/^\s*version = "([^"]+)"/)?.[1], version, path)
}
console.log(version)
