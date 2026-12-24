const QUIET_MS = 300;
const NO_REQUEST_MS = 2_000;
const MAX_WAIT_MS = 8_000;

/**
 * Resolves when the tiles of a HiPS have stopped arriving. Aladin 3.8.2 has no
 * "tiles loaded" event; the browser's own resource timing is reliable instead.
 */
export function awaitTilesSettled(hipsUrl: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const tilePrefix = `${hipsUrl.replace(/\/$/, "")}/Norder`;
    const observer =
      typeof PerformanceObserver === "undefined"
        ? null
        : new PerformanceObserver((list) => {
            if (list.getEntries().some((entry) => entry.name.startsWith(tilePrefix))) {
              finishAfter(QUIET_MS);
            }
          });
    const finish = () => {
      clearTimeout(quiet);
      clearTimeout(deadline);
      observer?.disconnect();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const finishAfter = (delay: number) => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, delay);
    };
    const deadline = setTimeout(finish, MAX_WAIT_MS);
    let quiet = setTimeout(finish, NO_REQUEST_MS);
    signal.addEventListener("abort", finish, { once: true });
    observer?.observe({ type: "resource" });
  });
}
