import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { LOCAL_OPERATIONS_PATH } from '../cloudflare/operations/routing.mjs';

const deriveKey = promisify(scrypt);
const keyOptions = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const stateDirectory = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'state'), 'ExoArc', 'operations');
const credentialFile = join(stateDirectory, 'credential.json');
const cookieName = 'exo-arc-local-ops';
const cookieFlags = '; Path=' + LOCAL_OPERATIONS_PATH + '; HttpOnly; Secure; SameSite=Strict';
const sessionDuration = 30 * 60;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validPassword = value => typeof value === 'string' && value.length > 0 && value.length <= 256;

export async function provisionLocalOperator(email, password) {
  email = email.trim().toLowerCase();
  if (email.length > 254 || !emailPattern.test(email) || !validPassword(password) || password.length < 8) {
    throw new TypeError('Informe um e-mail e uma senha local com pelo menos 8 caracteres.');
  }
  const salt = randomBytes(32);
  const hash = await deriveKey(password, salt, 64, keyOptions);
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  await writeFile(credentialFile, JSON.stringify({ email, salt: salt.toString('hex'), hash: hash.toString('hex') }),
    { mode: 0o600, flag: 'wx' });
}

export async function createLocalOperator() {
  let credential;
  try {
    credential = JSON.parse(await readFile(credentialFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!emailPattern.test(credential?.email ?? '') || !/^[0-9a-f]{64}$/.test(credential?.salt ?? '') ||
      !/^[0-9a-f]{128}$/.test(credential?.hash ?? '')) throw new Error('Credencial local inválida.');
  const { email } = credential;
  const salt = Buffer.from(credential.salt, 'hex');
  const hash = Buffer.from(credential.hash, 'hex');
  let session;
  let firstAttempt = 0;
  let attempts = 0;
  let busy = false;

  function hasSession(request) {
    if (!session || session.expires <= Date.now()) {
      session = undefined;
      return false;
    }
    const cookie = (request.headers.cookie || '').split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    return Boolean(cookie && /^[a-f0-9]{64}$/.test(cookie) &&
      timingSafeEqual(Buffer.from(cookie, 'hex'), session.token));
  }

  function sessionId(request) {
    if (!hasSession(request)) return null;
    const cookie = (request.headers.cookie || '').split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    return cookie && /^[a-f0-9]{64}$/.test(cookie) ? cookie : null;
  }

  return {
    email,
    hasSession,
    async login(address, password) {
      const now = Date.now();
      if (now - firstAttempt >= 60_000) {
        firstAttempt = now;
        attempts = 0;
      }
      if (attempts >= 5 || busy) return { limited: true };
      attempts += 1;
      if (typeof address !== 'string' || address.length > 254 || !validPassword(password)) return {};
      busy = true;
      try {
        const candidate = await deriveKey(password, salt, 64, keyOptions);
        if (!timingSafeEqual(candidate, hash) || address.trim().toLowerCase() !== email) return {};
        attempts = 0;
        const token = randomBytes(32);
        session = { token, remoteToken: null, expires: Date.now() + sessionDuration * 1000 };
        const id = token.toString('hex');
        return { cookie: cookieName + '=' + id + '; Max-Age=' + sessionDuration + cookieFlags, id };
      } finally {
        busy = false;
      }
    },
    attachRemote(id, accessToken) {
      if (!session || session.expires <= Date.now() || !/^[a-f0-9]{64}$/.test(id) ||
          typeof accessToken !== 'string' || accessToken.length < 20) return false;
      if (!timingSafeEqual(Buffer.from(id, 'hex'), session.token)) return false;
      session.remoteToken = accessToken;
      return true;
    },
    remoteToken(request) {
      return sessionId(request) && session?.remoteToken ? session.remoteToken : null;
    },
    logout(request) {
      if (hasSession(request)) session = undefined;
      return cookieName + '=; Max-Age=0' + cookieFlags;
    },
  };
}
