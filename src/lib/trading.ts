import { INSTRUMENTS, barEndMs, timeframeMs, type Side, type Symbol, type Timeframe } from "./instruments";

export type CloseReason = "manual" | "stop_loss" | "take_profit";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Profit or loss in USD: price move x lots x contract size, sign by direction. */
export function calcPnl(
  symbol: Symbol,
  side: Side,
  entry: number,
  exit: number,
  lots: number,
): number {
  const dir = side === "buy" ? 1 : -1;
  return round2((exit - entry) * dir * lots * INSTRUMENTS[symbol].contractSize);
}

export interface OrderInput {
  side: Side;
  price: number;
  lots: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  minLots: number;
}

/** Returns an error message, or null when the order is valid. */
export function validateOrder(o: OrderInput): string | null {
  if (!Number.isFinite(o.lots) || o.lots < o.minLots) return `Minimum size is ${o.minLots} lots`;
  if (!Number.isFinite(o.price) || o.price <= 0) return "No live price yet";
  const { stopLoss: sl, takeProfit: tp } = o;
  if (o.side === "buy") {
    if (sl != null && sl >= o.price) return "Stop loss must be below the buy price";
    if (tp != null && tp <= o.price) return "Take profit must be above the buy price";
  } else {
    if (sl != null && sl <= o.price) return "Stop loss must be above the sell price";
    if (tp != null && tp >= o.price) return "Take profit must be below the sell price";
  }
  return null;
}

export interface PositionLevels {
  side: Side;
  stopLoss: number | null;
  takeProfit: number | null;
}

/**
 * Checks whether a candle's range touched the stop loss or take profit.
 * If both were touched inside the same candle, the stop loss is assumed to fill first.
 */
export function checkExit(
  pos: PositionLevels,
  bar: { high: number; low: number },
): { price: number; reason: CloseReason } | null {
  const { stopLoss: sl, takeProfit: tp } = pos;
  if (pos.side === "buy") {
    if (sl != null && bar.low <= sl) return { price: sl, reason: "stop_loss" };
    if (tp != null && bar.high >= tp) return { price: tp, reason: "take_profit" };
  } else {
    if (sl != null && bar.high >= sl) return { price: sl, reason: "stop_loss" };
    if (tp != null && bar.low <= tp) return { price: tp, reason: "take_profit" };
  }
  return null;
}

export interface ClosedTradeLike {
  pnl: number;
  closed_at: string;
}

export interface Summary {
  net: number;
  count: number;
  wins: number;
  losses: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number | null;
  best: number;
  worst: number;
}

/** Win = P&L above zero. Win rate counts every closed trade, break-evens included. */
export function summarize(trades: ClosedTradeLike[]): Summary {
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  return {
    net: round2(trades.reduce((s, t) => s + t.pnl, 0)),
    count: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    avgWin: wins.length ? round2(grossWin / wins.length) : 0,
    avgLoss: losses.length ? round2(-grossLoss / losses.length) : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    best: trades.length ? Math.max(...trades.map((t) => t.pnl)) : 0,
    worst: trades.length ? Math.min(...trades.map((t) => t.pnl)) : 0,
  };
}

export function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Groups closed trades by the local calendar day they were closed. */
export function dailyPnl(trades: ClosedTradeLike[]): Record<string, { pnl: number; count: number }> {
  const out: Record<string, { pnl: number; count: number }> = {};
  for (const t of trades) {
    const k = dayKey(new Date(t.closed_at));
    const cur = out[k] ?? { pnl: 0, count: 0 };
    cur.pnl = round2(cur.pnl + t.pnl);
    cur.count += 1;
    out[k] = cur;
  }
  return out;
}

export function monthRange(year: number, month: number): { start: Date; end: Date } {
  return { start: new Date(year, month, 1), end: new Date(year, month + 1, 1) };
}

export interface SimPosition extends PositionLevels {
  id: string;
  symbol: Symbol;
  lots: number;
  entryPrice: number;
}

/**
 * Backtest step: runs one new candle against every open position.
 * Positions whose stop loss or take profit was touched are closed at that level.
 */
export function resolveBar<P extends SimPosition>(
  positions: P[],
  bar: { high: number; low: number },
): { open: P[]; closed: { position: P; price: number; reason: CloseReason; pnl: number }[] } {
  const open: P[] = [];
  const closed: { position: P; price: number; reason: CloseReason; pnl: number }[] = [];
  for (const p of positions) {
    const hit = checkExit(p, bar);
    if (hit) {
      closed.push({ position: p, price: hit.price, reason: hit.reason, pnl: calcPnl(p.symbol, p.side, p.entryPrice, hit.price, p.lots) });
    } else {
      open.push(p);
    }
  }
  return { open, closed };
}

