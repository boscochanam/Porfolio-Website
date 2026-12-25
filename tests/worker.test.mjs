import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { scheduled } from '../worker/index.js';
import { contentTypeFor, escapeHtml, isValidSlug, normalizeFilePath, withCharset } from '../worker/lib/content.js';
import { contentKey, PIN_PAGES } from '../worker/lib/pins.js';
import { hashPassword, verifyPassword } from '../worker/lib/password.js';
import { signSession, verifySession } from '../worker/lib/session.js';

const TOKEN = 'test-token';
const STATIC_PAGES = `<!doctype html><html><body><main>
<section class="blk"><h2>Newest first</h2><ul class="pg-grid"></ul></section>
<!-- hosted-pages-start --><section class="blk" id="hosted" hidden></section><!-- hosted-pages-end -->
</main></body></html>`;

test('slug and path validation', () => {
  assert.equal(isValidSlug('mscs'), true);
  assert.equal(isValidSlug('mscs-dashboard-2027'), true);
  assert.equal(isValidSlug('a'), true);
  assert.equal(isValidSlug('-mscs'), false);
  assert.equal(isValidSlug('mscs-'), false);
  assert.equal(isValidSlug('MS-CS'), false);
  assert.equal(isValidSlug('../mscs'), false);
  assert.equal(isValidSlug('a'.repeat(65)), false);

  assert.equal(normalizeFilePath('index.html'), 'index.html');
  assert.equal(normalizeFilePath('assets/app.js'), 'assets/app.js');
  assert.equal(normalizeFilePath('a//b/./c.css'), 'a/b/c.css');
  assert.equal(normalizeFilePath('../secret'), null);
  assert.equal(normalizeFilePath('a/../../b'), null);
  assert.equal(normalizeFilePath('/etc/passwd'), null);
  assert.equal(normalizeFilePath('a\\b'), null);
  assert.equal(normalizeFilePath('__auth'), null);
  assert.equal(normalizeFilePath('__auth/nested'), null);
  assert.equal(normalizeFilePath('%2e%2e%2fsecret'), null);
});

test('content types and escaping', () => {
  assert.equal(contentTypeFor('index.html', 'text/plain'), 'text/html');
  assert.equal(contentTypeFor('assets/app.js'), 'text/javascript');
  assert.equal(contentTypeFor('data.json'), 'application/json');
  assert.equal(contentTypeFor('file.unknown', 'image/png; charset=binary'), 'image/png');
  assert.equal(contentTypeFor('file.unknown', 'not a type'), 'application/octet-stream');
  assert.equal(withCharset('text/html'), 'text/html; charset=utf-8');
  assert.equal(withCharset('image/png'), 'image/png');
  assert.equal(escapeHtml('<b>"x" & y\'</b>'), '&lt;b&gt;&quot;x&quot; &amp; y&#39;&lt;/b&gt;');
});

test('password hashing and sessions', async () => {
  const record = await hashPassword('correct horse battery', 10_000);
  assert.equal(await verifyPassword('correct horse battery', record), true);
  assert.equal(await verifyPassword('wrong', record), false);

  const secret = 'session-secret';
  const expires = Math.floor(Date.now() / 1000) + 60;
  const token = await signSession(secret, 'mscs', record.id, expires);
  assert.equal(await verifySession(secret, 'mscs', record.id, token), true);
  assert.equal(await verifySession(secret, 'mscs', 'other', token), false);
  assert.equal(await verifySession(secret, 'other', record.id, token), false);
  assert.equal(await verifySession(secret, 'mscs', record.id, `${expires}.bad`), false);

  const old = await signSession(secret, 'mscs', record.id, expires);
  const changed = await hashPassword('new password', 10_000);
  assert.notEqual(changed.id, record.id);
  assert.equal(await verifySession(secret, 'mscs', changed.id, old), false);
});

