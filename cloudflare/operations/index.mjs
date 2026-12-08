import { verifyAccess } from './access.mjs';
import { operationsRoute } from './routing.mjs';
import { handleBilling } from './stripe.mjs';
import { clearOperatorCookie,createOperatorCookie,operatorCookie,revokeOperatorSession,
  signInOperator,verifyOperatorSession } from './operator-session.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SAFE_HEADERS = {
  'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'x-robots-tag': 'noindex, nofollow',
};
const PARSE_MAX = 8192;
const READS = new Set(['identity','dashboard','clinics','clinic','users','storage','audit','health','staff','plan_versions']);
const DEBUG_READS = new Set(['debug','debug_security']);
const WRITES = new Set(['benefit','benefit_expire','limits','clinic_status','recovery','revocation','user_status','request_change','approve_change']);
const FRESH_SESSION_WRITES = new Set(['stripe_apply','stripe_end_apply','stripe_catalog_publish','approve_change','export_clinics']);

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, { status, headers: { ...SAFE_HEADERS, 'cache-control': 'no-store',...extraHeaders } });
}

function output(data) {
  if (data?.denied) return json({ error: 'Sua conta não tem acesso a esta operação.' }, 403);
  if (data?.missing) return json({ error: 'Registro não encontrado.' }, 404);
  if (data?.invalid) return json({ error: 'Confira os dados informados.' }, 400);
  if (data?.conflict) return json({ error: 'A operação não pode ser concluída no estado atual.', code: data.conflict }, 409);
  return json(data);
}

function id(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError('ID inválido');
  return value.toLowerCase();
}

function limit(value, maximum, minimum = 0) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new TypeError('Limite inválido');
  return value;
}

function text(value, size) {
  if (typeof value !== 'string' || value.length > size) throw new TypeError('Texto inválido');
  return value.trim();
}

async function readBody(request) {
  if (!request.body || !/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new TypeError('JSON necessário');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > PARSE_MAX) {
        await reader.cancel();
        throw new TypeError('Solicitação muito longa');
      }
      body += decoder.decode(value, { stream: true });
    }
    const parsed = JSON.parse(body + decoder.decode());
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new TypeError('JSON inválido');
    return parsed;
  } finally {
    reader.releaseLock();
  }
}

function writeInput(action, data) {
  const args = {
    clinic_id: id(data.clinicId), user_id: id(data.userId), reason: text(data.reason, 500),
  };
  if (['benefit','benefit_expire','limits','clinic_status'].includes(action) && !args.clinic_id) throw new TypeError('Clínica necessária');
  if (['recovery','revocation','user_status'].includes(action) && !args.user_id) throw new TypeError('Usuário necessário');
  if (['benefit','limits'].includes(action)) {
    args.patient_limit = limit(data.patientLimit, 100000);
    const gb = data.storageGb === null || data.storageGb === undefined || data.storageGb === '' ? null : data.storageGb;
    if (gb !== null && (typeof gb !== 'number' || !Number.isFinite(gb) || gb < 0 || gb > 100000)) throw new TypeError('Cota em GB inválida');
    args.storage_limit = gb === null ? null : Math.round(gb * 1e9);
  }
  if (action === 'benefit') {
    args.kind = text(data.kind, 20);
    args.days = limit(data.days, 3650, 1);
    args.unique_patient_limit = limit(data.uniquePatientLimit,100000,1);
    args.replace = data.replace === true;
  }
  if (action === 'benefit_expire') args.benefit_id = id(data.benefitId);
  if (['clinic_status','user_status'].includes(action)) {
    if (typeof data.suspended !== 'boolean') throw new TypeError('Estado inválido');
    args.suspended = data.suspended;
  }
  if (action === 'approve_change') args.request_id = id(data.requestId);
  if (action === 'request_change') {
    args.kind = text(data.kind, 20);
    if (args.kind === 'email') args.new_email = text(data.newEmail, 254);
    if (args.kind === 'staff') {
      args.subject = text(data.subject, 200);
      args.email = text(data.email, 254);
      args.role = text(data.role, 20);
      args.active = data.active !== false;
    }
  }
  return args;
}

function serviceHeaders(env) {
  if (!env.SUPABASE_SERVICE_KEY) throw new Error('Service unavailable');
  return {
    apikey: env.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json',
    ...(env.SUPABASE_SERVICE_KEY.startsWith('eyJ') ? { Authorization:'Bearer ' + env.SUPABASE_SERVICE_KEY } : {}),
  };
}

