const QUIET_MS = 300;
const NO_REQUEST_MS = 2_000;
const MAX_WAIT_MS = 8_000;
/** Computed tiles always end, and the background is there in the meantime. */
const MAX_COMPUTING_MS = 25_000;

/** After the first downloaded tiles, wait only a little for their neighbours. */
const FIRST_TILES_WAIT_MS = 700;

interface LocalTile {
  url: string;
  order: number;
  index: number;
}

const LOCAL_EVENTS = ["begin", "visible", "empty"] as const;
const localTiles = new EventTarget();
const computing = new Set<LocalTile>();

/**
 * Reports a tile computed in the page, which the browser does not list among
 * its downloads. Returns the function to call when the tile is finished, with
 * whether it shows something.
 */
export function beginLocalTile(url: string): (visible: boolean) => void {
  const [, order, index] = /\/Norder(\d+)\/.*Npix(\d+)/.exec(url) ?? [];
  const tile: LocalTile = { url, order: Number(order), index: Number(index) };
  const announce = (type: (typeof LOCAL_EVENTS)[number]) =>
    localTiles.dispatchEvent(new CustomEvent(type, { detail: tile }));
  computing.add(tile);
  announce("begin");
  return (visible) => {
    computing.delete(tile);
    announce(visible ? "visible" : "empty");
  };
}

/**
 * Resolves when the tiles of a HiPS have stopped arriving, or as soon as it can
 * be shown. Aladin 3.8.2 has no "tiles loaded" event; the browser's own resource
 * timing is reliable instead.
 *
 * Tiles computed in the page are better known: such a layer is shown once no
 * part of the screen is left without an image, or the missing tile would be a
 * sharp square. Aladin enlarges a tile while finer ones are computed.
 */
export function awaitTiles(
  hipsUrl: string,
  signal: AbortSignal,
  wanted: "all" | "first",
): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const tilePrefix = `${hipsUrl.replace(/\/$/, "")}/Norder`;
    const downloaded = () => {
      if (computed) return;
      finishAfter(QUIET_MS);
      if (wanted === "first") firstTiles ??= setTimeout(finish, FIRST_TILES_WAIT_MS);
    };
    const observer =
      typeof PerformanceObserver === "undefined"
        ? null
        : new PerformanceObserver((list) => {
            if (list.getEntries().some((entry) => entry.name.startsWith(tilePrefix))) downloaded();
          });
    const visible = new Set<string>();
    const covered = ({ order, index }: LocalTile) => {
      for (let above = 1; above <= order; above += 1) {
        if (visible.has(`${order - above}/${Math.floor(index / 4 ** above)}`)) return true;
      }
      return false;
    };
    const ownTile = (tile: LocalTile) => tile.url.startsWith(tilePrefix);
    const missing = () =>
      [...computing].some((tile) => ownTile(tile) && !(wanted === "first" && covered(tile)));
    const local = (event: Event) => {
      const tile = (event as CustomEvent<LocalTile>).detail;
      if (!ownTile(tile)) return;
      waitForComputing();
      if (event.type === "visible") visible.add(`${tile.order}/${tile.index}`);
      if (missing()) clearTimeout(quiet);
      else if (event.type !== "begin") finishAfter(QUIET_MS);
    };
    const finish = () => {
      clearTimeout(quiet);
      clearTimeout(firstTiles);
      clearTimeout(deadline);
      observer?.disconnect();
      for (const type of LOCAL_EVENTS) localTiles.removeEventListener(type, local);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const finishAfter = (delay: number) => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, delay);
    };
    const waitForComputing = () => {
      if (computed) return;
      computed = true;
      clearTimeout(firstTiles);
      clearTimeout(deadline);
      deadline = setTimeout(finish, MAX_COMPUTING_MS);
    };
    let computed = false;
    let firstTiles: ReturnType<typeof setTimeout> | undefined;
    let deadline = setTimeout(finish, MAX_WAIT_MS);
    let quiet = setTimeout(finish, NO_REQUEST_MS);
    // Some may have begun before this survey was watched.
    if ([...computing].some(ownTile)) {
      waitForComputing();
      clearTimeout(quiet);
    }
    signal.addEventListener("abort", finish, { once: true });
    observer?.observe({ type: "resource" });
    for (const type of LOCAL_EVENTS) localTiles.addEventListener(type, local);
  });
}
