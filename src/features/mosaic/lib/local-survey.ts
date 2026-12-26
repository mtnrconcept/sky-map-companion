/**
 * Surveys that only exist in the visitor's browser. Aladin loads every tile
 * with window.fetch: requests to the addresses of these surveys are answered in
 * the page and never reach the network.
 */

type Decode = (image: ImageBitmapSource, ...rest: unknown[]) => Promise<ImageBitmap>;

/** Tiles made here that are still to be decoded. */
const ownTiles = new WeakSet<Blob>();

/** Remembers the image that Aladin reads from an answer. */
function marked(response: Response): Response {
  const read = response.blob.bind(response);
  response.blob = async () => {
    const tile = await read();
    ownTiles.add(tile);
    return tile;
  };
  return response;
}

/**
 * Aladin decodes tiles with their opacity already applied to their colours, then
 * applies it again on screen: anything half transparent is too dark, and a dark
 * ring surrounds the images that fade out over a bright background.
 */
function decodeWithoutOpacity(): () => void {
  const original = window.createImageBitmap;
  if (typeof original !== "function") return () => undefined;
  const decode = original as unknown as Decode;
  const straight: Decode = (image, ...rest) =>
    image instanceof Blob && ownTiles.has(image) && rest.length === 0
      ? decode.call(window, image, { premultiplyAlpha: "none" })
      : decode.call(window, image, ...rest);
  window.createImageBitmap = straight;
  return () => {
    if (window.createImageBitmap === straight) window.createImageBitmap = original;
  };
}

/** Answers the requests under an address. Returns the function that stops it. */
export function interceptFetch(
  rootUrl: string,
  answer: (path: string, url: string, init?: RequestInit) => Promise<Response>,
): () => void {
  const networkFetch = window.fetch;
  const prefix = `${rootUrl}/`;
  const localFetch: typeof window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.startsWith(prefix)
      ? answer(url.slice(prefix.length).split("?")[0]!, url, init).then(marked)
      : networkFetch.call(window, input, init);
  };
  window.fetch = localFetch;
  const decodeAsBefore = decodeWithoutOpacity();
  return () => {
    decodeAsBefore();
    // Another script may have wrapped fetch since: then leave its chain alone.
    if (window.fetch === localFetch) window.fetch = networkFetch;
  };
}

export interface SurveyDescription {
  id: string;
  title: string;
  copyright: string;
  orders: readonly [number, number];
  format: "jpeg" | "webp";
}

/** The "properties" file expected by Aladin. */
export function surveyProperties(survey: SurveyDescription): Response {
  const content = [
    `creator_did = ivo://sky-map/P/${survey.id}`,
    `obs_title = ${survey.title}`,
    `obs_copyright = ${survey.copyright}`,
    "hips_version = 1.4",
    "hips_frame = equatorial",
    `hips_order_min = ${survey.orders[0]}`,
    `hips_order = ${survey.orders[1]}`,
    "hips_tile_width = 512",
    `hips_tile_format = ${survey.format}`,
    "hips_status = private master unclonable",
    "dataproduct_type = image",
    "dataproduct_subtype = color",
    "",
  ].join("\n");
  return new Response(content, { headers: { "Content-Type": "text/plain" } });
}

export function parseTile(path: string): { order: number; index: number } | null {
  const match = /^Norder(\d{1,2})\/Dir\d+\/Npix(\d+)\.(?:jpg|webp)$/.exec(path);
  return match ? { order: Number(match[1]), index: Number(match[2]) } : null;
}

export function canComputeTiles(): boolean {
  return (
    typeof Worker === "function" &&
    typeof OffscreenCanvas === "function" &&
    typeof createImageBitmap === "function" &&
    new OffscreenCanvas(1, 1).getContext("2d") !== null
  );
}

type Reply = { id: number; error?: string };

/** Background threads that answer numbered requests. */
export class WorkerPool<Message, Answer extends Reply> {
  readonly size: number;
  private readonly workers: Worker[];
  private readonly waiting = new Map<number, (reply: Answer | Reply) => void>();
  private nextId = 0;

  constructor(most: number, create: () => Worker) {
    this.size = Math.min(most, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    this.workers = Array.from({ length: this.size }, () => {
      const worker = create();
      worker.onmessage = ({ data }: MessageEvent<Answer>) => this.waiting.get(data.id)?.(data);
      worker.onerror = () => this.failAll("Calcul interrompu");
      return worker;
    });
  }

  /** The same key always goes to the same thread, which can keep what it prepared. */
  send(key: number, message: Message): void {
    this.workers[key % this.size]!.postMessage(message);
  }

  broadcast(message: Message): void {
    for (const worker of this.workers) worker.postMessage(message);
  }

  request(key: number, build: (id: number) => Message): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const id = (this.nextId += 1);
      this.waiting.set(id, (reply) => {
        this.waiting.delete(id);
        if (reply.error === undefined) resolve(reply as Answer);
        else reject(new Error(reply.error));
      });
      this.send(key, build(id));
    });
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate();
    this.failAll("Carte fermée");
  }

  private failAll(error: string): void {
    for (const [id, answer] of [...this.waiting]) answer({ id, error });
  }
}
