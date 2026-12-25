import { contentTypeFor, isValidSlug, normalizeFilePath, withCharset } from './lib/content.js';
import { hashPassword, kdfIterations, verifyPassword } from './lib/password.js';
import { cookieName, expiredCookie, newSessionId, randomToken, readCookie, sessionCookie, signSession, timingSafeEqual, verifySession } from './lib/session.js';
import { deleteFile, deletePage, deleteTemporary, getFile, getPage, getTemporary, isExpired, listFiles, listPages, putFile, putPage, putTemporary, StorageNotConfiguredError } from './lib/store.js';
import { authenticationOptions, bytesToBase64url, registrationOptions, verifyAuthentication, verifyRegistration } from './lib/passkeys.js';
import { contentKey, isPin, isSetupSecret, PIN_PAGES } from './lib/pins.js';
import { injectHostedPages, renderError, renderLogin, renderNotFound, renderPasskeyEnroll, renderPinSetup } from './lib/render.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_META_BYTES = 32 * 1024;
const MAX_WEBAUTHN_BYTES = 64 * 1024;
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW = 15 * 60;
const PASSKEY_LIMIT = 30;
const PASSKEY_CHALLENGE_SECONDS = 5 * 60;
const PASSKEY_ENROLL_SECONDS = 15 * 60;
const MAX_PASSKEYS = 20;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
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

  const rest = slash === -1 ? '' : raw.slice(slash);
  const authPath = rest.replace(/\/+$/, '');
  const pinPage = Object.hasOwn(PIN_PAGES, slug) ? PIN_PAGES[slug] : null;
  if (pinPage && authPath === '/__setup') return await handlePinSetup(request, env, url, slug, pinPage);

  const meta = await getPage(env, slug);
  if (!meta) return pageResponse(renderNotFound(), 404);

  if (authPath === '/__auth' || authPath === '__auth') return await handleAuth(request, env, url, slug, meta);
  if (authPath === '/__logout' || authPath === '__logout') return handleLogout(request, url, slug, meta);
  if (authPath === '/__passkey/enroll') return await handlePasskeyEnrollPage(request, env, url, slug, meta);
  if (authPath === '/__passkey/enroll/options') return await handlePasskeyEnrollOptions(request, env, url, slug, meta);
  if (authPath === '/__passkey/enroll/verify') return await handlePasskeyEnrollVerify(request, env, url, slug, meta);
  if (authPath === '/__passkey/options') return await handlePasskeyOptions(request, env, url, slug, meta);
  if (authPath === '/__passkey/verify') return await handlePasskeyVerify(request, env, url, slug, meta);

  if (pinPage && authPath === '/__passkey/add') {
    if (!(await isAuthorized(request, env, slug, meta))) return redirect(`/p/${slug}/__auth`, 302);
    if ((meta.passkeys || []).length >= MAX_PASSKEYS) return pageResponse(renderError('Too many Face IDs', 'Set a new PIN to clear them all.'), 409);
    return redirect(`${await faceIdOffer(env, slug)}&add`, 302);
  }

  if (rest === '') return redirect(`/p/${slug}/${url.search}`, 301);

  if (pageProtected(meta)) {
    if (!(await isAuthorized(request, env, slug, meta))) {
      if ((request.method === 'GET' || request.method === 'HEAD') && wantsHtml(request)) {
        const next = `${url.pathname}${url.search}`;
        return redirect(`/p/${slug}/__auth?next=${encodeURIComponent(next)}`, 302);
      }
      return new Response('Authentication required\n', {
        status: 401,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
      });
    }
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed();
  if (pinPage && rest === '/') return redirect(pinPage.home, 302);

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

async function handlePinSetup(request, env, url, slug, page) {
  const show = (error, status) => pageResponse(renderPinSetup({ slug, title: page.title, error }), status);
  if (request.method === 'GET') return show('', 200);
  if (request.method !== 'POST') return methodNotAllowed();
  const sessionSecret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  if (!sessionSecret) return show('The server has no session secret.', 503);
  const body = await request.text();
  if (body.length > 1024) return show('That request was too large.', 413);
  const form = new URLSearchParams(body);
  const secret = form.get('secret') || '';
  if (!(await isSetupSecret(page, secret))) return show('Open this page from the dashboard link.', 403);
  const pin = form.get('pin') || '';
  if (!isPin(pin)) return show('Use 4 to 12 digits.', 400);

  const existing = await getPage(env, slug);
  const now = new Date().toISOString();
  const meta = {
    slug,
    title: page.title,
    description: '',
    label: null,
    listed: false,
    password: await hashPassword(pin, kdfIterations(env.PAGES_KDF_ITERATIONS)),
    passkeys: [],
    sessionId: newSessionId(),
    expiresAt: null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await putFile(env, slug, 'key.json', new TextEncoder().encode(JSON.stringify({ key: await contentKey(secret) })), 'application/json');
  await putPage(env, meta);
  return await openSession(env, url, slug, meta, sessionSecret, await faceIdOffer(env, slug));
}

async function faceIdOffer(env, slug) {
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + PASSKEY_ENROLL_SECONDS * 1000).toISOString();
  await putTemporary(env, `enroll:${token}`, { slug, name: 'Face ID', self: true, expiresAt }, PASSKEY_ENROLL_SECONDS);
  return `/p/${slug}/__passkey/enroll?token=${token}`;
}

function deviceTag(slug, meta) {
  return `${slug}:${meta.password?.id || ''}`;
}

async function openSession(env, url, slug, meta, secret, location) {
  const ttl = sessionTtl(env);
  const token = await signSession(secret, slug, authVersion(meta), Math.floor(Date.now() / 1000) + ttl);
  return new Response(null, {
    status: 303,
    headers: {
      location,
      'set-cookie': sessionCookie(slug, token, { maxAge: ttl, secure: url.protocol === 'https:' }),
      'cache-control': 'no-store',
    },
  });
}

async function handleAuth(request, env, url, slug, meta) {
  if (!pageProtected(meta)) return redirect(`/p/${slug}/`, 302);
  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  const authId = authVersion(meta);
  const hasPassword = Boolean(meta.password);
  const hasPasskeys = Boolean(meta.passkeys?.length);
  const queryNext = safeNext(url.searchParams.get('next'), slug);
  const pin = Object.hasOwn(PIN_PAGES, slug);
  const base = { slug, title: meta.title, next: queryNext, hasPassword, hasPasskeys, pin, device: deviceTag(slug, meta) };

  if (!secret || !authId) {
    return pageResponse(renderLogin({ ...base, error: 'This page is protected, but the server has no session secret.' }), 503);
  }

  if (request.method === 'GET') {
    if (await isAuthorized(request, env, slug, meta)) return redirect(queryNext, 303);
    return pageResponse(renderLogin(base), 200);
  }

  if (request.method !== 'POST') return methodNotAllowed();

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 16 * 1024) return pageResponse(renderLogin({ ...base, error: 'That request was too large.' }), 413);

  const body = await request.text();
  if (body.length > 16 * 1024) return pageResponse(renderLogin({ ...base, error: 'That request was too large.' }), 413);
  const form = new URLSearchParams(body);
  const password = form.get('password') || '';
  const next = safeNext(form.get('next') || queryNext, slug);
  const withNext = { ...base, next };

  if (!hasPassword) {
    return pageResponse(renderLogin({ ...withNext, error: 'This page uses Face ID. Use the passkey button.' }), 400);
  }

  if (pin && env.PIN_LIMIT && !(await env.PIN_LIMIT.limit({ key: slug })).success) {
    return pageResponse(renderLogin({ ...withNext, error: retryMessage(60) }), 429, { 'retry-after': '60' });
  }

  const gate = await reserveLoginAttempt(env, request, slug);
  if (!gate.allowed) {
    return pageResponse(
      renderLogin({ ...withNext, error: retryMessage(gate.retryAfter) }),
      429,
      { 'retry-after': String(gate.retryAfter) },
    );
  }

  if (password.length > 256 || !(await verifyPassword(password, meta.password))) {
    const wait = loginDelay(gate.attempts);
    return pageResponse(renderLogin({
      ...withNext,
      error: `That ${pin ? 'PIN' : 'password'} didn’t work.${wait ? ` Try again in ${wait} seconds.` : ''}`,
    }), 401);
  }

  await clearLoginAttempts(env, request, slug);
  const offer = pin && (meta.passkeys || []).length < MAX_PASSKEYS;
  return await openSession(env, url, slug, meta, secret, offer ? await faceIdOffer(env, slug) : next);
}

