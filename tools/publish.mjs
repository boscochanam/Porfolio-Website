#!/usr/bin/env node
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contentTypeFor, isValidSlug } from '../worker/lib/content.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const VALUE_OPTIONS = new Set(['slug', 'title', 'description', 'label', 'password', 'url', 'token', 'ttl', 'name', 'public-url', 'id']);
const BOOLEAN_OPTIONS = new Set(['public', 'unlisted', 'listed', 'no-prune', 'dry-run', 'json', 'help', 'persistent']);

const args = process.argv.slice(2);
if (!args.length || args[0] === '-h' || args[0] === '--help' || args[0] === 'help') usage();

let command = 'publish';
if (['list', 'delete', 'password', 'passkey', 'passkeys', 'passkey-remove'].includes(args[0])) command = args.shift();
const opts = parseOptions(args);
if (opts['no-prune']) opts.prune = false;
if (opts.persistent && opts.ttl === undefined) opts.ttl = '0';

if (opts.help) usage();
if (opts.public && opts.password) fail('Use either --password or --public, not both.');

const config = loadConfig(opts);

try {
  if (command === 'list') await listPagesCommand();
  else if (command === 'delete') await deleteCommand();
  else if (command === 'password') await passwordCommand();
  else if (command === 'passkey') await passkeyCommand();
  else if (command === 'passkeys') await passkeysCommand();
  else if (command === 'passkey-remove') await passkeyRemoveCommand();
  else await publishCommand();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function publishCommand() {
  const target = opts._[0];
  if (!target) usage();
  const slug = requireSlug(opts.slug || path.basename(path.resolve(target)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''));
  requireToken();

  const targetStat = await stat(target);
  const files = targetStat.isDirectory() ? await collectDirectory(target) : await collectFile(target);
  if (targetStat.isDirectory() && !files.some((file) => file.path === 'index.html')) {
    fail(`No index.html at the root of ${target}.`);
  }

  const existing = await getAdminPage(slug, { missingOk: true });
  const metadata = {};
  if (opts.title !== undefined) metadata.title = String(opts.title);
  if (opts.description !== undefined) metadata.description = String(opts.description);
  if (opts.label !== undefined) metadata.label = String(opts.label);
  if (opts.unlisted) metadata.listed = false;
  if (opts.listed) metadata.listed = true;
  if (opts.ttl !== undefined) metadata.expiresAt = ttlToExpiresAt(opts.ttl);
  if (opts.public) metadata.password = null;
  else if (opts.password !== undefined) metadata.password = String(opts.password);

  if (!existing) {
    metadata.title = metadata.title || humanize(slug);
    if (metadata.listed === undefined) metadata.listed = true;
  }

  if (opts['dry-run']) {
    console.log(`Would publish ${files.length} file${files.length === 1 ? '' : 's'} to ${config.url}/p/${slug}/`);
    console.log(`Metadata: ${JSON.stringify(metadata)}`);
    for (const file of files) console.log(`  ${file.path}  ${humanBytes(file.size)}`);
    return;
  }

  const result = await request(`/api/pages/${slug}`, { method: 'PUT', body: JSON.stringify(metadata), headers: { 'content-type': 'application/json' } });
  console.log(`${existing ? 'Updated' : 'Created'} ${result.page.slug} · ${result.page.title}`);

  const ordered = [...files].sort((a, b) => Number(a.path === 'index.html') - Number(b.path === 'index.html') || a.path.localeCompare(b.path));
  for (const file of ordered) {
    const data = await readFile(file.file);
    if (data.byteLength > MAX_FILE_BYTES) fail(`${file.path} is larger than 20 MB.`);
    const encoded = file.path.split('/').map(encodeURIComponent).join('/');
    await request(`/api/pages/${slug}/file/${encoded}`, {
      method: 'PUT',
      body: data,
      headers: { 'content-type': contentTypeFor(file.path) },
    });
    console.log(`  uploaded ${file.path}  ${humanBytes(data.byteLength)}`);
  }

  if (targetStat.isDirectory() && opts.prune !== false) {
    const local = new Set(files.map((file) => file.path));
    const remote = (await request(`/api/admin/pages/${slug}/files`)).files;
    const stale = remote.map((file) => file.path).filter((file) => !local.has(file));
    for (const file of stale) {
      const encoded = file.split('/').map(encodeURIComponent).join('/');
      await request(`/api/pages/${slug}/file/${encoded}`, { method: 'DELETE' });
      console.log(`  removed stale ${file}`);
    }
  }

  const page = await getAdminPage(slug);
  console.log(`\n${page.protected ? 'Password protected' : 'Public'}: ${config.url}/p/${slug}/`);
  if (page.listed === false) console.log('Unlisted: not shown on /pages/.');
}

async function listPagesCommand() {
  if (opts.slug) {
    const slug = requireSlug(opts.slug);
    const data = config.token
      ? await request(`/api/admin/pages/${slug}`)
      : await request(`/api/pages/${slug}`);
    printPages([data.page], { json: opts.json });
    return;
  }
  const data = config.token
    ? await request('/api/admin/pages')
    : await request('/api/pages');
  printPages(data.pages, { json: opts.json });
}

async function deleteCommand() {
  requireToken();
  const slug = requireSlug(opts._[0] || opts.slug);
  await request(`/api/pages/${slug}`, { method: 'DELETE' });
  console.log(`Deleted ${slug}.`);
}

async function passwordCommand() {
  requireToken();
  const slug = requireSlug(opts._[0] || opts.slug);
  if (opts.password === undefined && !opts.public && opts.ttl === undefined) fail('Pass --password <value>, --public, or --ttl <duration>.');
  await getAdminPage(slug);
  const metadata = {};
  if (opts.public) metadata.password = null;
  else if (opts.password !== undefined) metadata.password = String(opts.password);
  if (opts.ttl !== undefined) metadata.expiresAt = ttlToExpiresAt(opts.ttl);
  const result = await request(`/api/pages/${slug}`, { method: 'PUT', body: JSON.stringify(metadata), headers: { 'content-type': 'application/json' } });
  console.log(`${slug}: ${result.page.protected ? 'password protected' : 'public'}${result.page.expiresAt ? `, expires ${formatExpiry(result.page.expiresAt)}` : ', permanent'}.`);
}

async function passkeyCommand() {
  requireToken();
  const slug = requireSlug(opts._[0] || opts.slug);
  const name = opts.name !== undefined ? String(opts.name).slice(0, 40) : 'Passkey';
  const data = await request(`/api/pages/${slug}/passkeys/enroll`, {
    method: 'POST',
    body: JSON.stringify({ name }),
    headers: { 'content-type': 'application/json' },
  });
  const url = `${config.publicUrl}${data.path}`;
  console.log(`Open this on the device you want to use (expires ${formatExpiry(data.expiresAt)}):\n`);
  console.log(`  ${url}\n`);
  console.log('The link is single-use and lets anyone holding it add a passkey for this page. Keep it private.');
}

async function passkeysCommand() {
  requireToken();
  const slug = requireSlug(opts._[0] || opts.slug);
  const data = await request(`/api/admin/pages/${slug}/passkeys`);
  if (!data.passkeys.length) {
    console.log('No passkeys.');
    return;
  }
  console.log('NAME                 CREATED     LAST USED   ID');
  for (const passkey of data.passkeys) {
    console.log(`${String(passkey.name || 'Passkey').slice(0, 20).padEnd(20)} ${String(passkey.createdAt || '').slice(0, 10)}  ${String(passkey.lastUsedAt || '-').slice(0, 10).padEnd(10)}  ${passkey.id}`);
  }
}

async function passkeyRemoveCommand() {
  requireToken();
  const slug = requireSlug(opts._[0] || opts.slug);
  const id = opts._[1] || opts.id;
  if (!id) fail('Pass a passkey id (see `npm run publish -- passkeys <slug>`).');
  await request(`/api/pages/${slug}/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
  console.log(`Removed passkey ${id} from ${slug}. Existing sessions for the page were logged out.`);
}

async function getAdminPage(slug, { missingOk = false } = {}) {
  try {
    const data = await request(`/api/admin/pages/${slug}`);
    return data.page;
  } catch (error) {
    if (missingOk && /→ 404:/.test(error.message)) return null;
    throw error;
  }
}

async function collectDirectory(root) {
  const files = [];
  await walk(root, root, files);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

async function walk(directory, root, files) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
    if (['.git', '.wrangler', 'node_modules', 'Thumbs.db'].includes(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(full, root, files);
    } else if (entry.isFile()) {
      files.push({ path: path.relative(root, full).split(path.sep).join('/'), file: full, size: (await stat(full)).size });
    }
  }
}

async function collectFile(target) {
  const info = await stat(target);
  return [{ path: 'index.html', file: target, size: info.size }];
}

async function request(endpoint, { method = 'GET', body, headers = {} } = {}) {
  const auth = config.token ? { authorization: `Bearer ${config.token}` } : {};
  const response = await fetch(`${config.url}${endpoint}`, {
    method,
    body,
    headers: { ...auth, ...headers },
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data?.error || text.slice(0, 300) || response.statusText;
    throw new Error(`${method} ${endpoint} → ${response.status}: ${detail}`);
  }
  return data;
}

function printPages(pages, { json = false } = {}) {
  if (json) {
    console.log(JSON.stringify({ pages }, null, 2));
    return;
  }
  if (!pages.length) {
    console.log('No pages.');
    return;
  }
  console.log('SLUG                     TITLE                                UPDATED     ACCESS');
  for (const page of pages) {
    const expiry = page.expiresAt ? `, expires ${formatExpiry(page.expiresAt)}` : '';
    const passkeys = page.passkeyCount ? `, ${page.passkeyCount} passkey${page.passkeyCount === 1 ? '' : 's'}` : '';
    const access = `${page.protected ? 'password' : 'public'}${page.listed === false ? ', unlisted' : ''}${passkeys}${expiry}`;
    console.log(`${String(page.slug).padEnd(24)} ${String(page.title).slice(0, 36).padEnd(36)} ${String(page.updatedAt || '').slice(0, 10)}  ${access}`);
  }
}

function requireToken() {
  if (!config.token) {
    fail('Missing API token. Run `npm run setup` in the portfolio repo, or set PAGES_API_TOKEN.');
  }
}

function requireSlug(value) {
  if (!value || !isValidSlug(value)) {
    fail('Slug must be 1–64 characters: lowercase letters, numbers and hyphens, with no leading or trailing hyphen.');
  }
  return value;
}

function parseOptions(tokens) {
  const options = { _: [] };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token.startsWith('--')) {
      options._.push(token);
      continue;
    }
    const body = token.slice(2);
    const equals = body.indexOf('=');
    const key = equals === -1 ? body : body.slice(0, equals);
    if (equals !== -1) {
      options[key] = body.slice(equals + 1);
      continue;
    }
    if (BOOLEAN_OPTIONS.has(key)) {
      options[key] = true;
      continue;
    }
    if (VALUE_OPTIONS.has(key)) {
      const next = tokens[i + 1];
      if (next === undefined || next.startsWith('--')) fail(`--${key} needs a value.`);
      options[key] = next;
      i++;
      continue;
    }
    fail(`Unknown option --${key}.`);
  }
  return options;
}

function loadConfig(options = {}) {
  const directory = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bosco-pages');
  const envUrl = process.env.PAGES_API_URL;
  const envToken = process.env.PAGES_API_TOKEN;
  const url = String(options.url || envUrl || readIfExists(path.join(directory, 'url')) || 'https://boscochanam.com').trim().replace(/\/+$/, '');
  const token = String(options.token || envToken || readIfExists(path.join(directory, 'token')) || '').trim();
  const publicUrl = String(options['public-url'] || process.env.PAGES_PUBLIC_URL || url).trim().replace(/\/+$/, '');
  return { url, token, publicUrl };
}

function readIfExists(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
}

function humanize(slug) {
  return slug.split('-').map((word) => word === 'mscs' ? 'MSCS' : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function ttlToExpiresAt(value) {
  const raw = String(value).trim().toLowerCase();
  if (['0', 'none', 'never', 'off', 'persistent'].includes(raw)) return null;
  let seconds = 0;
  if (/^\d+$/.test(raw)) {
    seconds = Number(raw);
  } else {
    const pattern = /(\d+(?:\.\d+)?)\s*(d|h|m|s)/g;
    let consumed = '';
    let match;
    while ((match = pattern.exec(raw))) {
      consumed += match[0];
      seconds += Number(match[1]) * ({ d: 86_400, h: 3_600, m: 60, s: 1 }[match[2]]);
    }
    if (!consumed || consumed.replace(/\s+/g, '') !== raw.replace(/\s+/g, '')) {
      fail(`Invalid --ttl "${value}". Use e.g. 1h, 90m, 7d, 3600, or 0 for no expiry.`);
    }
  }
  if (!seconds || seconds < 1 || seconds > 31_536_000) fail('--ttl must be between 1 second and 365 days.');
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function formatExpiry(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'invalid date';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')}Z`;
}

function humanBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function usage() {
  console.log(`Usage:
  npm run publish -- <file|dir> --slug <slug> [--title "Title"] [--description "Text"]
                     [--password "secret" | --public] [--unlisted | --listed]
                     [--ttl 1h | --persistent] [--label "Hosted"] [--no-prune] [--dry-run]
  npm run publish -- password <slug> [--password "secret" | --public] [--ttl 1h | --persistent]
  npm run publish -- passkey <slug> [--name "iPhone"]
  npm run publish -- passkeys <slug>
  npm run publish -- passkey-remove <slug> <id>
  npm run publish -- list [--slug <slug>] [--json]
  npm run publish -- delete <slug>

Lifetime:
  --ttl accepts 1h, 90m, 7d, 3600 (seconds), or 0/--persistent for no expiry.
  Pages with a lifetime disappear from /pages/ and return 404 after it passes.

Passkeys:
  passkey prints a one-time link; open it on the iPhone/Mac and approve with Face ID.
  Use --public-url when the API URL is local but the link should use a public origin.

Config:
  PAGES_API_URL     default https://boscochanam.com
  PAGES_API_TOKEN   read from ~/.config/bosco-pages/token after setup
  PAGES_PUBLIC_URL  origin used in enrolment links (defaults to PAGES_API_URL)
`);
  process.exit(0);
}

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}
