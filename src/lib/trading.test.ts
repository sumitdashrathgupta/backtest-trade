import { describe, expect, it } from "vitest";
import { calcPnl, checkExit, resolveBar, snapToBar, splitAtClock, summarize, validateOrder } from "./trading";
import { barEndMs } from "./instruments";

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

import { levelError, lotsForRisk, tagBreakdown } from "./trading";

describe("risk-based lot size", () => {
  it("gold: 1% of $10,000 with a $10 stop = 0.1 lots", () => {
    expect(lotsForRisk({ balance: 10000, riskPct: 1, entry: 2000, stopLoss: 1990, contractSize: 100, minLots: 0.01, lotStep: 0.01 })).toEqual({ lots: 0.1, riskUsd: 100 });
  });
  it("bitcoin: 2% of $10,000 with a $1,000 stop = 0.2 lots", () => {
    expect(lotsForRisk({ balance: 10000, riskPct: 2, entry: 60000, stopLoss: 59000, contractSize: 1, minLots: 0.001, lotStep: 0.001 }).lots).toBe(0.2);
  });
  it("rounds down so the risk is never exceeded", () => {
    // $100 / ($8.10 x 100) = 0.1234 lots -> 0.12
    expect(lotsForRisk({ balance: 10000, riskPct: 1, entry: 2000, stopLoss: 1991.9, contractSize: 100, minLots: 0.01, lotStep: 0.01 }).lots).toBe(0.12);
  });
  it("returns 0 when even the minimum size risks too much", () => {
    expect(lotsForRisk({ balance: 100, riskPct: 0.5, entry: 2000, stopLoss: 1900, contractSize: 100, minLots: 0.01, lotStep: 0.01 }).lots).toBe(0);
  });
});

describe("moving SL / TP on an open position", () => {
  it("a buy's stop loss cannot be dragged above the current price", () => {
    expect(levelError("buy", "sl", 2005, 2000)).not.toBeNull();
    expect(levelError("buy", "sl", 1995, 2000)).toBeNull();
  });
  it("a sell's take profit must stay below the current price", () => {
    expect(levelError("sell", "tp", 2005, 2000)).not.toBeNull();
    expect(levelError("sell", "tp", 1990, 2000)).toBeNull();
  });
});

describe("tag breakdown", () => {
  it("counts a trade in each of its tags and groups untagged trades", () => {
    const out = tagBreakdown([
      { pnl: 50, closed_at: "", tags: ["Breakout", "London"] },
      { pnl: -20, closed_at: "", tags: ["Breakout"] },
      { pnl: 10, closed_at: "", tags: [] },
    ]);
    const by = Object.fromEntries(out.map((t) => [t.tag, t]));
    expect(by["Breakout"]?.count).toBe(2);
    expect(by["Breakout"]?.net).toBe(30);
    expect(by["London"]?.count).toBe(1);
    expect(by["Untagged"]?.net).toBe(10);
  });
});

describe("backtest timeframe switch", () => {
  const h = 3600;
  // 4H candles opening at 00:00, 04:00, 08:00 UTC on 2026-01-01
  const day = Date.UTC(2026, 0, 1) / 1000;
  const bars = [0, 4, 8].map((x) => ({ time: day + x * h }));

  it("at 06:00 only the 00:00 4H candle is shown; the forming 04:00 candle stays hidden", () => {
    const { shown, upcoming } = splitAtClock(bars, "4h", (day + 6 * h) * 1000);
    expect(shown.map((b) => b.time)).toEqual([day]);
    expect(upcoming.map((b) => b.time)).toEqual([day + 4 * h, day + 8 * h]);
  });

  it("a candle that closes exactly at the replay time is shown", () => {
    const { shown } = splitAtClock(bars, "4h", (day + 8 * h) * 1000);
    expect(shown.map((b) => b.time)).toEqual([day, day + 4 * h]);
  });

  it("a monthly candle opened 1 Feb closes on 1 Mar", () => {
    expect(barEndMs("1M", Date.UTC(2026, 1, 1) / 1000)).toBe(Date.UTC(2026, 2, 1));
  });

  it("a 15m trade at 05:15 sits on the 04:00 4H candle", () => {
    expect(snapToBar(bars.map((b) => b.time), day + 5 * h + 900)).toBe(day + 4 * h);
    expect(snapToBar(bars.map((b) => b.time), day - 1)).toBeNull();
  });
});
