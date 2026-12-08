import { createClient } from "npm:@supabase/supabase-js@2";

import { PRICE } from "./plans.mjs";
export { PRICE };

export type RecurringPlan = Exclude<keyof typeof PRICE, "on_demand">;

export async function currentPlan(client: ReturnType<typeof db>, plan: RecurringPlan) {
  const { data, error } = await client.rpc("exo_billing_plan_version", { p_plan: plan });
  if (error) throw new Error("database_request_failed");
  return data ? { plan: String(data.base_price), addon: String(data.addon_price), included: Number(data.included) } : PRICE[plan];
}

const localOrigins = new Set(["http://127.0.0.1:4175", "http://localhost:4175"]);
function allowLocalOrigins() {
  return Deno.env.get("EXO_ALLOW_LOCAL_ORIGINS") === "true";
}
export function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  const configured = (Deno.env.get("EXO_APP_URLS") || "").split(",").map((v) => v.trim()).filter(Boolean);
  const allowed = (allowLocalOrigins() && localOrigins.has(origin)) || configured.some((v) => v.replace(/\/$/, "") === origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, idempotency-key, stripe-signature",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

export function db() {
  const url = Deno.env.get("SUPABASE_URL")!;
  let bundledSecret = "";
  try { bundledSecret = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || ""; } catch { /* use legacy secret below */ }
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || bundledSecret;
  if (!url || !key) throw new Error("server_configuration");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function requireClinic(req: Request) {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Error("unauthorized");
  const client = db();
  const { data: auth, error: authError } = await client.auth.getUser(token);
  if (authError || !auth.user) throw new Error("unauthorized");
  let claims: { aal?: string; session_id?: string };
  try {
    claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch { throw new Error("unauthorized"); }
  if (claims.aal !== "aal2" || !/^[0-9a-f-]{36}$/i.test(claims.session_id || "")) throw new Error("unauthorized");
  const { data: current, error: sessionError } = await client.rpc("exo_verified_session", {
    p_user: auth.user.id, p_session: claims.session_id,
  });
  if (sessionError || current !== true) throw new Error("unauthorized");
  const { data: clinic, error } = await client.from("exo_clinics").select("id,owner_id,name,contact_email").eq("owner_id", auth.user.id).limit(1).maybeSingle();
  if (error || !clinic) throw new Error("clinic_not_found");
  return { client, user: auth.user, clinic };
}

export async function stripe(path: string, params?: URLSearchParams, idempotencyKey?: string) {
  const secret = Deno.env.get("STRIPE_SECRET_KEY");
  if (!secret) throw new Error("stripe_secret_missing");
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: params ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${secret}`,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: params,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Stripe API error", response.status, payload?.error?.code || "unknown");
    throw new Error("stripe_request_failed");
  }
  return payload;
}

export async function stripeDelete(path: string, params: URLSearchParams, idempotencyKey?: string) {
  const secret = Deno.env.get("STRIPE_SECRET_KEY");
  if (!secret) throw new Error("stripe_secret_missing");
  const response = await fetch(`https://api.stripe.com/v1/${path}`, { method: "DELETE", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/x-www-form-urlencoded", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) }, body: params });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Stripe API error", response.status, payload?.error?.code || "unknown");
    throw new Error("stripe_request_failed");
  }
  return payload;
}

export function appUrl(req: Request) {
  const base = Deno.env.get("EXO_APP_URL");
  if (!base) throw new Error("app_url_missing");
  const url = new URL(base);
  if (url.protocol !== "https:" && !localOrigins.has(url.origin)) throw new Error("app_url_invalid");
  return url;
}

export function safeError(req: Request, error: unknown) {
  const code = error instanceof Error ? error.message : "internal_error";
  const status = code === "unauthorized" ? 401 : code === "clinic_not_found" ? 404 : code === "invalid_request" ? 400 : code.endsWith("_missing") || code === "app_url_invalid" || code === "on_demand_not_ready" ? 503 : 500;
  const message = status === 401 ? "Entre novamente para continuar." : status === 404 ? "Clínica não encontrada." : status === 400 ? "Confira os dados e tente novamente." : status === 503 ? "A cobrança ainda não está configurada no servidor." : "Não foi possível iniciar a cobrança. Tente novamente.";
  if (status >= 500) console.error("Billing function error", code);
  return json(req, { error: message, code }, status);
}

export function isOptions(req: Request) { return req.method === "OPTIONS"; }
export function preflight(req: Request) { return new Response("ok", { status: 204, headers: corsHeaders(req) }); }
