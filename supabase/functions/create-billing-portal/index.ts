import { appUrl, isOptions, json, preflight, requireClinic, safeError, stripe } from "../_shared/billing.ts";

Deno.serve(async (req) => {
  if (isOptions(req)) return preflight(req);
  if (req.method !== "POST") return json(req, { error: "Método não permitido." }, 405);
  try {
    const { client, clinic } = await requireClinic(req);
    const body = await req.json().catch(() => ({}));
    let customerId: string | null = null;
    if (typeof body.purchase_id === "string" && /^[0-9a-f-]{36}$/i.test(body.purchase_id)) {
      const { data: purchase, error } = await client.from("exo_on_demand_purchases").select("stripe_customer_id,retention_status").eq("id", body.purchase_id).eq("clinic_id", clinic.id).maybeSingle();
      if (!error && purchase?.retention_status === "active") customerId = purchase.stripe_customer_id;
    } else {
      const { data: billing, error } = await client.from("exo_clinic_billing").select("stripe_customer_id").eq("clinic_id", clinic.id).maybeSingle();
      if (!error) customerId = billing?.stripe_customer_id || null;
    }
    if (!customerId) throw new Error("clinic_not_found");
    const params = new URLSearchParams({ customer: customerId, return_url: new URL("./portal.html?view=billing", appUrl(req)).toString() });
    const session = await stripe("billing_portal/sessions", params);
    return json(req, { url: session.url });
  } catch (error) { return safeError(req, error); }
});
