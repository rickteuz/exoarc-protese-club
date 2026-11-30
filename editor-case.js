import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, EXO_R2_API_URL } from './editor-config.generated.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
});
const params = new URLSearchParams(location.search);
const patientId = params.get('patient');
const saveButton = document.querySelector('#savePatientCase');
const saveStatus = document.querySelector('#caseSaveStatus');
let clinic;
let patient;
let currentCase;
let busy = false;
let dirtyEnabled = false;
let restoring = false;
let unsavedChanges = false;

const safeName = (value) => String(value || 'arquivo').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80).replace(/^\.+/, '') || 'arquivo';
const fileType = (item) => item.kind === 'dicom' ? 'dicom' : 'stl';
const setStatus = (message, state = '') => {
  saveStatus.hidden = !message;
  saveStatus.textContent = message;
  saveStatus.dataset.state = state;
};

function authHeaders(token) {
  return { Authorization: `Bearer ${token}`, apikey: SUPABASE_PUBLISHABLE_KEY };
}

async function signedInContext() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session) {
    const returnTo = `${location.pathname.split('/').pop()}${location.search}`;
    location.replace(`./portal.html?return=${encodeURIComponent(returnTo)}`);
    throw new Error('Entre na central da clínica para abrir o planejamento deste paciente.');
  }
  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError || assurance?.currentLevel !== 'aal2') {
    const returnTo = `${location.pathname.split('/').pop()}${location.search}`;
    location.replace(`./portal.html?return=${encodeURIComponent(returnTo)}`);
    throw new Error('A verificação em duas etapas é necessária para abrir este planejamento.');
  }
  const { data: clinicRow, error: clinicError } = await supabase.from('exo_clinics').select('id,name').maybeSingle();
  if (clinicError || !clinicRow) throw new Error('Não foi possível identificar a clínica conectada.');
  const { data: patientRow, error: patientError } = await supabase.from('exo_patients').select('id,full_name,preferred_name,record_code,clinic_id').eq('id', patientId).eq('clinic_id', clinicRow.id).maybeSingle();
  if (patientError || !patientRow) throw new Error('Paciente não encontrado nesta clínica ou sem acesso.');
  const { data: billingAllowed, error: billingError } = await supabase.rpc('exo_has_patient_billing_access', { p_clinic_id: clinicRow.id, p_patient_id: patientRow.id });
  if (billingError || billingAllowed !== true) throw new Error('Este paciente precisa de um acesso vigente ao ExoArc. Confira a situação da clínica em Cobrança.');
  clinic = clinicRow;
  patient = patientRow;
  const wantedCase = params.get('case');
  let query = supabase.from('exo_cases').select('id,clinic_id,patient_id,title,arch,status,exo_arc_state,exo_arc_saved_at,updated_at').eq('clinic_id', clinic.id).eq('patient_id', patient.id);
  query = wantedCase ? query.eq('id', wantedCase) : query.order('updated_at', { ascending: false }).limit(1);
  const { data: cases, error: caseError } = await query;
  if (caseError) throw new Error('Não foi possível carregar os planejamentos deste paciente.');
  currentCase = wantedCase ? cases?.[0] || null : cases?.find((item) => !['completed', 'archived'].includes(item.status)) || cases?.[0] || null;
  window.protese3D?.setPatientContext(patient, currentCase);
  saveButton.disabled = false;
  return session;
}

