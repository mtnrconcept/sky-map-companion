import { describe, expect, it } from "vitest";
import { toLocalInput } from "./local-input";

describe("date of an observation in the form", () => {
  it("shows the local time and gives the same minute back", () => {
    const date = new Date(2026, 11, 28, 21, 5);
    expect(toLocalInput(date)).toBe("2026-12-28T21:05");
    expect(new Date(toLocalInput(date)).getTime()).toBe(date.getTime());
  });
});
