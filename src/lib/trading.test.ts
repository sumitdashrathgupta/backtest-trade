import { describe, expect, it } from "vitest";
import { calcPnl, checkExit, resolveBar, summarize, validateOrder } from "./trading";

describe("P&L", () => {
  it("gold: 0.1 lot bought, price up $10 = +$100 (1 lot = 100 oz)", () => {
    expect(calcPnl("XAUUSD", "buy", 2000, 2010, 0.1)).toBe(100);
  });
  it("bitcoin: 0.1 lot sold, price up $1000 = -$100 (1 lot = 1 BTC)", () => {
    expect(calcPnl("BTCUSD", "sell", 60000, 61000, 0.1)).toBe(-100);
  });
});

describe("stop loss / take profit", () => {
  it("when one candle touches both, the stop loss fills first", () => {
    expect(checkExit({ side: "buy", stopLoss: 1990, takeProfit: 2010 }, { high: 2015, low: 1985 })).toEqual({
      price: 1990,
      reason: "stop_loss",
    });
  });
  it("backtest closes a sell at its take profit when the candle low reaches it", () => {
    const pos = { id: "a", symbol: "XAUUSD" as const, side: "sell" as const, lots: 1, entryPrice: 2000, stopLoss: 2020, takeProfit: 1980 };
    const r = resolveBar([pos], { high: 1999, low: 1975 });
    expect(r.open).toHaveLength(0);
    expect(r.closed[0]).toMatchObject({ price: 1980, reason: "take_profit", pnl: 2000 });
  });
  it("rejects a buy with the stop loss above the price", () => {
    expect(validateOrder({ side: "buy", price: 2000, lots: 0.1, stopLoss: 2005, minLots: 0.01 })).toBe(
      "Stop loss must be below the buy price",
    );
  });
});

describe("monthly summary", () => {
  it("win rate counts break-even trades in the total", () => {
    const at = "2026-11-01T10:00:00Z";
    const s = summarize([
      { pnl: 50, closed_at: at },
      { pnl: -25, closed_at: at },
      { pnl: 0, closed_at: at },
      { pnl: 25, closed_at: at },
    ]);
    expect(s.winRate).toBe(50);
    expect(s.net).toBe(50);
    expect(s.profitFactor).toBe(3);
  });
});
