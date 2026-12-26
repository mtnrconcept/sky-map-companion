import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGaiaCatalog, GAIA_SERVERS, type GaiaServer } from "./gaia-catalog.server";

const [heidelberg, mast, esa] = GAIA_SERVERS as [GaiaServer, GaiaServer, GaiaServer];
const star = (id: number) => ["Gaia DR3 32130148732162023" + id, 76.72, -3.35, 13.9];

type Behaviour = "answers" | "silent" | "refuses" | "error page";

/** Each server answers, stays silent until it is dropped, or refuses. */
function sky(behaviours: Record<string, Behaviour>) {
  const asked: string[] = [];
  const dropped: string[] = [];
  const provider = vi.fn<typeof fetch>((input, init) => {
    const server = GAIA_SERVERS.find(({ url }) => String(input).startsWith(url))!;
    asked.push(server.name);
    switch (behaviours[server.name]) {
      case "answers":
        return Promise.resolve(Response.json({ data: [star(GAIA_SERVERS.indexOf(server))] }));
      case "refuses":
        return Promise.resolve(new Response("saturé", { status: 503 }));
      case "error page":
        return Promise.resolve(Response.json({ error: "table inconnue" }));
      default:
        return new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            dropped.push(server.name);
            reject(new Error("abandon"));
          });
        });
    }
  });
  return { provider, asked, dropped };
}

const one = () => ["SELECT"];

describe("Gaia servers relaying each other", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks a single server as long as it answers", async () => {
    const { provider, asked } = sky({ Heidelberg: "answers", MAST: "answers", ESA: "answers" });
    const results = await createGaiaCatalog(provider)(() => ["A", "B"]);
    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
    expect(asked).toEqual(["Heidelberg", "Heidelberg"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("turns to the next server without waiting for a silent one, then starts with it", async () => {
    const { provider, asked, dropped } = sky({ MAST: "answers", ESA: "answers" });
    const ask = createGaiaCatalog(provider);
    const first = ask(one);
    await vi.advanceTimersByTimeAsync(heidelberg.patienceMs - 1);
    expect(asked).toEqual(["Heidelberg"]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await first)[0]).toMatchObject({ status: "fulfilled", value: [{ mag: 13.9 }] });
    expect(asked).toEqual(["Heidelberg", "MAST"]);
    expect(dropped).toEqual(["Heidelberg"]);
    await ask(one);
    expect(asked.slice(2)).toEqual(["MAST"]);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    void ask(one);
    expect(asked.slice(3)).toEqual(["Heidelberg"]);
  });

  it.each(["refuses", "error page"] as const)(
    "turns at once to the next server when one %s",
    async (behaviour) => {
      const { provider, asked } = sky({ Heidelberg: behaviour, MAST: behaviour, ESA: "answers" });
      const [result] = await createGaiaCatalog(provider)(one);
      expect(result?.status).toBe("fulfilled");
      expect(asked).toEqual(["Heidelberg", "MAST", "ESA"]);
    },
  );

  it("gives up when no server answers", async () => {
    const refused = sky({ Heidelberg: "refuses", MAST: "refuses", ESA: "refuses" });
    expect((await createGaiaCatalog(refused.provider)(one))[0]?.status).toBe("rejected");
    const silent = sky({});
    const answer = createGaiaCatalog(silent.provider)(one);
    await vi.advanceTimersByTimeAsync(12_000);
    expect((await answer)[0]?.status).toBe("rejected");
    expect(silent.dropped).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends each server its own query, to its fixed address", async () => {
    const { provider } = sky({ Heidelberg: "refuses", MAST: "refuses", ESA: "answers" });
    await createGaiaCatalog(provider)(({ table }) => [`FROM ${table}`]);
    const [first, second, third] = provider.mock.calls;
    expect(first?.[0]).toBe(heidelberg.url);
    expect(String(first?.[1]?.body)).toContain("FROM+gaiadr3.gaia_source");
    const url = new URL(String(second?.[0]));
    expect(url.origin + url.pathname).toBe(mast.url);
    expect(url.searchParams.get("QUERY")).toBe("FROM dbo.gaia_source");
    expect(url.searchParams.get("FORMAT")).toBe("json");
    expect(third?.[0]).toBe(esa.url);
  });
});
