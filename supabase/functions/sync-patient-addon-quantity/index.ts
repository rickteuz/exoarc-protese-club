import { isOptions, json, preflight, PRICE, requireClinic, safeError, stripe, stripeDelete } from "../_shared/billing.ts";

Deno.serve(async (req) => {
  if (isOptions(req)) return preflight(req);
  if (req.method !== "POST") return json(req, { error: "Método não permitido." }, 405);
  try {
    const { client, clinic } = await requireClinic(req);
    const { data: billing, error: billingError } = await client.from("exo_clinic_billing").select("plan_key,status,addon_subscription_item_id,stripe_subscription_id,addon_price_id,included_active_patients").eq("clinic_id", clinic.id).maybeSingle();
    if (billingError || !billing?.stripe_subscription_id || !["active", "trialing"].includes(billing.status)) return json(req, { synced: false, reason: "subscription_not_active" });
    const plan = billing.plan_key as keyof typeof PRICE;
    if (!Object.hasOwn(PRICE, plan) || plan === "on_demand") return json(req, { synced: false, reason: "no_recurring_addon" });
    const config = PRICE[plan];
    const { count, error } = await client.from("exo_patients").select("id", { count: "exact", head: true }).eq("clinic_id", clinic.id).eq("status", "active");
    if (error) throw new Error("database_request_failed");
    const included = Number(billing.included_active_patients);
    const quantity = Math.max(0, (count || 0) - included);
    const idempotency = req.headers.get("idempotency-key")?.slice(0, 120) || crypto.randomUUID();
    if (quantity > 0 && billing.addon_subscription_item_id) {
      const params = new URLSearchParams({ quantity: String(quantity), proration_behavior: "create_prorations" });
      await stripe(`subscription_items/${billing.addon_subscription_item_id}`, params, `exo-patient-count-${clinic.id}-${idempotency}`);
      await client.from("exo_clinic_billing").update({ extra_active_patient_quantity: quantity, updated_at: new Date().toISOString() }).eq("clinic_id", clinic.id);
    } else if (quantity > 0) {
      const params = new URLSearchParams({ subscription: billing.stripe_subscription_id, price: billing.addon_price_id || config.addon, quantity: String(quantity), proration_behavior: "create_prorations" });
      const item = await stripe("subscription_items", params, `exo-patient-addon-add-${clinic.id}-${idempotency}`);
      await client.from("exo_clinic_billing").update({ addon_subscription_item_id: item.id, extra_active_patient_quantity: quantity, updated_at: new Date().toISOString() }).eq("clinic_id", clinic.id);
    } else if (billing.addon_subscription_item_id) {
      await stripeDelete(`subscription_items/${billing.addon_subscription_item_id}`, new URLSearchParams({ proration_behavior: "create_prorations" }), `exo-patient-addon-remove-${clinic.id}-${idempotency}`);
      await client.from("exo_clinic_billing").update({ addon_subscription_item_id: null, extra_active_patient_quantity: 0, updated_at: new Date().toISOString() }).eq("clinic_id", clinic.id);
    }
    return json(req, { synced: true, active_patients: count || 0, included, billed_extra: quantity });
  } catch (error) { return safeError(req, error); }
});