test('API requires a bearer token and publishes a page', async () => {
  const env = makeEnv();

  let response = await call(env, '/api/pages/mscs', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'MSCS dashboard' }),
  });
  assert.equal(response.status, 401);

  response = await putPage(env, 'mscs', { title: 'MSCS dashboard', description: 'Applications and deadlines' });
  assert.equal(response.slug, 'mscs');
  assert.equal(response.protected, false);

  await upload(env, 'mscs', 'index.html', '<h1>MSCS dashboard</h1>');
  await upload(env, 'mscs', 'assets/app.css', 'body{color:red}');

  response = await call(env, '/p/mscs/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /MSCS dashboard/);

  response = await call(env, '/p/mscs/../secret', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 404);

  response = await call(env, '/api/pages');
  assert.equal(response.status, 200);
  const listing = await response.json();
  assert.equal(listing.pages.length, 1);
  assert.equal(listing.pages[0].slug, 'mscs');
  assert.equal(listing.pages[0].protected, false);
  assert.equal(listing.pages[0].url, '/p/mscs/');
  assert.equal('password' in listing.pages[0], false);

  response = await call(env, '/pages/', { headers: { accept: 'text/html' } });
  const html = await response.text();
  assert.match(html, /MSCS dashboard/);
  assert.match(html, /pg-card/);
  assert.doesNotMatch(html, /hosted-pages-start/);

  response = await call(env, '/p/mscs/assets/app.css');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/css/);
});

test('password-protected pages gate content and invalidate sessions on change', async () => {
  const env = makeEnv();
  await putPage(env, 'secret', { title: 'Secret dashboard', password: 'correct horse battery' });
  await upload(env, 'secret', 'index.html', '<p>classified</p>');

  let response = await call(env, '/p/secret/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 302);
  assert.match(response.headers.get('location'), /\/p\/secret\/__auth/);

  response = await call(env, '/p/secret/');
  assert.equal(response.status, 401);

  response = await call(env, '/p/secret/__auth', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Enter the password/);

  response = await login(env, 'secret', 'wrong');
  assert.equal(response.status, 401);

  response = await login(env, 'secret', 'correct horse battery');
  assert.equal(response.status, 303);
  const cookie = getCookie(response, 'pages_secret');
  assert.ok(cookie);

  response = await call(env, '/p/secret/', { headers: { accept: 'text/html', cookie } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /classified/);

  response = await call(env, '/p/secret/', { headers: { accept: 'text/html', cookie: `${cookie}x` } });
  assert.equal(response.status, 302);

  await putPage(env, 'secret', { password: 'a different password' });
  response = await call(env, '/p/secret/', { headers: { accept: 'text/html', cookie } });
  assert.equal(response.status, 302);

  response = await login(env, 'secret', 'a different password');
  assert.equal(response.status, 303);

  response = await call(env, '/p/secret/__logout');
  assert.equal(response.status, 303);
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
});

test('unlisted pages stay out of the listing but remain reachable', async () => {
  const env = makeEnv();
  await putPage(env, 'quiet', { title: 'Quiet page', listed: false });
  await upload(env, 'quiet', 'index.html', '<p>quiet</p>');

  let response = await call(env, '/api/pages');
  let listing = await response.json();
  assert.equal(listing.pages.length, 0);

  response = await callAdmin(env, '/api/admin/pages');
  listing = await response.json();
  assert.equal(listing.pages.length, 1);
  assert.equal(listing.pages[0].listed, false);

  response = await call(env, '/p/quiet/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');

  response = await call(env, '/pages/');
  assert.doesNotMatch(await response.text(), /Quiet page/);
});

test('four-digit PINs work with staggered retries', async () => {
  const env = makeEnv();
  await putPage(env, 'pin', { title: 'PIN page', password: '1738' });
  await upload(env, 'pin', 'index.html', '<p>pin</p>');

  let response = await login(env, 'pin', '0000');
  assert.equal(response.status, 401);
  response = await login(env, 'pin', '0000');
  assert.equal(response.status, 401);

  response = await login(env, 'pin', '1738');
  assert.equal(response.status, 429);
  assert.match(response.headers.get('retry-after'), /^\d+$/);

  await new Promise((resolve) => setTimeout(resolve, 2100));
  const success = await login(env, 'pin', '1738');
  assert.equal(success.status, 303);
  const cookie = getCookie(success, 'pages_pin');
  assert.ok(cookie);

  response = await call(env, '/p/pin/', { headers: { accept: 'text/html', cookie } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /pin/);
});

test('a PIN page is set up by its owner, opens with the PIN and offers Face ID', async () => {
  const env = makeEnv();
  const owner = 'owner-secret';
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(owner)));
  PIN_PAGES.demo = { title: 'Demo', home: '/demo/', setupHash: Buffer.from(digest).toString('hex') };
  const setup = (secret, pin) => call(env, '/p/demo/__setup', { method: 'POST', body: new URLSearchParams({ secret, pin }) });

  assert.equal((await call(env, '/p/demo/__setup')).status, 200);
  assert.equal((await setup('guess', '123456')).status, 403);
  assert.equal((await setup('', '123456')).status, 403);
  assert.equal((await setup(owner, 'abcd')).status, 400);
  assert.equal((await call(env, '/p/demo/key.json')).status, 404);

  let response = await setup(owner, '123456');
  assert.equal(response.status, 303);
  assert.match(response.headers.get('location'), /^\/p\/demo\/__passkey\/enroll\?token=/);
  const first = getCookie(response, 'pages_demo');

  response = await call(env, '/p/demo/key.json');
  assert.equal(response.status, 401);
  assert.doesNotMatch(await response.text(), /key"/);
  response = await call(env, '/p/demo/key.json', { headers: { cookie: first } });
  assert.deepEqual(await response.json(), { key: await contentKey(owner) });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  response = await call(env, '/p/demo/', { headers: { cookie: first } });
  assert.equal(response.headers.get('location'), '/demo/');

  assert.equal((await login(env, 'demo', '000000')).status, 401);
  response = await login(env, 'demo', '123456');
  assert.equal(response.status, 303);
  const offer = await (await call(env, response.headers.get('location'))).text();
  assert.match(offer, /Open with Face ID next time/);
  assert.match(offer, /Not now/);

  assert.equal((await call(env, '/p/demo/__passkey/add')).headers.get('location'), '/p/demo/__auth');
  response = await call(env, '/p/demo/__passkey/add', { headers: { cookie: first } });
  assert.match(response.headers.get('location'), /enroll\?token=[\w-]+&add$/);
  assert.match(await (await call(env, response.headers.get('location'))).text(), /Send a link to another phone/);

  await setup(owner, '654321');
  assert.equal((await call(env, '/p/demo/key.json', { headers: { cookie: first } })).status, 401);
  assert.equal((await login(env, 'demo', '123456')).status, 401);

  env.PIN_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await login(env, 'demo', '654321')).status, 429);
  assert.doesNotMatch(JSON.stringify(await (await call(env, '/api/pages')).json()), /Demo/);
  delete PIN_PAGES.demo;
});

