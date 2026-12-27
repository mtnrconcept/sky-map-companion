const BLOCKED_PHOTO_TERMS = [
  "finder chart",
  "star chart",
  "constellation map",
  "sky map",
  "diagram",
  "schematic",
  "spectrum",
  "spectra",
  "spectrograph",
  "light curve",
  "logo",
  "icon",
  "illustration",
  "artist impression",
  "artist's impression",
  "simulation",
];

/** Originaux et, depuis 2026, vignettes servies par un domaine distinct. */
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org"]);

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compactIdentifier(value: string): string {
  return normalize(value).replace(/\s+/g, "");
}

export function isAllowedCommonsAssetUrl(value: string, type: "image" | "page"): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (type === "image") return IMAGE_HOSTS.has(url.hostname);
    return url.hostname === "commons.wikimedia.org";
  } catch {
    return false;
  }
}

/** Même image à une autre largeur standard ; un original déjà petit reste inchangé. */
export function resizeCommonsThumb(url: string, width: 330 | 500 | 960 | 1920): string {
  return url.replace(/(\/(?:[\w-]*-)?)\d+px-(?=[^/]*$)/, `$1${width}px-`);
}

export function commonsPhotoMatchesObject(
  title: string,
  description: string,
  matchTerms: string[],
): boolean {
  if (matchTerms.length === 0) return false;

  const haystack = normalize(`${title} ${description}`);
  if (!haystack) return false;

  if (BLOCKED_PHOTO_TERMS.some((term) => haystack.includes(normalize(term)))) return false;

  return matchTerms.some((term) => {
    const normalizedTerm = normalize(term);
    if (!normalizedTerm) return false;

    // Catalog identifiers are frequently written both as "NGC 6960" and "NGC6960".
    // « Messier 1 » vaut « M 1 », mais jamais « M101 ».
    const identifier = /^(m|ngc|ic|c)(\d+[a-z]?)$/.exec(compactIdentifier(term));
    if (identifier) {
      const prefix = identifier[1] === "m" ? "(?:m|messier)" : identifier[1];
      return new RegExp(`(?:^|[^a-z])${prefix} ?0*${identifier[2]}(?![0-9])`).test(haystack);
    }

    const escaped = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, "i").test(haystack);
  });
}