async function r2Request(path, options = {}, session) {
  if (!EXO_R2_API_URL) throw new Error('O armazenamento Cloudflare R2 ainda não está conectado.');
  const response = await fetch(`${EXO_R2_API_URL.replace(/\/$/, '')}${path}`, {
    ...options,
    headers: { ...authHeaders(session.access_token), ...(options.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    let detail = body;
    try { detail = JSON.parse(body)?.error || body; } catch {}
    throw new Error(detail || `Falha ao acessar o armazenamento (${response.status}).`);
  }
  return response;
}

async function uploadObject(path, file, session) {
  if (!EXO_R2_API_URL) throw new Error('O armazenamento R2 não está configurado. O arquivo foi mantido no computador.');
  const base = `/v1/cases/${currentCase.id}/multipart?path=${encodeURIComponent(path)}&contentType=${encodeURIComponent(file.type || 'application/octet-stream')}&bytes=${file.size}`;
  const init = await r2Request(base, { method: 'POST' }, session);
  const { uploadId } = await init.json();
  const parts = [];
  try {
    const chunkSize = 16 * 1024 * 1024;
    for (let offset = 0, number = 1; offset < file.size; offset += chunkSize, number += 1) {
      const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size));
      const response = await r2Request(`${base}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${number}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: chunk }, session);
      parts.push(await response.json());
      setStatus(`Enviando arquivos · ${Math.min(100, Math.round((offset + chunk.size) / file.size * 100))}%`);
    }
    await r2Request(`${base}&uploadId=${encodeURIComponent(uploadId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parts }) }, session);
  } catch (error) {
    await r2Request(`${base}&uploadId=${encodeURIComponent(uploadId)}`, { method: 'DELETE' }, session).catch(() => {});
    throw error;
  }
}

async function downloadObject(asset, session) {
  if (asset.storage_provider === 'r2') {
    const response = await r2Request(`/v1/cases/${asset.case_id}/objects?path=${encodeURIComponent(asset.object_path)}`, {}, session);
    return response.blob();
  }
  const { data, error } = await supabase.storage.from('exo-case-files').download(asset.object_path);
  if (error) throw error;
  return data;
}

async function loadSavedCase(session) {
  if (!currentCase) return;
  const [assetResult] = await Promise.all([
    supabase.from('exo_case_assets').select('id,case_id,asset_type,object_path,storage_provider,file_name,byte_size,created_at').eq('clinic_id', clinic.id).eq('case_id', currentCase.id).order('created_at'),
  ]);
  if (assetResult.error) throw new Error('Não foi possível listar os arquivos deste planejamento.');
  const manifest = Array.isArray(currentCase.exo_arc_state?.assets) ? currentCase.exo_arc_state.assets : [];
  const files = [];
  for (const asset of assetResult.data || []) {
    const details = manifest.find((item) => item.objectPath === asset.object_path);
    if (!details) continue;
    const blob = await downloadObject(asset, session);
    const file = new File([blob], asset.file_name || details.name, { type: details.mimeType || blob.type, lastModified: details.lastModified || Date.now() });
      files.push({ ...details, objectPath: asset.object_path, file });
  }
  const dicomMetadata = manifest.find((item) => item.kind === 'dicom');
  if (dicomMetadata) window.exoDicomPersistence?.openArchive?.(files.find((item) => item.kind === 'dicom')?.file, dicomMetadata.seriesIndex || 0, dicomMetadata.objectPath || null);
  await window.protese3D?.restoreCaseAssets?.(files.filter((item) => item.kind !== 'dicom'));
  window.protese3D?.restoreCaseState?.(currentCase.exo_arc_state?.editor);
  window.exoDicomPersistence?.restoreSpatialState?.(currentCase.exo_arc_state?.editor?.dicomSpatial);
  window.protese3D?.setPatientContext(patient, currentCase);
  const savedAt = currentCase.exo_arc_saved_at ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(currentCase.exo_arc_saved_at)) : '';
  setStatus(savedAt ? `Salvo em ${savedAt}` : 'Rascunho do paciente carregado', 'saved');
}

