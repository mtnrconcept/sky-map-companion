import type { SkyView } from "../domain/view-cells";
import * as healpix from "@hscmap/healpix";
import { alphaAt } from "./blend";
import { parseBlendFile, unzip, type Blend, type Picture } from "./blend-file";
import { directionOf } from "./frame";
import { blendFile } from "./seamless-sky";

/** A picture on screen. Its licence, CC BY 4.0, asks for its author and a link. */
export interface PictureCredit {
  key: string;
  title: string;
  credit: string;
  url: string;
}

const PAGES: Record<string, string> = {
  esahubble: "https://esahubble.org/images",
  esawebb: "https://esawebb.org/images",
  eso: "https://www.eso.org/public/images",
  noirlab: "https://noirlab.edu/public/images",
};
const FILE_LOOKUP_ORDER = 2;
const MOST_CREDITS = 8;
const DELAY_MS = 400;

const files = new Map<string, Promise<Blend[]>>();

function loadPictures(address: string): Promise<Blend[]> {
  let loading = files.get(address);
  if (!loading) {
    loading = fetch(address)
      .then((response) => {
        if (!response.ok) throw new Error(`Crédits indisponibles (${response.status})`);
        return response.arrayBuffer();
      })
      .then(unzip)
      .then((content) => parseBlendFile(content).blends.filter(({ picture }) => picture));
    files.set(address, loading);
    loading.catch(() => files.delete(address));
  }
  return loading;
}

export function creditOf({ site, id, title, credit }: Picture): PictureCredit {
  return { key: `${site}/${id}`, title, credit, url: `${PAGES[site] ?? ""}/${id}/` };
}

/** Pictures that fill the most of the screen first. */
export function creditsInView(view: SkyView, blends: readonly Blend[]): PictureCredit[] {
  const directions = view.points.flatMap((point) => (point ? [directionOf(...point)] : []));
  const shares = new Map<string, { credit: PictureCredit; share: number }>();
  for (const blend of blends) {
    if (!blend.picture) continue;
    const share = directions.filter((direction) => alphaAt(blend, direction) > 0.3).length;
    if (share === 0) continue;
    const credit = creditOf(blend.picture);
    // A very wide mosaic is cut into several parts, credited once.
    const others = shares.get(credit.key)?.share ?? 0;
    shares.set(credit.key, { credit, share: others + share });
  }
  return [...shares.values()]
    .sort((a, b) => b.share - a.share)
    .slice(0, MOST_CREDITS)
    .map(({ credit }) => credit);
}

/** Follows the view and reports the pictures on screen once it is still. */
export function createPictureCredits(onChange: (credits: readonly PictureCredit[]) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  const report = async (view: SkyView | null) => {
    const turn = (latest += 1);
    if (!view) return onChange([]);
    const nside = healpix.order2nside(FILE_LOOKUP_ORDER);
    const addresses = new Set<string>();
    for (const point of view.points) {
      if (!point) continue;
      const cell = healpix.vec2pix_nest(nside, [...directionOf(...point)]);
      const address = blendFile("pictures", FILE_LOOKUP_ORDER, cell);
      if (address) addresses.add(address);
    }
    const loaded = await Promise.all([...addresses].map(loadPictures)).catch(() => []);
    if (turn === latest) onChange(creditsInView(view, loaded.flat()));
  };
  return {
    /** Null when no picture can be visible, for instance at a wide zoom. */
    update(view: SkyView | null) {
      clearTimeout(timer);
      timer = setTimeout(() => void report(view), DELAY_MS);
    },
    dispose() {
      clearTimeout(timer);
      latest += 1;
    },
  };
}
