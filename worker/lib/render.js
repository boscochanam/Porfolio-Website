import { escapeHtml, formatMonth } from './content.js';

const HOSTED_START = '<!-- hosted-pages-start -->';
const HOSTED_END = '<!-- hosted-pages-end -->';
const SITE_NAME = 'Bosco Chanam';

const PAPER_PATHS = [
  'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
  'M14 2v5a1 1 0 0 0 1 1h5',
  'M16 13H8',
  'M16 17H8',
  'M10 9H8',
];

const LOCK_PATH = '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>';
const FACE_ID_PATH = '<path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M20 16v2a2 2 0 0 1-2 2h-2"/><path d="M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 10v.01"/><path d="M15 10v.01"/><path d="M9.5 14.5a3.5 3.5 0 0 0 5 0"/>';

export function injectHostedPages(html, pages) {
  const start = html.indexOf(HOSTED_START);
  const end = html.indexOf(HOSTED_END);
  if (start === -1 || end === -1 || end < start) return html;
  const replacement = pages.length ? renderHostedSection(pages) : '';
  return html.slice(0, start) + replacement + html.slice(end + HOSTED_END.length);
}

export function renderHostedSection(pages) {
  const odd = pages.length % 2 === 1 ? ' pg-odd' : '';
  return `<section class="blk" id="hosted">
  <h2 class="blk-h label" data-ruler="Hosted">Hosted</h2>
  <ul class="pg-grid${odd}">${renderCards(pages)}</ul>
  <p class="hosted-note">Published from my machine. Locked pages ask for a password.</p>
</section>`;
}

export function renderCards(pages) {
  return pages.map((page) => {
    const slug = escapeHtml(page.slug);
    const title = escapeHtml(page.title || page.slug);
    const description = escapeHtml(page.description || 'Published from my machine.');
    const locked = Boolean(page.password || page.passkeys?.length);
    const access = page.password && page.passkeys?.length
      ? 'Password + Face ID'
      : page.password
        ? 'Password'
        : 'Face ID';
    const label = locked
      ? (page.expiresAt ? `${access} · temporary` : access)
      : (page.expiresAt ? 'Temporary' : escapeHtml(page.label || 'Hosted'));
    const lock = locked ? lockSvg('pg-lock') : '';
    const updated = escapeHtml(page.updatedAt || '');
    const month = escapeHtml(formatMonth(page.updatedAt));
    return `<li>
  <a class="pg-card" href="/p/${slug}/">
    <span class="pg-art" aria-hidden="true"><span class="tile"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${PAPER_PATHS.map((d) => `<path d="${d}"/>`).join('')}</svg></span></span>
    <span class="pg-body">
      <span class="pg-meta"><span class="pg-kind">${lock}${label}</span><time datetime="${updated}">${month}</time></span>
      <span class="pg-title">${title}</span>
      <span class="pg-short">${description}</span>
    </span>
  </a>
</li>`;
  }).join('');
}

export function renderLogin({ slug, title, next, error = '', hasPassword = true, hasPasskeys = false, pin = false, device = '' }) {
  const action = `/p/${escapeHtml(slug)}/__auth`;
  const nextValue = escapeHtml(next || `/p/${slug}/`);
  const passkeyBlock = hasPasskeys ? `<div class="passkey-wrap" data-passkey data-options-url="/p/${slug}/__passkey/options" data-verify-url="/p/${slug}/__passkey/verify" data-default-url="/p/${slug}/" data-next="${nextValue}" data-device="${escapeHtml(device)}">
  <button type="button" class="passkey" data-passkey-button>${faceIdSvg('passkey-ic')}Use Face ID${pin ? '' : ' / passkey'}</button>
  <p class="passkey-status" data-passkey-status role="status"></p>
</div>` : '';
  const passwordBlock = hasPassword ? `<form method="post" action="${action}">
  <input type="hidden" name="next" value="${nextValue}">
  <label for="password">${pin ? 'PIN' : 'Password'}</label>
  <input id="password" name="password" type="password" autocomplete="current-password" ${pin ? 'inputmode="numeric" ' : ''}required ${hasPasskeys ? '' : 'autofocus'}>
  <button type="submit">${pin ? 'Open' : 'Unlock page'}</button>
</form>` : '';
  const separator = hasPasskeys && hasPassword ? `<p class="or"><span>or use your ${pin ? 'PIN' : 'password'}</span></p>` : '';
  const lede = pin
    ? ''
    : hasPasskeys && !hasPassword
    ? 'Use Face ID or your device passcode to open this page.'
    : hasPasskeys
      ? 'Use Face ID / passkey, or enter the password.'
      : 'Enter the password to open this page.';
  const body = `<div class="mark" aria-hidden="true">${lockSvg('mark-ic')}</div>
${pin ? '' : '<p class="eyebrow">Protected page</p>'}
<h1>${escapeHtml(title || slug)}</h1>
${lede ? `<p class="lede">${lede}</p>` : '<div class="gap"></div>'}
${passkeyBlock}
${separator}
${passwordBlock}
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
${pin ? '' : '<p class="back"><a href="/pages/">All pages</a></p>'}`;
  return shell({ title: pin ? title : `Protected · ${title || slug} · ${SITE_NAME}`, body, script: hasPasskeys ? PASSKEY_AUTH_SCRIPT : '' });
}

