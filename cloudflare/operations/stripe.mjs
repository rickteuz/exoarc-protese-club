import { PRICE } from '../../supabase/functions/_shared/plans.mjs';

export function operationsPlanCatalog(versions) {
  return Object.entries(PRICE).map(([key, plan]) => {
    const active = versions.find(version => version.plan_key === key && version.status === 'published');
    return active ? { key,name:active.label,included:active.included,base_amount:active.base_amount,addon_amount:active.addon_amount,currency:active.currency,version_id:active.id } :
      { key,name:plan.label,included:plan.included };
  });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const from64 = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const recurringPlans = Object.keys(PRICE).filter(plan => plan !== 'on_demand');

async function stripe(env, fetcher, path, params, key) {
  if (!env.OPS_STRIPE_KEY) throw new Error('Billing unavailable');
  const response = await fetcher('https://api.stripe.com/v1/' + path, {
    method: params ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + env.OPS_STRIPE_KEY,
      'Stripe-Version': '2026-11-18.endive',
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: params,
  });
  if (!response.ok) throw new Error('Billing request rejected');
  return response.json();
}

async function signingKey(env) {
  if (!env.OPS_CONFIRMATION_SECRET || env.OPS_CONFIRMATION_SECRET.length < 32) throw new Error('Confirmation unavailable');
  return crypto.subtle.importKey('raw', encoder.encode(env.OPS_CONFIRMATION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign','verify']);
}

async function makeQuote(env, payload) {
  const value = b64(encoder.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), encoder.encode(value)));
  return value + '.' + b64(signature);
}

async function readQuote(env, token) {
  const key = await signingKey(env);
  try {
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
    const [value, signature] = token.split('.');
    if (!await crypto.subtle.verify('HMAC', key, from64(signature), encoder.encode(value))) return null;
    const data = JSON.parse(decoder.decode(from64(value)));
    return Date.now() / 1000 - data.timestamp <= 300 ? data : null;
  } catch {
    return null;
  }
}

function snapshot(context, subscription) {
  const items = subscription.items?.data || [];
  const base = items.find(item => item.id === context.base_item);
  const addon = items.find(item => item.id === context.addon_item);
  const currentBase = context.base_price || PRICE[context.plan]?.plan;
  const currentAddon = context.addon_price || PRICE[context.plan]?.addon;
  const addonMatches = !addon || addon.price?.id === currentAddon ||
    currentBase === PRICE.consultorio.plan && addon.price?.id === 'price_1UdaSPDeSKi9jy5wIsLKuo8v';
  if (!base || (context.addon_item && !addon) || items.length !== (addon ? 2 : 1) || !addonMatches ||
    subscription.customer !== context.customer || subscription.id !== context.subscription ||
    base.price?.id !== currentBase ||
    !['active','trialing'].includes(subscription.status) || subscription.schedule || subscription.pending_update) return null;
  return [subscription.id, base.id, base.price.id, base.quantity, addon?.id, addon?.price.id, addon?.quantity,
    subscription.status, subscription.cancel_at_period_end, context.active_patients].join(':');
}

function changeParams(context, quote, preview) {
  const config = quote.config;
  const parent = preview ? 'subscription_details' : '';
  const name = (field, suffix = '') => parent ? parent + '[' + field + ']' + suffix : field + suffix;
  const params = new URLSearchParams();
  params.set(name('proration_behavior'), 'create_prorations');
  params.set(name('proration_date'), String(quote.timestamp));
  const extras = Math.max(0,context.active_patients - config.included);
  const changes = [[0,context.base_item,config.plan,1]];
  if (extras || context.addon_item) changes.push([1,context.addon_item,config.addon,extras]);
  for (const [index, item, price, quantity] of changes) {
    const prefix = name('items', '[' + index + ']');
    if (item) params.set(prefix + '[id]', item);
    if (quantity > 0) {
      params.set(prefix + '[price]', price);
      params.set(prefix + '[quantity]', String(quantity));
    } else params.set(prefix + '[deleted]', 'true');
  }
  if (preview) {
    params.set('customer', context.customer);
    params.set('subscription', context.subscription);
  } else {
    params.set('payment_behavior','error_if_incomplete');
  }
  return params;
}

const validPrice = /^price_[A-Za-z0-9]+$/;
function supportedPrice(price) {
  return price?.active === true && price.currency === 'brl' && price.billing_scheme === 'per_unit' &&
    Number.isSafeInteger(price.unit_amount) && price.unit_amount > 0 && price.recurring?.interval === 'month' &&
    price.recurring.interval_count === 1 && price.recurring.usage_type === 'licensed';
}

function newVersion(data, text) {
  const plan = text(data.plan,30);
  const label = text(data.label,80);
  const base = text(data.basePrice,100);
  const addon = text(data.addonPrice,100);
  if (!recurringPlans.includes(plan) || label.length < 2 || !validPrice.test(base) || !validPrice.test(addon) ||
    base === addon || recurringPlans.some(key => [PRICE[key].plan,PRICE[key].addon].includes(base)) ||
    !Number.isInteger(data.included) || data.included < 0 || data.included > 100000) return null;
  return { plan,label,base,addon,included:data.included };
}

async function validatePrices(env,fetcher,version) {
  const [base,addon] = await Promise.all([
    stripe(env,fetcher,'prices/' + encodeURIComponent(version.base)),
    stripe(env,fetcher,'prices/' + encodeURIComponent(version.addon)),
  ]);
  return supportedPrice(base) && supportedPrice(addon) ? { base_amount:base.unit_amount,addon_amount:addon.unit_amount,currency:'brl' } : null;
}

export async function handleBilling({ endpoint, request, url, env, fetcher, dispatch, identity, readBody, id, text, json, output }) {
  if (endpoint === 'stripe_catalog' && request.method === 'GET') {
    const versions = await dispatch('plan_versions');
    if (!Array.isArray(versions)) return output(versions);
    return json(operationsPlanCatalog(versions));
  }
  if (['stripe_catalog_stage','stripe_catalog_publish'].includes(endpoint) && request.method === 'POST') {
    const staff = await dispatch('identity');
    if (staff.role !== 'admin') return output({ denied:true });
    const data = await readBody(request);
    const reason = text(data.reason,500);
    if (endpoint === 'stripe_catalog_stage') {
      const version = newVersion(data,text);
      if (!version) return output({ invalid:true });
      const amounts = await validatePrices(env,fetcher,version);
      if (!amounts) return json({ error:'Use dois preços recorrentes mensais ativos, em reais, por unidade.' },400);
      return output(await dispatch('plan_stage',{
        reason,plan:version.plan,label:version.label,included:version.included,
        base_price:version.base,addon_price:version.addon,...amounts,
      }));
    }
    const versions = await dispatch('plan_versions');
    const versionId = id(data.versionId);
    const draft = Array.isArray(versions) && versions.find(item => item.id === versionId && item.status === 'draft');
    if (!draft) return output({ missing:true });
    const amounts = await validatePrices(env,fetcher,{ base:draft.base_price,addon:draft.addon_price });
    if (!amounts || amounts.base_amount !== draft.base_amount || amounts.addon_amount !== draft.addon_amount) {
      return json({ error:'Os preços do rascunho não estão mais disponíveis para publicação.' },409);
    }
    return output(await dispatch('plan_publish',{ reason,version_id:versionId }));
  }
  if (endpoint === 'stripe_invoices' && request.method === 'GET') {
    const clinic = id(url.searchParams.get('clinic'));
    if (!clinic) return json({ error: 'Selecione uma clínica.' }, 400);
    const context = await dispatch('stripe_context', { clinic_id: clinic });
    if (context.denied) return output(context);
    if (!context.customer) return json([]);
    const query = new URLSearchParams({ customer: context.customer, limit: '20' });
    const { data } = await stripe(env, fetcher, 'invoices?' + query);
    return json(data.map(invoice => ({
      number: invoice.number, status: invoice.status, amount: invoice.amount_due,
      paid: invoice.amount_paid, currency: invoice.currency, created: invoice.created,
    })));
  }
  if (['stripe_end_preview','stripe_end_apply'].includes(endpoint) && request.method === 'POST') {
    const raw = await readBody(request);
    const clinic = id(raw.clinicId);
    if (!clinic || typeof raw.cancel !== 'boolean') return output({ invalid:true });
    const context = await dispatch('stripe_change_context',{ clinic_id:clinic });
    if (context.denied) return output(context);
    if (!context.subscription) return output({ missing:true });
    const path = 'subscriptions/' + encodeURIComponent(context.subscription);
    const subscription = await stripe(env,fetcher,path);
    const current = snapshot(context,subscription);
    if (!current || Boolean(subscription.cancel_at_period_end) === raw.cancel) {
      return json({ error:'A assinatura mudou ou o pedido já foi aplicado.' },409);
    }
    const periodEnd = subscription.items.data.find(item => item.id === context.base_item)?.current_period_end || subscription.current_period_end;
    if (!Number.isFinite(periodEnd)) return json({ error:'O fim do período precisa ser confirmado na Stripe.' },409);
    const desired = raw.cancel ? 'cancel_at_period_end' : 'resume';
    if (endpoint === 'stripe_end_preview') {
      const quote = { clinic,desired,actor:identity.subject,current,periodEnd,timestamp:Math.floor(Date.now()/1000),nonce:crypto.randomUUID() };
      return json({ quote:await makeQuote(env,quote),periodEnd });
    }
    const quote = await readQuote(env,text(raw.quote,3000));
    if (!quote || quote.clinic !== clinic || quote.desired !== desired || quote.actor !== identity.subject ||
      quote.current !== current || quote.periodEnd !== periodEnd) {
      return json({ error:'A confirmação expirou ou a assinatura mudou. Consulte novamente.' },409);
    }
    const audit = { clinic_id:clinic,reason:text(raw.reason,500),plan:desired,request_id:quote.nonce };
    const result = await dispatch('stripe_requested',audit);
    if (!result.ok) return output(result);
    try {
      await stripe(env,fetcher,path,new URLSearchParams({ cancel_at_period_end:String(raw.cancel) }),'exo-ops-' + quote.nonce);
    } catch (error) {
      await dispatch('stripe_result',{ ...audit,result:'not_confirmed' });
      throw error;
    }
    await dispatch('stripe_result',{ ...audit,result:'submitted' });
    return json({ ok:true,status:'awaiting_webhook' });
  }
  if (!['stripe_preview','stripe_apply'].includes(endpoint) || request.method !== 'POST') {
    return json({ error: 'Página indisponível.' }, 404);
  }
  const raw = await readBody(request);
  const clinic = id(raw.clinicId);
  const plan = text(raw.plan, 30);
  if (!clinic || !recurringPlans.includes(plan)) return json({ error: 'Escolha uma clínica e um plano mensal.' }, 400);
  const context = await dispatch('stripe_change_context', { clinic_id: clinic });
  if (context.denied) return output(context);
  const versions = await dispatch('plan_versions');
  if (!Array.isArray(versions)) return output(versions);
  const active = versions.find(item => item.plan_key === plan && item.status === 'published');
  const config = active ? { plan:active.base_price,addon:active.addon_price,included:active.included } :
    { plan:PRICE[plan].plan,addon:PRICE[plan].addon,included:PRICE[plan].included };
  if (!context.subscription || (context.base_price || PRICE[context.plan]?.plan) === config.plan) {
    return json({ error:'Selecione outro plano ou uma nova versão para uma assinatura existente.' },409);
  }
  const subscription = await stripe(env, fetcher, 'subscriptions/' + encodeURIComponent(context.subscription));
  const current = snapshot(context, subscription);
  if (!current) return json({ error: 'A assinatura precisa ser conciliada antes de mudar de plano.' }, 409);
  if (endpoint === 'stripe_preview') {
    const quote = { clinic, plan, config, actor: identity.subject, current, timestamp: Math.floor(Date.now() / 1000), nonce: crypto.randomUUID() };
    const invoice = await stripe(env, fetcher, 'invoices/create_preview', changeParams(context, quote, true));
    return json({ quote: await makeQuote(env, quote), amount: invoice.amount_due, currency: invoice.currency, expiresIn: 300 });
  }
  const reason = text(raw.reason, 500);
  const quote = await readQuote(env, text(raw.quote, 3000));
  if (!quote || quote.clinic !== clinic || quote.plan !== plan || quote.actor !== identity.subject || quote.current !== current ||
    JSON.stringify(quote.config) !== JSON.stringify(config)) {
    return json({ error: 'A simulação expirou ou a assinatura mudou. Gere uma nova prévia.' }, 409);
  }
  const audit = { clinic_id: clinic, reason, plan, request_id: quote.nonce };
  const requested = await dispatch('stripe_requested', audit);
  if (!requested.ok) return output(requested);
  try {
    await stripe(env, fetcher, 'subscriptions/' + encodeURIComponent(context.subscription), changeParams(context, quote, false), 'exo-ops-' + quote.nonce);
  } catch (error) {
    await dispatch('stripe_result', { ...audit, result: 'not_confirmed' });
    throw error;
  }
  await dispatch('stripe_result', { ...audit, result: 'submitted' });
  return json({ ok: true, status: 'awaiting_webhook' });
}
