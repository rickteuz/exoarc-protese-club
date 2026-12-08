const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};
const MAX_PART_BYTES = 16 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const UPLOAD_TYPES = Object.freeze({
  stl: ['model/stl', 'application/sla', 'application/octet-stream'],
  dcm: ['application/dicom', 'application/octet-stream'],
  dicom: ['application/dicom', 'application/octet-stream'],
  pdf: ['application/pdf'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
});
const ALLOWED_CONTENT_TYPES = new Set([
  'application/dicom', 'application/octet-stream', 'application/pdf', 'application/sla',
  'image/jpeg', 'image/png', 'image/webp', 'model/stl',
]);

export function validateUploadMetadata(key, requestedType, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_FILE_BYTES) return null;
  const extension = key.split('/').at(-1)?.split('.').at(-1)?.toLowerCase();
  const accepted = UPLOAD_TYPES[extension];
  if (!accepted || !accepted.includes(requestedType)) return null;
  return extension === 'dcm' || extension === 'dicom' ? 'application/dicom' :
    extension === 'stl' ? 'model/stl' : accepted[0];
}

export function validateFileSignature(key, sample, totalBytes) {
  const extension = key.split('.').at(-1)?.toLowerCase();
  const has = (bytes, offset = 0) => bytes.every((byte, index) => sample[offset + index] === byte);
  if (extension === 'png') return has([137, 80, 78, 71, 13, 10, 26, 10]);
  if (extension === 'jpg' || extension === 'jpeg') return has([255, 216, 255]);
  if (extension === 'pdf') return has([37, 80, 68, 70, 45]);
  if (extension === 'webp') return has([82, 73, 70, 70]) && has([87, 69, 66, 80], 8);
  if (extension === 'stl') {
    if (sample.length >= 84 && 84 + new DataView(sample.buffer, sample.byteOffset, sample.byteLength).getUint32(80, true) * 50 === totalBytes) return true;
    return new TextDecoder().decode(sample.subarray(0, 132)).replace(/^\uFEFF/, '').trimStart().toLowerCase().startsWith('solid');
  }
  // DICOM datasets without a Part 10 preamble are valid; the importer performs
  // structural validation after upload. Reject only an implausibly short file.
  if (extension === 'dcm' || extension === 'dicom') return totalBytes >= 132;
  return false;
}

export async function inspectFirstPart(body, key, totalBytes) {
  const reader = body.getReader();
  const sample = new Uint8Array(Math.min(132, totalBytes));
  const chunks = [];
  let copied = 0;
  while (copied < sample.length) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    const take = Math.min(value.length, sample.length - copied);
    sample.set(value.subarray(0, take), copied);
    copied += take;
  }
  if (copied < sample.length || !validateFileSignature(key, sample, totalBytes)) {
    await reader.cancel().catch(() => {});
    return null;
  }
  let replayed = 0;
  return new ReadableStream({
    async pull(controller) {
      if (replayed < chunks.length) return controller.enqueue(chunks[replayed++]);
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function cors(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.APP_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean);
  const value = allowed.includes(origin) ? origin : 'null';
  return { 'access-control-allow-origin': value, 'access-control-allow-methods': 'GET,HEAD,POST,PUT,DELETE,OPTIONS', 'access-control-allow-headers': 'authorization,apikey,content-type', 'access-control-max-age': '86400', vary: 'Origin' };
}

async function authorize(request, env, caseId) {
  if (!UUID.test(caseId)) throw new Response('Caso inválido.', { status: 400 });
  const token = request.headers.get('Authorization') || '';
  if (!token.startsWith('Bearer ')) throw new Response('Sessão necessária.', { status: 401 });
  const headers = { authorization: token, apikey: env.SUPABASE_PUBLISHABLE_KEY };
  const auth = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers });
  if (!auth.ok) throw new Response('Sessão inválida ou expirada.', { status: 401 });
  const user = await auth.json();
  const tokenParts = token.slice(7).split('.');
  let claims;
  try {
    const encoded = tokenParts[1].replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
  } catch {
    throw new Response('Sessão inválida.', { status: 401 });
  }
  if (claims.aal !== 'aal2' || !UUID.test(claims.session_id || '')) throw new Response('A verificação em duas etapas é obrigatória.', { status: 403 });
  const sessionResponse = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/exo_verified_session`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ p_user: user.id, p_session: claims.session_id }),
  });
  if (!sessionResponse.ok) throw new Response('Não foi possível validar a sessão MFA.', { status: 502 });
  const sessionVerified = await sessionResponse.json();
  if (sessionVerified !== true) throw new Response('Sessão MFA expirada ou revogada.', { status: 403 });
  const caseResponse = await fetch(`${env.SUPABASE_URL}/rest/v1/exo_cases?id=eq.${caseId}&select=id,clinic_id,patient_id`, { headers });
  if (!caseResponse.ok) throw new Response('Não foi possível validar o acesso ao caso.', { status: 502 });
  const cases = await caseResponse.json();
  if (!cases.length || !UUID.test(cases[0].clinic_id) || !UUID.test(cases[0].patient_id)) throw new Response('Caso não encontrado nesta clínica.', { status: 404 });
  const billingResponse = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/exo_has_patient_billing_access`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ p_clinic_id: cases[0].clinic_id, p_patient_id: cases[0].patient_id }),
  });
  if (!billingResponse.ok) throw new Response('Não foi possível validar o plano da clínica.', { status: 502 });
  const billingAllowed = await billingResponse.json();
  if (billingAllowed !== true) throw new Response('Assinatura ativa ou período On Demand vigente necessário para acessar arquivos.', { status: 402 });
  return { ...cases[0], user_id: user.id };
}

