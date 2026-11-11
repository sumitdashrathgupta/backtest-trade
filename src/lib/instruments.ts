export type Symbol = "XAUUSD" | "BTCUSD";
export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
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

export const TIMEFRAMES: { value: Timeframe; label: string; ms: number }[] = [
  { value: "1m", label: "1m", ms: 60_000 },
  { value: "5m", label: "5m", ms: 5 * 60_000 },
  { value: "15m", label: "15m", ms: 15 * 60_000 },
  { value: "1h", label: "1H", ms: 60 * 60_000 },
  { value: "4h", label: "4H", ms: 4 * 60 * 60_000 },
  { value: "1d", label: "1D", ms: 24 * 60 * 60_000 },
];

export function timeframeMs(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.value === tf)!.ms;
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
