import { contentTypeFor, isValidSlug, normalizeFilePath, withCharset } from './lib/content.js';
import { hashPassword, kdfIterations, verifyPassword } from './lib/password.js';
import { cookieName, expiredCookie, readCookie, sessionCookie, signSession, timingSafeEqual, verifySession } from './lib/session.js';
import { deleteFile, deletePage, getFile, getPage, isExpired, listFiles, listPages, putFile, putPage, StorageNotConfiguredError } from './lib/store.js';
import { injectHostedPages, renderError, renderLogin, renderNotFound } from './lib/render.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_META_BYTES = 32 * 1024;
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW = 15 * 60;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow',
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await handleApi(request, env, url);
      if (url.pathname === '/p' || url.pathname === '/p/') return redirect('/pages/', 302);
      if (url.pathname === '/pages' || url.pathname === '/pages/') return await handlePagesIndex(request, env, url);
      if (url.pathname.startsWith('/p/')) return await handlePage(request, env, url);
      return env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof StorageNotConfiguredError) {
        if (url.pathname.startsWith('/api')) return jsonError(503, 'Pages storage is not configured. Run `npm run setup`.');
        return pageResponse(renderError('Pages are not configured', 'The hosted-pages store is missing. Run the setup command and try again.'), 503);
      }
      console.error('pages worker error', error);
      if (url.pathname.startsWith('/api')) return jsonError(500, 'Internal error');
      return new Response('Internal error\n', { status: 500, headers: { 'cache-control': 'no-store' } });
    }
  },
};

export async function scheduled(event, env, ctx) {
  try {
    const pages = await listPages(env, { includeUnlisted: true, includeExpired: true });
    for (const meta of pages) {
      if (isExpired(meta)) ctx.waitUntil(deletePage(env, meta.slug));
    }
  } catch (error) {
    console.error('pages cleanup failed', error);
  }
}

async function handlePagesIndex(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return env.ASSETS.fetch(request);
  const assetRequest = request.method === 'HEAD'
    ? new Request(url, { method: 'GET', headers: request.headers })
    : request;
  const response = await env.ASSETS.fetch(assetRequest);
  if (!response.ok || !(response.headers.get('content-type') || '').includes('text/html')) return response;

  let pages = [];
  try {
    pages = await listPages(env);
  } catch (error) {
    if (!(error instanceof StorageNotConfiguredError)) console.error('pages listing failed', error);
  }

  const html = injectHostedPages(await response.text(), pages);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.delete('last-modified');
  headers.delete('content-encoding');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}

