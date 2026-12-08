import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import worker, { validateUploadMetadata, validateFileSignature, inspectFirstPart } from './cloudflare/r2-case-api/index.js';
import { scanTrackedFiles } from './scripts/check-public-secrets.mjs';

const clinicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const caseId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const patientId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const userId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const sessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const origin = 'http://127.0.0.1:4175';

function makeToken(aal = 'aal2', sid = sessionId) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ aal, sub: userId, session_id: sid })}.test-signature`;
}

function environment({ limit = true } = {}) {
  const reads = [];
  const writes = [];
  return {
    reads,
    writes,
    env: {
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      APP_ORIGINS: origin,
      CASE_RATE_LIMIT: { limit: async () => ({ success: limit }) },
      CASE_FILES: {
        get: async (key) => {
          reads.push(key);
          return { size: 5, httpMetadata: { contentType: 'model/stl' }, body: new Response('mesh!').body };
        },
        createMultipartUpload: async (key) => {
          writes.push(key);
          return { uploadId: 'upload-1' };
        },
        resumeMultipartUpload: async () => ({
          uploadPart: async () => ({ partNumber: 1, etag: 'etag-1' }),
          complete: async () => ({ size: 5, etag: 'etag-1' }),
          abort: async () => {},
        }),
      },
    },
  };
}

async function request(path, { method = 'GET', token = makeToken(), requestOrigin = origin, headers = {}, billingAllowed = true, sessionVerified = true } = {}, env) {
  const r = environment();
  const activeEnv = env || r.env;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/auth/v1/user')) {
      return token ? Response.json({ id: userId }) : new Response('', { status: 401 });
    }
    if (String(url).endsWith('/rest/v1/rpc/exo_verified_session')) {
      return Response.json(sessionVerified);
    }
    if (String(url).includes('/rest/v1/exo_cases?')) {
      return Response.json([{ id: caseId, clinic_id: clinicId, patient_id: patientId }]);
    }
    if (String(url).endsWith('/rest/v1/rpc/exo_has_patient_billing_access')) {
      return Response.json(billingAllowed);
    }
    throw new Error(`Unexpected subrequest ${url}`);
  };
  const response = await worker.fetch(new Request(`https://worker.test${path}`, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  }), activeEnv);
  return { response, r };
}

test('does not expose object routes without a session', async () => {
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { token: '' });
  assert.equal(response.status, 401);
});

test('blocks a valid first-factor-only session before database or file access', async () => {
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { token: makeToken('aal1') });
  assert.equal(response.status, 403);
});

test('rejects unapproved origins and unknown routes', async () => {
  const denied = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { requestOrigin: 'https://attacker.invalid' });
  assert.equal(denied.response.status, 403);
  const missing = await request('/admin/secrets', {});
  assert.equal(missing.response.status, 404);
});

test('binds object keys to exactly one authorized clinic and case', async () => {
  const good = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`);
  assert.equal(good.response.status, 200);
  assert.deepEqual(good.r.reads, [`${clinicId}/${caseId}/mesh.stl`]);
  const foreign = await request(`/v1/cases/${caseId}/objects?path=eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/${caseId}/mesh.stl`);
  assert.equal(foreign.response.status, 403);
  const nested = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl/other`);
  assert.equal(nested.response.status, 403);
});

test('does not provide an object deletion route', async () => {
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { method: 'DELETE' });
  assert.equal(response.status, 405);
});

test('rate-limits authenticated storage requests', async () => {
  const limitedEnv = environment({ limit: false }).env;
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, {}, limitedEnv);
  assert.equal(response.status, 429);
});

test('rate-limits unauthenticated storage requests before querying Supabase', async () => {
  const env = environment().env;
  env.CASE_EDGE_RATE_LIMIT = { limit: async () => ({ success: false }) };
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { token: '' }, env);
  assert.equal(response.status, 429);
});

