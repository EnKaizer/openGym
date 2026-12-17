/* A static Pix "copia e cola" code (BR Code, the EMV QR format of the Banco Central do Brasil) for
 * one charge of a consultancy (trainers/consult-routes.js). The money goes straight from the
 * member's bank to the trainer's Pix key: the server never touches it, it only writes the code.
 *
 *   pixPayload({ key, name, city, amountCents, txid, description }) -> '000201…6304ABCD'
 *   pixKeyKind(key) -> 'cpf' | 'cnpj' | 'phone' | 'email' | 'random' | null
 *
 * The layout (Manual de Padrões para Iniciação do Pix, BR Code): ID + two-digit length + value,
 * the merchant account (26) holding the GUI br.gov.bcb.pix and the key, currency 986 (BRL),
 * country BR, name (max 25), city (max 15), the transaction id (62/05, max 25, letters and digits)
 * and a CRC16-CCITT (poly 0x1021, start 0xFFFF) over everything up to and including "6304".
 * Pure, no node imports. */

const field = (id, value) => {
  const v = String(value);
  return id + String(v.length).padStart(2, '0') + v;
};

// Names and cities travel as plain ASCII: accents off, anything else out, upper case like the banks print.
export const asciiOnly = (s, max) => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^A-Za-z0-9 .,\-/@+]/g, '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max);

export function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const digits = s => String(s || '').replace(/\D/g, '');
/** What kind of Pix key this looks like, or null when it is none of them. */
export function pixKeyKind(raw) {
  const k = String(raw || '').trim();
  if (!k) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return 'random';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k) && k.length <= 77) return 'email';
  if (/^\+?55\d{10,11}$/.test(k.replace(/[\s()-]/g, ''))) return 'phone';
  if (/^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(k)) return 'cpf';
  if (/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(k)) return 'cnpj';
  if (/^\(?\d{2}\)?\s?9?\d{4}-?\d{4}$/.test(k)) return 'phone';
  return null;
}
/** The key the way it goes into the code: digits for CPF/CNPJ, +55… for a phone, lower case e-mail. */
export function normalizePixKey(raw) {
  const k = String(raw || '').trim();
  switch (pixKeyKind(k)) {
    case 'cpf': case 'cnpj': return digits(k);
    case 'phone': { const d = digits(k); return '+' + (d.startsWith('55') && d.length >= 12 ? d : '55' + d); }
    case 'email': return k.toLowerCase();
    case 'random': return k.toLowerCase();
    default: return null;
  }
}

export function pixPayload({ key, name, city, amountCents, txid, description }) {
  const k = normalizePixKey(key);
  if (!k) return null;
  const desc = asciiOnly(description, 40);
  const account = field('00', 'br.gov.bcb.pix') + field('01', k) + (desc ? field('02', desc) : '');
  const tx = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const amount = Number.isInteger(amountCents) && amountCents > 0 ? (amountCents / 100).toFixed(2) : null;
  const body = field('00', '01')
    + field('26', account)
    + field('52', '0000')
    + field('53', '986')
    + (amount ? field('54', amount) : '')
    + field('58', 'BR')
    + field('59', asciiOnly(name, 25) || 'PERSONAL')
    + field('60', asciiOnly(city, 15) || 'BRASIL')
    + field('62', field('05', tx))
    + '6304';
  return body + crc16(body);
}
