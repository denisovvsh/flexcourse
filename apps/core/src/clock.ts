import { DateTime } from "luxon";
import type { DemoClock } from "@flexcourse/db";

export type ClockSeller = { isDemo: boolean; demoClock: DemoClock | null };

export function virtualNow(clock: DemoClock, real = new Date()): Date {
  const anchorVirtual = Date.parse(clock.anchorVirtual);
  if (clock.paused) return new Date(anchorVirtual);
  const elapsed = real.getTime() - Date.parse(clock.anchorReal);
  return new Date(anchorVirtual + Math.max(0, elapsed) * clock.speed);
}

export function nowFor(seller: ClockSeller, real = new Date()): Date {
  if (seller.isDemo && seller.demoClock) return virtualNow(seller.demoClock, real);
  return real;
}

export function localDate(at: Date, timezone: string): string {
  return DateTime.fromJSDate(at).setZone(timezone).toISODate()!;
}

export function chargeMoment(dueDate: string, timezone: string, hour: number): Date {
  return DateTime.fromISO(dueDate, { zone: timezone }).set({ hour, minute: 0, second: 0, millisecond: 0 }).toJSDate();
}

export function pauseClock(clock: DemoClock, real = new Date()): DemoClock {
  if (clock.paused) return clock;
  return { ...clock, anchorVirtual: virtualNow(clock, real).toISOString(), anchorReal: real.toISOString(), paused: true };
}

export function resumeClock(clock: DemoClock, real = new Date()): DemoClock {
  if (!clock.paused) return clock;
  return { ...clock, anchorReal: real.toISOString(), paused: false };
}

export function setClock(at: Date, speed: number, paused: boolean, real = new Date()): DemoClock {
  return { anchorVirtual: at.toISOString(), anchorReal: real.toISOString(), speed, paused };
}

export function formatLocal(at: Date, timezone: string): string {
  return DateTime.fromJSDate(at).setZone(timezone).setLocale("ru").toFormat("d MMMM, HH:mm");
}

export function formatDay(date: string): string {
  return DateTime.fromISO(date).setLocale("ru").toFormat("d MMMM");
}
