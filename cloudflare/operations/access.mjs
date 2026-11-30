const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keyCache = new Map();

function decode64(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid token');
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

async function findKey(issuer, kid, fetcher) {
  const cached = keyCache.get(issuer);
  const known = cached?.keys.find(key => key.kid === kid);
  if (known && cached.validUntil > Date.now()) return known;
  if (!known && cached?.lastFetch > Date.now() - 10_000) return null;
  const response = await fetcher(issuer + '/cdn-cgi/access/certs');
  if (!response.ok) return null;
  const { keys } = await response.json();
  if (!Array.isArray(keys)) return null;
  keyCache.set(issuer, { keys, lastFetch: Date.now(), validUntil: Date.now() + 300_000 });
  return keys.find(key => key.kid === kid);
}

export async function verifyAccess(assertion, env, fetcher = fetch) {
  const issuer = env.CF_ACCESS_ISSUER;
  if (!assertion || assertion.length > 16000 ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer || '') || !env.CF_ACCESS_AUD) return null;
  try {
    const parts = assertion.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const { alg, kid } = JSON.parse(decoder.decode(decode64(header)));
    if (alg !== 'RS256' || typeof kid !== 'string') return null;
    const claims = JSON.parse(decoder.decode(decode64(payload)));
    const now = Date.now() / 1000;
    if (claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(env.CF_ACCESS_AUD) ||
      !Number.isFinite(claims.exp) || claims.exp <= now ||
      !Number.isFinite(claims.iat) || claims.iat > now + 5 || claims.exp <= claims.iat || claims.exp - claims.iat > 30_600 ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 5)) ||
      typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 200 ||
      typeof claims.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(claims.email) || claims.email.length > 254) return null;
    const jwk = await findKey(issuer, kid, fetcher);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode64(signature), encoder.encode(header + '.' + payload));
    return verified ? { subject: claims.sub, email: claims.email.toLowerCase(), issuedAt:claims.iat } : null;
  } catch {
    return null;
  }
}
