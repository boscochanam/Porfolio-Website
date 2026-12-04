const MIME = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  map: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf',
  zip: 'application/zip',
  wasm: 'application/wasm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(slug);
}

export function normalizeFilePath(input) {
  if (typeof input !== 'string' || !input) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    return null;
  }
  if (decoded.length > 512 || decoded.startsWith('/') || decoded.includes('\\') || /[\u0000-\u001f\u007f]/.test(decoded)) return null;
  const parts = decoded.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..' || part.length > 255) return null;
    out.push(part);
  }
  if (!out.length) return null;
  const path = out.join('/');
  if (path === '__auth' || path === '__logout' || path.startsWith('__auth/') || path.startsWith('__logout/')) return null;
  return path;
}

export function contentTypeFor(path, provided = '') {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (MIME[ext]) return MIME[ext];
  const clean = String(provided).split(';', 1)[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(clean) ? clean : 'application/octet-stream';
}

export function withCharset(type) {
  if (/^text\//.test(type) || type === 'application/json' || type === 'application/javascript' || type === 'image/svg+xml' || type.endsWith('+json')) {
    return `${type}; charset=utf-8`;
  }
  return type;
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

export function formatMonth(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
