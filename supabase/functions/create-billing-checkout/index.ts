import { appUrl, currentPlan, isOptions, json, preflight, PRICE, requireClinic, safeError, stripe } from "../_shared/billing.ts";

Deno.serve(async (req) => {
  if (isOptions(req)) return preflight(req);
  if (req.method !== "POST") return json(req, { error: "Método não permitido." }, 405);
  try {
    const { client, user, clinic } = await requireClinic(req);
    const size = Number(req.headers.get("content-length") || 0);
    if (size > 4096) throw new Error("invalid_request");
    const body = await req.json();
    const kind = String(body.kind || "");
    const baseUrl = appUrl(req);
    const success = new URL("./portal.html?billing=success", baseUrl).toString();
    const cancel = new URL("./portal.html?billing=cancel", baseUrl).toString();
    const idempotency = req.headers.get("idempotency-key")?.slice(0, 120) || crypto.randomUUID();
    const form = new URLSearchParams();
    form.set("success_url", success);
    form.set("cancel_url", cancel);
    form.set("client_reference_id", clinic.id);
    form.set("metadata[clinic_id]", clinic.id);
    form.set("metadata[requested_by]", user.id);

    if (kind === "subscription") {
      const plan = String(body.plan_key || "") as keyof typeof PRICE;
      if (!Object.hasOwn(PRICE, plan) || plan === "on_demand") throw new Error("invalid_request");
      const { data: existing } = await client.from("exo_clinic_billing").select("stripe_subscription_id,status").eq("clinic_id", clinic.id).maybeSingle();
      if (existing?.stripe_subscription_id && ["active", "trialing", "past_due", "incomplete"].includes(existing.status)) return json(req, { error: "Esta clínica já tem uma assinatura. Use o portal de cobrança para alterá-la." }, 409);
      const { count, error } = await client.from("exo_patients").select("id", { count: "exact", head: true }).eq("clinic_id", clinic.id).eq("status", "active");
      if (error) throw new Error("database_request_failed");
      const config = await currentPlan(client, plan);
      const extras = Math.max(0, (count || 0) - config.included);
      form.set("mode", "subscription");
      form.set("line_items[0][price]", config.plan);
      form.set("line_items[0][quantity]", "1");
      if (extras) {
        form.set("line_items[1][price]", config.addon);
        form.set("line_items[1][quantity]", String(extras));
      }
      form.set("subscription_data[metadata][clinic_id]", clinic.id);
      form.set("subscription_data[metadata][plan_key]", plan);
      form.set("subscription_data[metadata][included_active_patients]", String(config.included));
    } else if (kind === "on_demand" || kind === "retention") {
      const patientId = String(body.patient_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(patientId)) throw new Error("invalid_request");
      const { data: patient, error: patientError } = await client.from("exo_patients").select("id,full_name,status").eq("id", patientId).eq("clinic_id", clinic.id).maybeSingle();
      if (patientError || !patient || patient.status !== "active") throw new Error("invalid_request");
      if (kind === "on_demand") {
        const { data: prior } = await client.from("exo_on_demand_purchases").select("id,status,expires_at,retention_status").eq("clinic_id", clinic.id).eq("patient_id", patientId).in("status", ["paid", "pending"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (prior && (prior.status === "pending" || (prior.status === "paid" && (prior.retention_status === "active" || new Date(prior.expires_at || 0) > new Date())))) return json(req, { error: "Este paciente já tem um período ou pagamento pendente." }, 409);
        form.set("mode", "payment");
        form.set("line_items[0][price]", PRICE.on_demand.once);
        form.set("line_items[0][quantity]", "1");
        form.set("metadata[purchase_kind]", "on_demand");
        form.set("metadata[patient_id]", patientId);
        form.set("metadata[patient_name]", patient.full_name.slice(0, 100));
        form.set("payment_intent_data[metadata][clinic_id]", clinic.id);
        form.set("payment_intent_data[metadata][patient_id]", patientId);
        form.set("payment_intent_data[metadata][purchase_kind]", "on_demand");
        const [{ data: clinicBilling }, { data: priorCustomer }] = await Promise.all([
          client.from("exo_clinic_billing").select("stripe_customer_id").eq("clinic_id", clinic.id).maybeSingle(),
          client.from("exo_on_demand_purchases").select("stripe_customer_id").eq("clinic_id", clinic.id).not("stripe_customer_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        ]);
        const existingCustomerId = clinicBilling?.stripe_customer_id || priorCustomer?.stripe_customer_id || "";
        if (existingCustomerId) {
          form.set("customer", existingCustomerId);
        } else {
          form.set("customer_creation", "always");
          const email = (user.email || clinic.contact_email || "").trim();
          if (email) form.set("customer_email", email);
        }
      } else {
        const { data: purchase, error: purchaseError } = await client.from("exo_on_demand_purchases").select("id,stripe_customer_id,status,retention_status,expires_at").eq("patient_id", patientId).eq("clinic_id", clinic.id).eq("status", "paid").order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (purchaseError || !purchase || !purchase.stripe_customer_id || purchase.retention_status === "active") throw new Error("invalid_request");
        form.set("mode", "subscription");
        form.set("customer", purchase.stripe_customer_id);
        form.set("line_items[0][price]", PRICE.on_demand.retention);
        form.set("line_items[0][quantity]", "1");
        form.set("metadata[purchase_kind]", "retention");
        form.set("metadata[purchase_id]", purchase.id);
        form.set("metadata[patient_id]", patientId);
        form.set("subscription_data[metadata][purchase_id]", purchase.id);
        form.set("subscription_data[metadata][clinic_id]", clinic.id);
        form.set("subscription_data[metadata][patient_id]", patientId);
      }
    } else throw new Error("invalid_request");

    const session = await stripe("checkout/sessions", form, `exo-checkout-${clinic.id}-${idempotency}`);
    if (kind === "on_demand") {
      const { error } = await client.from("exo_on_demand_purchases").upsert({ clinic_id: clinic.id, patient_id: String(body.patient_id), stripe_checkout_session_id: session.id, status: "pending" }, { onConflict: "stripe_checkout_session_id", ignoreDuplicates: true });
      if (error) {
        await stripe(`checkout/sessions/${session.id}/expire`, new URLSearchParams(), `exo-expire-${session.id}`).catch(() => null);
        throw new Error("database_request_failed");
      }
    }
    return json(req, { url: session.url });
  } catch (error) { return safeError(req, error); }
});