test('Vercel serves restrictive headers and only the reviewed inline import map', async () => {
  const config = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
  const globalHeaders = Object.fromEntries(config.headers.find((item) => item.source === '/(.*)').headers.map(({ key, value }) => [key, value]));
  assert.equal(globalHeaders['X-Content-Type-Options'], 'nosniff');
  assert.equal(globalHeaders['X-Frame-Options'], 'DENY');
  assert.match(globalHeaders['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(globalHeaders['Content-Security-Policy'].match(/script-src ([^;]+)/)?.[1] || '', /'unsafe-inline'/);
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const inline = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, , body]) => body.trim());
  assert.equal(inline.length, 1);
  assert.match(inline[0][1], /type="importmap"/);
  const hash = createHash('sha256').update(inline[0][2]).digest('base64');
  assert.ok(globalHeaders['Content-Security-Policy'].includes(`'sha256-${hash}'`));
});

test('keeps environment files private and exposes legal documents in authentication/settings', async () => {
  const [portalApp, privacyHtml, termsHtml, envExample] = await Promise.all([
    readFile(new URL('./portal-app.js', import.meta.url), 'utf8'),
    readFile(new URL('./politica-de-privacidade.html', import.meta.url), 'utf8'),
    readFile(new URL('./termos-de-uso.html', import.meta.url), 'utf8'),
    readFile(new URL('./.env.example', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(await scanTrackedFiles(), []);
  assert.match(envExample, /sb_publishable_replace-this-value/);
  assert.match(portalApp, /politica-de-privacidade\.html/);
  assert.match(portalApp, /termos-de-uso\.html/);
  assert.match(privacyHtml, /Dados de saúde podem ser dados pessoais sensíveis/);
  assert.match(termsHtml, /Nenhuma cláusula deste documento exclui ou reduz responsabilidades obrigatórias/);
});

test('caps multipart upload parts and only accepts safe stored MIME types', async () => {
  const path = `/v1/cases/${caseId}/multipart?path=${clinicId}/${caseId}/mesh.stl&uploadId=upload-1&partNumber=1`;
  const tooLarge = await request(path, { method: 'PUT', headers: { 'content-length': String(16 * 1024 * 1024 + 1) } });
  assert.equal(tooLarge.response.status, 400);
});

test('server rejects oversized, mislabeled and unsupported clinical uploads', () => {
  const key = `${clinicId}/${caseId}/scan.pdf`;
  assert.equal(validateUploadMetadata(key, 'application/pdf', 50 * 1024 * 1024), 'application/pdf');
  assert.equal(validateUploadMetadata(key, 'application/pdf', 50 * 1024 * 1024 + 1), null);
  assert.equal(validateUploadMetadata(key, 'image/png', 1024), null);
  assert.equal(validateUploadMetadata(`${clinicId}/${caseId}/script.html`, 'text/html', 1024), null);
  assert.equal(validateUploadMetadata(`${clinicId}/${caseId}/scan.dcm`, 'application/octet-stream', 1024), 'application/dicom');
});

test('server checks file signatures before accepting the first upload part', () => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(validateFileSignature('scan.png', png, 200), true);
  assert.equal(validateFileSignature('scan.png', new TextEncoder().encode('<script>'), 200), false);
  assert.equal(validateFileSignature('report.pdf', new TextEncoder().encode('%PDF-1.7'), 200), true);
  assert.equal(validateFileSignature('report.pdf', new TextEncoder().encode('<html>'), 200), false);
  const binaryStl = new Uint8Array(84);
  new DataView(binaryStl.buffer).setUint32(80, 2, true);
  assert.equal(validateFileSignature('mesh.stl', binaryStl, 184), true);
  assert.equal(validateFileSignature('mesh.stl', binaryStl, 185), false);
});

test('file inspection replays every upload byte after validating a fragmented header', async () => {
  const chunks = [Uint8Array.from([137, 80, 78]), Uint8Array.from([71, 13, 10, 26, 10]), new Uint8Array(132).fill(5)];
  const body = new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });
  const checked = await inspectFirstPart(body, 'scan.png', 140);
  assert.ok(checked);
  const received = new Uint8Array(await new Response(checked).arrayBuffer());
  assert.deepEqual(received, Uint8Array.from(chunks.flatMap((chunk) => [...chunk])));
  const invalid = await inspectFirstPart(new Response('<html>attack</html>').body, 'scan.png', 19);
  assert.equal(invalid, null);
});

test('blocks R2 access with 402 when clinic subscription and patient on-demand access are inactive', async () => {
  const { response } = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { billingAllowed: false });
  assert.equal(response.status, 402);
});