export interface RiskInput {
  balance: number;
  riskPct: number;
  entry: number;
  stopLoss: number;
  contractSize: number;
  minLots: number;
  lotStep: number;
}

/**
 * Lot size so that hitting the stop loss loses `riskPct` % of the balance.
 * Rounded down to the lot step; 0 when even the minimum size would risk too much.
 */
export function lotsForRisk(r: RiskInput): { lots: number; riskUsd: number } {
  const riskUsd = round2((r.balance * r.riskPct) / 100);
  const perLot = Math.abs(r.entry - r.stopLoss) * r.contractSize;
  if (!(riskUsd > 0) || !(perLot > 0)) return { lots: 0, riskUsd };
  const steps = Math.floor(riskUsd / perLot / r.lotStep + 1e-9);
  const lots = Number((steps * r.lotStep).toFixed(6));
  return { lots: lots >= r.minLots ? lots : 0, riskUsd };
}

/** Checks a stop loss / take profit moved on an open position against the current price. */
export function levelError(side: Side, kind: "sl" | "tp", level: number, price: number): string | null {
  if (!Number.isFinite(level) || level <= 0) return "Invalid price";
  if (kind === "sl") {
    if (side === "buy" && level >= price) return "Stop loss must stay below the current price";
    if (side === "sell" && level <= price) return "Stop loss must stay above the current price";
  } else {
    if (side === "buy" && level <= price) return "Take profit must stay above the current price";
    if (side === "sell" && level >= price) return "Take profit must stay below the current price";
  }
  return null;
}

export interface TagStat extends Summary {
  tag: string;
}

/** P&L per setup tag. A trade with several tags counts in each; untagged trades are grouped. */
export function tagBreakdown(trades: (ClosedTradeLike & { tags: string[] })[]): TagStat[] {
  const groups = new Map<string, ClosedTradeLike[]>();
  for (const t of trades) {
    const keys = t.tags.length ? t.tags : ["Untagged"];
    for (const k of keys) groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  return [...groups.entries()]
    .map(([tag, list]) => ({ tag, ...summarize(list) }))
    .sort((a, b) => b.net - a.net);
}

/**
 * Backtest timeframe switch: splits candles at the replay clock (ms).
 * Only candles that had fully closed by then are shown; a candle still forming stays hidden,
 * so its later high / low / close never leak into the replay.
 */
export function splitAtClock<T extends { time: number }>(bars: T[], tf: Timeframe, clockMs: number): { shown: T[]; upcoming: T[] } {
  const shown: T[] = [];
  const upcoming: T[] = [];
  for (const b of bars) (barEndMs(tf, b.time) <= clockMs ? shown : upcoming).push(b);
  return { shown, upcoming };
}

/** Moves a trade marker onto the candle that contains it (latest shown candle opening at or before it); null if not shown yet. */
export function snapToBar(barTimes: number[], t: number): number | null {
  let lo = 0;
  let hi = barTimes.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (barTimes[mid]! <= t) {
      found = barTimes[mid]!;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Timeframes whose candles line up with the start of any larger candle (weeks don't line up with months). */
const ALIGNED: Timeframe[] = ["1d", "4h", "1h", "30m", "15m", "5m", "3m", "1m"];

/**
 * For a larger candle still forming at the replay time, picks the smaller timeframe to rebuild it from:
 * the largest one that divides the elapsed part exactly, so the rebuilt candle ends right at the replay time.
 */
export function partialSourceTf(target: Timeframe, openMs: number, clockMs: number): Timeframe | null {
  const span = clockMs - openMs;
  if (span <= 0) return null;
  for (const tf of ALIGNED) {
    const ms = timeframeMs(tf);
    if (ms < timeframeMs(target) && span % ms === 0 && span / ms <= 1000) return tf;
  }
  return null;
}

/** Merges consecutive candles into one: first open, highest high, lowest low, last close. */
export function mergeCandles<T extends { time: number; open: number; high: number; low: number; close: number }>(
  parts: T[],
  time: number,
): { time: number; open: number; high: number; low: number; close: number } | null {
  if (parts.length === 0) return null;
  return {
    time,
    open: parts[0]!.open,
    high: Math.max(...parts.map((p) => p.high)),
    low: Math.min(...parts.map((p) => p.low)),
    close: parts[parts.length - 1]!.close,
  };
}
