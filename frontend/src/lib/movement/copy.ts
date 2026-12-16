// The camera form check's words (movement-locales/). Portuguese and Brazilian Portuguese read the
// camera's own pack; every other language reads the main packs (lib/i18n), where the squat check's
// lines already live in 29 languages, and falls back to English, the source.
import { getLang, t } from '../i18n-core.ts'
import pt from '../../movement-locales/pt.ts'

const PACKS: Record<string, Record<string, string>> = { pt, 'pt-BR': pt }

export function camT(source: string, ...args: unknown[]): string {
  const pack = PACKS[getLang()]
  const own = pack?.[source]
  if (!own) return (t as (s: string, ...a: unknown[]) => string)(source, ...args)
  let out = own
  for (let i = 0; i < args.length; i++) out = out.replaceAll('{' + i + '}', () => String(args[i]))
  return out
}

/** Whether the language in use reads the camera's own pack. */
export const camHasPack = (): boolean => !!PACKS[getLang()]
