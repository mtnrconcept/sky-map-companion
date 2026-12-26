/** L'éditeur Lovable affiche l'application dans un cadre ; tout autre site en est empêché. */
const FRAME_ANCESTORS =
  "'self' https://lovable.dev https://*.lovable.dev https://*.lovable.app https://*.lovableproject.com";

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": `base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors ${FRAME_ANCESTORS}`,
  "Permissions-Policy":
    "camera=(), payment=(), usb=(), geolocation=(self), microphone=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};

/** Ajoute les protections du navigateur sans remplacer celles déjà fixées par une route. */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
