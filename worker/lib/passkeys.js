import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const RP_NAME = 'Bosco Chanam';
const TIMEOUT = 60_000;

export function passkeyConfig(env, url) {
  const rpID = String(env.PAGES_RP_ID || url.hostname).replace(/:\d+$/, '').toLowerCase();
  const origin = String(env.PAGES_ORIGIN || url.origin).replace(/\/+$/, '');
  return { rpID, origin };
}

export async function registrationOptions(env, url, meta) {
  const { rpID } = passkeyConfig(env, url);
  return generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userID: new TextEncoder().encode(meta.slug),
    userName: `page:${meta.slug}`,
    userDisplayName: meta.title || meta.slug,
    attestationType: 'none',
    excludeCredentials: (meta.passkeys || []).map((passkey) => ({
      id: passkey.id,
      transports: passkey.transports || [],
    })),
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
    preferredAuthenticatorType: 'localDevice',
    timeout: TIMEOUT,
  });
}

export async function verifyRegistration(env, url, response, expectedChallenge) {
  const { rpID, origin } = passkeyConfig(env, url);
  return verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
}

export async function authenticationOptions(env, url, meta) {
  const { rpID } = passkeyConfig(env, url);
  return generateAuthenticationOptions({
    rpID,
    allowCredentials: (meta.passkeys || []).map((passkey) => ({
      id: passkey.id,
      transports: passkey.transports || [],
    })),
    userVerification: 'required',
    timeout: TIMEOUT,
  });
}

export async function verifyAuthentication(env, url, response, expectedChallenge, passkey) {
  const { rpID, origin } = passkeyConfig(env, url);
  return verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: passkey.id,
      publicKey: base64urlToBytes(passkey.publicKey),
      counter: passkey.counter || 0,
      transports: passkey.transports || [],
    },
    requireUserVerification: true,
  });
}

export function bytesToBase64url(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64urlToBytes(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
