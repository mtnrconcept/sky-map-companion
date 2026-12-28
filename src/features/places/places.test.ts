import { describe, expect, it } from "vitest";
import cities from "./cities.json";
import { countryName, parsePlace, searchCities, type City } from "./places";

const list = cities as unknown as City[];

describe("choix du lieu", () => {
  it("trouve une ville sans les accents ni la casse", () => {
    expect(searchCities(list, "geneve")[0]).toEqual(["Genève", "CH", 46.2, 6.15]);
    expect(searchCities(list, "SAINT-ETIENNE")[0]?.[0]).toBe("Saint-Étienne");
  });

  it("met les grandes villes d'abord et limite la liste", () => {
    const found = searchCities(list, "par");
    expect(found[0]?.[0]).toBe("Paris");
    expect(found.length).toBeLessThanOrEqual(8);
    expect(searchCities(list, "p")).toEqual([]);
  });

  it("n'a que des positions possibles", () => {
    expect(list.every(([, , lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180)).toBe(true);
    expect(countryName("CH")).toBe("Suisse");
  });

  it("lit les coordonnées tapées à la main", () => {
    expect(parsePlace(" Chalet ", "46,25", "-7.1")).toEqual({
      name: "Chalet",
      latitude: 46.25,
      longitude: -7.1,
    });
    expect(parsePlace("", "0", "0")?.name).toBe("Mon lieu");
  });

  it.each([
    ["91", "0"],
    ["0", "181"],
    ["", "5"],
    ["nord", "5"],
  ])("refuse les coordonnées %s, %s", (latitude, longitude) => {
    expect(parsePlace("x", latitude, longitude)).toBeNull();
  });
});
