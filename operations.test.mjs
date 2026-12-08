import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccess } from './cloudflare/operations/access.mjs';
import { handleOperations } from './cloudflare/operations/index.mjs';
import { PRICE } from './supabase/functions/_shared/plans.mjs';

const origin = 'https://operations.example.test';
const opsPath = '/marco-6d8f2a/';
const api = origin + opsPath + 'api/';
const issuer = 'https://team-example.cloudflareaccess.com';
const env = { OPS_ORIGIN: origin, OPS_PATH: opsPath, CF_ACCESS_ISSUER: issuer, CF_ACCESS_AUD: 'console' };
const utf8 = new TextEncoder();
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const key = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true, ['sign', 'verify'],
);
const jwk = { ...await crypto.subtle.exportKey('jwk', key.publicKey), kid: 'test-key' };
const loadKeys = async () => Response.json({ keys: [jwk] });
const verifiedOperator = async () => ({ issuedAt:Date.now()/1000 });
async function assertion(overrides = {}) {
  const header = encode({ alg: 'RS256', kid: jwk.kid });
  const payload = encode({ iss: issuer, aud: ['console'], sub: 'operator-1', email: 'staff@example.test', iat:Date.now()/1000, exp: Date.now() / 1000 + 120, ...overrides });
  const signed = `${header}.${payload}`;
  return `${signed}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, utf8.encode(signed))).toString('base64url')}`;
}

test('accepts a signed Access assertion for this audience only', async () => {
  const { subject,email,issuedAt } = await verifyAccess(await assertion(), env, loadKeys);
  assert.deepEqual({ subject,email },{ subject:'operator-1',email:'staff@example.test' });
  assert.ok(issuedAt > Date.now()/1000 - 30);
  assert.equal(await verifyAccess(await assertion({ aud: ['different-app'] }), env, loadKeys), null);
  assert.equal(await verifyAccess(await assertion({ exp: 1 }), env, loadKeys), null);
  assert.equal(await verifyAccess(await assertion({ sub: '' }), env, loadKeys), null);
});

test('asks for a fresh session before applying financial or administrative approvals', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion':await assertion({ iat:Date.now()/1000 - 901 }),Origin:origin };
  const request = new Request(api + 'approve_change',{ method:'POST',headers });
  const response = await handleOperations(request,env,{ fetch:loadKeys,verifyOperatorSession:verifiedOperator,rpc:async () => assert.fail('Called database') });
  assert.equal(response.status,403);
  assert.equal((await response.json()).code,'reauth_required');
});

test('requires the dedicated origin, Access identity and current staff permission', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion': await assertion() };
  const deps = { fetch: loadKeys, rpc: async () => { throw new Error('unreachable'); } };
  assert.equal((await handleOperations(new Request('https://alternate.example.test' + opsPath + 'api/dashboard', { headers }), env, deps)).status, 404);
  assert.equal((await handleOperations(new Request(api + 'dashboard'), env, deps)).status, 401);
  const forbidden = { fetch: loadKeys, verifyOperatorSession:verifiedOperator, rpc: async () => ({ denied: true }) };
  assert.equal((await handleOperations(new Request(api + 'dashboard', { headers }), env, forbidden)).status, 403);
});

test('debug reads require an operator session and expose only control booleans', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion': await assertion() };
  const deps = { fetch: loadKeys, verifyOperatorSession: verifiedOperator, rpc: async () => assert.fail('Debug must not call the database') };
  const unauthenticated = await handleOperations(new Request(api + 'debug_security'), env, deps);
  assert.equal(unauthenticated.status, 401);
  const response = await handleOperations(new Request(api + 'debug_security', { headers }), { ...env, OPS_RATE_LIMIT: { limit: async () => ({ success: true }) } }, deps);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.checks.https, 'boolean');
  assert.equal(body.checks.operationsRateLimit, true);
  assert.equal(Object.prototype.hasOwnProperty.call(body, 'token'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(body, 'secret'), false);
});

test('serves the console shell only on its configured route after Cloudflare Access', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion':await assertion() };
  const entry = origin + opsPath;
  const paths = [];
  const config = { ...env, ASSETS:{ fetch(request) {
    paths.push(new URL(request.url).pathname);
    return new Response('console asset');
  } } };
  const deps = { fetch:loadKeys, rpc:async () => assert.fail('Called database while serving an asset') };
  for (const path of ['/', '/admin', '/api/dashboard', opsPath.slice(0, -1), '/console.mjs']) {
    assert.equal((await handleOperations(new Request(origin + path, { headers }), config, deps)).status, 404);
  }
  assert.equal((await handleOperations(new Request(entry, { headers }), { ...config, OPS_PATH:undefined }, deps)).status, 404);
  assert.equal((await handleOperations(new Request(entry), config, deps)).status, 401);
  assert.deepEqual(paths, []);
  const html = await handleOperations(new Request(entry, { headers }), config, deps);
  assert.equal(html.status, 200);
  assert.match(html.headers.get('cache-control'), /no-store/);
  assert.equal((await handleOperations(new Request(entry + 'console.mjs', { headers }), config, deps)).status, 200);
  assert.deepEqual(paths, ['/', '/console.mjs']);
});

