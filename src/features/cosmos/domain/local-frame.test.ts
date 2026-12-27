import { expect, test } from "vitest";
import { localPoint } from "./local-frame";

test("un degré de longitude à l'équateur vaut 111 km vers l'est", () => {
  expect(localPoint(0, 1, 0, 0, 80)).toEqual({ x: 111.195, y: 0, z: 80 });
});

test.each([
  [179.5, -179.5, 111.195],
  [-179.5, 179.5, -111.195],
])("de %s° à %s° : au plus court à travers le 180e méridien", (origin, longitude, x) => {
  expect(localPoint(0, longitude, 0, origin).x).toBeCloseTo(x, 6);
});
