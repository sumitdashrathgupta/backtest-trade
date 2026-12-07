import { describe, expect, it } from "vitest";
import { chartLinePnl, positionChartLines } from "./chart-trade-lines";

describe("Chart trade label values", () => {
  const position = { id: "short", symbol: "BTCUSD" as const, side: "sell" as const, lots: 0.05, entryPrice: 47751.6, stopLoss: 47953, takeProfit: 47730.4 };
  it("shows the reference short trade's -10.07 USD stop loss and +1.06 USD take profit", () => {
    const lines = positionChartLines(position);
    const sl = lines.find((l) => l.kind === "sl");
    const tp = lines.find((l) => l.kind === "tp");
    if (!sl || !tp) throw new Error("Missing levels");
    expect(chartLinePnl(sl, 47726)).toBe(-10.07);
    expect(chartLinePnl(tp, 47726)).toBe(1.06);
    expect(sl.trade?.lots).toBe(0.05);
  });
  it("updates entry floating P&L with price instead of displaying zero", () => {
    const entry = positionChartLines(position)[0];
    if (!entry) throw new Error("Missing entry");
    expect(chartLinePnl(entry, 47726)).toBe(1.28);
    expect(chartLinePnl(entry, 47800)).toBe(-2.42);
  });
  it("uses gold's 100-ounce contract and recalculates a dragged level", () => {
    const sl = positionChartLines({ ...position, symbol: "XAUUSD", side: "buy", entryPrice: 4000, stopLoss: 3990, takeProfit: null }).find((l) => l.kind === "sl");
    if (!sl) throw new Error("Missing stop");
    expect(chartLinePnl(sl, 4001)).toBe(-50);
    expect(chartLinePnl({ ...sl, price: 3995 }, 4001)).toBe(-25);
  });
});