function objectKey(path, record, caseId) {
  if (typeof path !== 'string' || path.length > 220 || path.includes('..') || path.includes('\\')) throw new Response('Caminho inválido.', { status: 400 });
  const segments = path.split('/');
  const [clinicId, objectCaseId, file] = segments;
  if (segments.length !== 3 || clinicId !== record.clinic_id || objectCaseId !== caseId || !file || file.length > 120 || !/^[a-zA-Z0-9_.-]+$/.test(file)) throw new Response('Caminho de arquivo fora deste caso.', { status: 403 });
  return path;
}

function corsResponse(request, env) {
  return new Response(null, { status: 204, headers: cors(request, env) });
}

const OBJECT_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[a-zA-Z0-9_.-]{1,120}$/i;

async function retentionRpc(env, name, body) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`retention_rpc_${name}_${response.status}`);
  return response.json();
}

async function storageAccount(env, action, record = {}, key = null, data = {}) {
  if (!env.R2_ACCOUNTING_SECRET) throw new Response('Controle de armazenamento indisponível.', { status: 503 });
  const result = await retentionRpc(env, 'exo_r2_account', {
    p_secret: env.R2_ACCOUNTING_SECRET, p_action: action,
    p_clinic: record.clinic_id ?? null, p_case: record.id ?? null, p_key: key, p_data: data,
  });
  if (result.invalid || result.missing) throw new Response('Reserva de envio inválida.', { status: 400 });
  if (result.conflict) {
    const message = {
      storage_limit: 'A cota de armazenamento da clínica será excedida por este envio.',
      inventory_required: 'A clínica precisa de uma conferência inicial do armazenamento antes deste envio.',
      upload_in_progress: 'Já existe um envio em andamento para este arquivo.',
      retention: 'Aguarde a conclusão da manutenção dos arquivos da clínica.',
      access_expired: 'O acesso para este caso venceu durante o envio.',
    }[result.conflict] || 'O envio está indisponível neste estado. Tente novamente.';
    throw new Response(message, { status: result.conflict === 'storage_limit' ? 413 : 409 });
  }
  return result;
}

async function finalizeAccounting(env, record, key, reservation, result) {
  return storageAccount(env, 'confirm', record, key, {
    id: reservation.id, bytes: result.size, etag: result.etag,
  });
}

async function expireUploadReservations(env) {
  const pending = await storageAccount(env, 'expired');
  for (const item of pending) {
    const record = { clinic_id: item.clinic_id, id: item.case_id };
    const key = item.object_key;
    const object = await env.CASE_FILES.head(key);
    if (object?.customMetadata?.exoReservation === item.id && item.state === 'completing') {
      await finalizeAccounting(env, record, key, item, object);
      continue;
    }
    if (item.upload_id) {
      // Absence after abort is confirmed through R2 first. Stale failures keep the reservation counted.
      await env.CASE_FILES.resumeMultipartUpload(key, item.upload_id).abort();
    }
    await storageAccount(env, 'release', record, key, { id: item.id });
  }
}

