const cookieName = '__Host-exo-ops';
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const compactJwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const sessionMinutes = 30;

export function operatorCookie(request) {
  const value = (request.headers.get('cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  return value && value.length <= 3600 && compactJwt.test(value) ? value : null;
}

export function clearOperatorCookie() {
  return cookieName + '=; Max-Age=0; ' + cookieFlags;
}

export function createOperatorCookie(session) {
  return cookieName + '=' + session.token + '; Max-Age=' + session.seconds + '; ' + cookieFlags;
}

function verifiedLoginClaims(token,user,email) {
  // The caller authenticates this token with Supabase before reading its claims.
  if (typeof token !== 'string' || token.length > 3600 || !compactJwt.test(token)) return null;
  if (!user?.email_confirmed_at || !user?.email || user.email.toLowerCase() !== email || !uuid.test(user.id)) return null;
  try {
    const encoded = token.split('.')[1].replaceAll('-','+').replaceAll('_','/');
    const claims = JSON.parse(atob(encoded));
    if (claims.sub !== user.id || !uuid.test(claims.session_id ?? '') || !Number.isFinite(claims.iat) || !Number.isFinite(claims.exp)) return null;
    const now = Math.floor(Date.now()/1000);
    const seconds = Math.min(claims.exp,claims.iat + sessionMinutes*60) - now;
    return seconds > 0 ? { token,seconds,userId:user.id,sessionId:claims.session_id,issuedAt:claims.iat } : null;
  } catch { return null; }
}

export async function signInOperator(env, fetcher, email, password) {
  const response = await fetcher(env.SUPABASE_URL + '/auth/v1/token?grant_type=password', {
    method:'POST',
    headers:{ apikey:env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json' },
    body:JSON.stringify({ email,password }),
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 429) return { code:'rate_limit' };
  if (result.error_code === 'email_not_confirmed' || result.code === 'email_not_confirmed') return { code:'email_not_confirmed' };
  if (!response.ok) return { code:'invalid_login' };
  return verifiedLoginClaims(result.access_token,result.user,email) || { code:'invalid_login' };
}

export async function verifyOperatorSession(request, env, fetcher, call, email) {
  const token = operatorCookie(request);
  if (!token) return null;
  const result = await fetcher(env.SUPABASE_URL + '/auth/v1/user',{
    headers:{ apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer ' + token },
  });
  if (!result.ok) return null;
  const session = verifiedLoginClaims(token,await result.json(),email);
  if (!session) return null;
  const active = await call('exo_verified_session',{ p_user:session.userId,p_session:session.sessionId });
  return active === true ? session : null;
}

export async function revokeOperatorSession(env, fetcher, token) {
  if (!token) return;
  await fetcher(env.SUPABASE_URL + '/auth/v1/logout?scope=local',{
    method:'POST',headers:{ apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer ' + token },
  });
}
