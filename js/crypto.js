// Family code + PIN -> family key. The key is the database document id,
// so the data can only be found with both the code (in the link) and the PIN.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(15)); // 120 bits -> 24 chars
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  return out;
}
export const cleanCode = s => String(s || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '').replace(/U/g, 'V');
export const fmtCode = c => (c.match(/.{1,4}/g) || []).join('-');
export const isCode = c => c.length === 24 && [...c].every(ch => B32.includes(ch));

export async function deriveKey(code, pin) {
  const data = new TextEncoder().encode(`clubcalc-v1|${code}|${pin}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...h.slice(0, 16)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export const cleanRecovery = s => String(s || '').toLowerCase().replace(/[^0-9a-f]/g, '');
export const isRecovery = s => /^[0-9a-f]{32}$/.test(s);
export const fmtRecovery = k => (k.match(/.{1,4}/g) || []).join('-').toUpperCase();