async function handlePage(request, env, url) {
  const raw = url.pathname.slice(3);
  const slash = raw.indexOf('/');
  const rawSlug = slash === -1 ? raw : raw.slice(0, slash);
  let slug;
  try {
    slug = decodeURIComponent(rawSlug);
  } catch {
    return pageResponse(renderNotFound(), 404);
  }
  if (!isValidSlug(slug)) return pageResponse(renderNotFound(), 404);

  const meta = await getPage(env, slug);
  if (!meta) return pageResponse(renderNotFound(), 404);

  const rest = slash === -1 ? '' : raw.slice(slash);
  const authPath = rest.replace(/\/+$/, '');

  if (authPath === '/__auth' || authPath === '__auth') return await handleAuth(request, env, url, slug, meta);
  if (authPath === '/__logout' || authPath === '__logout') return handleLogout(request, url, slug, meta);

  if (rest === '') return redirect(`/p/${slug}/${url.search}`, 301);

  if (meta.password) {
    if (!(await isAuthorized(request, env, slug, meta))) {
      if ((request.method === 'GET' || request.method === 'HEAD') && wantsHtml(request)) {
        const next = `${url.pathname}${url.search}`;
        return redirect(`/p/${slug}/__auth?next=${encodeURIComponent(next)}`, 302);
      }
      return new Response('Password required\n', {
        status: 401,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
      });
    }
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed();

  let filePath = rest.startsWith('/') ? rest.slice(1) : rest;
  const directoryRequest = filePath === '' || filePath.endsWith('/');
  if (filePath === '') filePath = 'index.html';
  else if (filePath.endsWith('/')) filePath += 'index.html';

  const path = normalizeFilePath(filePath);
  if (!path) return pageResponse(renderNotFound(), 404);

  let file = await getFile(env, slug, path);
  if (!file && (directoryRequest || !hasExtension(path)) && wantsHtml(request)) {
    file = await getFile(env, slug, 'index.html');
  }
  if (!file) return pageResponse(renderNotFound(), 404);

  return serveFile(request, meta, path, file);
}

async function handleAuth(request, env, url, slug, meta) {
  if (!meta.password) return redirect(`/p/${slug}/`, 302);
  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  if (!secret || !meta.password.id) {
    return pageResponse(renderLogin({
      slug,
      title: meta.title,
      next: safeNext(url.searchParams.get('next'), slug),
      error: 'This page is protected, but the server has no session secret.',
    }), 503);
  }

  const queryNext = safeNext(url.searchParams.get('next'), slug);
  const secure = url.protocol === 'https:';
  const ttl = sessionTtl(env);

  if (request.method === 'GET') {
    if (await isAuthorized(request, env, slug, meta)) return redirect(queryNext, 303);
    return pageResponse(renderLogin({ slug, title: meta.title, next: queryNext }), 200);
  }

  if (request.method !== 'POST') return methodNotAllowed();

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 16 * 1024) return pageResponse(renderLogin({ slug, title: meta.title, next: queryNext, error: 'That request was too large.' }), 413);

  const body = await request.text();
  if (body.length > 16 * 1024) return pageResponse(renderLogin({ slug, title: meta.title, next: queryNext, error: 'That request was too large.' }), 413);
  const form = new URLSearchParams(body);
  const password = form.get('password') || '';
  const next = safeNext(form.get('next') || queryNext, slug);

  if (!(await allowLogin(env, request, slug))) {
    return pageResponse(
      renderLogin({ slug, title: meta.title, next, error: 'Too many attempts. Try again in 15 minutes.' }),
      429,
      { 'retry-after': String(LOGIN_WINDOW) },
    );
  }

  if (password.length > 256 || !(await verifyPassword(password, meta.password))) {
    return pageResponse(renderLogin({ slug, title: meta.title, next, error: 'That password didn’t work.' }), 401);
  }

  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const token = await signSession(secret, slug, meta.password.id, expiresAt);
  return new Response(null, {
    status: 303,
    headers: {
      location: next,
      'set-cookie': sessionCookie(slug, token, { maxAge: ttl, secure }),
      'cache-control': 'no-store',
    },
  });
}

function handleLogout(request, url, slug, meta) {
  const secure = url.protocol === 'https:';
  const target = meta.password ? `/p/${slug}/__auth` : `/p/${slug}/`;
  return new Response(null, {
    status: 303,
    headers: {
      location: target,
      'set-cookie': expiredCookie(slug, { secure }),
      'cache-control': 'no-store',
    },
  });
}

async function isAuthorized(request, env, slug, meta) {
  if (!meta.password || !meta.password.id) return false;
  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  if (!secret) return false;
  const token = readCookie(request, cookieName(slug));
  if (!token) return false;
  return verifySession(secret, slug, meta.password.id, token);
}

async function allowLogin(env, request, slug) {
  if (!env.PAGES) return true;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = `rl:${slug}:${ip}`;
  try {
    const current = Number(await env.PAGES.get(key)) || 0;
    if (current >= LOGIN_LIMIT) return false;
    await env.PAGES.put(key, String(current + 1), { expirationTtl: LOGIN_WINDOW });
    return true;
  } catch (error) {
    console.error('login rate limit failed', error);
    return true;
  }
}

function serveFile(request, meta, path, file) {
  const bytes = new Uint8Array(file.data);
  const contentType = withCharset(contentTypeFor(path, file.metadata.contentType));
  const protectedPage = Boolean(meta.password);
  const etag = `W/"${meta.updatedAt || ''}-${file.metadata.updatedAt || ''}-${bytes.byteLength}"`;
  const cacheControl = protectedPage
    ? 'private, no-store'
    : contentType.startsWith('text/html')
      ? 'public, max-age=0, must-revalidate'
      : 'public, max-age=60, stale-while-revalidate=300';

  if (!protectedPage && request.method === 'GET' && request.headers.get('if-none-match') === etag) {
    const headers = { etag, 'cache-control': cacheControl };
    if (meta.listed === false) headers['x-robots-tag'] = 'noindex, nofollow';
    return new Response(null, { status: 304, headers });
  }

  const headers = {
    'content-type': contentType,
    'content-length': String(bytes.byteLength),
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    etag,
  };
  if (protectedPage || meta.listed === false) headers['x-robots-tag'] = 'noindex, nofollow';
  return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers });
}