function handleLogout(request, url, slug, meta) {
  const secure = url.protocol === 'https:';
  const target = pageProtected(meta) ? `/p/${slug}/__auth` : `/p/${slug}/`;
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
  const authId = authVersion(meta);
  if (!authId) return false;
  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  if (!secret) return false;
  const token = readCookie(request, cookieName(slug));
  if (!token) return false;
  return verifySession(secret, slug, authId, token);
}

function pageProtected(meta) {
  return Boolean(meta.password || meta.passkeys?.length);
}

function authVersion(meta) {
  return meta.sessionId || meta.password?.id || null;
}

async function reserveLoginAttempt(env, request, slug) {
  if (!env.PAGES) return { allowed: true, attempts: 0, retryAfter: 0 };
  const key = loginKey(request, slug);
  try {
    const raw = await env.PAGES.get(key, { type: 'json' });
    const record = raw && typeof raw === 'object' ? raw : {};
    const attempts = Number.isInteger(record.attempts) && record.attempts >= 0 ? record.attempts : 0;
    const last = Number(record.last) || 0;
    const now = Date.now();
    if (attempts >= LOGIN_LIMIT) return { allowed: false, attempts, retryAfter: LOGIN_WINDOW };
    const wait = loginDelay(attempts);
    if (last && now < last + wait * 1000) {
      return {
        allowed: false,
        attempts,
        retryAfter: Math.max(1, Math.ceil((last + wait * 1000 - now) / 1000)),
      };
    }
    await env.PAGES.put(key, JSON.stringify({ attempts: attempts + 1, last: now }), { expirationTtl: LOGIN_WINDOW });
    return { allowed: true, attempts: attempts + 1, retryAfter: 0 };
  } catch (error) {
    console.error('login rate limit failed', error);
    return { allowed: true, attempts: 0, retryAfter: 0 };
  }
}

