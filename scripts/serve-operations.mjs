import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { SAFE_HEADERS } from '../cloudflare/operations/index.mjs';
import { LOCAL_OPERATIONS_PATH, operationsPublicUrl, operationsRoute } from '../cloudflare/operations/routing.mjs';
import { createLocalOperator } from './operations-local-auth.mjs';
import { dispatchLocalRead, loadOperationsSnapshot, localPlanCatalog } from './operations-local-data.mjs';

const host = '127.0.0.1';
const port = Number(process.env.EXO_OPS_PORT || 4176);
const authority = host + ':' + port;
const origin = 'http://' + authority;
const publicUrl = operationsPublicUrl(process.env.EXO_OPS_ORIGIN, process.env.EXO_OPS_PATH);
const operator = await createLocalOperator();
const dotEnv = await readFile(new URL('../.env.local', import.meta.url), 'utf8').catch(() => '');
const dotEnvValue = name => dotEnv.split(/\r?\n/).find(line => line.startsWith(name + '='))?.slice(name.length + 1).trim() || '';
const supabaseUrl = process.env.VITE_SUPABASE_URL || dotEnvValue('VITE_SUPABASE_URL');
const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || dotEnvValue('VITE_SUPABASE_PUBLISHABLE_KEY');
const bridgeUrl = supabaseUrl ? supabaseUrl.replace(/\/+$/, '') + '/functions/v1/exo-ops-bridge' : '';
const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html'],
  ['/console.css', 'console.css', 'text/css'],
  ['/console.mjs', 'console.mjs', 'text/javascript'],
].map(async ([path, filename, type]) => [
  path,
  {
    type: type + '; charset=utf-8',
    body: await readFile(new URL('../cloudflare/operations/public/' + filename, import.meta.url)),
  },
])));

function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { ...SAFE_HEADERS, 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(body));
}

async function loginBody(request) {
  const size = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(size) || size <= 0 || size > 4096 ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) return null;
  const parts = [];
  for await (const chunk of request) parts.push(chunk);
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return null;
  }
}

async function remoteLogin(email, password) {
  if (!supabaseUrl || !supabaseKey) return null;
  const response = await fetch(supabaseUrl.replace(/\/+$/, '') + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: supabaseKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = await response.json().catch(() => null);
  return typeof payload?.access_token === 'string' ? payload.access_token : null;
}

async function remoteDispatch(request, action, data = {}) {
  const token = operator?.remoteToken(request);
  if (!token || !bridgeUrl || !supabaseKey) return { status: 503, body: { code: 'remote_admin_unavailable', error: 'A conexão administrativa do ExoHG não está disponível.' } };
  const response = await fetch(bridgeUrl, {
    method: 'POST',
    headers: { apikey: supabaseKey, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ action, data }),
  }).catch(() => null);
  if (!response) return { status: 503, body: { error: 'Não foi possível conectar ao ExoHG.' } };
  const body = await response.json().catch(() => ({ error: 'Resposta inválida do ExoHG.' }));
  if (!response.ok) return { status: response.status, body };
  if (body?.denied) return { status: 403, body: { error: 'Operação não autorizada pelo ExoHG.', code: 'denied' } };
  if (body?.invalid) return { status: 400, body: { error: 'Confira os campos informados.', code: 'invalid' } };
  if (body?.missing) return { status: 404, body: { error: 'Registro não encontrado no ExoHG.', code: 'missing' } };
  if (body?.conflict) return { status: 409, body: { error: body.conflict, code: body.conflict } };
  return { status: 200, body };
}

function queryData(endpoint, url) {
  const data = {};
  for (const key of ['q', 'filter', 'page']) if (url.searchParams.has(key)) data[key] = url.searchParams.get(key);
  if (endpoint === 'clinic') data.clinic_id = url.searchParams.get('clinic');
  return data;
}

function writeData(endpoint, raw) {
  const data = { ...(raw && typeof raw === 'object' ? raw : {}) };
  if (data.clinicId) data.clinic_id = data.clinicId;
  if (data.userId) data.user_id = data.userId;
  if (data.benefitId) data.benefit_id = data.benefitId;
  if (data.versionId) data.version_id = data.versionId;
  if (data.patientLimit !== undefined) data.patient_limit = data.patientLimit;
  if (data.uniquePatientLimit !== undefined) data.unique_patient_limit = data.uniquePatientLimit;
  if (data.storageGb !== undefined) data.storage_limit = data.storageGb == null ? null : Math.round(Number(data.storageGb) * 1e9);
  if (endpoint === 'stripe_catalog_stage') {
    data.plan = data.plan;
    data.label = data.label;
    data.included = data.included;
    data.base_price = data.basePrice;
    data.addon_price = data.addonPrice;
    data.base_amount = Math.round(Number(data.baseAmount || 0) * 100);
    data.addon_amount = Math.round(Number(data.addonAmount || 0) * 100);
    data.currency = 'brl';
  }
  return data;
}

