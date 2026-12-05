import { barEndMs, type Timeframe } from "./instruments";

export const INDIA_TIME_ZONE = "Asia/Kolkata";
export type TradingSessionOption = "india-evening" | "all-day";

/** Explicit offset keeps the chosen Indian date independent of browser timezone and DST. */
export function replaySessionWindow(date: string, option: TradingSessionOption) {
  return {
    startMs: Date.parse(`${date}T${option === "india-evening" ? "20:00" : "00:00"}:00+05:30`),
    endMs: option === "india-evening" ? Date.parse(`${date}T23:00:00+05:30`) : null,
  };
}

export function canRevealSessionBar(tf: Timeframe, openSec: number, endMs: number | null): boolean {
  return endMs == null || barEndMs(tf, openSec) <= endMs;
}

export function canEnterSession(clockMs: number, endMs: number | null): boolean {
  return endMs == null || clockMs < endMs;
}

export function formatIndiaTime(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    timeZone: INDIA_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
}