export function renderPinSetup({ slug, title, error = '' }) {
  const body = `<div class="mark" aria-hidden="true">${lockSvg('mark-ic')}</div>
<h1>Set the PIN</h1>
<p class="lede">${escapeHtml(title)}</p>
<form method="post" action="/p/${escapeHtml(slug)}/__setup" data-setup>
  <input type="hidden" name="secret">
  <label for="pin">New PIN, 4 to 12 digits</label>
  <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,12}" autocomplete="new-password" required autofocus>
  <button type="submit">Save PIN</button>
</form>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}`;
  return shell({ title: `Set the PIN · ${title}`, body, script: PIN_SETUP_SCRIPT });
}

const PIN_SETUP_SCRIPT = `
(() => {
  const fromLink = location.hash.slice(1);
  if (fromLink) sessionStorage.setItem('setup', fromLink);
  history.replaceState(null, '', location.pathname);
  document.querySelector('[data-setup]').elements.secret.value = sessionStorage.getItem('setup') || '';
})();
`;

export function renderPasskeyEnroll({ slug, title, token, name, self = false, add = false, device = '' }) {
  if (self) {
    const body = `<div class="mark" aria-hidden="true">${faceIdSvg('mark-ic')}</div>
<h1>${add ? 'Add Face ID' : 'Open with Face ID next time?'}</h1>
<div class="gap"></div>
<div data-passkey-enroll data-self ${add ? 'data-add ' : ''}data-device="${escapeHtml(device)}" data-token="${escapeHtml(token)}" data-options-url="/p/${slug}/__passkey/enroll/options" data-verify-url="/p/${slug}/__passkey/enroll/verify" data-page-url="/p/${slug}/">
  <button type="button" class="passkey" data-passkey-enroll-button>${faceIdSvg('passkey-ic')}${add ? 'On this phone' : 'Use Face ID'}</button>
  ${add ? '<button type="button" class="second" data-share>Send a link to another phone</button>' : ''}
  <p class="passkey-status" data-passkey-status role="status"></p>
</div>
<p class="back"><a href="/p/${escapeHtml(slug)}/" ${add ? '' : 'data-skip'}>${add ? 'Back' : 'Not now'}</a></p>`;
    return shell({ title: `Face ID · ${title || slug}`, body, script: PASSKEY_ENROLL_SCRIPT });
  }
  const body = `<div class="mark" aria-hidden="true">${faceIdSvg('mark-ic')}</div>
<p class="eyebrow">Add a passkey</p>
<h1>${escapeHtml(title || slug)}</h1>
<p class="lede">Register this device for <strong>${escapeHtml(name || 'Passkey')}</strong>. Face ID or your device passcode will be used; biometric data never leaves the device.</p>
<div data-passkey-enroll data-token="${escapeHtml(token)}" data-options-url="/p/${slug}/__passkey/enroll/options" data-verify-url="/p/${slug}/__passkey/enroll/verify" data-page-url="/p/${slug}/">
  <button type="button" class="passkey" data-passkey-enroll-button>${faceIdSvg('passkey-ic')}Add Face ID / passkey</button>
  <p class="passkey-status" data-passkey-status role="status"></p>
</div>
<p class="back"><a href="/pages/">All pages</a></p>`;
  return shell({ title: `Add passkey · ${title || slug} · ${SITE_NAME}`, body, script: PASSKEY_ENROLL_SCRIPT });
}

