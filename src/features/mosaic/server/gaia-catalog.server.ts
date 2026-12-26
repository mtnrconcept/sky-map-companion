import { parseGaiaTapResponse, type GaiaSource, type GaiaStar } from "../domain/gaia-stars";

export interface GaiaServer extends GaiaSource {
  name: string;
  url: string;
  method: "GET" | "POST";
  /** Without an answer after this delay, the next server is asked as well. */
  patienceMs: number;
}

/** Public copies of the same catalogue, in the order in which they are asked. */
export const GAIA_SERVERS: readonly GaiaServer[] = [
  {
    name: "Heidelberg",
    url: "https://gaia.ari.uni-heidelberg.de/tap/sync",
    method: "POST",
    table: "gaiadr3.gaia_source",
    patienceMs: 1_500,
  },
  {
    // https://mast.stsci.edu/vo-tap/ — too slow in wider cones, refused above 1°.
    name: "MAST",
    url: "https://mast.stsci.edu/vo-tap/api/v0.1/gaiadr3/sync",
    method: "GET",
    table: "dbo.gaia_source",
    widestConeDeg: 0.35,
    brightestFirst: true,
    // Up to three seconds are usual in wide fields.
    patienceMs: 6_000,
  },
  {
    // The original, but often saturated: asked last.
    name: "ESA",
    url: "https://gea.esac.esa.int/tap-server/tap/sync",
    method: "POST",
    table: "gaiadr3.gaia_source",
    patienceMs: 4_000,
  },
];

const TOTAL_TIMEOUT_MS = 12_000;
/** A server which failed is asked after the others for a while. */
const REST_MS = 5 * 60_000;
const MAX_CHARACTERS = 300_000;

export type AskGaia = (
  buildQueries: (source: GaiaSource) => string[],
) => Promise<PromiseSettledResult<GaiaStar[]>[]>;

export function createGaiaCatalog(fetchProvider: typeof fetch = fetch): AskGaia {
  const restingUntil = new Map<string, number>();
  const rests = (server: GaiaServer) => (restingUntil.get(server.name) ?? 0) > Date.now();
  const rest = (server: GaiaServer) => restingUntil.set(server.name, Date.now() + REST_MS);

  async function ask(server: GaiaServer, query: string, signal: AbortSignal) {
    const params = new URLSearchParams({
      REQUEST: "doQuery",
      LANG: "ADQL",
      FORMAT: "json",
      QUERY: query,
    });
    const response =
      server.method === "GET"
        ? await fetchProvider(`${server.url}?${params}`, { signal })
        : await fetchProvider(server.url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params,
            signal,
          });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Gaia ${server.name} HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > MAX_CHARACTERS) throw new Error("Réponse Gaia trop volumineuse");
    const payload = JSON.parse(text) as { data?: unknown } | null;
    // An error message is not an empty piece of sky.
    if (!Array.isArray(payload?.data)) throw new Error("Réponse Gaia mal formée");
    return parseGaiaTapResponse(payload);
  }

  function firstAnswer(plan: readonly { server: GaiaServer; query: string }[]) {
    return new Promise<GaiaStar[]>((resolve, reject) => {
      const controller = new AbortController();
      const pending = new Set<GaiaServer>();
      let next = 0;
      let settled = false;
      let patience: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        settled = true;
        clearTimeout(patience);
        clearTimeout(limit);
        // Those which kept us waiting.
        pending.forEach(rest);
        controller.abort();
      };
      const giveUp = () => {
        finish();
        reject(new Error("Aucun serveur Gaia ne répond"));
      };
      const askNext = () => {
        clearTimeout(patience);
        const step = plan[next++];
        if (!step) return;
        const { server, query } = step;
        pending.add(server);
        patience = setTimeout(askNext, server.patienceMs);
        ask(server, query, controller.signal).then(
          (stars) => {
            if (settled) return;
            pending.delete(server);
            finish();
            resolve(stars);
          },
          () => {
            if (settled) return;
            pending.delete(server);
            rest(server);
            if (pending.size > 0) return;
            if (next < plan.length) askNext();
            else giveUp();
          },
        );
      };
      const limit = setTimeout(giveUp, TOTAL_TIMEOUT_MS);
      askNext();
    });
  }

  return (buildQueries) => {
    const servers = [...GAIA_SERVERS].sort((a, b) => Number(rests(a)) - Number(rests(b)));
    // One plan per piece of sky: the query of each server, in their order.
    const plans: { server: GaiaServer; query: string }[][] = [];
    for (const server of servers) {
      buildQueries(server).forEach((query, piece) => {
        (plans[piece] ??= []).push({ server, query });
      });
    }
    return Promise.allSettled(plans.map(firstAnswer));
  };
}