test('invalid uploads and deletions', async () => {
  const env = makeEnv();
  await putPage(env, 'mscs', { title: 'MSCS' });

  let response = await callAdmin(env, '/api/pages/mscs/file/%2e%2e%2fsecret', {
    method: 'PUT',
    headers: { 'content-type': 'text/html' },
    body: '<h1>nope</h1>',
  });
  assert.equal(response.status, 400);

  response = await callAdmin(env, '/api/pages/mscs/file/assets/app.js', {
    method: 'PUT',
    headers: { 'content-type': 'text/javascript' },
    body: 'console.log(1)',
  });
  assert.equal(response.status, 200);

  response = await callAdmin(env, '/api/admin/pages/mscs/files');
  const files = await response.json();
  assert.deepEqual(files.files.map((file) => file.path), ['assets/app.js']);

  response = await callAdmin(env, '/api/pages/mscs');
  assert.equal(response.status, 200);

  response = await callAdmin(env, '/api/pages/mscs', { method: 'DELETE' });
  assert.equal(response.status, 200);
  response = await callAdmin(env, '/api/admin/pages/mscs');
  assert.equal(response.status, 404);
  response = await call(env, '/p/mscs/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 404);
});

test('pages listing is omitted when there are no hosted pages', async () => {
  const env = makeEnv();
  const response = await call(env, '/pages/');
  const html = await response.text();
  assert.doesNotMatch(html, /hosted-pages-start/);
  assert.doesNotMatch(html, /id="hosted"/);
});

test('pagination, conditional requests, and setup failures', async () => {
  const env = makeEnv();
  for (const slug of ['one', 'two', 'three', 'four']) {
    await putPage(env, slug, { title: slug.toUpperCase() });
    await upload(env, slug, 'index.html', `<h1>${slug}</h1>`);
  }

  let response = await call(env, '/api/pages');
  let listing = await response.json();
  assert.equal(listing.pages.length, 4);

  response = await call(env, '/p/one/');
  assert.equal(response.status, 200);
  const etag = response.headers.get('etag');
  assert.ok(etag);

  response = await call(env, '/p/one/', { headers: { 'if-none-match': etag } });
  assert.equal(response.status, 304);
  assert.equal(response.headers.get('etag'), etag);

  const noToken = { ...env, PAGES_API_TOKEN: '' };
  response = await call(noToken, '/api/pages/one', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Nope' }),
  });
  assert.equal(response.status, 503);

  const noStorage = { ...env, PAGES: null };
  response = await call(noStorage, '/api/pages');
  assert.equal(response.status, 503);
  response = await call(noStorage, '/pages/');
  assert.equal(response.status, 200);

  response = await callAdmin(env, '/api/pages/short-pass', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Short password', password: 'abc' }),
  });
  assert.equal(response.status, 400);
});