export function renderNotFound() {
  const body = `<div class="mark" aria-hidden="true">404</div>
<p class="eyebrow">Not here</p>
<h1>This page isn’t here.</h1>
<p class="lede">The link may be old, or the page may have been removed.</p>
<p class="back"><a href="/pages/">All pages</a></p>`;
  return shell({ title: `Not found · ${SITE_NAME}`, body });
}

export function renderError(title, message) {
  const body = `<div class="mark" aria-hidden="true">!</div>
<p class="eyebrow">Unavailable</p>
<h1>${escapeHtml(title)}</h1>
<p class="lede">${escapeHtml(message)}</p>
<p class="back"><a href="/pages/">All pages</a></p>`;
  return shell({ title: `${title} · ${SITE_NAME}`, body });
}

const PASSKEY_HELPERS = `
  const b64ToBytes = (value) => {
    const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  };
  const bytesToB64 = (value) => {
    const bytes = new Uint8Array(value);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  };
`;

const PASSKEY_AUTH_SCRIPT = `
(() => {
  const root = document.querySelector('[data-passkey]');
  if (!root) return;
  const button = root.querySelector('[data-passkey-button]');
  const status = root.querySelector('[data-passkey-status]');
  const optionsUrl = root.dataset.optionsUrl;
  const verifyUrl = root.dataset.verifyUrl;
  const defaultUrl = root.dataset.defaultUrl;
  const next = root.dataset.next || defaultUrl;
${PASSKEY_HELPERS}
  const device = 'faceid:' + root.dataset.device;
  let quiet = localStorage.getItem(device) === 'on' && !document.querySelector('.error');
  if (localStorage.getItem(device) !== 'on') {
    const form = document.querySelector('form');
    const or = document.querySelector('.or');
    if (form && or && document.querySelector('[inputmode=numeric]')) { form.after(or, root); or.firstElementChild.textContent = 'or'; }
  }
  if (quiet) setTimeout(() => button.click());
  button.addEventListener('click', async () => {
    const automatic = quiet;
    quiet = false;
    status.textContent = '';
    if (!window.PublicKeyCredential || !navigator.credentials || !navigator.credentials.get) {
      status.textContent = 'Passkeys are not supported in this browser. Use the password.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Waiting for Face ID…';
    try {
      const optionsResponse = await fetch(optionsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const data = await optionsResponse.json();
      if (!optionsResponse.ok) throw new Error(data.error || 'Could not start passkey login.');
      const publicKey = Object.assign({}, data.options, {
        challenge: b64ToBytes(data.options.challenge),
        allowCredentials: (data.options.allowCredentials || []).map((credential) => Object.assign({}, credential, {
          id: b64ToBytes(credential.id),
        })),
      });
      const credential = await navigator.credentials.get({ publicKey });
      const response = {
        id: credential.id,
        rawId: bytesToB64(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          clientDataJSON: bytesToB64(credential.response.clientDataJSON),
          authenticatorData: bytesToB64(credential.response.authenticatorData),
          signature: bytesToB64(credential.response.signature),
        },
      };
      if (credential.authenticatorAttachment) response.authenticatorAttachment = credential.authenticatorAttachment;
      if (credential.response.userHandle) response.response.userHandle = bytesToB64(credential.response.userHandle);
      const verifyResponse = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ challengeId: data.challengeId, response, next }),
      });
      const result = await verifyResponse.json();
      if (!verifyResponse.ok || !result.ok) throw new Error(result.error || 'Passkey was not accepted.');
      localStorage.setItem(device, 'on');
      status.textContent = 'Verified. Opening…';
      window.location.href = result.redirect || defaultUrl;
    } catch (error) {
      status.textContent = error && error.name === 'NotAllowedError'
        ? (automatic ? '' : 'Cancelled or timed out.')
        : (error && error.message ? error.message : 'Could not verify.');
      button.disabled = false;
    }
  });
})();
`;

