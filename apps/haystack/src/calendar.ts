// Which day it is (NS-933). A day that hs writes or prints is the day where the person is: on the evening of 24 December in New York it is the
// 24th, though it is the 25th in UTC. An instant is kept in UTC and becomes a day only here. A CI machine in UTC may be a day ahead for some
// hours; nothing is judged by the hour, so that is let be.

const two = (n: number) => String(n).padStart(2, "0");
const written = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The day of an instant, in this machine's zone (TZ); a day already written is itself, and what is no date is given back. */
export function dayOf(at: Date | string = new Date()): string {
  if (typeof at !== "string") return written(at);
  const d = /T/.test(at) ? new Date(at) : undefined;
  return d && !Number.isNaN(d.getTime()) ? written(d) : at.slice(0, 10);
}

/** So many days after a day: whole days of the calendar, whatever the clocks do in between. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** From one day to another, in days. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
