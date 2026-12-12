import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCAL_MODELS, initialModelDownloads } from '../src/lib/modelDisplay.ts'

const { asr, translate, summary } = DEFAULT_LOCAL_MODELS
const models = [summary, asr, translate].map(id => ({ id, installed: false, downloading: false }))
function storage() {
  const values = new Map()
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
}

test('first launch waits for both defaults and never starts meeting summaries', () => {
  const state = storage()
  assert.deepEqual(initialModelDownloads(models.slice(0, 2), state), [])
  assert.deepEqual(initialModelDownloads(models, state), [asr, translate])
  assert.deepEqual(initialModelDownloads(models, state), [])
})

test('skip installed or running downloads and respect later cancellation or deletion', () => {
  const state = storage()
  const current = [models[0], { ...models[1], installed: true }, { ...models[2], downloading: true }]
  assert.deepEqual(initialModelDownloads(current, state), [])
  assert.deepEqual(initialModelDownloads(models, state), [])
  assert.deepEqual(initialModelDownloads([...current.slice(0, 2), models[2]], storage()), [translate])
})
