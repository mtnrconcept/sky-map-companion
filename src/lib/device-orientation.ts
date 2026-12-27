/** Direction visée par l'appareil photo arrière du téléphone. */
export interface PointingDirection {
  /** Degrés depuis le nord, sens horaire ; null si le nord est inconnu. */
  azimuth: number | null;
  /** Degrés au-dessus de l'horizon. */
  altitude: number;
}

export interface OrientationReading {
  type: string;
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  absolute?: boolean;
  /** iOS : cap de l'appareil, en degrés depuis le nord. */
  webkitCompassHeading?: number;
  /** iOS : négatif tant que la boussole n'est pas étalonnée. */
  webkitCompassAccuracy?: number;
}

const DEG = Math.PI / 180;
const wrap = (angle: number) => ((angle % 360) + 360) % 360;

/**
 * Axe de visée déduit des angles W3C (Z-X'-Y''). Tenu à la verticale, écran
 * vers soi, le téléphone vise l'horizon ; incliné vers l'arrière, il vise le ciel.
 */
export function lookDirection(alpha: number, beta: number, gamma: number) {
  const a = alpha * DEG;
  const b = beta * DEG;
  const g = gamma * DEG;
  const east = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const north = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  const up = -Math.cos(b) * Math.cos(g);
  return {
    azimuth: wrap(Math.atan2(east, north) / DEG),
    altitude: Math.asin(Math.max(-1, Math.min(1, up))) / DEG,
  };
}

/**
 * Interprète les mesures successives d'un même appareil. Sur iOS, `alpha` part
 * d'une origine quelconque : la boussole l'étalonne tant que le téléphone n'est
 * pas dressé, position où le cap annoncé peut se retourner.
 */
export function createOrientationReader() {
  let northOffset: number | null = null;

  return (event: OrientationReading): PointingDirection | null => {
    const { alpha, beta, gamma, webkitCompassHeading: heading } = event;
    if (beta === null || gamma === null) return null;
    const calibrated = heading !== undefined && (event.webkitCompassAccuracy ?? 0) >= 0;
    if (calibrated && (northOffset === null || beta < 70)) {
      northOffset = -heading - (alpha ?? 0);
    }
    const absolute = event.absolute === true || event.type === "deviceorientationabsolute";
    const offset = absolute ? 0 : northOffset;
    const { azimuth, altitude } = lookDirection((alpha ?? 0) + (offset ?? 0), beta, gamma);
    const knowsNorth = offset !== null && (alpha !== null || calibrated);
    return { azimuth: knowsNorth ? azimuth : null, altitude };
  };
}

/** Atténue le tremblement de la main sans retard notable. */
export function smoothDirection(
  previous: PointingDirection | null,
  next: PointingDirection,
  weight = 0.25,
): PointingDirection {
  if (!previous) return next;
  const altitude = previous.altitude + (next.altitude - previous.altitude) * weight;
  if (next.azimuth === null || previous.azimuth === null) {
    return { azimuth: next.azimuth ?? previous.azimuth, altitude };
  }
  const turn = wrap(next.azimuth - previous.azimuth + 180) - 180;
  return { azimuth: wrap(previous.azimuth + turn * weight), altitude };
}
