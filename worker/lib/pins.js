// Pages that open with a PIN the owner sets at /p/<slug>/__setup#<secret>. Only the secret's SHA-256 is here.
// The same secret derives the key that decrypts the static files at `home`; it is released after login.
export const PIN_PAGES = {
  ms: { title: "Bosco's master's applications", home: '/ms/', setupHash: 'f5fcaa97fe76e565a1420aa9f3b31a6bb7376f5d7c6f28f00057584ec3fea3f0' },
};

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export async function isSetupSecret(page, secret) {
  return hex(await sha256(secret)) === page.setupHash;
}

export async function contentKey(secret) {
  const bytes = (await sha256(`content:${secret}`)).slice(0, 16);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const isPin = (value) => /^\d{4,12}$/.test(value);
