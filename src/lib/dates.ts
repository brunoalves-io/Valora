// TypeScript · lib/dates.ts · calendar days as the person lives them, not as UTC counts them
//
// The database keeps instants in UTC. In São Paulo the UTC day turns at 21:00, so cutting the
// text of an instant ("2027-01-01T01:00Z") gives tomorrow's date for anything done at night.

/** "2026-12-31" for the day on this computer's calendar. */
export function localDate(date: Date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The local day a number of days from today. */
export function localDateIn(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDate(date);
}

/** "2027-03-04" → "04/03/2027", with the whole year: 26 typed for 2026 shows as 0026. */
export function writtenDate(day: string) {
  return day.split("-").reverse().join("/");
}

/** The local day an entry was settled, or null while it is pending. */
export function settledDate(paidAt: string | null) {
  if (!paidAt) return null;
  return paidAt.includes("T") ? localDate(new Date(paidAt)) : paidAt.slice(0, 10);
}

/**
 * The instant to record for an entry settled now. At night it is held at the last moment that is
 * still today in UTC, so the monthly closing, the alerts and Valora IA, which count days in UTC on
 * the server, place the entry on the same day as the screens. During the day it is simply now.
 */
export function settledNow(now: Date = new Date()) {
  const today = localDate(now);
  const instant = now.toISOString();
  if (instant.startsWith(today)) return instant;
  return instant > today ? `${today}T23:59:59.999Z` : `${today}T00:00:00.000Z`;
}

/** The instant to record for an entry settled on another day, by the bank or by the person: noon is the same day everywhere here. */
export function settledOn(day: string) {
  return `${day}T12:00:00Z`;
}

/** The instant a local day begins, to compare with instants stored in the database. */
export function startOfLocalDay(day: string) {
  return new Date(`${day}T00:00:00`).toISOString();
}

/** "26/12" for a day of this year, "07/01/27" for any other: the year only matters when it is not this one. */
export function shortDate(day: string) {
  const date = new Date(`${day}T12:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}
