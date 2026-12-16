// @vitest-environment happy-dom
// The camera form check from an exercise's ⋯ menu: offered only with the camreps module on and only
// on an exercise a movement pattern judges, and its Save writes the counted reps (or a hold's
// seconds) and the score into the first open working set and ticks it. The camera itself is
// replaced by a button that saves (views/MovementCheck.tsx has the real one), so this tests the
// workout's side only.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))
const camera = vi.hoisted(() => ({ last: null }))
vi.mock('./MovementCheck.tsx', () => ({
  MovementCamera: props => { camera.last = props; const { onSave, onCancel } = props; return <div>
    <button type="button" className="fake-save" onClick={() => onSave({ reps: 7, average: 82, tip: 'Keep your chest up.', sides: props.oneSide ? { L: 4, R: 3 } : null, secs: props.kind === 'plank' ? 45 : null })}>save</button>
    <button type="button" className="fake-cancel" onClick={onCancel}>cancel</button>
  </div> },
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
const SQUAT = '0043'
const BENCH = '0025'
const PLANK = '0463'
const STRETCH = '1906'

let root, container, sheetRoot, sheetContainer
afterEach(() => {
  if (sheetRoot) act(() => sheetRoot.unmount())
  sheetContainer?.remove()
  act(() => root.unmount())
  container.remove()
  sheetRoot = sheetContainer = null
  useUI.setState({ sheets: [] })
})

function mount(id, { camreps = true, sets, target = { sets: 2, reps: 5, weight: 60 } } = {}) {
  const S = clone(DEF)
  S.modules = { camreps }
  S.active = {
    id: 'session', d: '2026-12-16', start: Date.now(), name: 'Legs', cur: 0, workoutView: 'list',
    entries: [{ id, target, sets: sets || [{ w: 60, r: 5, done: false }, { w: 60, r: 5, done: false }] }],
  }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
function renderTopSheet() {
  if (sheetRoot) act(() => sheetRoot.unmount())
  sheetContainer?.remove()
  const sheet = useUI.getState().sheets.at(-1)
  expect(sheet).toBeTruthy()
  sheetContainer = document.createElement('div')
  document.body.appendChild(sheetContainer)
  sheetRoot = createRoot(sheetContainer)
  act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return sheetContainer
}
const cameraItem = () => {
  const more = container.querySelector('button[title="More"]')
  expect(more).toBeTruthy()
  act(() => more.click())
  return [...renderTopSheet().querySelectorAll('.menu-item')].find(it => it.querySelector('.tt')?.textContent === 'Count with the camera')
}
const openCamera = async () => {
  const item = cameraItem()
  expect(item).toBeTruthy()
  act(() => item.click())
  const c = renderTopSheet()
  for (let i = 0; i < 50 && !c.querySelector('.fake-save'); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  return c
}
const sets = () => useStore.getState().S.active.entries[0].sets

describe('counting a squat set with the camera', () => {
  it('is offered on a squat with the module on', () => {
    mount(SQUAT)
    expect(cameraItem()).toBeTruthy()
  })
  it('is not offered with the module off, or on a stretch', () => {
    mount(SQUAT, { camreps: false })
    expect(cameraItem()).toBeUndefined()
    act(() => root.unmount()); container.remove()
    mount(STRETCH)
    expect(cameraItem()).toBeUndefined()
  })
  it('is offered on a bench press too, judged as a press', async () => {
    mount(BENCH)
    const c = await openCamera()
    expect(camera.last).toMatchObject({ kind: 'benchPress', oneSide: false })
    act(() => c.querySelector('.fake-save').click())
    expect(sets()[0]).toMatchObject({ r: 7, done: true })
  })
  it('times a plank set up for time and logs its seconds; a plank set up for reps is not offered', async () => {
    mount(PLANK, { target: { sets: 2, mode: 'time', sec: 30 }, sets: [{ sec: 30, done: false }] })
    const c = await openCamera()
    expect(camera.last.kind).toBe('plank')
    act(() => c.querySelector('.fake-save').click())
    expect(sets()[0]).toMatchObject({ sec: 45, done: true })
    act(() => root.unmount()); container.remove()
    mount(PLANK, { target: { sets: 2, mode: 'reps', reps: 5 } })
    expect(cameraItem()).toBeUndefined()
  })
  it('saves the reps and the score into the first open set and ticks it', async () => {
    mount(SQUAT)
    const c = await openCamera()
    act(() => c.querySelector('.fake-save').click())
    expect(sets()[0]).toMatchObject({ r: 7, done: true, note: 'Camera: 82/100. Keep your chest up.' })
    expect(sets()[1].done).toBe(false)
  })
  it('adds a set when every working set is done, and keeps an earlier note', async () => {
    mount(SQUAT, { sets: [{ w: 60, r: 5, done: true }] })
    let c = await openCamera()
    act(() => c.querySelector('.fake-save').click())
    expect(sets()).toHaveLength(2)
    expect(sets()[1]).toMatchObject({ r: 7, done: true })
    act(() => useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 5, done: false, note: 'felt easy' }) }))
    c = await openCamera()
    act(() => c.querySelector('.fake-save').click())
    expect(sets()[2].note).toBe('Camera: 82/100. Keep your chest up. · felt easy')
  })
  it('cancel changes nothing', async () => {
    mount(SQUAT)
    const c = await openCamera()
    act(() => c.querySelector('.fake-cancel').click())
    expect(sets()[0]).toMatchObject({ r: 5, done: false })
  })
})
