import { createClient } from "npm:@supabase/supabase-js@2";
import { PRICE } from "../_shared/plans.mjs";
import type { db as createBillingDatabase } from "../_shared/billing.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const PRICE_PLAN = new Map(
  (["consultorio", "clinica", "implantodontia"] as const).map(plan => [PRICE[plan].plan, { plan, included: PRICE[plan].included, addon: PRICE[plan].addon }]),
);

function reply(status: number, body: Record<string, unknown>) { return new Response(JSON.stringify(body), { status, headers }); }
Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  let bundledSecret = "";
  try { bundledSecret = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || ""; } catch { /* use legacy secret below */ }
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || bundledSecret;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!serviceKey || !supabaseUrl) return reply(503, { error: "server_configuration_missing" });
  const raw = await req.text();
  if (raw.length > 1_000_000) return reply(400, { error: "invalid_payload" });
  let event: any;
  try { event = JSON.parse(raw); } catch { return reply(400, { error: "invalid_payload" }); }
  const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: verified, error: verificationError } = await db.rpc("exo_verify_stripe_webhook_signature", {
    p_payload: raw,
    p_signature_header: req.headers.get("stripe-signature") || "",
  });
  if (verificationError || verified !== true) return reply(400, { error: "invalid_signature" });
  const now = new Date().toISOString();
  await db.from("exo_stripe_webhook_events").upsert({ event_id: event.id, event_type: event.type, status: "received", attempts: 1 }, { onConflict: "event_id", ignoreDuplicates: true });
  const { data: prior } = await db.from("exo_stripe_webhook_events").select("status,processing_started_at,attempts").eq("event_id", event.id).maybeSingle();
  if (prior?.status === "processed") return reply(200, { received: true });
  const staleBefore = new Date(Date.now() - 5 * 60_000).toISOString();
  let claim = await db.from("exo_stripe_webhook_events").update({ status: "processing", attempts: (prior?.attempts || 0) + 1, processing_started_at: now, last_error_code: null }).eq("event_id", event.id).in("status", ["received", "failed"]).select("event_id").maybeSingle();
  if (!claim.data && prior?.status === "processing" && prior.processing_started_at && prior.processing_started_at < staleBefore) {
    claim = await db.from("exo_stripe_webhook_events").update({ attempts: (prior.attempts || 0) + 1, processing_started_at: now, last_error_code: null }).eq("event_id", event.id).eq("status", "processing").lt("processing_started_at", staleBefore).select("event_id").maybeSingle();
  }
  if (!claim.data) return reply(200, { received: true, processing: true });

  try {
    const data = event.data?.object || {};
    const metadata = data.metadata || {};
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const clinicId = metadata.clinic_id;
      const purchaseKind = metadata.purchase_kind;
      if (purchaseKind === "on_demand" && (event.type === "checkout.session.async_payment_succeeded" || data.payment_status === "paid")) {
        const expiresAt = new Date(Date.now() + 90 * 86400_000).toISOString();
        const { error } = await db.from("exo_on_demand_purchases").upsert({ clinic_id: clinicId, patient_id: metadata.patient_id, stripe_checkout_session_id: data.id, status: "paid", stripe_payment_intent_id: typeof data.payment_intent === "string" ? data.payment_intent : data.payment_intent?.id, stripe_customer_id: typeof data.customer === "string" ? data.customer : data.customer?.id, paid_at: now, expires_at: expiresAt, updated_at: now }, { onConflict: "stripe_checkout_session_id" });
        if (error) throw error;
      } else if (purchaseKind === "retention") {
        const subscriptionId = typeof data.subscription === "string" ? data.subscription : data.subscription?.id;
        const { error } = await db.from("exo_on_demand_purchases").update({ retention_status: data.payment_status === "paid" ? "active" : "past_due", stripe_retention_subscription_id: subscriptionId, extended_until: null, updated_at: now }).eq("id", metadata.purchase_id).eq("clinic_id", clinicId);
        if (error) throw error;
      } else if (data.mode === "subscription" && clinicId && data.subscription) {
        await syncSubscription(db, String(data.subscription), clinicId);
      }
    } else if (event.type.startsWith("customer.subscription.")) {
      const subscription = data;
      const clinicId = subscription.metadata?.clinic_id;
      const purchaseId = subscription.metadata?.purchase_id;
      if (purchaseId) {
        const active = ["active", "trialing"].includes(subscription.status);
        const { error } = await db.from("exo_on_demand_purchases").update({ retention_status: active ? "active" : subscription.status === "canceled" ? "canceled" : "past_due", stripe_retention_subscription_id: subscription.id, updated_at: now }).eq("id", purchaseId).eq("clinic_id", clinicId);
        if (error) throw error;
      } else if (clinicId) {
        await syncSubscription(db, subscription.id, clinicId, subscription);
      }
    } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const subscriptionId = typeof data.subscription === "string" ? data.subscription : data.subscription?.id;
      if (subscriptionId) {
        const invoiceStatus = event.type === "invoice.paid" ? "paid" : "open";
        const { data: clinicRow, error: clinicLookupError } = await db.from("exo_clinic_billing").select("clinic_id").eq("stripe_subscription_id", subscriptionId).maybeSingle();
        if (clinicLookupError) throw clinicLookupError;
        if (clinicRow?.clinic_id) {
          await syncSubscription(db, subscriptionId, clinicRow.clinic_id, undefined, invoiceStatus);
        } else {
          const retentionStatus = event.type === "invoice.paid" ? "active" : "past_due";
          const { error: retentionError } = await db.from("exo_on_demand_purchases").update({ retention_status: retentionStatus, updated_at: now }).eq("stripe_retention_subscription_id", subscriptionId);
          if (retentionError) throw retentionError;
        }
      }
    } else if (event.type === "checkout.session.expired" && data.metadata?.purchase_kind === "on_demand") {
      const { error } = await db.from("exo_on_demand_purchases").update({ status: "expired", updated_at: now }).eq("stripe_checkout_session_id", data.id);
      if (error) throw error;
    } else if (["charge.refunded", "charge.dispute.created", "charge.dispute.closed"].includes(event.type)) {
      const paymentIntent = typeof data.payment_intent === "string" ? data.payment_intent : data.payment_intent?.id;
      if (paymentIntent) {
        const status = event.type === "charge.refunded" || data.status === "lost" ? "refunded" : event.type === "charge.dispute.created" ? "disputed" : "paid";
        const { error } = await db.from("exo_on_demand_purchases").update({ status, updated_at: now }).eq("stripe_payment_intent_id", paymentIntent);
        if (error) throw error;
      }
    }
    await db.from("exo_stripe_webhook_events").update({ status: "processed", processed_at: now, processing_started_at: null, last_error_code: null }).eq("event_id", event.id);
    return reply(200, { received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed", event.id, event.type, error instanceof Error ? error.message : "unknown");
    await db.from("exo_stripe_webhook_events").update({ status: "failed", processing_started_at: null, last_error_code: "processing_failed" }).eq("event_id", event.id);
    return reply(500, { error: "processing_failed" });
  }
});

