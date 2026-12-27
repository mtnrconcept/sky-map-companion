import { createClient } from "@supabase/supabase-js";

function serverEnvironment() {
  const url = process.env["SUPABASE_URL"];
  const secret = process.env["SUPABASE_SECRET_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !secret) throw new Error("Supabase server credentials are not configured");
  return { url, secret };
}

export function createAdminClient() {
  const { url, secret } = serverEnvironment();
  return createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function authenticateRequest(request: Request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) return null;
  const admin = createAdminClient();
  const {
    data: { user },
    error,
  } = await admin.auth.getUser(token);
  return error ? null : user;
}

export function noStoreJson(body: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { ...init, headers });
}

/** Une base injoignable ou non configurée répond 503 en clair, jamais une erreur 500 brute. */
export function withDatabase<Context extends { request: Request }>(
  handler: (context: Context) => Promise<Response>,
) {
  return async (context: Context): Promise<Response> => {
    try {
      return await handler(context);
    } catch (error) {
      console.error(
        `[api] ${new URL(context.request.url).pathname}`,
        error instanceof Error ? error.message : "unknown error",
      );
      return noStoreJson(
        { error: "Service momentanément indisponible. Réessayez dans quelques minutes." },
        { status: 503 },
      );
    }
  };
}
