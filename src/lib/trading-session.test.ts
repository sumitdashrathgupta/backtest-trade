import { describe, expect, it } from "vitest";
import { canEnterSession, canRevealSessionBar, replaySessionWindow } from "./trading-session";

describe("India evening session", () => {
  it("starts at 8:00 PM IST on the selected Indian date", () => {
    expect(replaySessionWindow("2026-12-05", "india-evening").startMs).toBe(
      Date.parse("2026-12-05T14:30:00Z"),
    );
  });
  it("ends at 11:00 PM IST, exactly three hours later", () => {
    const window = replaySessionWindow("2026-12-05", "india-evening");
    expect(window.endMs).toBe(Date.parse("2026-12-05T17:30:00Z"));
    expect((window.endMs ?? 0) - window.startMs).toBe(3 * 3600_000);
  });
  it("reveals the final candle ending at 11 PM but not a candle beyond it", () => {
    const { endMs } = replaySessionWindow("2026-12-05", "india-evening");
    expect(canRevealSessionBar("15m", Date.parse("2026-12-05T17:15:00Z") / 1000, endMs)).toBe(true);
    expect(canRevealSessionBar("15m", Date.parse("2026-12-05T17:30:00Z") / 1000, endMs)).toBe(
      false,
    );
    expect(canRevealSessionBar("4h", Date.parse("2026-12-05T16:00:00Z") / 1000, endMs)).toBe(false);
  });
  it("allows entries before 11 PM and blocks new entries at the session end", () => {
    const { endMs } = replaySessionWindow("2026-12-05", "india-evening");
    expect(canEnterSession(Date.parse("2026-12-05T17:29:00Z"), endMs)).toBe(true);
    expect(canEnterSession(Date.parse("2026-12-05T17:30:00Z"), endMs)).toBe(false);
  });
  it("keeps all-day replay unrestricted and starts at Indian midnight", () => {
    const window = replaySessionWindow("2026-12-05", "all-day");
    expect(window.startMs).toBe(Date.parse("2026-12-04T18:30:00Z"));
    expect(window.endMs).toBeNull();
    expect(canRevealSessionBar("1d", Date.parse("2026-12-06T00:00:00Z") / 1000, window.endMs)).toBe(
      true,
    );
  });
});