async function rpc(fetcher, env, method, args) {
  const response = await fetcher(env.SUPABASE_URL + '/rest/v1/rpc/' + method, {
    method: 'POST', headers: serviceHeaders(env), body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error('Database unavailable');
  return response.json();
}

async function recover(fetcher, env, account, resend = false) {
  const recovery = new URL(env.OPS_RECOVERY_URL);
  if (recovery.protocol !== 'https:' || !env.SUPABASE_PUBLISHABLE_KEY || !account?.email) return false;
  const route = resend ? '/resend' : '/recover';
  const url = new URL(env.SUPABASE_URL + '/auth/v1' + route);
  url.searchParams.set('redirect_to', recovery.href);
  const response = await fetcher(url, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, ...(resend ? { type: 'signup' } : {}) }),
  });
  return response.ok;
}

async function inventoryPage(call, env, actor, clinicId) {
  const args = { ...actor, p_clinic: clinicId };
  const state = await call('exo_ops_inventory', { ...args, p_action: 'status' });
  if (state.denied || state.missing) return state;
  const page = await env.CASE_FILES.list({ prefix: clinicId + '/', limit: 250, cursor: state.cursor ?? undefined });
  return call('exo_ops_inventory', {
    ...args, p_action: 'page', p_data: {
      ...state,
      next_cursor: page.truncated ? page.cursor : null,
      objects: page.objects.map(({ key, size, etag }) => ({ key, size, etag })),
    },
  });
}

export async function reconcileOperationsStorage(env) {
  const call = (method,args) => rpc(fetch,env,method,args);
  const clinics = await call('exo_ops_inventory_queue',{});
  for (const clinic of clinics.slice(0,4)) {
    try {
      for (let page = 0; page < 3; page += 1) {
        const status = await inventoryPage(call,env,{ p_subject:null,p_email:null },clinic);
        if (status.done || status.conflict || status.invalid || status.missing) break;
      }
    } catch {
      console.error('Ops storage inventory page failed');
    }
  }
}

