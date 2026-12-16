// Every camera line written in the source as camT('...') has its Portuguese (movement-locales/pt.ts):
// a line missing there would quietly show in English to the fork's Portuguese-speaking users.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import pt from '../../movement-locales/pt.ts'

describe('camera copy in the source', () => {
  it('has Portuguese for every camT line written in the source', () => {
    const root = new URL('../../', import.meta.url).pathname
    const files = []
    const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(t|j)sx?$/.test(f) && !/\.test\./.test(f)) files.push(p) } }
    walk(root)
    const missing = []
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/camT\(\s*'((?:[^'\\]|\\.)*)'/g)) if (!pt[m[1].replace(/\\'/g, "'")]) missing.push(`${f.slice(root.length)}: ${m[1]}`)
    }
    expect(missing).toEqual([])
  })
})
