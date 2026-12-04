const encoder = new TextEncoder();
const DEFAULT_ITERATIONS = 100_000;

export function kdfIterations(value) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_ITERATIONS;
  return Math.min(1_000_000, Math.max(10_000, parsed));
}

export async function hashPassword(password, iterations = DEFAULT_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return {
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
    iterations,
    id: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(9))),
  };
}

export async function verifyPassword(password, record) {
  if (!record || typeof record !== 'object') return false;
  if (typeof record.salt !== 'string' || typeof record.hash !== 'string') return false;
  if (!Number.isInteger(record.iterations) || record.iterations < 1) return false;
  try {
    const salt = base64ToBytes(record.salt);
    const expected = base64ToBytes(record.hash);
    if (!salt || !expected) return false;
    const actual = await derive(password, salt, record.iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBytes(value) {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
