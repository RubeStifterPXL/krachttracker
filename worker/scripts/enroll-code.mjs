// Eenmalige code voor de CLI-scripts. MOET hetzelfde formaat en dezelfde hash opleveren
// als worker/src/auth/crypto.ts; een test in worker/test/auth.test.ts bewaakt dat.
// Gebruikt alleen Web Crypto, dus draait in Node én in de Workers-runtime.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 5 groepen van 5 tekens (125 bits), bv. '7K2QX-9MABT-…'. */
export function generateEnrollCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(25));
  const chars = [...bytes].map((b) => ALPHABET[b % 32]);
  const groups = [];
  for (let i = 0; i < 5; i++) groups.push(chars.slice(i * 5, i * 5 + 5).join(''));
  return groups.join('-');
}

export function normalizeEnrollCode(input) {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** De hash waaronder de code in D1 staat. De code zelf wordt nergens bewaard. */
export function hashEnrollCode(code) {
  return sha256Hex(`enroll:${normalizeEnrollCode(code)}`);
}
