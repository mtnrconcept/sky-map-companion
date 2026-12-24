import { parseMocFits, type SkyMoc } from "../domain/moc";

const MOC_REQUEST_TIMEOUT_MS = 15_000;
const FAILED_COVERAGE_BACKOFF_MS = 60_000;
const loadedCoverage = new Map<string, SkyMoc>();
const failedCoverageUntil = new Map<string, number>();

/**
 * Independent hosts serving the same HiPS. The CDS registry declares a mirror
 * for its main server; other providers have a single official address.
 */
export function hipsMirrors(serviceUrl: string): string[] {
  const service = new URL(serviceUrl);
  const main = service.href.replace(/\/$/, "");
  if (service.hostname !== "alasky.cds.unistra.fr") return [main];
  service.hostname = "alaskybis.cds.unistra.fr";
  return [main, service.href.replace(/\/$/, "")];
}

/** The timeout also covers the body: a stalled download must not block the retry. */
async function fetchMoc(rootUrl: string, timeoutMs: number, signal?: AbortSignal) {
  const aborter = new AbortController();
  const abort = () => aborter.abort();
  const timer = setTimeout(abort, timeoutMs);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const response = await fetch(`${rootUrl}/Moc.fits`, { signal: aborter.signal });
    return {
      ok: response.ok,
      status: response.status,
      revision: response.headers.get("X-Sky-Map-Revision"),
      body: await response.arrayBuffer(),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/**
 * Coverage of a HiPS, read from its own Moc.fits. A missing footprint never
 * grants coverage: the survey is simply not proposed and the background stays.
 */
export async function loadHipsCoverage(
  serviceUrl: string,
  options: { forceRetry?: boolean; signal?: AbortSignal } = {},
): Promise<SkyMoc> {
  const known = loadedCoverage.get(serviceUrl);
  if (known) return known;
  if (!options.forceRetry && (failedCoverageUntil.get(serviceUrl) ?? 0) > Date.now()) {
    throw new Error("Empreinte HiPS temporairement indisponible (nouvel essai différé)");
  }

  let lastError: unknown;
  for (const mirror of hipsMirrors(serviceUrl)) {
    try {
      const response = await fetchMoc(mirror, MOC_REQUEST_TIMEOUT_MS, options.signal);
      if (!response.ok) throw new Error(`Empreinte HiPS indisponible (${response.status})`);
      const moc = parseMocFits(response.body);
      loadedCoverage.set(serviceUrl, moc);
      failedCoverageUntil.delete(serviceUrl);
      return moc;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      lastError = error;
    }
  }
  failedCoverageUntil.set(serviceUrl, Date.now() + FAILED_COVERAGE_BACKOFF_MS);
  throw lastError instanceof Error ? lastError : new Error("Empreinte MOC indisponible");
}

export interface PublishedCoverage {
  moc: SkyMoc;
  /** Changes whenever Sky Map publishes; versioned tile URLs can be cached for good. */
  revision: string;
}

/** Coverage of the Sky Map mosaic. Null keeps the map usable without it. */
export async function loadPublishedCoverage(
  rootUrl: string,
  timeoutMs: number,
): Promise<PublishedCoverage | null> {
  try {
    const { ok, revision, body } = await fetchMoc(rootUrl, timeoutMs);
    if (!ok || !revision || !/^[0-9a-f]{16}$/.test(revision)) return null;
    return { moc: parseMocFits(body), revision };
  } catch {
    return null;
  }
}
