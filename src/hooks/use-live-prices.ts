import { useEffect, useState } from "react";
import { fetchTickers, subscribeTickers, type Ticker } from "@/lib/market";
import type { Symbol } from "@/lib/instruments";

export function useLivePrices() {
  const [tickers, setTickers] = useState<Partial<Record<Symbol, Ticker>>>({});
  useEffect(() => {
    let alive = true;
    fetchTickers()
      .then((t) => alive && setTickers((prev) => ({ ...t, ...prev })))
      .catch(() => {});
    const unsub = subscribeTickers((sym, t) => setTickers((prev) => ({ ...prev, [sym]: t })));
    return () => {
      alive = false;
      unsub();
    };
  }, []);
  return [tickers, setTickers] as const;
}