test('blocks cross-origin writes and takes the audit actor from the verified identity', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion': await assertion(), 'Content-Type': 'application/json' };
  let input;
  const deps = { fetch:loadKeys,verifyOperatorSession:verifiedOperator,rpc:async (method,args) => { input = { method,args }; return { ok:true }; } };
  const body = JSON.stringify({ clinicId: '4ec11d03-c039-4a6d-b0ab-5b39e276b595', kind: 'trial', days: 14, patientLimit: 5, storageGb: 2, reason: 'Convite comercial', actor: 'other' });
  const makeRequest = value => new Request(api + 'benefit', { method: 'POST', headers: { ...headers, Origin: value }, body });
  assert.equal((await handleOperations(makeRequest('https://outside.example.test'), env, deps)).status, 403);
  assert.equal(input, undefined);
  const response = await handleOperations(makeRequest(origin), env, deps);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(input.args.p_subject, 'operator-1');
  assert.equal(input.args.p_data.actor, undefined);
});

test('previews changing a subscription with no add-on and rejects an altered quote', async () => {
  const clinic = '4ec11d03-c039-4a6d-b0ab-5b39e276b595';
  const headers = { 'Cf-Access-Jwt-Assertion':await assertion(), 'Content-Type':'application/json', Origin:origin };
  const config = { ...env, OPS_STRIPE_KEY:'mock-transport', OPS_CONFIRMATION_SECRET:'test-only-operations-quote-signing-value' };
  const body = { clinicId:clinic,plan:'clinica',reason:'Mudança simulada' };
  const calls = [];
  const deps = {
    verifyOperatorSession:verifiedOperator,
    rpc:async (_method,args) => {
      if (args.p_action === 'plan_versions') return [];
      if (args.p_action === 'stripe_change_context') return { customer:'cus_local',subscription:'sub_local',plan:'consultorio',
        base_item:'si_base',addon_item:null,active_patients:26 };
      return { ok:true };
    },
    fetch:async (url,request) => {
      if (url.startsWith(issuer)) return loadKeys();
      calls.push({ url,request });
      if (!request.body) return Response.json({ id:'sub_local',customer:'cus_local',status:'active',
        items:{ data:[{ id:'si_base', price:{id:PRICE.consultorio.plan},quantity:1 }] } });
      return Response.json({ amount_due:20500,currency:'brl' });
    },
  };
  const request = (route,payload) => new Request(api + route,{ method:'POST',headers,body:JSON.stringify(payload) });
  const preview = await handleOperations(request('stripe_preview',body),config,deps);
  assert.equal(preview.status,200);
  const { quote,amount } = await preview.json();
  assert.equal(amount,20500);
  const items = calls.find(c=>c.url.endsWith('create_preview')).request.body;
  assert.equal(items.get('subscription_details[items][1][quantity]'),'1');
  assert.equal(items.get('subscription_details[items][1][id]'),null);
  const changed = await handleOperations(request('stripe_apply',{ ...body,quote:'x' + quote }),config,deps);
  assert.equal(changed.status,409);
  const valid = await handleOperations(request('stripe_apply',{ ...body,quote }),config,deps);
  assert.equal(valid.status,200);
  const posts = calls.filter(c=>c.request.method==='POST');
  assert.equal(posts.length,2);
  assert.equal(posts.at(-1).request.body.get('items[1][price]'),PRICE.clinica.addon);
  assert.match(posts.at(-1).request.headers['Idempotency-Key'],/^exo-ops-/);
});

test('requires a Supabase session after Access, and starts it with a private cookie', async () => {
  const account = 'fe73fa61-6540-4b69-bc66-9f4a74962b90';
  const sessionId = '22dfd51a-e145-457c-b5b3-6bbca56745a6';
  const time = Math.floor(Date.now()/1000);
  const token = 'header.' + encode({ sub:account,session_id:sessionId,iat:time,exp:time+3600 }) + '.signature';
  const user = { id:account,email:'staff@example.test',email_confirmed_at:'2026-11-20T12:00:00Z' };
  const headers = { 'Cf-Access-Jwt-Assertion':await assertion(),Origin:origin,'Content-Type':'application/json' };
  const cfg = { ...env,SUPABASE_URL:'https://supabase.example.test',SUPABASE_PUBLISHABLE_KEY:'fixture-key' };
  const calls = [];
  const deps = {
    async fetch(url,opts) {
      if (url.startsWith(issuer)) return loadKeys();
      if (url.endsWith('grant_type=password')) {
        assert.equal(JSON.parse(opts.body).email,user.email);
        return Response.json({ access_token:token,user });
      }
      if (url.endsWith('/auth/v1/user')) return Response.json(user);
      return new Response(null,{status:204});
    },
    async rpc(method,args) {
      calls.push({method,args});
      if (method === 'exo_ops_dispatch') return {role:'admin',email:user.email};
      return method === 'exo_ops_claim_admin' || method === 'exo_verified_session';
    },
  };
  const unauthed = await handleOperations(new Request(api + 'identity',{headers}),cfg,deps);
  assert.equal(unauthed.status,401);
  assert.equal((await unauthed.json()).code,'login_required');
  assert.equal(calls.length,0);
  const response = await handleOperations(new Request(api + 'login',{ method:'POST',headers,
    body:JSON.stringify({email:'unrelated@example.test',password:'fixture-password'}) }),cfg,deps);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true});
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie,/__Host-exo-ops=/);
  assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
  assert.equal(calls[0].args.p_user,account);
  const current = await handleOperations(new Request(api + 'identity',{headers:{ ...headers,cookie:cookie.split(';')[0] }}),cfg,deps);
  assert.equal(current.status,200);
  assert.equal((await current.json()).role,'admin');
});
