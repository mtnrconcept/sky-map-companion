import { describe, expect, test } from "vitest";
import { upcomingEvents } from "./events";

const FROM = new Date("2026-12-26T00:00:00Z");
const events = upcomingEvents(FROM, 400, "Europe/Zurich");

/** Écart en heures entre l'événement trouvé et l'instant de référence. */
function hoursFrom(title: string, iso: string): number {
  const gaps = events
    .filter((event) => event.title === title)
    .map((event) => Math.abs(event.date.getTime() - Date.parse(iso)) / 3_600_000);
  return Math.min(...gaps);
}

describe("calendrier face aux instants calculés par astropy", () => {
  test.each([
    ["Dernier quartier", "2026-12-30T18:59Z"],
    ["Nouvelle lune", "2027-01-07T20:24Z"],
    ["Premier quartier", "2027-01-15T20:34Z"],
    ["Pleine lune", "2027-01-22T12:17Z"],
    ["Équinoxe de printemps", "2027-03-20T20:24Z"],
    ["Solstice d'été", "2027-06-21T14:10Z"],
    ["Équinoxe d'automne", "2027-09-23T06:01Z"],
    ["Solstice d'hiver", "2027-12-22T02:42Z"],
  ])("%s à une demi-heure près", (title, iso) => {
    expect(hoursFrom(title, iso)).toBeLessThan(0.5);
  });

  test.each([
    ["Opposition de Jupiter", "2027-02-11T00:18Z"],
    ["Opposition de Mars", "2027-02-19T15:49Z"],
    ["Opposition de Saturne", "2027-10-18T00:50Z"],
    ["Opposition de Neptune", "2027-09-28T14:20Z"],
    ["Opposition d'Uranus", "2027-11-30T09:20Z"],
    ["Rapprochement Lune – Jupiter", "2026-12-27T16:00Z"],
    ["Rapprochement Lune – Vénus", "2027-03-04T21:00Z"],
  ])("%s à deux heures près", (title, iso) => {
    expect(hoursFrom(title, iso)).toBeLessThan(2);
  });

  test("élongations de Mercure et de Vénus, avec le bon côté du Soleil", () => {
    expect(hoursFrom("Vénus au plus loin du Soleil", "2027-01-03T18:00Z")).toBeLessThan(12);
    const mercury = events.find((event) => event.title === "Mercure au plus loin du Soleil");
    expect(mercury?.date.toISOString().slice(0, 10)).toBe("2027-02-03");
    expect(mercury?.detail).toContain("à l'ouest après le coucher");
  });
});

test("aucun rapprochement proposé trop près du Soleil", () => {
  // Lune – Mercure le 8 janvier 2027 : à 4° du Soleil.
  expect(events.some((e) => e.id === "conj-lune-mercure-2027-01-08")).toBe(false);
  const lowInTwilight = events.find((e) => e.id === "conj-lune-mercure-2027-02-08");
  expect(lowInTwilight?.detail).toContain("sous l'horizon avant de sortir un instrument");
});

test("période respectée, ordre chronologique et identifiants uniques", () => {
  const month = upcomingEvents(FROM, 30, "Europe/Zurich");
  const times = month.map((event) => event.date.getTime());
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(Math.min(...times)).toBeGreaterThanOrEqual(FROM.getTime());
  expect(Math.max(...times)).toBeLessThanOrEqual(FROM.getTime() + 30 * 86_400_000);
  expect(new Set(month.map((event) => event.id)).size).toBe(month.length);
});

test("la date d'une pluie d'étoiles filantes est celle du fuseau de l'observateur", () => {
  const day = (zone: string) =>
    upcomingEvents(FROM, 30, zone)
      .find((event) => event.title.includes("Quadrantides"))
      ?.date.toLocaleDateString("fr-FR", { timeZone: zone, day: "numeric", month: "numeric" });
  expect(day("America/Los_Angeles")).toBe("03/01");
  expect(day("Europe/Zurich")).toBe("03/01");
});