function csv(data) {
  const escape = value => {
    const normalized = String(value ?? '');
    const safe = /^\s*[=+\-@\t\r\n]/.test(normalized) ? "'" + normalized : normalized;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const rows = [['Clínica','Origem do acesso','Pacientes ativos','Arquivados','Bytes confirmados']];
  for (const c of data) rows.push([c.name,c.access.source,c.active,c.archived,c.storage.bytes]);
  return rows.map(row => row.map(escape).join(';')).join('\r\n');
}

export async function handleOperations(request, env, deps = {}) {
  const url = new URL(request.url);
  const path = operationsRoute(url.pathname, env.OPS_PATH);
  if (url.origin !== env.OPS_ORIGIN || path === null) return json({ error: 'Página indisponível.' }, 404);
  const fetcher = deps.fetch || fetch;
  const identity = await verifyAccess(request.headers.get('Cf-Access-Jwt-Assertion'), env, fetcher);
  if (!identity) return json({ error: 'Autenticação da equipe necessária.' }, 401);
  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return json({ error: 'Origem não autorizada.' }, 403);
  const actor = { p_subject: identity.subject, p_email: identity.email };
  const call = deps.rpc || ((method, args) => rpc(fetcher, env, method, args));
  const dispatch = (action, data = {}) => call('exo_ops_dispatch', { ...actor, p_action: action, p_data: data });
  const endpoint = path.match(/^\/api\/([a-z_]+)$/)?.[1];
  try {
    if (endpoint && env.OPS_RATE_LIMIT && !(await env.OPS_RATE_LIMIT.limit({ key:identity.subject })).success) {
      return json({ error:'Muitas solicitações. Aguarde um minuto.' },429);
    }
    if (!endpoint && ['GET','HEAD'].includes(request.method) &&
      ['/', '/console.css', '/console.mjs'].includes(path)) {
      const response = await env.ASSETS.fetch(new Request(new URL(path, url.origin), { method: request.method }));
      const headers = new Headers(response.headers);
      for (const [name,value] of Object.entries(SAFE_HEADERS)) headers.set(name, value);
      return new Response(response.body, { status: response.status, headers });
    }
    if (endpoint === 'login' && request.method === 'POST') {
      if (env.OPS_LOGIN_RATE_LIMIT && !(await env.OPS_LOGIN_RATE_LIMIT.limit({ key:identity.subject })).success) {
        return json({ error:'Muitas tentativas. Aguarde um minuto.' },429);
      }
      const { password } = await readBody(request);
      if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
        return json({ error:'Informe uma senha válida.' },400);
      }
      const session = await signInOperator(env,fetcher,identity.email,password);
      if (session.code === 'rate_limit') return json({ error:'Muitas tentativas. Aguarde um momento.' },429);
      if (session.code === 'email_not_confirmed') return json({ error:'Confirme o cadastro pelo e-mail antes de entrar.' },401);
      if (session.code) return json({ error:'Não foi possível entrar com essa senha.' },401);
      const permitted = await call('exo_ops_claim_admin',{
        ...actor,p_user:session.userId,p_session:session.sessionId,
      });
      if (permitted !== true) {
        await revokeOperatorSession(env,fetcher,session.token).catch(() => {});
        return output({ denied:true });
      }
      return json({ ok:true },200,{'set-cookie':createOperatorCookie(session)});
    }
    if (endpoint === 'logout' && request.method === 'POST') {
      await revokeOperatorSession(env,fetcher,operatorCookie(request)).catch(() => {});
      return json({ ok:true },200,{'set-cookie':clearOperatorCookie()});
    }
    if (!endpoint) return json({ error:'Página indisponível.' },404);
    const verify = deps.verifyOperatorSession || verifyOperatorSession;
    const operator = await verify(request,env,fetcher,call,identity.email);
    if (!operator) return json({ error:'Entre com a senha do Supabase.',code:'login_required',email:identity.email },
      401,{'set-cookie':clearOperatorCookie()});
    if (request.method === 'GET' && DEBUG_READS.has(endpoint)) {
      return json({
        ok: true,
        checks: {
          https: url.protocol === 'https:',
          originGuard: true,
          cloudflareAccess: true,
          mfaSession: true,
          sessionCookie: true,
          operationsRateLimit: Boolean(env.OPS_RATE_LIMIT),
          loginRateLimit: Boolean(env.OPS_LOGIN_RATE_LIMIT),
          caseStorage: Boolean(env.CASE_FILES),
        },
        generatedAt: new Date().toISOString(),
      });
    }
    if (request.method === 'POST' && FRESH_SESSION_WRITES.has(endpoint) && Date.now()/1000 - Math.min(identity.issuedAt,operator.issuedAt) > 900) {
      return json({ error:'Renove sua sessão para confirmar esta operação.',code:'reauth_required' },403);
    }
    if (request.method === 'GET' && READS.has(endpoint)) {
      return output(await dispatch(endpoint, {
        clinic_id: id(url.searchParams.get('clinic')),
        q: text(url.searchParams.get('q') || '', 120),
        filter: text(url.searchParams.get('filter') || '', 20),
        page: limit(Number(url.searchParams.get('page') || 0), 10000),
      }));
    }
    if (request.method === 'POST' && WRITES.has(endpoint)) {
      const raw = await readBody(request);
      const data = writeInput(endpoint, raw);
      const result = await dispatch(endpoint, data);
      if (endpoint === 'recovery' && result.ok) {
        const resend = raw.resend === true;
        const delivered = ((resend && !result.data.confirmed) || (!resend && result.data.confirmed))
          && await recover(fetcher, env, result.data, resend).catch(() => false);
        await dispatch('recovery_result', { user_id: data.user_id, reason: data.reason, result: delivered ? 'sent' : 'failed' });
        return delivered ? json({ ok: true }) : json({ error: 'O provedor de acesso não confirmou o envio.' }, 502);
      }
      if (endpoint === 'approve_change' && result.ok && result.data?.new_email) {
        const response = await fetcher(env.SUPABASE_URL + '/auth/v1/admin/users/' + result.data.user_id, {
          method: 'PUT', headers: serviceHeaders(env),
          body: JSON.stringify({ email: result.data.new_email, email_confirm: false }),
        }).catch(() => null);
        await dispatch('email_result', { user_id: result.data.user_id, reason: data.reason, result: response?.ok ? 'updated' : 'failed' });
        return response?.ok ? json({ ok: true }) : json({ error: 'A alteração aprovada não foi aceita pelo provedor.' }, 502);
      }
      return output(result);
    }
    if (request.method === 'POST' && endpoint === 'inventory') {
      const { clinicId } = await readBody(request);
      if (!id(clinicId)) throw new TypeError('Clínica necessária');
      return output(await inventoryPage(call, env, actor, id(clinicId)));
    }
    if (request.method === 'POST' && endpoint === 'export_clinics') {
      const raw = await readBody(request);
      const decision = await dispatch('export_clinics', { reason: text(raw.reason, 500) });
      if (!decision.ok) return output(decision);
      const data = await dispatch('clinics', { page: limit(raw.page, 10000), q: text(raw.q || '', 120), filter: text(raw.filter || '', 20) });
      if (!Array.isArray(data)) return output(data);
      return new Response('\uFEFF' + csv(data), {
        headers: { ...SAFE_HEADERS, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="exoarc-clinicas.csv"' },
      });
    }
    if (endpoint?.startsWith('stripe_')) {
      return await handleBilling({ endpoint, request, url, env, fetcher, dispatch, identity, readBody, id, text, json, output });
    }
    return json({ error: 'Página indisponível.' }, 404);
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) return json({ error: 'Confira os dados informados.' }, 400);
    return json({ error: 'Serviço temporariamente indisponível.' }, 503);
  }
}

export default { fetch: (request, env) => handleOperations(request, env) };
