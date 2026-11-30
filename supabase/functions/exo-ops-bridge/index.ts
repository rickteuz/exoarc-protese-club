const allowedActions = new Set([
  "identity", "dashboard", "clinics", "clinic", "users", "storage", "audit",
  "health", "staff", "plan_versions", "benefit", "benefit_expire", "limits",
  "clinic_status", "recovery", "revocation", "user_status", "request_change",
  "approve_change", "plan_stage", "plan_publish",
]);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

async function stripePrice(id: string, secret: string) {
  if (!/^price_[A-Za-z0-9]+$/.test(id)) return null;
  const response = await fetch("https://api.stripe.com/v1/prices/" + encodeURIComponent(id), {
    headers: { authorization: "Basic " + btoa(secret + ":") },
  });
  if (!response.ok) return null;
  return await response.json().catch(() => null);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) return json({ error: "Sessão ausente." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Ponte administrativa não configurada." }, 503);

  const userResponse = await fetch(supabaseUrl + "/auth/v1/user", {
    headers: { apikey: anonKey, authorization },
  });
  if (!userResponse.ok) return json({ error: "Sessão inválida." }, 401);
  const user = await userResponse.json();
  if (String(user.email || "").toLowerCase() !== "mhenriq247@gmail.com") {
    return json({ error: "Operador não autorizado." }, 403);
  }

  let body: { action?: unknown; data?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "JSON inválido." }, 400);
  }
  const action = typeof body.action === "string" ? body.action : "";
  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data : {};
  if (!allowedActions.has(action) || JSON.stringify(data).length > 12000) {
    return json({ error: "Operação não permitida." }, 400);
  }
  if (action === "plan_stage") {
    const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY");
    const baseAmount = Number(data.base_amount);
    const addonAmount = Number(data.addon_amount);
    if (!stripeSecret || !Number.isSafeInteger(baseAmount) || !Number.isSafeInteger(addonAmount) ||
        baseAmount < 1 || addonAmount < 0) {
      return json({ error: "A validação Stripe do catálogo não está configurada." }, 503);
    }
    const [base, addon] = await Promise.all([
      stripePrice(String(data.base_price || ""), stripeSecret),
      stripePrice(String(data.addon_price || ""), stripeSecret),
    ]);
    const valid = (price: any, amount: number) => price?.active === true &&
      price?.currency === "brl" && price?.type === "recurring" &&
      price?.recurring?.interval === "month" && price?.unit_amount === amount;
    if (!valid(base, baseAmount) || !valid(addon, addonAmount)) {
      return json({ error: "Os preços precisam ser mensais, ativos, em BRL e coincidir com os valores informados." }, 409);
    }
  }

  const rpcResponse = await fetch(supabaseUrl + "/rest/v1/rpc/exo_ops_dispatch", {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: "Bearer " + serviceKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      p_subject: "local:" + user.id,
      p_email: String(user.email).toLowerCase(),
      p_action: action,
      p_data: data,
    }),
  });
  const text = await rpcResponse.text();
  let result: unknown;
  try { result = JSON.parse(text); } catch { result = { error: "Resposta inválida do banco." }; }
  return json(result, rpcResponse.ok ? 200 : 502);
});
