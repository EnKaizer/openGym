// @vitest-environment happy-dom
// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later).
// The camera check is reached with the camreps module on, as it is by default (lib/modules.js).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'

vi.mock('./lib/sound.js', async importOriginal => ({ ...(await importOriginal()), setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(), setNativeBuzzer: vi.fn() }))
vi.mock('./lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalS
const go = async hash => { await act(async () => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); window.dispatchEvent(new PopStateEvent('popstate')) }) }
const appear = async find => {
  const get = typeof find === 'string' ? () => document.querySelector(find) : find
  for (let i = 0; i < 500 && !get(); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  return get()
}
const start = async modules => {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), modules } })
  await act(async () => { root.render(<App />) })
}

beforeEach(() => {
  originalS = useStore.getState().S
  localStorage.setItem('gym_guest', '1')
  window.location.hash = '#/home'
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: originalS })
  localStorage.removeItem('gym_guest')
})

describe('the squat check route', () => {
  it('route is absent while camreps is switched off', async () => {
    await start({ camreps: false })
    await go('#/squat-check')
    await appear(() => window.location.hash === '#/home')
    expect(window.location.hash).toBe('#/home')
    expect(document.querySelector('.sq')).toBeNull()
  })
  it('opens with camreps on', async () => {
    await start({ camreps: true })
    await go('#/squat-check')
    expect(await appear('.sq')).not.toBeNull()
    expect(window.location.hash).toBe('#/squat-check')
  })
})
