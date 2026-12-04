export class StorageNotConfiguredError extends Error {
  constructor() {
    super('Pages storage is not configured');
    this.name = 'StorageNotConfiguredError';
  }
}

const metaKey = (slug) => `page:${slug}`;
const fileKey = (slug, path) => `file:${slug}:${path}`;
const filePrefix = (slug) => `file:${slug}:`;

function kv(env) {
  if (!env.PAGES) throw new StorageNotConfiguredError();
  return env.PAGES;
}

export async function getPage(env, slug) {
  const meta = await kv(env).get(metaKey(slug), { type: 'json' });
  if (!meta) return null;
  if (isExpired(meta)) {
    try {
      await deletePage(env, slug);
    } catch (error) {
      console.error(`could not remove expired page ${slug}`, error);
    }
    return null;
  }
  return meta;
}

export function isExpired(meta, now = Date.now()) {
  if (!meta || !meta.expiresAt) return false;
  const time = Date.parse(meta.expiresAt);
  return Number.isFinite(time) && time <= now;
}

export async function putPage(env, meta) {
  await kv(env).put(metaKey(meta.slug), JSON.stringify(meta));
}

export async function listPages(env, { includeUnlisted = false, includeExpired = false } = {}) {
  const keys = await listKeys(env, 'page:');
  const pages = [];
  for (const key of keys) {
    try {
      const meta = await kv(env).get(key.name, { type: 'json' });
      if (!meta) continue;
      if (!includeExpired && isExpired(meta)) continue;
      if (!includeUnlisted && meta.listed === false) continue;
      pages.push(meta);
    } catch (error) {
      console.error(`could not read page metadata ${key.name}`, error);
    }
  }
  pages.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || String(a.title || '').localeCompare(String(b.title || '')));
  return pages;
}

export async function putFile(env, slug, path, data, contentType) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const updatedAt = new Date().toISOString();
  await kv(env).put(fileKey(slug, path), bytes, {
    metadata: { contentType, size: bytes.byteLength, updatedAt },
  });
  return { path, contentType, size: bytes.byteLength, updatedAt };
}

export async function getFile(env, slug, path) {
  const result = await kv(env).getWithMetadata(fileKey(slug, path), { type: 'arrayBuffer' });
  if (!result || result.value === null || result.value === undefined) return null;
  return { data: result.value, metadata: result.metadata || {} };
}

export async function listFiles(env, slug) {
  const prefix = filePrefix(slug);
  const keys = await listKeys(env, prefix);
  return keys
    .map((key) => ({ path: key.name.slice(prefix.length), ...(key.metadata || {}) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function deleteFile(env, slug, path) {
  await kv(env).delete(fileKey(slug, path));
}

export async function deletePage(env, slug) {
  const keys = await listKeys(env, filePrefix(slug));
  for (let i = 0; i < keys.length; i += 25) {
    await Promise.all(keys.slice(i, i + 25).map((key) => kv(env).delete(key.name)));
  }
  await kv(env).delete(metaKey(slug));
}

export async function putTemporary(env, key, value, ttlSeconds) {
  await kv(env).put(`tmp:${key}`, JSON.stringify(value), { expirationTtl: ttlSeconds });
}

export async function getTemporary(env, key) {
  const value = await kv(env).get(`tmp:${key}`, { type: 'json' });
  if (!value) return null;
  if (value.expiresAt && Date.parse(value.expiresAt) <= Date.now()) return null;
  return value;
}

export async function deleteTemporary(env, key) {
  await kv(env).delete(`tmp:${key}`);
}

async function listKeys(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await kv(env).list({ prefix, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? null : page.cursor;
    if (!page.list_complete && !cursor) break;
  } while (cursor);
  return keys;
}
