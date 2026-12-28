import { DSS2_PUBLIC_HIPS_URL, GAIA_HIPS_URL } from "../domain/hips-surveys";

// Official, independent DSS2 HiPS mirrors published by the CDS registry.
// Remote data are federated: tiles are never downloaded into Sky Map Storage.
export const DSS2_HIPS_MIRRORS = [
  DSS2_PUBLIC_HIPS_URL,
  "https://irsa.ipac.caltech.edu/data/hips/CDS/DSS2/color",
  "https://skies.esac.esa.int/DSSColor",
  "https://alaskybis.cds.unistra.fr/DSS/DSSColor",
  "https://alasky.cds.unistra.fr/DSS/DSSColor",
] as const;

const MIRROR_PROBE_TIMEOUT_MS = 3_000;

export interface SelectedHipsMirror {
  url: string;
  verified: boolean;
}

interface ExpectedSurvey {
  creator: RegExp;
  format: RegExp;
  extension: "jpg" | "png";
}
const DSS2_SURVEY: ExpectedSurvey = {
  creator: /creator_did\s*=\s*ivo:\/\/CDS\/P\/DSS2\/color/,
  format: /hips_tile_format\s*=\s*jpeg/,
  extension: "jpg",
};
const GAIA_SURVEY: ExpectedSurvey = {
  creator: /creator_did\s*=\s*ivo:\/\/ESAVO\/P\/GAIA\/DR4-RGB/,
  format: /hips_tile_format\s*=\s*png/,
  extension: "png",
};

async function mirrorIsHealthy(
  baseUrl: string,
  expected: ExpectedSurvey,
  signal?: AbortSignal,
): Promise<boolean> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = globalThis.setTimeout(abort, MIRROR_PROBE_TIMEOUT_MS);

  try {
    const properties = await fetch(`${baseUrl}/properties`, {
      cache: "no-store",
      mode: "cors",
      signal: controller.signal,
    });
    if (!properties.ok) return false;
    const metadata = await properties.text();
    if (!expected.creator.test(metadata) || !expected.format.test(metadata)) return false;

    // A valid properties file does not guarantee that imagery is served.
    // Check an actual low-resolution sky tile before selecting a mirror.
    const tile = await fetch(`${baseUrl}/Norder0/Dir0/Npix0.${expected.extension}`, {
      cache: "force-cache",
      mode: "cors",
      signal: controller.signal,
    });
    return tile.ok && !(tile.headers.get("content-type") ?? "").includes("text/html");
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function resolveHealthyDss2Mirror(signal?: AbortSignal): Promise<SelectedHipsMirror> {
  for (const url of DSS2_HIPS_MIRRORS) {
    if (signal?.aborted) break;
    if (await mirrorIsHealthy(url, DSS2_SURVEY, signal)) return { url, verified: true };
  }

  // Keep Aladin interactive even if every probe fails (e.g. an offline client).
  // The UI will clearly report that the optical background is unverified.
  return { url: DSS2_HIPS_MIRRORS[0], verified: false };
}

export function gaiaMapIsHealthy(signal?: AbortSignal): Promise<boolean> {
  return mirrorIsHealthy(GAIA_HIPS_URL, GAIA_SURVEY, signal);
}