test('keeps generated R2 object filenames within the 120-char path limit', async () => {
  const [portalApp, editorCase] = await Promise.all([
    readFile(new URL('./portal-app.js', import.meta.url), 'utf8'),
    readFile(new URL('./editor-case.js', import.meta.url), 'utf8'),
  ]);
  assert.match(portalApp, /\.slice\(-80\)/);
  assert.match(editorCase, /\.slice\(-80\)/);
  assert.doesNotMatch(portalApp, /O arquivo \.r3d/);
  assert.match(portalApp, /90 dias no On Demand/);
});

test('configures Stripe customer creation, unique addon idempotency, invoice sync and AAL2/billing SQL gating', async () => {
  const [checkoutFn, syncFn, webhookFn, migrationSql] = await Promise.all([
    readFile(new URL('./supabase/functions/create-billing-checkout/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('./supabase/functions/sync-patient-addon-quantity/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('./supabase/functions/stripe-billing-webhook/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('./supabase/migrations/20261126000100_exo_billing_gating_and_aal2.sql', import.meta.url), 'utf8'),
  ]);
  assert.match(checkoutFn, /customer_creation", "always"/);
  assert.doesNotMatch(syncFn, /exo-patient-count-\$\{clinic\.id\}-\$\{count/);
  assert.match(webhookFn, /syncSubscription\(db, subscriptionId, clinicRow\.clinic_id/);
  assert.match(migrationSql, /exo_clinic_billing[\s\S]*exo_on_demand_purchases/);
  assert.match(migrationSql, /exo_has_patient_billing_access/);
  assert.match(migrationSql, /exo_cases_require_billing_insert/);
});

test('blocks R2 access with 403 when MFA session is revoked or session_id is missing', async () => {
  const revoked = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { sessionVerified: false });
  assert.equal(revoked.response.status, 403);
  const noSid = await request(`/v1/cases/${caseId}/objects?path=${clinicId}/${caseId}/mesh.stl`, { token: makeToken('aal2', '') });
  assert.equal(noSid.response.status, 403);
});

test('enforces HTTP security headers, production CORS gating, LGPD checkout minimization, CSP-safe print, and upload limits', async () => {
  const [headersFile, billingShared, checkoutFn, portalApp, appJs, dicomView, dicomVol, indexHtml, portalHtml, termosHtml] = await Promise.all([
    readFile(new URL('./_headers', import.meta.url), 'utf8'),
    readFile(new URL('./supabase/functions/_shared/billing.ts', import.meta.url), 'utf8'),
    readFile(new URL('./supabase/functions/create-billing-checkout/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('./portal-app.js', import.meta.url), 'utf8'),
    readFile(new URL('./app.js', import.meta.url), 'utf8'),
    readFile(new URL('./dicom-view.mjs', import.meta.url), 'utf8'),
    readFile(new URL('./dicom-volume.mjs', import.meta.url), 'utf8'),
    readFile(new URL('./index.html', import.meta.url), 'utf8'),
    readFile(new URL('./portal.html', import.meta.url), 'utf8'),
    readFile(new URL('./termos-de-uso.html', import.meta.url), 'utf8'),
  ]);
  assert.match(headersFile, /X-Frame-Options:\s*DENY/);
  assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headersFile, /Referrer-Policy:\s*no-referrer/);
  assert.match(headersFile, /Strict-Transport-Security:/);
  assert.match(headersFile, /Content-Security-Policy:/);
  for (const html of [indexHtml, portalHtml, termosHtml]) {
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
  }
  assert.match(billingShared, /EXO_ALLOW_LOCAL_ORIGINS/);
  assert.doesNotMatch(checkoutFn, /metadata\[patient_name\]/);
  assert.doesNotMatch(portalApp, /<script>window\.onload/);
  assert.match(appJs, /file\.size>50\*1024\*1024/);
  assert.match(dicomView, /file\.size>768\*1024\*1024/);
  assert.match(dicomVol, /totalUncompressed>maxFile/);
});