async function serveLocal(request, response) {
  const url = URL.parse(request.url, origin);
  if (request.headers.host !== authority || url?.origin !== origin) {
    sendJson(response, 404, { error: 'Página indisponível.' });
    return;
  }
  const path = operationsRoute(url.pathname, LOCAL_OPERATIONS_PATH);
  const read = request.method === 'GET' || request.method === 'HEAD';
  if (read && path === '/' && !operator && publicUrl) {
    response.writeHead(302, { ...SAFE_HEADERS, location: publicUrl.href });
    response.end();
    return;
  }
  const asset = read && assets.get(path);
  if (asset) {
    response.writeHead(200, { ...SAFE_HEADERS, 'content-type': asset.type });
    response.end(request.method === 'HEAD' ? undefined : asset.body);
    return;
  }
  if (!path?.startsWith('/api/')) {
    sendJson(response, 404, { error: 'Página indisponível.' });
    return;
  }
  if (request.headers['x-requested-with'] !== 'XMLHttpRequest' ||
      (request.method === 'POST' && request.headers.origin !== origin)) {
    sendJson(response, 403, { error: 'Origem não autorizada.' });
    return;
  }
  if (!operator) {
    sendJson(response, 503, { code: 'access_unconfigured', error: 'Configure uma credencial de Operações neste computador.' });
    return;
  }
  if (request.method === 'POST' && path === '/api/login') {
    const body = await loginBody(request);
    if (!body || typeof body !== 'object') {
      sendJson(response, 400, { error: 'Confira os dados informados.' });
      return;
    }
    const result = await operator.login(body.email, body.password);
    if (result.limited) sendJson(response, 429, { error: 'Muitas tentativas. Aguarde um minuto.' });
    else if (!result.cookie) sendJson(response, 401, { error: 'E-mail ou senha incorretos.' });
    else {
      const token = await remoteLogin(body.email.trim().toLowerCase(), body.password);
      if (token) operator.attachRemote(result.id, token);
      sendJson(response, 200, { ok: true, remote: Boolean(token) }, { 'set-cookie': result.cookie });
    }
    return;
  }
  if (request.method === 'POST' && path === '/api/logout') {
    sendJson(response, 200, { ok: true }, { 'set-cookie': operator.logout(request) });
    return;
  }
  if (!operator.hasSession(request)) {
    sendJson(response, 401, { code: 'login_required', local: true, error: 'Entre com a sua credencial local.' });
    return;
  }
  if (request.method === 'GET' && path === '/api/identity') {
    const snapshot = await loadOperationsSnapshot();
    const remote = await remoteDispatch(request, 'identity');
    sendJson(response, 200, { email: operator.email, role: remote.status === 200 ? 'admin' : 'local', local: true,
      write_access: remote.status === 200, remote_live: remote.status === 200, captured_at: snapshot?.captured_at });
  } else if (request.method === 'GET') {
    const endpoint = path.slice('/api/'.length);
    if (operator.remoteToken(request)) {
      const remoteEndpoint = endpoint === 'stripe_catalog' ? 'plan_versions' : endpoint;
      const result = await remoteDispatch(request, remoteEndpoint, queryData(endpoint, url));
      if (endpoint === 'stripe_catalog' && result.status === 200) {
        const snapshot = await loadOperationsSnapshot();
        sendJson(response, 200, localPlanCatalog({ ...(snapshot || {}), plan_versions: result.body }));
      } else sendJson(response, result.status, result.body);
    } else {
      const result = dispatchLocalRead(await loadOperationsSnapshot(), endpoint, url.searchParams);
      sendJson(response, result.status, result.body);
    }
  } else {
    const endpoint = path.slice('/api/'.length);
    const body = await loginBody(request);
    const remoteAction = endpoint === 'stripe_catalog_stage' ? 'plan_stage' :
      endpoint === 'stripe_catalog_publish' ? 'plan_publish' : endpoint;
    const result = await remoteDispatch(request, remoteAction, writeData(endpoint, body?.data || body || {}));
    sendJson(response, result.status, result.body);
  }
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
  serveLocal(request, response).catch(() => {
    if (response.headersSent) response.destroy();
    else sendJson(response, 503, { error: 'Serviço local temporariamente indisponível.' });
  });
});
server.listen(port, host, () => console.log('Entrada de Operações em ' + origin + LOCAL_OPERATIONS_PATH));