const PASSKEY_ENROLL_SCRIPT = `
(() => {
  const root = document.querySelector('[data-passkey-enroll]');
  if (!root) return;
  const button = root.querySelector('[data-passkey-enroll-button]');
  const status = root.querySelector('[data-passkey-status]');
  const token = root.dataset.token;
  const optionsUrl = root.dataset.optionsUrl;
  const verifyUrl = root.dataset.verifyUrl;
  const pageUrl = root.dataset.pageUrl;
${PASSKEY_HELPERS}
  const device = 'faceid:' + root.dataset.device;
  if ('self' in root.dataset) {
    const skip = document.querySelector('[data-skip]');
    if (skip) skip.addEventListener('click', () => localStorage.setItem(device, 'off'));
    const share = root.querySelector('[data-share]');
    if (share) share.addEventListener('click', async () => {
      const url = location.href.replace(/&add$/, '');
      try {
        if (navigator.share) await navigator.share({ url });
        else await navigator.clipboard.writeText(url);
        status.textContent = (navigator.share ? 'Sent.' : 'Link copied.') + ' It works once, for 15 minutes.';
      } catch (error) {
        if (error.name !== 'AbortError') status.textContent = url;
      }
    });
    if ('add' in root.dataset) {
      if (localStorage.getItem(device) === 'on') { button.hidden = true; }
    } else if (localStorage.getItem(device) || !window.PublicKeyCredential) return window.location.replace(pageUrl);
    if (!('add' in root.dataset)) PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then((ok) => { if (!ok) window.location.replace(pageUrl); });
  }
  button.addEventListener('click', async () => {
    status.textContent = '';
    if (!window.PublicKeyCredential || !navigator.credentials || !navigator.credentials.create) {
      status.textContent = 'Passkeys are not supported in this browser. Try Safari on iPhone or a recent browser.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Waiting for Face ID…';
    try {
      const optionsResponse = await fetch(optionsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await optionsResponse.json();
      if (!optionsResponse.ok) throw new Error(data.error || 'Could not start passkey registration.');
      const publicKey = Object.assign({}, data.options, {
        challenge: b64ToBytes(data.options.challenge),
        user: Object.assign({}, data.options.user, { id: b64ToBytes(data.options.user.id) }),
        excludeCredentials: (data.options.excludeCredentials || []).map((credential) => Object.assign({}, credential, {
          id: b64ToBytes(credential.id),
        })),
      });
      const credential = await navigator.credentials.create({ publicKey });
      const transports = typeof credential.response.getTransports === 'function'
        ? credential.response.getTransports()
        : [];
      const response = {
        id: credential.id,
        rawId: bytesToB64(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          clientDataJSON: bytesToB64(credential.response.clientDataJSON),
          attestationObject: bytesToB64(credential.response.attestationObject),
          transports,
        },
      };
      if (credential.authenticatorAttachment) response.authenticatorAttachment = credential.authenticatorAttachment;
      const verifyResponse = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, challengeId: data.challengeId, response }),
      });
      const result = await verifyResponse.json();
      if (!verifyResponse.ok || !result.ok) throw new Error(result.error || 'Passkey was not accepted.');
      if (root.dataset.device) localStorage.setItem(device, 'on');
      button.hidden = true;
      status.textContent = 'Passkey added. Opening the page…';
      window.location.href = result.redirect || pageUrl;
    } catch (error) {
      status.textContent = error && error.name === 'NotAllowedError'
        ? 'Cancelled or timed out.'
        : error && error.name === 'InvalidStateError'
        ? 'This phone already has Face ID.'
        : (error && error.message ? error.message : 'Could not add the passkey.');
      button.disabled = false;
    }
  });
})();
`;

function lockSvg(className) {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LOCK_PATH}</svg>`;
}

function faceIdSvg(className) {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FACE_ID_PATH}</svg>`;
}

