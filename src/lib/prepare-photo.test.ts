import { describe, expect, it } from "vitest";
import { fitWithin } from "./prepare-photo";

describe("fitWithin", () => {
  it("reduces the longest side and keeps the proportions", () => {
    expect(fitWithin(6000, 4000)).toEqual({ width: 2048, height: 1365 });
    expect(fitWithin(4000, 6000)).toEqual({ width: 1365, height: 2048 });
  });

  it("never enlarges a small photo nor loses a very thin one", () => {
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(20_000, 1)).toEqual({ width: 2048, height: 1 });
  });
});
