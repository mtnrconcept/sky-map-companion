import { useCallback, useEffect, useState } from "react";
import {
  createOrientationReader,
  smoothDirection,
  type OrientationReading,
  type PointingDirection,
} from "@/lib/device-orientation";

export type CompassStatus = "off" | "waiting" | "active" | "denied" | "unavailable";

export const COMPASS_MESSAGES: Partial<Record<CompassStatus, string>> = {
  denied: "Accès à la boussole refusé. Autorisez les capteurs de mouvement pour ce site.",
  unavailable: "Aucun capteur d'orientation ne répond : ouvrez la carte sur un téléphone.",
};

/** Sans mesure au bout de ce délai, l'appareil n'a pas de capteur utilisable. */
const SENSOR_TIMEOUT_MS = 3000;

/** Direction visée par le téléphone. `start` doit être appelé depuis un clic (exigence d'iOS). */
export function useDeviceCompass() {
  const [status, setStatus] = useState<CompassStatus>("off");
  const [direction, setDirection] = useState<PointingDirection | null>(null);
  const listening = status === "waiting" || status === "active";

  const stop = useCallback(() => {
    setStatus("off");
    setDirection(null);
  }, []);

  const start = useCallback(async () => {
    if (typeof DeviceOrientationEvent === "undefined") {
      setStatus("unavailable");
      return;
    }
    const { requestPermission } = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    // Un « prompt » (Chrome sans capteur) n'est pas un refus : l'absence de mesure tranchera.
    const answer = await requestPermission?.call(DeviceOrientationEvent).catch(() => "denied");
    if (answer === "denied") {
      setStatus("denied");
      return;
    }
    setStatus("waiting");
  }, []);

  useEffect(() => {
    if (!listening) return;
    const read = createOrientationReader();
    let smoothed: PointingDirection | null = null;
    let absoluteSeen = false;
    let frame = 0;
    const timeout = window.setTimeout(() => {
      if (!smoothed) setStatus("unavailable");
    }, SENSOR_TIMEOUT_MS);

    const onOrientation = (event: Event) => {
      // Chrome Android envoie les deux séries : seule l'absolue connaît le nord.
      if (event.type === "deviceorientationabsolute") absoluteSeen = true;
      else if (absoluteSeen) return;
      const measured = read(event as unknown as OrientationReading);
      if (!measured) return;
      smoothed = smoothDirection(smoothed, measured);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setStatus("active");
        setDirection(smoothed);
      });
    };
    window.addEventListener("deviceorientationabsolute", onOrientation);
    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      window.removeEventListener("deviceorientationabsolute", onOrientation);
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [listening]);

  return { status, direction, listening, start, stop };
}