async function handleApi(request, env, url) {
  const rawParts = url.pathname.split('/').filter(Boolean);
  const parts = [];
  for (const part of rawParts) {
    try {
      parts.push(decodeURIComponent(part));
    } catch {
      return jsonError(400, 'Invalid path');
    }
  }

  if (parts[1] === 'health' && parts.length === 2) return json({ ok: true });

  if (parts[1] === 'pages' && parts.length === 2) {
    if (request.method !== 'GET') return methodNotAllowedJson();
    return await publicPages(env);
  }

  if (parts[1] === 'pages' && parts.length === 3) {
    const slug = parts[2];
    if (!isValidSlug(slug)) return jsonError(404, 'Not found');
    if (request.method === 'GET') return await publicPage(env, slug);
    if (request.method === 'PUT' || request.method === 'DELETE') {
      const failure = authFailure(request, env);
      if (failure) return failure;
      return request.method === 'PUT' ? await updatePage(request, env, slug) : await removePage(env, slug);
    }
    return methodNotAllowedJson();
  }

  if (parts[1] === 'pages' && parts[3] === 'file' && parts.length > 4) {
    const slug = parts[2];
    if (!isValidSlug(slug)) return jsonError(404, 'Not found');
    const failure = authFailure(request, env);
    if (failure) return failure;
    const path = normalizeFilePath(rawParts.slice(4).join('/'));
    if (!path) return jsonError(400, 'Invalid file path');
    if (request.method === 'PUT') return await uploadFile(request, env, slug, path);
    if (request.method === 'DELETE') {
      await deleteFile(env, slug, path);
      return json({ ok: true });
    }
    return methodNotAllowedJson();
  }

  if (parts[1] === 'admin' && parts[2] === 'pages') {
    const failure = authFailure(request, env);
    if (failure) return failure;
    if (parts.length === 3 && request.method === 'GET') {
      const pages = await listPages(env, { includeUnlisted: true });
      return json({ pages: pages.map(adminMeta) });
    }
    if (parts.length === 4 && request.method === 'GET') {
      if (!isValidSlug(parts[3])) return jsonError(404, 'Not found');
      const meta = await getPage(env, parts[3]);
      if (!meta) return jsonError(404, 'Not found');
      return json({ page: adminMeta(meta) });
    }
    if (parts.length === 5 && parts[4] === 'files' && request.method === 'GET') {
      if (!isValidSlug(parts[3])) return jsonError(404, 'Not found');
      const meta = await getPage(env, parts[3]);
      if (!meta) return jsonError(404, 'Not found');
      const files = await listFiles(env, parts[3]);
      return json({ files: files.map(({ path, contentType, size, updatedAt }) => ({ path, contentType, size, updatedAt })) });
    }
    return methodNotAllowedJson();
  }

  return jsonError(404, 'Not found');
}

async function publicPages(env) {
  const pages = await listPages(env);
  return json({ pages: pages.map(publicMeta) });
}

async function publicPage(env, slug) {
  const meta = await getPage(env, slug);
  if (!meta || meta.listed === false) return jsonError(404, 'Not found');
  return json({ page: publicMeta(meta) });
}

