import { describe, expect, it } from "vitest";
import {
  createDrawing,
  formatCountdown,
  measureStats,
  positionDrawingStats,
  requiredClicks,
} from "./drawings";

describe("drawing tools", () => {
  it("creates a long position with a target above entry and a stop below", () => {
    const d = createDrawing("long1", "long", [
      { time: 100, price: 2000 },
      { time: 200, price: 2020 },
    ]);
    expect(requiredClicks("long")).toBe(2);
    expect(d).toMatchObject({
      type: "long",
      a: { price: 2000 },
      b: { price: 2020 },
      c: { price: 1980 },
    });
    if (!d || d.type !== "long") throw new Error("Missing long drawing");
    expect(positionDrawingStats(d)).toEqual({ reward: 20, risk: 20, ratio: 1 });
  });
  it("creates a short position with a target below entry and a stop above", () => {
    expect(
      createDrawing("short1", "short", [
        { time: 100, price: 2000 },
        { time: 200, price: 2020 },
      ]),
    ).toMatchObject({ type: "short", b: { price: 1980 }, c: { price: 2020 } });
    expect(requiredClicks("short")).toBe(2);
  });
  it("uses one click for levels and notes, two for shapes, and three for channels", () => {
    expect(requiredClicks("hline")).toBe(1);
    expect(requiredClicks("rect")).toBe(2);
    expect(requiredClicks("channel")).toBe(3);
  });

  it("creates a Fibonacci drawing from the two selected prices", () => {
    const drawing = createDrawing("f1", "fib", [
      { time: 100, price: 2000 },
      { time: 200, price: 2100 },
    ]);
    expect(drawing).toMatchObject({ type: "fib", a: { price: 2000 }, b: { price: 2100 } });
  });

  it("formats candle countdowns for seconds, hours and days", () => {
    expect(formatCountdown(23_000)).toBe("00:23");
    expect(formatCountdown(65_000)).toBe("01:05");
    expect(formatCountdown(3_600_000)).toBe("01:00:00");
    expect(formatCountdown(90_061_000)).toBe("1d 01:01:01");
    expect(formatCountdown(-1)).toBe("00:00");
  });

  it("measures price change, percent and inclusive candle count", () => {
    expect(measureStats({ time: 0, price: 100 }, { time: 300, price: 105 }, 60_000)).toEqual({
      change: 5,
      percent: 5,
      bars: 6,
    });
  });
});
