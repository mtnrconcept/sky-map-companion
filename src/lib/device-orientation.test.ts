import { describe, expect, test } from "vitest";
import {
  createOrientationReader,
  lookDirection,
  smoothDirection,
  type OrientationReading,
} from "./device-orientation";

const reading = (values: Partial<OrientationReading>): OrientationReading => ({
  type: "deviceorientation",
  alpha: 0,
  beta: 90,
  gamma: 0,
  ...values,
});

describe("lookDirection", () => {
  test.each([
    ["dressé face au nord", [0, 90, 0], 0, 0],
    ["dressé face à l'est", [270, 90, 0], 90, 0],
    ["dressé face à l'ouest", [90, 90, 0], 270, 0],
    ["incliné vers le ciel, au sud", [180, 130, 0], 180, 40],
    ["incliné vers le sol, au nord", [0, 60, 0], 0, -30],
  ] as const)("%s", (_, [alpha, beta, gamma], azimuth, altitude) => {
    const direction = lookDirection(alpha, beta, gamma);
    const gap = Math.abs(((direction.azimuth - azimuth + 540) % 360) - 180);
    expect(gap).toBeLessThan(1e-6);
    expect(direction.altitude).toBeCloseTo(altitude, 6);
  });

  test("tenu en paysage, face au nord et 30° vers le ciel", () => {
    // Haut de l'appareil vers l'ouest ; au-delà de l'horizon, les angles W3C basculent (beta = 180°).
    const direction = lookDirection(270, 180, 60);
    expect(direction.altitude).toBeCloseTo(30, 6);
    expect(Math.min(direction.azimuth, 360 - direction.azimuth)).toBeLessThan(1e-6);
  });
});

describe("createOrientationReader", () => {
  test("Android : mesure absolue utilisée telle quelle", () => {
    const read = createOrientationReader();
    expect(read(reading({ type: "deviceorientationabsolute", alpha: 270 }))?.azimuth).toBeCloseTo(
      90,
    );
  });

  test("mesure relative sans boussole : hauteur connue, direction inconnue", () => {
    const read = createOrientationReader();
    const direction = read(reading({ alpha: 42, beta: 120, absolute: false }));
    expect(direction?.azimuth).toBeNull();
    expect(direction?.altitude).toBeCloseTo(30);
  });

  test("iOS : étalonné téléphone incliné, puis suivi au gyroscope une fois dressé", () => {
    const read = createOrientationReader();
    // Cap 100°, alpha arbitraire de 20° : le nord est donc à alpha = 120°.
    expect(read(reading({ alpha: 20, beta: 45, webkitCompassHeading: 100 }))?.azimuth).toBeCloseTo(
      100,
    );
    // Dressé puis penché en arrière, iOS peut annoncer le cap opposé : on l'ignore.
    const raised = read(reading({ alpha: 10, beta: 120, webkitCompassHeading: 290 }));
    expect(raised?.azimuth).toBeCloseTo(110);
    expect(raised?.altitude).toBeCloseTo(30);
  });

  test("iOS non étalonné et ordinateur sans capteur", () => {
    const read = createOrientationReader();
    expect(
      read(reading({ webkitCompassHeading: 0, webkitCompassAccuracy: -1 }))?.azimuth,
    ).toBeNull();
    expect(read(reading({ alpha: null, beta: null, gamma: null }))).toBeNull();
  });
});

test("smoothDirection passe par le nord sans faire le tour", () => {
  const next = smoothDirection({ azimuth: 350, altitude: 10 }, { azimuth: 10, altitude: 20 }, 0.5);
  expect(next.azimuth).toBeCloseTo(0);
  expect(next.altitude).toBeCloseTo(15);
});