function shell({ title, body, script = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0d0e12">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
@font-face{font-family:"Inter";font-style:normal;font-weight:400 800;font-display:swap;src:url("/fonts/inter-var.woff2") format("woff2")}
@font-face{font-family:"Source Serif 4";font-style:normal;font-weight:400 700;font-display:swap;src:url("/fonts/source-serif-var.woff2") format("woff2")}
:root{color-scheme:dark;--paper:#0d0e12;--card:#161619;--ink:#f3f1ec;--muted:#aaa49a;--line:#34332f;--red:#d01b0b;--red-text:#ff7a63}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(120% 90% at 82% 0%,#1b1b22 0%,var(--paper) 58%);color:var(--ink);font:400 18px/1.6 "Source Serif 4",Georgia,serif;-webkit-font-smoothing:antialiased}
main{width:min(100%,420px)}
.brand{display:inline-block;margin:0 0 22px;color:var(--ink);font:700 17px/1 "Inter",system-ui,sans-serif;text-decoration:none;letter-spacing:-.01em}
.brand:hover{color:var(--ink)}
.card{padding:32px 30px 28px;background:rgba(22,22,25,.96);border:1px solid var(--line);border-top:3px solid var(--red);border-radius:14px;box-shadow:0 24px 70px rgba(0,0,0,.32)}
.mark{display:grid;place-items:center;width:48px;height:48px;margin:0 0 22px;border:1px solid var(--line);border-radius:12px;background:#111114;color:var(--red-text);font:700 15px/1 "Inter",system-ui,sans-serif;letter-spacing:.04em}
.mark-ic{width:21px;height:21px}
.eyebrow{margin:0 0 6px;color:var(--muted);font:600 12px/1.3 "Inter",system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase}
h1{margin:0 0 10px;font:700 28px/1.16 "Inter",system-ui,sans-serif;letter-spacing:-.025em}
.lede{margin:0 0 24px;color:var(--muted);font:400 16px/1.5 "Inter",system-ui,sans-serif}
form{display:flex;flex-direction:column;gap:8px}
label{font:600 13px/1.3 "Inter",system-ui,sans-serif;letter-spacing:.03em;color:var(--muted)}
.gap{height:14px}
input[type=password]{width:100%;border:1px solid var(--line);border-radius:8px;background:#111114;color:var(--ink);font:500 17px/1 "Inter",system-ui,sans-serif;padding:13px 14px;outline:none}
input[type=password]:focus{border-color:var(--red);box-shadow:0 0 0 3px rgba(208,27,11,.18)}
button{margin-top:4px;width:100%;border:0;border-radius:8px;background:var(--ink);color:var(--paper);font:600 16px/1 "Inter",system-ui,sans-serif;padding:14px 16px;cursor:pointer;box-shadow:inset 0 -3px 0 var(--red)}
button:hover{background:#fff}
button:focus-visible{outline:3px solid var(--red);outline-offset:3px}
.passkey{display:flex;align-items:center;justify-content:center;gap:9px;margin:0}
.second{margin-top:10px;background:transparent;color:var(--ink);border:1px solid var(--line);box-shadow:none}
.second:hover{background:#1f1f24}
.passkey[hidden]{display:none}
.passkey-ic{width:18px;height:18px;flex:none}
.passkey-status{min-height:20px;margin:8px 0 0;color:var(--red-text);font:500 13px/1.45 "Inter",system-ui,sans-serif;text-align:center}
.or{display:flex;align-items:center;gap:10px;margin:18px 0;color:var(--muted);font:500 11px/1 "Inter",system-ui,sans-serif;letter-spacing:.05em;text-transform:uppercase}
.or::before,.or::after{content:"";height:1px;flex:1;background:var(--line)}
.or span{white-space:nowrap}
.error{margin:4px 0 0;color:var(--red-text);font:500 14px/1.45 "Inter",system-ui,sans-serif}
.back{margin:22px 0 0;font:500 14px/1.4 "Inter",system-ui,sans-serif}
.back a{color:var(--muted);text-decoration-color:var(--red);text-underline-offset:3px}
.back a:hover{color:var(--ink)}
@media (max-width:420px){body{padding:16px}.card{padding:26px 20px 22px}h1{font-size:25px}}
</style>
</head>
<body>
<main>
<a class="brand" href="/">${SITE_NAME}</a>
<section class="card">
${body}
</section>
</main>
${script ? `<script>${script}</script>` : ''}
</body>
</html>`;
}
