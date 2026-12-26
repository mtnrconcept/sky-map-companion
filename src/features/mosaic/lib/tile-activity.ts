const QUIET_MS = 300;
const NO_REQUEST_MS = 2_000;
const MAX_WAIT_MS = 8_000;

/** With the first tiles, wait only a little for their neighbours. */
const FIRST_TILES_WAIT_MS = 700;

const localTiles = new EventTarget();

/**
 * Reports a tile computed in the page, which the browser does not list among
 * its downloads. Returns the function to call when the tile is finished.
 */
export function beginLocalTile(url: string): () => void {
  const announce = (type: "begin" | "end") =>
    localTiles.dispatchEvent(new CustomEvent(type, { detail: url }));
  announce("begin");
  return () => announce("end");
}

/**
 * Resolves when the tiles of a HiPS have stopped arriving, or shortly after the
 * first ones. Aladin 3.8.2 has no "tiles loaded" event; the browser's own
 * resource timing is reliable instead.
 */
export function awaitTiles(
  hipsUrl: string,
  signal: AbortSignal,
  wanted: "all" | "first",
): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const tilePrefix = `${hipsUrl.replace(/\/$/, "")}/Norder`;
    const received = () => {
      finishAfter(QUIET_MS);
      if (wanted === "first") firstTiles ??= setTimeout(finish, FIRST_TILES_WAIT_MS);
    };
    const observer =
      typeof PerformanceObserver === "undefined"
        ? null
        : new PerformanceObserver((list) => {
            if (list.getEntries().some((entry) => entry.name.startsWith(tilePrefix))) received();
          });
    let computing = 0;
    const local = (event: Event) => {
      if (!(event as CustomEvent<string>).detail.startsWith(tilePrefix)) return;
      if (event.type === "begin") {
        computing += 1;
        clearTimeout(quiet);
        return;
      }
      // A tile may have begun before this survey was watched.
      computing = Math.max(0, computing - 1);
      received();
      if (computing > 0) clearTimeout(quiet);
    };
    const finish = () => {
      clearTimeout(quiet);
      clearTimeout(firstTiles);
      clearTimeout(deadline);
      observer?.disconnect();
      localTiles.removeEventListener("begin", local);
      localTiles.removeEventListener("end", local);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const finishAfter = (delay: number) => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, delay);
    };
    let firstTiles: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(finish, MAX_WAIT_MS);
    let quiet = setTimeout(finish, NO_REQUEST_MS);
    signal.addEventListener("abort", finish, { once: true });
    observer?.observe({ type: "resource" });
    localTiles.addEventListener("begin", local);
    localTiles.addEventListener("end", local);
  });
}