async function savePatientCase() {
  if (busy || !patientId) return;
  busy = true;
  saveButton.disabled = true;
  setStatus('Salvando planejamento…');
  try {
    if (window.exoDicomPersistence?.getArchiveFile?.() && window.protese3D?.hasIntraoralScan?.() && !window.exoDicomPersistence?.getSpatialState?.()) {
      throw new Error('Aguarde a verificação dos arquivos e o cálculo do encaixe antes de salvar suas posições.');
    }
    const session = await signedInContext();
    if (!currentCase) {
      const { data, error } = await supabase.from('exo_cases').insert({ clinic_id: clinic.id, patient_id: patient.id, title: 'Planejamento ExoArc', arch: 'lower', status: 'draft' }).select('id,clinic_id,patient_id,title,arch,status,exo_arc_state,exo_arc_saved_at,updated_at').single();
      if (error) throw error;
      currentCase = data;
    }
    const inputFiles = [...(window.protese3D?.getCaseFiles?.() || [])];
    const dicom = window.exoDicomPersistence?.getArchiveFile?.();
    if (dicom) inputFiles.unshift({ kind: 'dicom', file: dicom, objectPath: window.exoDicomPersistence?.getArchiveObjectPath?.() || null });
    const existingResult = await supabase.from('exo_case_assets').select('id,case_id,asset_type,object_path,storage_provider,file_name,byte_size,created_at').eq('clinic_id', clinic.id).eq('case_id', currentCase.id);
    if (existingResult.error) throw existingResult.error;
    const existing = existingResult.data || [];
    const manifest = [];
    for (const item of inputFiles) {
      const file = item.file;
      const type = fileType(item);
      const desiredProvider = 'r2';
      const matching = item.objectPath ? existing.find((asset) => asset.object_path === item.objectPath && asset.storage_provider === desiredProvider) : null;
      let asset = matching;
      if (!asset) {
        const filename = `${crypto.randomUUID()}_${safeName(file.name)}`;
        const path = `${clinic.id}/${currentCase.id}/${filename}`;
        await uploadObject(path, file, session);
        const provider = desiredProvider;
        const { data, error } = await supabase.from('exo_case_assets').insert({ clinic_id: clinic.id, case_id: currentCase.id, asset_type: type, object_path: path, storage_provider: provider, file_name: file.name, byte_size: file.size, mime_type: file.type || null }).select('id,case_id,asset_type,object_path,storage_provider,file_name,byte_size,created_at').single();
        if (error) throw error;
        asset = data;
      }
      manifest.push({ objectPath: asset.object_path, kind: item.kind, name: file.name, mimeType: file.type || '', size: file.size, lastModified: file.lastModified || null, seriesIndex: item.kind === 'dicom' ? window.exoDicomPersistence?.getSeriesIndex?.() || 0 : null, role: item.role || null, visible: item.visible ?? true, opacity: item.opacity ?? 1 });
    }
    const savedAt = new Date().toISOString();
    const editor = window.protese3D?.getCaseState?.() || {};
    editor.dicomSpatial = window.exoDicomPersistence?.getSpatialState?.() || null;
    const nextStatus = ['draft', 'completed', 'archived'].includes(currentCase.status) ? 'planning' : currentCase.status;
    const { data: updated, error: updateError } = await supabase.from('exo_cases').update({ exo_arc_state: { version: 1, editor, assets: manifest }, exo_arc_saved_at: savedAt, updated_at: savedAt, status: nextStatus }).eq('clinic_id', clinic.id).eq('patient_id', patient.id).eq('id', currentCase.id).select('id,clinic_id,patient_id,title,arch,status,exo_arc_state,exo_arc_saved_at,updated_at').single();
    if (updateError) throw updateError;
    currentCase = updated;
    window.protese3D?.setCaseAssetPaths?.(manifest);
    const url = new URL(location.href);
    url.searchParams.set('case', currentCase.id);
    history.replaceState({}, '', url);
    window.protese3D?.setPatientContext(patient, currentCase);
    unsavedChanges = false;
    const formatted = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(savedAt));
    setStatus(`Salvo em ${formatted}`, 'saved');
  } catch (error) {
    console.error('Falha ao salvar planejamento do paciente.', error);
    setStatus(error.message || 'Falha ao salvar. Tente novamente.', 'error');
  } finally {
    busy = false;
    saveButton.disabled = !patient;
  }
}

function markUnsaved() {
  if (window.exoDicomPersistence?.isRestoring?.()) return;
  if (!dirtyEnabled || restoring || busy || !patient) return;
  unsavedChanges = true;
  setStatus('Alterações não salvas', 'pending');
}

for (const eventName of ['pointerup', 'change', 'input', 'wheel']) {
  document.addEventListener(eventName, markUnsaved, true);
}
window.addEventListener('beforeunload', (event) => {
  if (!unsavedChanges) return;
  event.preventDefault();
  event.returnValue = '';
});

saveButton.addEventListener('click', savePatientCase);

async function initialize() {
  if (!patientId) return;
  saveButton.hidden = false;
  saveButton.hidden = false;
  try {
    const session = await signedInContext();
    restoring = true;
    if (currentCase?.exo_arc_saved_at || currentCase?.exo_arc_state?.assets?.length) await loadSavedCase(session);
    else setStatus('Planejamento vinculado ao paciente', 'saved');
    restoring = false;
    unsavedChanges = false;
    dirtyEnabled = true;
  } catch (error) {
    restoring = false;
    setStatus(error.message || 'Não foi possível abrir o contexto do paciente.', 'error');
    saveButton.disabled = true;
    console.error('Falha ao carregar contexto ExoArc.', error);
  }
}

window.addEventListener('protese3d-ready', initialize, { once: true });
if (window.protese3D) initialize();
