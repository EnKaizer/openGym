// From jpodlasnisky/openGym, branch feat/camera-reps (AGPL-3.0-or-later).
// The camera form check (docs/dev/CAMERA_MOVEMENT.md) was experimental and off until chosen; since
// its calibration on filmed sets (2026-12) it is on by default and in every preset, and a profile
// that switched it off keeps it off.
import { describe, expect, it } from 'vitest'
import { isOn, PRESETS } from './modules.js'

describe('camreps module', () => {
  it('camreps is on for a profile that never chose', () => { expect(isOn({}, 'camreps')).toBe(true) })
  it('camreps follows an explicit choice', () => { expect(isOn({ modules: { camreps: false } }, 'camreps')).toBe(false) })
  it('other unknown ids stay on', () => { expect(isOn({}, 'future-thing')).toBe(true) })
  it('every preset has the camera check', () => { for (const p of PRESETS) expect(p.on, p.id).toContain('camreps') })
})