async function expireOnDemandFiles(env) {
  if (!env.R2_RETENTION_SECRET) throw new Error('retention_secret_missing');
  const due = await retentionRpc(env, 'exo_retention_purge_batch', { p_secret: env.R2_RETENTION_SECRET });
  if (!Array.isArray(due)) throw new Error('retention_batch_invalid');
  let completed = 0;

  for (const item of due) {
    if (!UUID.test(item.purchase_id) || !UUID.test(item.clinic_id) || !UUID.test(item.patient_id) || !Array.isArray(item.object_paths)) {
      throw new Error('retention_item_invalid');
    }
    const paths = [...new Set(item.object_paths)];
    if (paths.some((path) => typeof path !== 'string' || !OBJECT_PATH.test(path) || path.split('/')[0] !== item.clinic_id)) {
      throw new Error('retention_path_invalid');
    }
    for (let i = 0; i < paths.length; i += 1000) {
      await env.CASE_FILES.delete(paths.slice(i, i + 1000));
    }
    const finalized = await retentionRpc(env, 'exo_retention_finalize_purge', {
      p_secret: env.R2_RETENTION_SECRET,
      p_purchase_id: item.purchase_id,
      p_deleted_paths: paths,
    });
    if (finalized === true) completed += 1;
  }
  return { processed: due.length, completed };
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(expireOnDemandFiles(env).catch((error) => {
      console.error('Scheduled R2 retention run failed', error instanceof Error ? error.message : 'unknown');
    }));
    if (env.R2_ACCOUNTING_SECRET) {
      ctx.waitUntil(expireUploadReservations(env).catch(() => console.error('Scheduled R2 upload reconciliation failed')));
    }
  },
  async fetch(request, env) {
    const headers = cors(request, env);
    if (request.method === 'OPTIONS') return corsResponse(request, env);
    if (headers['access-control-allow-origin'] === 'null') return json({ error: 'Origem não autorizada.' }, 403, headers);
    try {
      if (env.CASE_EDGE_RATE_LIMIT && !(await env.CASE_EDGE_RATE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })).success) {
        return json({ error: 'Muitas solicitações. Aguarde um minuto.' }, 429, headers);
      }
      const url = new URL(request.url);
      const match = url.pathname.match(/^\/v1\/cases\/([0-9a-f-]+)\/(multipart|objects)$/i);
      if (!match) return json({ error: 'Rota não encontrada.' }, 404, headers);
      const [, caseId, action] = match;
      const record = await authorize(request, env, caseId);
      const rate = await env.CASE_RATE_LIMIT.limit({ key: `${record.user_id}:${request.headers.get('CF-Connecting-IP') || 'unknown'}` });
      if (!rate.success) return json({ error: 'Muitas solicitações. Aguarde um minuto e tente novamente.' }, 429, headers);
      const key = objectKey(url.searchParams.get('path'), record, caseId);

      if (action === 'multipart' && request.method === 'POST' && !url.searchParams.has('uploadId')) {
        const requestedType = (url.searchParams.get('contentType') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
        const bytes = Number(url.searchParams.get('bytes'));
        const contentType = validateUploadMetadata(key, requestedType, bytes);
        if (!contentType) return json({ error: 'Tipo ou tamanho de arquivo inválido.' }, 400, headers);
        const reservation = await storageAccount(env, 'reserve', record, key, { bytes });
        let upload;
        try {
          upload = await env.CASE_FILES.createMultipartUpload(key, {
            httpMetadata: { contentType }, customMetadata: { exoReservation: reservation.id },
          });
          await storageAccount(env, 'bind', record, key, { id: reservation.id, upload_id: upload.uploadId });
          return json({ uploadId: upload.uploadId }, 201, headers);
        } catch (error) {
          if (upload) await upload.abort().catch(() => {});
          await storageAccount(env, 'release', record, key, { id: reservation.id }).catch(() => {});
          throw error;
        }
      }
      if (action === 'multipart' && url.searchParams.has('uploadId')) {
        const uploadId = url.searchParams.get('uploadId');
        if (!uploadId || uploadId.length > 1024 || /[\u0000-\u001f\u007f]/.test(uploadId)) return json({ error: 'Envio inválido.' }, 400, headers);
        const upload = env.CASE_FILES.resumeMultipartUpload(key, uploadId);
        if (request.method === 'PUT') {
          const partNumber = Number(url.searchParams.get('partNumber'));
          const partSize = Number(request.headers.get('content-length') || 0);
          if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 || !request.body || partSize < 1 || partSize > MAX_PART_BYTES) return json({ error: 'Parte inválida.' }, 400, headers);
          const reserved = await storageAccount(env, 'part', record, key, { upload_id: uploadId });
          const expected = Math.min(MAX_PART_BYTES, reserved.bytes - (partNumber - 1) * MAX_PART_BYTES);
          if (expected !== partSize) return json({ error: 'Parte fora do tamanho reservado.' }, 400, headers);
          const source = partNumber === 1 ? await inspectFirstPart(request.body, key, reserved.bytes) : request.body;
          if (!source) return json({ error: 'Assinatura do arquivo inválida.' }, 400, headers);
          const fixed = new FixedLengthStream(expected);
          const transfer = source.pipeTo(fixed.writable);
          const [part] = await Promise.all([upload.uploadPart(partNumber, fixed.readable), transfer]);
          return json({ partNumber: part.partNumber, etag: part.etag }, 200, headers);
        }
        if (request.method === 'POST') {
          const body = await request.json();
          if (!Array.isArray(body.parts) || !body.parts.length || body.parts.length > 1024 ||
            body.parts.some((part, index) => !part || part.partNumber !== index + 1 || typeof part.etag !== 'string' || part.etag.length > 100)) {
            return json({ error: 'Lista de partes inválida.' }, 400, headers);
          }
          const reservation = await storageAccount(env, 'complete', record, key, { upload_id: uploadId });
          let result;
          try {
            if (Math.ceil(reservation.bytes / MAX_PART_BYTES) !== body.parts.length) throw new Response('Quantidade de partes incorreta.', { status: 400 });
            result = await upload.complete(body.parts);
          } catch (error) {
            // If R2 completed but the response was lost, the reservation metadata makes the retry safe.
            const head = await env.CASE_FILES.head(key);
            if (head?.customMetadata?.exoReservation !== reservation.id) {
              await storageAccount(env, 'reopen', record, key, { id: reservation.id });
              throw error;
            }
            result = head;
          }
          await finalizeAccounting(env, record, key, reservation, result);
          return json({ size: result.size, etag: result.etag }, 200, headers);
        }
        if (request.method === 'DELETE') {
          const reservation = await storageAccount(env, 'abort', record, key, { upload_id: uploadId });
          try {
            await upload.abort();
          } catch (error) {
            await storageAccount(env, 'reopen', record, key, { id: reservation.id });
            throw error;
          }
          await storageAccount(env, 'release', record, key, { id: reservation.id });
          return json({ aborted: true }, 200, headers);
        }
      }
      if (action === 'objects' && (request.method === 'GET' || request.method === 'HEAD')) {
        const object = await env.CASE_FILES.get(key);
        if (!object) return json({ error: 'Arquivo não encontrado.' }, 404, headers);
        const resultHeaders = new Headers(headers);
        const storedType = (object.httpMetadata?.contentType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
        resultHeaders.set('content-type', ALLOWED_CONTENT_TYPES.has(storedType) ? storedType : 'application/octet-stream');
        resultHeaders.set('content-length', String(object.size));
        resultHeaders.set('cache-control', 'private, no-store');
        resultHeaders.set('content-disposition', 'attachment');
        resultHeaders.set('x-content-type-options', 'nosniff');
        resultHeaders.set('x-frame-options', 'DENY');
        resultHeaders.set('referrer-policy', 'no-referrer');
        return new Response(request.method === 'HEAD' ? null : object.body, { headers: resultHeaders });
      }
      return json({ error: 'Método não permitido.' }, 405, headers);
    } catch (error) {
      if (error instanceof Response) return new Response(error.body, { status: error.status, headers: { ...Object.fromEntries(error.headers), ...headers } });
      return json({ error: 'Falha no armazenamento do caso.' }, 500, headers);
    }
  },
};