async function updatePage(request, env, slug) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_META_BYTES) return jsonError(413, 'Metadata is too large');
  const text = await request.text();
  if (text.length > MAX_META_BYTES) return jsonError(413, 'Metadata is too large');

  let body;
  try {
    body = JSON.parse(text || '{}');
  } catch {
    return jsonError(400, 'Expected a JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError(400, 'Expected a JSON object');

  const existing = await getPage(env, slug);
  const now = new Date().toISOString();

  let title = existing?.title || slug;
  if (body.title !== undefined) {
    if (typeof body.title !== 'string') return jsonError(400, 'title must be a string');
    title = body.title.trim().slice(0, 120);
    if (!title) return jsonError(400, 'title cannot be empty');
  }

  let description = existing?.description || '';
  if (body.description !== undefined) {
    if (typeof body.description !== 'string') return jsonError(400, 'description must be a string');
    description = body.description.trim().slice(0, 400);
  }

  let label = existing?.label || 'Hosted';
  if (body.label !== undefined) {
    if (typeof body.label !== 'string') return jsonError(400, 'label must be a string');
    label = body.label.trim().slice(0, 40) || 'Hosted';
  }

  let listed = existing?.listed !== false;
  if (body.listed !== undefined) {
    if (typeof body.listed !== 'boolean') return jsonError(400, 'listed must be a boolean');
    listed = body.listed;
  }

  let expiresAt = existing?.expiresAt || null;
  if (body.expiresAt !== undefined) {
    if (body.expiresAt === null || body.expiresAt === '') {
      expiresAt = null;
    } else if (typeof body.expiresAt !== 'string') {
      return jsonError(400, 'expiresAt must be an ISO date string or null');
    } else {
      const parsed = Date.parse(body.expiresAt);
      if (!Number.isFinite(parsed)) return jsonError(400, 'expiresAt must be a valid ISO date string');
      expiresAt = new Date(parsed).toISOString();
    }
  } else if (body.ttlSeconds !== undefined) {
    if (body.ttlSeconds === null || body.ttlSeconds === 0) {
      expiresAt = null;
    } else if (typeof body.ttlSeconds !== 'number' || !Number.isFinite(body.ttlSeconds) || body.ttlSeconds < 1 || body.ttlSeconds > 31_536_000) {
      return jsonError(400, 'ttlSeconds must be a number between 1 and 31536000');
    } else {
      expiresAt = new Date(Date.now() + body.ttlSeconds * 1000).toISOString();
    }
  }

  let password = existing?.password || null;
  if (Object.prototype.hasOwnProperty.call(body, 'password')) {
    if (body.password === null || body.password === '') {
      password = null;
    } else if (typeof body.password !== 'string') {
      return jsonError(400, 'password must be a string or null');
    } else {
      if (body.password.length < 8) return jsonError(400, 'password must be at least 8 characters');
      if (body.password.length > 256) return jsonError(400, 'password must be at most 256 characters');
      password = await hashPassword(body.password, kdfIterations(env.PAGES_KDF_ITERATIONS));
    }
  }

  const meta = {
    slug,
    title,
    description,
    label,
    listed,
    password,
    expiresAt,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await putPage(env, meta);
  return json({ page: adminMeta(meta) });
}

async function removePage(env, slug) {
  await deletePage(env, slug);
  return json({ ok: true });
}

async function uploadFile(request, env, slug, path) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_FILE_BYTES) return jsonError(413, 'File is too large (20 MB maximum)');
  const data = await request.arrayBuffer();
  if (data.byteLength > MAX_FILE_BYTES) return jsonError(413, 'File is too large (20 MB maximum)');
  const contentType = contentTypeFor(path, request.headers.get('content-type') || '');
  const file = await putFile(env, slug, path, data, contentType);
  return json({ file });
}

function authFailure(request, env) {
  if (!env.PAGES_API_TOKEN) return jsonError(503, 'Pages API token is not configured. Run `npm run setup`.');
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match || !timingSafeEqual(match[1], env.PAGES_API_TOKEN)) return jsonError(401, 'Unauthorized');
  return null;
}

function publicMeta(meta) {
  return {
    slug: meta.slug,
    title: meta.title || meta.slug,
    description: meta.description || '',
    label: meta.label || 'Hosted',
    createdAt: meta.createdAt || null,
    updatedAt: meta.updatedAt || null,
    expiresAt: meta.expiresAt || null,
    protected: Boolean(meta.password),
    url: `/p/${meta.slug}/`,
  };
}

function adminMeta(meta) {
  return { ...publicMeta(meta), listed: meta.listed !== false };
}

function pageResponse(html, status, extra = {}) {
  return new Response(html, { status, headers: { ...PAGE_HEADERS, ...extra } });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function jsonError(status, message) {
  return json({ error: message }, status);
}

function methodNotAllowed() {
  return new Response('Method not allowed\n', {
    status: 405,
    headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function methodNotAllowedJson() {
  return new Response(JSON.stringify({ error: 'Method not allowed' }), {
    status: 405,
    headers: { ...JSON_HEADERS, allow: 'GET, PUT, DELETE' },
  });
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { location, 'cache-control': 'no-store' } });
}

function wantsHtml(request) {
  return (request.headers.get('accept') || '').includes('text/html');
}

function hasExtension(path) {
  return /\/[^/]+\.[a-z0-9]+$/i.test(path);
}

function safeNext(value, slug) {
  const fallback = `/p/${slug}/`;
  if (typeof value !== 'string' || !value || value.length > 2048) return fallback;
  if (value !== `/p/${slug}` && !value.startsWith(`/p/${slug}/`)) return fallback;
  if (/[\u0000-\u001f\\]/.test(value)) return fallback;
  if (value.includes('/__auth') || value.includes('/__logout')) return fallback;
  return value;
}

function sessionTtl(env) {
  const parsed = Number.parseInt(env.PAGES_SESSION_TTL ?? '', 10);
  if (!Number.isFinite(parsed)) return 7 * 24 * 60 * 60;
  return Math.min(30 * 24 * 60 * 60, Math.max(5 * 60, parsed));
}
