#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const urlFlag = args.indexOf('--url');
const apiUrl = (urlFlag !== -1 ? args[urlFlag + 1] : process.env.PAGES_API_URL) || 'https://boscochanam.com';

console.log('Portfolio hosted pages · Cloudflare setup\n');

const version = run('npx', ['wrangler', '--version'], { capture: true });
const versionMatch = /(\d+)\.(\d+)\.(\d+)/.exec(version.stdout || '');
if (!versionMatch || Number(versionMatch[1]) < 4 || (Number(versionMatch[1]) === 4 && Number(versionMatch[2]) < 45)) {
  fail('Wrangler 4.45 or newer is required. Run `npx wrangler@latest --version`.');
}

const whoami = run('npx', ['wrangler', 'whoami'], { capture: true, allowFailure: true });
const whoamiText = `${whoami.stdout || ''}${whoami.stderr || ''}`;
if (whoami.status !== 0 || /not authenticated/i.test(whoamiText)) {
  console.error(whoamiText.trim());
  fail('Cloudflare login required. Run `npx wrangler login`, then run this setup again.');
}
console.log('Cloudflare account is authenticated.');

const configPath = path.join(root, 'wrangler.jsonc');
let config = readFileSync(configPath, 'utf8');
const binding = /"binding"\s*:\s*"PAGES"([\s\S]{0,240}?)\}/.exec(config);
if (!binding) fail('wrangler.jsonc has no KV binding named PAGES.');
if (!/"id"\s*:/.test(binding[1])) {
  console.log('Creating the PAGES KV namespace...');
  const created = run('npx', ['wrangler', 'kv', 'namespace', 'create', 'PAGES'], { capture: true });
  const output = `${created.stdout || ''}\n${created.stderr || ''}`;
  const id = /id\s*=\s*"([^"]+)"/.exec(output)?.[1] || /"id"\s*:\s*"([^"]+)"/.exec(output)?.[1];
  if (!id) {
    console.error(output.trim());
    fail('Could not read the KV namespace id from Wrangler.');
  }
  const updated = config.replace(/(\{\s*"binding"\s*:\s*"PAGES"\s*)(\})/, `$1, "id": "${id}"$2`);
  if (updated === config) fail('Could not add the KV namespace id to wrangler.jsonc.');
  config = updated;
  writeFileSync(configPath, config);
  console.log(`KV namespace ready (${id.slice(0, 8)}…).`);
} else {
  console.log('PAGES KV namespace already linked.');
}

console.log('\nBuilding and deploying...');
run('npm', ['run', 'build'], { stdio: 'inherit' });
run('npx', ['wrangler', 'deploy'], { stdio: 'inherit' });

const token = crypto.randomBytes(32).toString('hex');
const sessionSecret = crypto.randomBytes(32).toString('base64url');
const secretFile = path.join(os.tmpdir(), `portfolio-pages-secrets-${process.pid}.json`);
try {
  writeFileSync(secretFile, JSON.stringify({ PAGES_API_TOKEN: token, PAGES_SESSION_SECRET: sessionSecret }), { mode: 0o600 });
  console.log('\nSetting Worker secrets...');
  run('npx', ['wrangler', 'secret', 'bulk', secretFile], { stdio: 'inherit' });
} finally {
  if (existsSync(secretFile)) unlinkSync(secretFile);
}

const configDirectory = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'bosco-pages');
mkdirSync(configDirectory, { recursive: true, mode: 0o700 });
chmodSync(configDirectory, 0o700);
const tokenFile = path.join(configDirectory, 'token');
writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
chmodSync(tokenFile, 0o600);
writeFileSync(path.join(configDirectory, 'url'), `${apiUrl.replace(/\/+$/, '')}\n`, { mode: 0o644 });

console.log('\nChecking the live API...');
let live = false;
for (let attempt = 0; attempt < 5; attempt++) {
  try {
    const response = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/admin/pages`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      live = true;
      break;
    }
  } catch {
    // The deploy can take a moment to become reachable.
  }
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

console.log(`\nToken saved to ${tokenFile}`);
console.log(`API URL: ${apiUrl.replace(/\/+$/, '')}`);
console.log(`\nAPI token (shown once):\n${token}\n`);
if (live) {
  console.log('Hosted pages are ready.');
} else {
  console.log('Deploy finished, but the live API check did not pass yet.');
  console.log('Check the Worker route/domain, then run: npm run publish -- list');
}
console.log(`\nPublish a page:
  npm run publish -- ./dashboard --slug mscs --title "MSCS dashboard" --password 'a long password'

Re-running setup rotates the API token and invalidates publisher scripts and page sessions.`);
console.log('\nNote: if this Worker is deployed through Cloudflare Git integration, the KV binding id is now in wrangler.jsonc; commit it so future deploys keep the same namespace.');

function run(command, commandArgs, { capture = false, stdio = 'pipe', allowFailure = false } = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : stdio,
  });
  if (result.status !== 0 && !allowFailure) {
    if (capture) console.error(`${result.stdout || ''}${result.stderr || ''}`.trim());
    fail(`Command failed: ${command} ${commandArgs.join(' ')}`);
  }
  return result;
}

function fail(message) {
  console.error(`\nerror: ${message}`);
  process.exit(1);
}