test('login redirects do not loop back to the auth route', async () => {
  const env = makeEnv();
  await putPage(env, 'secret', { title: 'Secret', password: 'correct horse battery' });
  await upload(env, 'secret', 'index.html', '<p>classified</p>');

  let response = await call(env, '/p/secret/__auth?next=%2Fp%2Fsecret%2F__auth', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);

  response = await call(env, '/p/secret/__auth', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    body: new URLSearchParams({ password: 'correct horse battery', next: '/p/secret/__auth' }).toString(),
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/p/secret/');
});

test('page lifetimes hide expired pages', async () => {
  const env = makeEnv();
  let response = await callAdmin(env, '/api/pages/temp', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Temporary', ttlSeconds: 3600 }),
  });
  assert.equal(response.status, 200);
  const meta = (await response.json()).page;
  assert.ok(meta.expiresAt);
  const remaining = Date.parse(meta.expiresAt) - Date.now();
  assert.ok(remaining > 3_500_000 && remaining <= 3_600_000);

  await upload(env, 'temp', 'index.html', '<p>temporary</p>');
  response = await call(env, '/p/temp/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);

  response = await callAdmin(env, '/api/pages/temp', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
  });
  assert.equal(response.status, 200);

  response = await call(env, '/p/temp/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 404);
  response = await call(env, '/api/pages');
  assert.equal((await response.json()).pages.length, 0);
  response = await callAdmin(env, '/api/admin/pages/temp');
  assert.equal(response.status, 404);
});

test('scheduled cleanup removes expired pages and files', async () => {
  const env = makeEnv();
  await putPage(env, 'gone', { title: 'Gone', expiresAt: new Date(Date.now() - 1000).toISOString() });
  await upload(env, 'gone', 'index.html', '<p>gone</p>');

  const pending = [];
  await scheduled({}, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);

  assert.equal(env.PAGES.data.has('page:gone'), false);
  assert.equal(env.PAGES.data.has('file:gone:index.html'), false);
});

test('passkey enrolment and login options', async () => {
  const env = makeEnv();
  env.PAGES_RP_ID = 'example.com';
  env.PAGES_ORIGIN = 'https://example.com';
  await putPage(env, 'keyed', { title: 'Keyed page' });

  let response = await callAdmin(env, '/api/pages/keyed/passkeys/enroll', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'iPhone' }),
  });
  assert.equal(response.status, 200);
  const enrollment = await response.json();
  assert.ok(enrollment.token);
  assert.match(enrollment.path, /__passkey\/enroll\?token=/);

  response = await call(env, `/p/keyed/__passkey/enroll?token=${enrollment.token}`);
  assert.equal(response.status, 200);
  const enrollmentHtml = await response.text();
  assert.match(enrollmentHtml, /Add Face ID/);
  assert.match(enrollmentHtml, /data-passkey-enroll/);

  response = await call(env, '/p/keyed/__passkey/enroll/options', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: enrollment.token }),
  });
  assert.equal(response.status, 200);
  const registration = await response.json();
  assert.equal(registration.options.rp.id, 'example.com');
  assert.ok(registration.options.challenge);
  assert.equal(registration.options.authenticatorSelection.userVerification, 'required');
  assert.equal((registration.options.excludeCredentials || []).length, 0);

  await seedPage(env, 'keyed', {
    title: 'Keyed page',
    passkeys: [{ id: 'ZmFrZS1wYXNza2V5', publicKey: 'AA', counter: 0, transports: [], name: 'Fake', createdAt: new Date().toISOString() }],
    sessionId: 'session-for-tests',
  });
  await upload(env, 'keyed', 'index.html', '<p>keyed</p>');

  response = await call(env, '/p/keyed/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 302);
  response = await call(env, '/p/keyed/__auth', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);
  const loginHtml = await response.text();
  assert.match(loginHtml, /Use Face ID/);
  assert.doesNotMatch(loginHtml, /name="password"/);

  response = await call(env, '/p/keyed/__passkey/options', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 200);
  const authentication = await response.json();
  assert.equal(authentication.options.rpId, 'example.com');
  assert.equal(authentication.options.allowCredentials[0].id, 'ZmFrZS1wYXNza2V5');
  assert.equal(authentication.options.userVerification, 'required');

  response = await call(env, '/p/keyed/__passkey/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ challengeId: 'missing', response: { id: 'ZmFrZS1wYXNza2V5' } }),
  });
  assert.equal(response.status, 400);

  response = await callAdmin(env, '/api/admin/pages/keyed/passkeys');
  assert.equal(response.status, 200);
  const passkeys = await response.json();
  assert.equal(passkeys.passkeys.length, 1);
  assert.equal(passkeys.passkeys[0].name, 'Fake');

  response = await callAdmin(env, '/api/pages/keyed/passkeys/ZmFrZS1wYXNza2V5', { method: 'DELETE' });
  assert.equal(response.status, 409);

  await putPage(env, 'keyed', { password: 'correct horse battery' });
  response = await callAdmin(env, '/api/pages/keyed/passkeys/ZmFrZS1wYXNza2V5', { method: 'DELETE' });
  assert.equal(response.status, 200);
  response = await call(env, '/p/keyed/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 302);

  await putPage(env, 'keyed', { password: null });
  response = await call(env, '/p/keyed/', { headers: { accept: 'text/html' } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /keyed/);
});

