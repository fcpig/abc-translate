import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCAL_MODELS, recordingModelsReady } from '../src/lib/modelDisplay.ts'

test('recording requires both finished models, meeting notes are optional', () => {
  const models = Object.values(DEFAULT_LOCAL_MODELS).map(id => ({ id, installed: true, downloading: false }))
  assert.equal(recordingModelsReady(models.slice(0, 2)), true)
  assert.equal(recordingModelsReady(models.slice(1)), false)
  models[1].installed = false
  assert.equal(recordingModelsReady(models), false)
  models[1].installed = true
  models[0].downloading = true
  assert.equal(recordingModelsReady(models), false)
})
