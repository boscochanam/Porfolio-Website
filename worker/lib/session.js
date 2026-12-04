const encoder = new TextEncoder();

export function cookieName(slug) {
  return `pages_${slug.replace(/-/g, '_')}`;
}

export function randomToken(bytes = 24) {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function newSessionId() {
  return randomToken(16);
}

export async function signSession(secret, slug, authId, expiresAt) {
  const signature = await hmac(secret, `${slug}:${authId}:${expiresAt}`);
  return `${expiresAt}.${bytesToBase64Url(signature)}`;
}

export async function verifySession(secret, slug, authId, token, now = Date.now()) {
  if (typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot < 1 || dot === token.length - 1) return false;
  const expiresAt = Number(token.slice(0, dot));
  if (!Number.isInteger(expiresAt) || expiresAt <= Math.floor(now / 1000)) return false;
  const given = token.slice(dot + 1);
  const expected = bytesToBase64Url(await hmac(secret, `${slug}:${authId}:${expiresAt}`));
  return timingSafeEqual(given, expected);
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export function sessionCookie(slug, value, { maxAge, secure }) {
  const parts = [
    `${cookieName(slug)}=${value}`,
    `Path=/p/${slug}/`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function expiredCookie(slug, { secure }) {
  const parts = [
    `${cookieName(slug)}=`,
    `Path=/p/${slug}/`,
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return new Uint8Array(signature);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
