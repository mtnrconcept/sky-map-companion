import { describe, expect, test } from "vitest";
import { orderForViewport } from "./viewport";

describe("mosaic viewport", () => {
  test("reveals finer layers while zooming", () => {
    expect(orderForViewport(120)).toBeNull();
    expect(orderForViewport(60)).toBe(6);
    expect(orderForViewport(7)).toBe(9);
  });
});
