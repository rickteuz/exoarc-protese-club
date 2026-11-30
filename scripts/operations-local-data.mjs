import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRICE } from '../supabase/functions/_shared/plans.mjs';
import { stateDirectory } from './operations-local-auth.mjs';

export const snapshotProject = 'jzzlsvmypvdzodfuyxcp';
export const operationsSnapshotPath = join(stateDirectory, 'snapshot.json');

export function isOperationsSnapshot(data) {
  return data?.project_ref === snapshotProject && Number.isFinite(Date.parse(data.captured_at)) &&
    ['clinics', 'users', 'plan_versions', 'audit'].every(key => Array.isArray(data[key])) &&
    data.dashboard && Array.isArray(data.health?.webhooks) && Array.isArray(data.health?.retention) &&
    Array.isArray(data.staff?.members) && Array.isArray(data.staff?.requests);
}

export async function loadOperationsSnapshot() {
  try {
    const data = JSON.parse(await readFile(operationsSnapshotPath, 'utf8'));
    return isOperationsSnapshot(data) ? data : null;
  } catch {
    return null;
  }
}

export function localPlanCatalog(data) {
  const prices = data.stripe_catalog?.prices || {};
  const versions = new Map((data.plan_versions || [])
    .filter(version => version?.status === 'published')
    .map(version => [version.plan_key, version]));
  return Object.entries(PRICE).map(([key, plan]) => {
    const price = prices[key];
    const version = versions.get(key);
    return version ? {
      key, name: version.label || plan.label, included: version.included,
      base_amount: version.base_amount, addon_amount: version.addon_amount,
      currency: version.currency, source: 'Versão publicada no ExoHG',
    } : price ? {
      key, name: plan.label, included: plan.included, base_amount: price.base_amount,
      addon_amount: price.addon_amount, currency: price.currency, source: 'Stripe Exo Arc',
    } : { key, name: plan.label, included: plan.included, source: 'Preço não confirmado' };
  });
}

function matchesClinicFilter(clinic, filter, capturedAt) {
  switch (filter) {
    case '': return true;
    case 'payment': return ['past_due', 'unpaid'].includes(clinic.billing.status);
    case 'subscription': return clinic.billing.status === 'active';
    case 'courtesy':
    case 'trial': return clinic.access.benefit?.kind === filter;
    case 'ending': return clinic.access.benefit?.kind === 'trial' &&
      Date.parse(clinic.access.valid_until) <= Date.parse(capturedAt) + 7 * 86_400_000;
    default: return false;
  }
}

function storageBytes(clinic) {
  return clinic.storage.measurement?.bytes ?? (clinic.storage.scanned_at ? clinic.storage.bytes : null);
}

export function dispatchLocalRead(data, endpoint, params) {
  if (!data) return { status: 503, body: { error: 'Nenhuma consulta do ExoHG está disponível neste computador.' } };

  const q = (params.get('q') || '').trim().toLowerCase().slice(0, 120);
  const filter = params.get('filter') || '';
  const pageValue = Number(params.get('page'));
  const page = Number.isSafeInteger(pageValue) && pageValue >= 0 && pageValue <= 10000 ? pageValue : 0;
  const paginate = items => items.slice(page * 25, (page + 1) * 25);
  const matches = fields => fields.join(' ').toLowerCase().includes(q);
  let body;
  switch (endpoint) {
    case 'dashboard': {
      const measured = data.clinics.filter(clinic => clinic.storage.measurement);
      body = { overview: {
        ...data.dashboard,
        captured_at: data.captured_at,
        r2: measured.length ? {
          clinics: measured.length,
          bytes: measured.reduce((sum, clinic) => sum + clinic.storage.measurement.bytes, 0),
          at: measured.map(clinic => clinic.storage.measurement.at).sort().at(-1),
        } : null,
      } };
      break;
    }
    case 'clinic':
      body = data.clinics.find(clinic => clinic.id === params.get('clinic'));
      break;
    case 'clinics':
    case 'storage': {
      const clinics = data.clinics.filter(clinic => matches([clinic.id, clinic.name, clinic.email, clinic.owner_email]) &&
        matchesClinicFilter(clinic, filter, data.captured_at));
      if (endpoint === 'storage') clinics.sort((a, b) => (storageBytes(b) ?? -1) - (storageBytes(a) ?? -1));
      body = paginate(clinics);
      break;
    }
    case 'users':
      body = paginate(data.users.filter(user => matches([user.id, user.email, user.full_name]) &&
        (filter !== 'unlinked' || user.clinics.length === 0)));
      break;
    case 'audit':
      body = paginate(data.audit);
      break;
    case 'stripe_catalog':
      body = localPlanCatalog(data);
      break;
    case 'plan_versions':
    case 'health':
    case 'staff':
      body = data[endpoint];
      break;
  }
  return body === undefined ? { status: 404, body: { error: 'Registro indisponível.' } } : { status: 200, body };
}
