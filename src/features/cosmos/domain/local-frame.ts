/** Position en kilomètres autour d'un point : est, nord, altitude. */
export interface Point3D {
  x: number;
  y: number;
  z: number;
}

/** Projection locale plane, suffisante à l'échelle d'un événement observé en commun. */
export function localPoint(
  latitude: number,
  longitude: number,
  originLat: number,
  originLon: number,
  altitudeKm = 0,
): Point3D {
  // Au plus court, y compris de part et d'autre du 180e méridien.
  const deltaLon = ((((longitude - originLon + 180) % 360) + 360) % 360) - 180;
  return {
    x: deltaLon * 111.195 * Math.cos((originLat * Math.PI) / 180),
    y: (latitude - originLat) * 111.195,
    z: altitudeKm,
  };
}
