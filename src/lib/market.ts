import { INSTRUMENTS, type Symbol, type Timeframe } from "./instruments";

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

const REST = "https://data-api.binance.vision/api/v3";
const WS = "wss://data-stream.binance.vision";

type RawKline = [number, string, string, string, string, ...unknown[]];

export async function fetchCandles(
  symbol: Symbol,
  tf: Timeframe,
  opts: { startTime?: number; endTime?: number; limit?: number } = {},
): Promise<Candle[]> {
  const params = new URLSearchParams({
    symbol: INSTRUMENTS[symbol].feed,
    interval: tf,
    limit: String(opts.limit ?? 500),
  });
  if (opts.startTime != null) params.set("startTime", String(opts.startTime));
  if (opts.endTime != null) params.set("endTime", String(opts.endTime));
  const res = await fetch(`${REST}/klines?${params}`);
  if (!res.ok) throw new Error(`Price feed error (${res.status})`);
  const rows = (await res.json()) as RawKline[];
  return rows.map((r) => ({
    time: Math.floor(r[0] / 1000),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
  }));
}

/** Streams live candle updates. Returns an unsubscribe function. */
export function subscribeCandles(
  symbol: Symbol,
  tf: Timeframe,
  onCandle: (c: Candle) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    ws = new WebSocket(`${WS}/ws/${INSTRUMENTS[symbol].feed.toLowerCase()}@kline_${tf}`);
    ws.onmessage = (ev) => {
      const k = JSON.parse(ev.data).k;
      if (!k) return;
      onCandle({
        time: Math.floor(k.t / 1000),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
      });
    };
    ws.onclose = () => {
      if (!closed) retry = setTimeout(connect, 3000);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    ws?.close();
  };
}

export interface Ticker {
  price: number;
  open24h: number;
}

/** Live last price + 24h open for every instrument. */
export function subscribeTickers(onTick: (symbol: Symbol, t: Ticker) => void): () => void {
  const bySymbol = new Map(
    Object.values(INSTRUMENTS).map((i) => [i.feed, i.symbol] as const),
  );
  const streams = Object.values(INSTRUMENTS)
    .map((i) => `${i.feed.toLowerCase()}@miniTicker`)
    .join("/");
  let ws: WebSocket | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    ws = new WebSocket(`${WS}/stream?streams=${streams}`);
    ws.onmessage = (ev) => {
      const d = JSON.parse(ev.data).data;
      const sym = d && bySymbol.get(d.s);
      if (sym) onTick(sym, { price: Number(d.c), open24h: Number(d.o) });
    };
    ws.onclose = () => {
      if (!closed) retry = setTimeout(connect, 3000);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    ws?.close();
  };
}

/** Initial snapshot so prices show before the first stream message. */
export async function fetchTickers(): Promise<Partial<Record<Symbol, Ticker>>> {
  const feeds = Object.values(INSTRUMENTS).map((i) => i.feed);
  const res = await fetch(`${REST}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(feeds))}`);
  if (!res.ok) return {};
  const rows = (await res.json()) as { symbol: string; lastPrice: string; openPrice: string }[];
  const out: Partial<Record<Symbol, Ticker>> = {};
  for (const r of rows) {
    const inst = Object.values(INSTRUMENTS).find((i) => i.feed === r.symbol);
    if (inst) out[inst.symbol] = { price: Number(r.lastPrice), open24h: Number(r.openPrice) };
  }
  return out;
}