async function clearLoginAttempts(env, request, slug) {
  if (!env.PAGES) return;
  try {
    await env.PAGES.delete(loginKey(request, slug));
  } catch (error) {
    console.error('login rate limit reset failed', error);
  }
}

function loginKey(request, slug) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  return `rl:${slug}:${ip}`;
}

function loginDelay(attempts) {
  if (attempts < 2) return 0;
  return Math.min(60, 2 ** (attempts - 1));
}

function retryMessage(seconds) {
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return `Too many attempts. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
}

async function allowPasskey(env, request, slug) {
  if (!env.PAGES) return true;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = `wa:rl:${slug}:${ip}`;
  try {
    const current = Number(await env.PAGES.get(key)) || 0;
    if (current >= PASSKEY_LIMIT) return false;
    await env.PAGES.put(key, String(current + 1), { expirationTtl: LOGIN_WINDOW });
    return true;
  } catch (error) {
    console.error('passkey rate limit failed', error);
    return true;
  }
}

async function handlePasskeyEnrollPage(request, env, url, slug, meta) {
  if (request.method !== 'GET') return methodNotAllowed();
  const token = url.searchParams.get('token') || '';
  const enrollment = token ? await getTemporary(env, `enroll:${token}`) : null;
  if (!enrollment || enrollment.slug !== slug) {
    return pageResponse(renderError('Enrollment link expired', 'Ask for a new passkey enrolment link.'), 410);
  }
  return pageResponse(renderPasskeyEnroll({ slug, title: meta.title, token, name: enrollment.name || 'Passkey', self: Boolean(enrollment.self), add: url.searchParams.has('add'), device: deviceTag(slug, meta) }), 200);
}

async function handlePasskeyEnrollOptions(request, env, url, slug, meta) {
  if (request.method !== 'POST') return methodNotAllowedJson();
  const parsed = await readJsonBody(request, MAX_WEBAUTHN_BYTES);
  if (parsed.error) return jsonError(parsed.status, parsed.error);
  const token = stringValue(parsed.value.token);
  const enrollment = token ? await getTemporary(env, `enroll:${token}`) : null;
  if (!enrollment || enrollment.slug !== slug) return jsonError(410, 'Enrollment link expired');

  let options;
  try {
    options = await registrationOptions(env, url, meta);
  } catch (error) {
    console.error('passkey registration options failed', error);
    return jsonError(400, 'Could not start passkey registration');
  }

  const challengeId = randomToken(16);
  const expiresAt = new Date(Date.now() + PASSKEY_CHALLENGE_SECONDS * 1000).toISOString();
  await putTemporary(env, `challenge:${challengeId}`, {
    type: 'register',
    slug,
    token,
    challenge: options.challenge,
    expiresAt,
  }, PASSKEY_CHALLENGE_SECONDS);
  return json({ challengeId, options });
}

async function handlePasskeyEnrollVerify(request, env, url, slug, meta) {
  if (request.method !== 'POST') return methodNotAllowedJson();
  if (!(env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN)) return jsonError(503, 'Session secret is not configured');
  const parsed = await readJsonBody(request, MAX_WEBAUTHN_BYTES);
  if (parsed.error) return jsonError(parsed.status, parsed.error);
  const body = parsed.value;
  const token = stringValue(body.token);
  const challengeId = stringValue(body.challengeId);
  const enrollment = token ? await getTemporary(env, `enroll:${token}`) : null;
  if (!enrollment || enrollment.slug !== slug) return jsonError(410, 'Enrollment link expired');

  const challengeKey = `challenge:${challengeId}`;
  const challenge = challengeId ? await getTemporary(env, challengeKey) : null;
  if (challenge) await deleteTemporary(env, challengeKey);
  if (!challenge || challenge.type !== 'register' || challenge.slug !== slug || challenge.token !== token) {
    return jsonError(400, 'Registration challenge expired');
  }
  if (!body.response || typeof body.response !== 'object') return jsonError(400, 'Missing credential');

  let verification;
  try {
    verification = await verifyRegistration(env, url, body.response, challenge.challenge);
  } catch (error) {
    console.error('passkey registration verification failed', error);
    return jsonError(400, 'Passkey registration could not be verified');
  }
  if (!verification.verified || !verification.registrationInfo) {
    return jsonError(400, 'Passkey registration could not be verified');
  }

  const info = verification.registrationInfo;
  const credential = info.credential;
  const latest = await getPage(env, slug);
  if (!latest) return jsonError(404, 'Not found');
  const passkeys = [...(latest.passkeys || [])];
  if (passkeys.some((passkey) => passkey.id === credential.id)) return jsonError(409, 'This passkey is already registered');
  const now = new Date().toISOString();
  passkeys.push({
    id: credential.id,
    publicKey: bytesToBase64url(credential.publicKey),
    counter: credential.counter || 0,
    transports: credential.transports || body.response.response?.transports || [],
    name: enrollment.name || 'Passkey',
    createdAt: now,
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
  });

  const updated = { ...latest, passkeys, sessionId: enrollment.self ? authVersion(latest) : newSessionId(), updatedAt: now };
  await putPage(env, updated);
  await deleteTemporary(env, `enroll:${token}`);

  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  const ttl = sessionTtl(env);
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const session = await signSession(secret, slug, updated.sessionId, expiresAt);
  return json({
    ok: true,
    passkey: { id: credential.id, name: enrollment.name || 'Passkey' },
    redirect: `/p/${slug}/`,
  }, 200, {
    'set-cookie': sessionCookie(slug, session, { maxAge: ttl, secure: url.protocol === 'https:' }),
  });
}

async function handlePasskeyOptions(request, env, url, slug, meta) {
  if (request.method !== 'POST') return methodNotAllowedJson();
  if (!meta.passkeys?.length) return jsonError(400, 'No passkeys are registered for this page');
  if (!(await allowPasskey(env, request, slug))) return jsonError(429, 'Too many attempts. Try again in 15 minutes.');

  let options;
  try {
    options = await authenticationOptions(env, url, meta);
  } catch (error) {
    console.error('passkey authentication options failed', error);
    return jsonError(400, 'Could not start passkey login');
  }

  const challengeId = randomToken(16);
  const expiresAt = new Date(Date.now() + PASSKEY_CHALLENGE_SECONDS * 1000).toISOString();
  await putTemporary(env, `challenge:${challengeId}`, {
    type: 'authenticate',
    slug,
    challenge: options.challenge,
    expiresAt,
  }, PASSKEY_CHALLENGE_SECONDS);
  return json({ challengeId, options });
}

async function handlePasskeyVerify(request, env, url, slug, meta) {
  if (request.method !== 'POST') return methodNotAllowedJson();
  const parsed = await readJsonBody(request, MAX_WEBAUTHN_BYTES);
  if (parsed.error) return jsonError(parsed.status, parsed.error);
  const body = parsed.value;
  const challengeId = stringValue(body.challengeId);
  const challengeKey = `challenge:${challengeId}`;
  const challenge = challengeId ? await getTemporary(env, challengeKey) : null;
  if (challenge) await deleteTemporary(env, challengeKey);
  if (!challenge || challenge.type !== 'authenticate' || challenge.slug !== slug) {
    return jsonError(400, 'Passkey challenge expired');
  }
  if (!body.response || typeof body.response !== 'object') return jsonError(400, 'Missing credential');

  const passkey = (meta.passkeys || []).find((candidate) => candidate.id === body.response.id);
  if (!passkey) return jsonError(400, 'Passkey is not registered for this page');

  let verification;
  try {
    verification = await verifyAuthentication(env, url, body.response, challenge.challenge, passkey);
  } catch (error) {
    console.error('passkey authentication verification failed', error);
    return jsonError(400, 'Passkey could not be verified');
  }
  if (!verification.verified) return jsonError(400, 'Passkey could not be verified');

  const latest = await getPage(env, slug);
  if (!latest) return jsonError(404, 'Not found');
  if (!(latest.passkeys || []).some((candidate) => candidate.id === passkey.id)) {
    return jsonError(400, 'Passkey is not registered for this page');
  }

  const now = new Date().toISOString();
  const updated = {
    ...latest,
    passkeys: latest.passkeys.map((candidate) => candidate.id === passkey.id
      ? { ...candidate, counter: verification.authenticationInfo.newCounter, lastUsedAt: now }
      : candidate),
  };
  await putPage(env, updated);

  const secret = env.PAGES_SESSION_SECRET || env.PAGES_API_TOKEN;
  const authId = authVersion(updated);
  if (!secret || !authId) return jsonError(503, 'Session secret is not configured');
  const ttl = sessionTtl(env);
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const session = await signSession(secret, slug, authId, expiresAt);
  return json({
    ok: true,
    redirect: safeNext(body.next, slug),
  }, 200, {
    'set-cookie': sessionCookie(slug, session, { maxAge: ttl, secure: url.protocol === 'https:' }),
  });
}

async function readJsonBody(request, limit) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > limit) return { error: 'Request is too large', status: 413 };
  const text = await request.text();
  if (text.length > limit) return { error: 'Request is too large', status: 413 };
  try {
    return { value: JSON.parse(text || '{}') };
  } catch {
    return { error: 'Expected a JSON body', status: 400 };
  }
}

function stringValue(value) {
  return typeof value === 'string' && value.length <= 4096 ? value : '';
}

function serveFile(request, meta, path, file) {
  const bytes = new Uint8Array(file.data);
  const contentType = withCharset(contentTypeFor(path, file.metadata.contentType));
  const protectedPage = pageProtected(meta);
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

  if (parts[1] === 'pages' && parts[3] === 'passkeys' && parts.length === 5) {
    const slug = parts[2];
    if (!isValidSlug(slug)) return jsonError(404, 'Not found');
    const failure = authFailure(request, env);
    if (failure) return failure;
    if (parts[4] === 'enroll') {
      if (request.method !== 'POST') return methodNotAllowedJson();
      return await createPasskeyEnrollment(request, env, url, slug);
    }
    if (request.method === 'DELETE') return await removePasskey(env, slug, parts[4]);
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
    if (parts.length === 5 && parts[4] === 'passkeys' && request.method === 'GET') {
      if (!isValidSlug(parts[3])) return jsonError(404, 'Not found');
      const meta = await getPage(env, parts[3]);
      if (!meta) return jsonError(404, 'Not found');
      return json({ passkeys: (meta.passkeys || []).map(passkeySummary) });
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

async function createPasskeyEnrollment(request, env, url, slug) {
  const meta = await getPage(env, slug);
  if (!meta) return jsonError(404, 'Not found');
  const parsed = await readJsonBody(request, MAX_META_BYTES);
  if (parsed.error) return jsonError(parsed.status, parsed.error);
  const name = typeof parsed.value.name === 'string' ? parsed.value.name.trim().slice(0, 40) : '';

  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + PASSKEY_ENROLL_SECONDS * 1000).toISOString();
  await putTemporary(env, `enroll:${token}`, {
    slug,
    name: name || 'Passkey',
    expiresAt,
  }, PASSKEY_ENROLL_SECONDS);

  const path = `/p/${slug}/__passkey/enroll?token=${token}`;
  const origin = String(env.PAGES_ORIGIN || url.origin).replace(/\/+$/, '');
  return json({ token, path, url: `${origin}${path}`, expiresAt });
}

async function removePasskey(env, slug, id) {
  const meta = await getPage(env, slug);
  if (!meta) return jsonError(404, 'Not found');
  if (!(meta.passkeys || []).some((passkey) => passkey.id === id)) return jsonError(404, 'Passkey not found');
  const passkeys = meta.passkeys.filter((passkey) => passkey.id !== id);
  if (!passkeys.length && !meta.password) {
    return jsonError(409, 'This is the last passkey and the page has no password. Set a password first or delete the page.');
  }
  const updated = {
    ...meta,
    passkeys,
    sessionId: newSessionId(),
    updatedAt: new Date().toISOString(),
  };
  await putPage(env, updated);
  return json({ ok: true });
}

function passkeySummary(passkey) {
  return {
    id: passkey.id,
    name: passkey.name || 'Passkey',
    createdAt: passkey.createdAt || null,
    lastUsedAt: passkey.lastUsedAt || null,
    deviceType: passkey.deviceType || null,
    backedUp: Boolean(passkey.backedUp),
  };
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
  let rotateSession = false;
  if (Object.prototype.hasOwnProperty.call(body, 'password')) {
    rotateSession = true;
    if (body.password === null || body.password === '') {
      password = null;
    } else if (typeof body.password !== 'string') {
      return jsonError(400, 'password must be a string or null');
    } else {
      if (body.password.length < 4) return jsonError(400, 'password must be at least 4 characters');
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
    passkeys: existing?.passkeys || [],
    sessionId: rotateSession ? newSessionId() : (existing?.sessionId || null),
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
    protected: pageProtected(meta),
    url: `/p/${meta.slug}/`,
  };
}

function adminMeta(meta) {
  return {
    ...publicMeta(meta),
    listed: meta.listed !== false,
    passkeyCount: (meta.passkeys || []).length,
    passkeys: (meta.passkeys || []).map(passkeySummary),
  };
}

function pageResponse(html, status, extra = {}) {
  return new Response(html, { status, headers: { ...PAGE_HEADERS, ...extra } });
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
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
