export type Symbol = "XAUUSD" | "BTCUSD";
export type Timeframe = "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | "1w" | "1M";
export type Side = "buy" | "sell";
export type TradeMode = "demo" | "backtest";

export interface Instrument {
  symbol: Symbol;
  label: string;
  /** Public market feed used for live and historical prices. */
  feed: string;
  /** Units per 1.00 lot (100 oz for gold, 1 coin for BTC). */
  contractSize: number;
  unit: string;
  digits: number;
  defaultLots: number;
  minLots: number;
  lotStep: number;
}

export const INSTRUMENTS: Record<Symbol, Instrument> = {
  XAUUSD: {
    symbol: "XAUUSD",
    label: "Gold / US Dollar",
    feed: "PAXGUSDT",
    contractSize: 100,
    unit: "oz",
    digits: 2,
    defaultLots: 0.1,
    minLots: 0.01,
    lotStep: 0.01,
  },
  BTCUSD: {
    symbol: "BTCUSD",
    label: "Bitcoin / US Dollar",
    feed: "BTCUSDT",
    contractSize: 1,
    unit: "BTC",
    digits: 2,
    defaultLots: 0.1,
    minLots: 0.001,
    lotStep: 0.001,
  },
};

export const SYMBOLS: Symbol[] = ["XAUUSD", "BTCUSD"];

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Smallest to largest. `ms` is approximate for 1 month; use barEndMs for exact candle ends. */
export const TIMEFRAMES: { value: Timeframe; label: string; title: string; ms: number }[] = [
  { value: "1m", label: "1m", title: "1 minute", ms: MIN },
  { value: "3m", label: "3m", title: "3 minutes", ms: 3 * MIN },
  { value: "5m", label: "5m", title: "5 minutes", ms: 5 * MIN },
  { value: "15m", label: "15m", title: "15 minutes", ms: 15 * MIN },
  { value: "30m", label: "30m", title: "30 minutes", ms: 30 * MIN },
  { value: "1h", label: "1H", title: "1 hour", ms: 60 * MIN },
  { value: "4h", label: "4H", title: "4 hours", ms: 4 * 60 * MIN },
  { value: "1d", label: "1D", title: "1 day", ms: DAY },
  { value: "1w", label: "1W", title: "1 week", ms: 7 * DAY },
  { value: "1M", label: "1M", title: "1 month", ms: 30 * DAY },
];

export function timeframeMs(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.value === tf)?.ms ?? MIN;
}

/** When a candle that opened at `openSec` (unix seconds) closes, in ms. Months end on the 1st of the next month (UTC). */
export function barEndMs(tf: Timeframe, openSec: number): number {
  if (tf === "1M") {
    const d = new Date(openSec * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  return openSec * 1000 + timeframeMs(tf);
}

export function formatPrice(symbol: Symbol, price: number | null | undefined): string {
  if (price == null || Number.isNaN(price)) return "—";
  return price.toLocaleString("en-US", {
    minimumFractionDigits: INSTRUMENTS[symbol].digits,
    maximumFractionDigits: INSTRUMENTS[symbol].digits,
  });
}

export function formatMoney(value: number | null | undefined, signed = false): string {
  if (value == null || Number.isNaN(value)) return "—";
  const abs = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (value < 0) return `-$${abs}`;
  return `${signed && value > 0 ? "+" : ""}$${abs}`;
}