function makeEnv() {
  return {
    PAGES: new MemoryKV(),
    ASSETS: {
      async fetch() {
        return new Response(STATIC_PAGES, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      },
    },
    PAGES_API_TOKEN: TOKEN,
    PAGES_SESSION_SECRET: 'test-session-secret',
  };
}

async function call(env, path, init = {}) {
  return worker.fetch(new Request(`https://example.com${path}`, init), env, { waitUntil() {} });
}

async function callAdmin(env, path, init = {}) {
  return call(env, path, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, ...(init.headers || {}) },
  });
}

async function putPage(env, slug, body) {
  const response = await callAdmin(env, `/api/pages/${slug}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  return (await response.json()).page;
}

async function seedPage(env, slug, meta) {
  await env.PAGES.put(`page:${slug}`, JSON.stringify({ slug, listed: true, ...meta }));
}

async function upload(env, slug, path, body) {
  const response = await callAdmin(env, `/api/pages/${slug}/file/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    headers: { 'content-type': contentTypeFor(path) },
    body,
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function login(env, slug, password) {
  return call(env, `/p/${slug}/__auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    body: new URLSearchParams({ password, next: `/p/${slug}/` }).toString(),
  });
}

function getCookie(response, name) {
  const values = response.headers.getSetCookie?.() || [response.headers.get('set-cookie')].filter(Boolean);
  const header = values.find((value) => value.startsWith(`${name}=`));
  return header ? header.split(';')[0] : null;
}

class MemoryKV {
  constructor() {
    this.data = new Map();
  }

  async get(key, options = {}) {
    const entry = this.data.get(key);
    if (!entry) return null;
    return decode(entry.value, options.type);
  }

  async getWithMetadata(key, options = {}) {
    const entry = this.data.get(key);
    if (!entry) return { value: null, metadata: null };
    return { value: decode(entry.value, options.type), metadata: entry.metadata ?? null };
  }

  async put(key, value, options = {}) {
    const copy = typeof value === 'string' ? value : new Uint8Array(value).slice();
    this.data.set(key, { value: copy, metadata: options.metadata ?? null });
  }

  async delete(key) {
    this.data.delete(key);
  }

  async list({ prefix = '', cursor } = {}) {
    const all = [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const slice = all.slice(start, start + 3);
    const next = start + slice.length;
    return {
      keys: slice.map((name) => ({ name, metadata: this.data.get(name).metadata ?? null })),
      list_complete: next >= all.length,
      cursor: next < all.length ? String(next) : undefined,
    };
  }
}

function decode(value, type) {
  if (type === 'json') return JSON.parse(typeof value === 'string' ? value : new TextDecoder().decode(value));
  if (type === 'arrayBuffer') {
    if (typeof value === 'string') return new TextEncoder().encode(value).buffer;
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  return typeof value === 'string' ? value : new TextDecoder().decode(value);
}
