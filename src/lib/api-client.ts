import { DATABASE_CONFIGURED } from "@/lib/database";
import { supabase } from "@/integrations/supabase/client";

/** Refus du serveur, avec son message prêt à afficher. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const GENERIC_ERROR = "Le service ne répond pas. Réessayez dans un instant.";

/** Lit {code, error}, la forme de tous les refus du serveur. */
export function parseApiError(text: string, status = 0): ApiError {
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
      const code = "code" in body && typeof body.code === "string" ? body.code : null;
      return new ApiError(status, code, body.error);
    }
  } catch {
    // Une page d'erreur de l'hébergeur n'est pas du JSON.
  }
  return new ApiError(status, null, GENERIC_ERROR);
}

export async function authHeaders(): Promise<Record<string, string>> {
  if (!DATABASE_CONFIGURED) return {};
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

export async function callApi<Result>(
  path: string,
  options: { method?: "GET" | "POST"; body?: unknown } = {},
): Promise<Result> {
  const { method = "GET", body } = options;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        ...(await authHeaders()),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, null, GENERIC_ERROR);
  }
  const text = await response.text();
  if (!response.ok) throw parseApiError(text, response.status);
  return JSON.parse(text) as Result;
}

export function errorMessage(reason: unknown, fallback = GENERIC_ERROR): string {
  return reason instanceof ApiError ? reason.message : fallback;
}