async function syncSubscription(db: ReturnType<typeof createBillingDatabase>, subscriptionId: string, clinicId: string, source?: any, lastInvoiceStatus: string | null = null) {
  const secret = Deno.env.get("STRIPE_SECRET_KEY");
  if (!secret) throw new Error("stripe_secret_missing");
  const subscription = source || await (async () => {
    const response = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}?expand[]=items.data.price`, { headers: { Authorization: `Bearer ${secret}` } });
    if (!response.ok) throw new Error("subscription_fetch_failed");
    return await response.json();
  })();
  const items = subscription.items?.data || [];
  let planKey: string | null = null;
  let included = 0;
  let baseItemId: string | null = null;
  let basePrice: string | null = null;
  let addonPrice: string | null = null;
  for (const item of items) {
    const priceId: string | undefined = typeof item.price === "string" ? item.price : item.price?.id;
    if (!priceId) continue;
    let definition = PRICE_PLAN.get(priceId);
    if (!definition) {
      const { data, error } = await db.rpc("exo_billing_plan_version", { p_plan: null, p_base_price: priceId });
      if (error) throw new Error("plan_version_lookup_failed");
      if (data) definition = { plan: data.plan_key, included: Number(data.included), addon: data.addon_price };
    }
    if (definition) {
      if (baseItemId) throw new Error("ambiguous_subscription_plan");
      planKey = definition.plan;
      included = definition.included;
      baseItemId = item.id;
      basePrice = priceId;
      addonPrice = definition.addon;
    }
  }
  if (!planKey || !["consultorio", "clinica", "implantodontia"].includes(planKey)) throw new Error("unknown_subscription_plan");
  const legacyAddon = basePrice === PRICE.consultorio.plan ? "price_1UdaSPDeSKi9jy5wIsLKuo8v" : null;
  const addon = items.find((item: any) => {
    const price = typeof item.price === "string" ? item.price : item.price?.id;
    return price && (price === addonPrice || price === legacyAddon);
  });
  const actualAddonPrice = addon ? (typeof addon.price === "string" ? addon.price : addon.price?.id) : addonPrice;
  const customerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id;
  const status = ["incomplete", "incomplete_expired", "trialing", "active", "past_due", "canceled", "unpaid", "paused"].includes(subscription.status) ? subscription.status : "incomplete";
  const periodEnd = subscription.current_period_end || items.find((item: any) => item.id === baseItemId)?.current_period_end;
  const { error } = await db.from("exo_clinic_billing").upsert({
    clinic_id:clinicId, stripe_customer_id:customerId, stripe_subscription_id:subscription.id,
    base_subscription_item_id:baseItemId, addon_subscription_item_id:addon?.id || null,
    base_price_id:basePrice, addon_price_id:actualAddonPrice,
    plan_key:planKey,billing_mode:"subscription",status,included_active_patients:included,
    extra_active_patient_quantity:addon?.quantity || 0,
    current_period_end:periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end:Boolean(subscription.cancel_at_period_end),
    ...(lastInvoiceStatus ? { last_invoice_status:lastInvoiceStatus } : {}),updated_at:new Date().toISOString(),
  }, { onConflict: "clinic_id" });
  if (error) throw error;
}
