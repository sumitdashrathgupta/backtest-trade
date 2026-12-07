import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Radio } from "lucide-react";
import { PriceChart, type ChartLine } from "@/components/trading/PriceChart";
import { OrderPanel, useOrderTicket, type OrderRequest } from "@/components/trading/OrderPanel";
import { ClosedTable, PositionsTable, type ClosedView, type PositionView } from "@/components/trading/PositionsTable";
import { StatTile, toneOf } from "@/components/trading/StatTile";
import { SymbolBar } from "@/components/trading/SymbolBar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLivePrices } from "@/hooks/use-live-prices";
import { INSTRUMENTS, formatMoney, type Symbol, type Timeframe } from "@/lib/instruments";
import { fetchCandles, subscribeCandles, type Candle } from "@/lib/market";
import { calcPnl, checkExit, levelError, type CloseReason } from "@/lib/trading";
import { positionChartLines } from "@/lib/chart-trade-lines";
import {
  addTradeScreenshots,
  closeTrade,
  demoRealizedQuery,
  openDemoTradesQuery,
  openTrade,
  profileQuery,
  recentClosedQuery,
  updateTradeLevels,
  uploadTradeScreenshot,
  type TradeRow,
} from "@/lib/trades-api";

export const Route = createFileRoute("/_authenticated/terminal")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(profileQuery()),
      context.queryClient.ensureQueryData(demoRealizedQuery()),
      context.queryClient.ensureQueryData(openDemoTradesQuery()),
      context.queryClient.ensureQueryData(recentClosedQuery("demo")),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Demo terminal — TradeScope" },
      { name: "description", content: "Trade XAUUSD and BTC on a demo account with live prices." },
      { property: "og:title", content: "Demo terminal — TradeScope" },
      { property: "og:description", content: "Trade XAUUSD and BTC on a demo account with live prices." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Terminal,
});

const toPosition = (t: TradeRow): PositionView => ({
  id: t.id,
  symbol: t.symbol as Symbol,
  side: t.side as "buy" | "sell",
  lots: Number(t.lots),
  entry_price: Number(t.entry_price),
  stop_loss: t.stop_loss == null ? null : Number(t.stop_loss),
  take_profit: t.take_profit == null ? null : Number(t.take_profit),
});

function Terminal() {
  const qc = useQueryClient();
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: realized } = useSuspenseQuery(demoRealizedQuery());
  const { data: openRows } = useSuspenseQuery(openDemoTradesQuery());
  const { data: recentRows } = useSuspenseQuery(recentClosedQuery("demo"));

  const [symbol, setSymbol] = useState<Symbol>("XAUUSD");
  const [timeframe, setTimeframe] = useState<Timeframe>("1m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartError, setChartError] = useState<string | null>(null);
  const [tickers, setTickers] = useLivePrices();
  const [closing, setClosing] = useState<Set<string>>(new Set());
  const closingRef = useRef<Set<string>>(new Set());
  const ticket = useOrderTicket(symbol);
  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;

  /** Saves a chart picture to the trade's journal entry. Never blocks trading. */
  const snapshot = async (tradeId: string, label: "entry" | "exit") => {
    try {
      await new Promise((r) => setTimeout(r, 60));
      const blob = await captureRef.current?.();
      if (!blob) return;
      const path = await uploadTradeScreenshot(tradeId, label, blob);
      await addTradeScreenshots(tradeId, [path]);
    } catch (e) {
      console.warn("Chart screenshot not saved", e);
    }
  };

  // Chart history + live stream for the selected market.
  useEffect(() => {
    let alive = true;
    setCandles([]);
    setChartError(null);
    fetchCandles(symbol, timeframe, { limit: 500 })
      .then((c) => alive && setCandles(c))
      .catch((e) => alive && setChartError(e.message));
    const unsub = subscribeCandles(symbol, timeframe, (c) => {
      if (!alive) return;
      setCandles((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        if (!last) return prev;
        if (c.time === last.time) return [...prev.slice(0, -1), c];
        if (c.time > last.time) return [...prev, c];
        return prev;
      });
      setTickers((prev) => {
        const cur = prev[symbol];
        return cur ? { ...prev, [symbol]: { ...cur, price: c.close } } : prev;
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [symbol, timeframe, setTickers]);

  const positions = useMemo(() => openRows.map(toPosition), [openRows]);
  const prices = useMemo(
    () => ({ XAUUSD: tickers.XAUUSD?.price ?? null, BTCUSD: tickers.BTCUSD?.price ?? null }),
    [tickers],
  );

  const floating = positions.reduce((sum, p) => {
    const px = prices[p.symbol];
    return px == null ? sum : sum + calcPnl(p.symbol, p.side, p.entry_price, px, p.lots);
  }, 0);
  const balance = Number(profile.starting_balance) + realized;
  const equity = balance + floating;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["trades"] }),
      qc.invalidateQueries({ queryKey: ["demo-realized"] }),
    ]);

  const doClose = async (p: PositionView, price: number, reason: CloseReason) => {
    if (closingRef.current.has(p.id)) return;
    closingRef.current.add(p.id);
    setClosing(new Set(closingRef.current));
    const pnl = calcPnl(p.symbol, p.side, p.entry_price, price, p.lots);
    try {
      if (p.symbol === symbolRef.current) void snapshot(p.id, "exit");
      await closeTrade(p.id, { exit_price: price, exit_time: new Date().toISOString(), pnl, close_reason: reason });
      await refresh();
      const label = reason === "stop_loss" ? "Stop loss hit" : reason === "take_profit" ? "Take profit hit" : "Position closed";
      toast[pnl >= 0 ? "success" : "error"](`${label} · ${p.symbol} ${formatMoney(pnl, true)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not close position");
    } finally {
      closingRef.current.delete(p.id);
      setClosing(new Set(closingRef.current));
    }
  };

  // Stop loss / take profit watcher on every price tick.
  useEffect(() => {
    for (const p of positions) {
      const px = prices[p.symbol];
      if (px == null) continue;
      const hit = checkExit({ side: p.side, stopLoss: p.stop_loss, takeProfit: p.take_profit }, { high: px, low: px });
      if (hit) void doClose(p, hit.price, hit.reason);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prices, positions]);

  const placeOrder = async (o: OrderRequest) => {
    const price = prices[symbol];
    if (price == null) throw new Error("No live price yet");
    const row = await openTrade({
      mode: "demo",
      symbol,
      timeframe,
      side: o.side,
      lots: o.lots,
      entry_price: price,
      stop_loss: o.stopLoss,
      take_profit: o.takeProfit,
      entry_time: new Date().toISOString(),
      tags: o.tags,
    });
    await qc.invalidateQueries({ queryKey: ["trades", "open-demo"] });
    void snapshot(row.id, "entry");
    toast.success(`${o.side === "buy" ? "Bought" : "Sold"} ${o.lots} ${symbol} @ ${price.toFixed(2)}`);
  };

  const lines: ChartLine[] = useMemo(
    () =>
      positions
        .filter((p) => p.symbol === symbol)
        .flatMap((p) => {
          return positionChartLines({ ...p, entryPrice: p.entry_price, stopLoss: p.stop_loss, takeProfit: p.take_profit });
        })
        .concat(ticket.previewLines),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [positions, symbol, ticket.sl, ticket.tp],
  );

  /** Dragging an SL/TP line: moves the order ticket level, or updates the open position. */
  const onLineDrag = async (line: ChartLine, price: number) => {
    if (line.preview) return ticket.onPreviewDrag(line, price);
    const p = positions.find((x) => x.id === line.positionId);
    const px = p && prices[p.symbol];
    if (!p || px == null || (line.kind !== "sl" && line.kind !== "tp")) return;
    const err = levelError(p.side, line.kind, price, px);
    if (err) return void toast.error(err);
    const levels = {
      stop_loss: line.kind === "sl" ? price : p.stop_loss,
      take_profit: line.kind === "tp" ? price : p.take_profit,
    };
    qc.setQueryData(openDemoTradesQuery().queryKey, (rows) => rows?.map((r) => (r.id === p.id ? { ...r, ...levels } : r)));
    try {
      await updateTradeLevels(p.id, levels);
      toast.success(`${line.kind === "sl" ? "Stop loss" : "Take profit"} moved to ${price.toFixed(INSTRUMENTS[p.symbol].digits)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not move level");
    }
    await qc.invalidateQueries({ queryKey: ["trades", "open-demo"] });
  };

  const recent: ClosedView[] = recentRows.map((t) => ({
    ...toPosition(t),
    exit_price: Number(t.exit_price),
    pnl: Number(t.pnl),
    close_reason: t.close_reason,
    exit_time: t.exit_time,
  }));

  const onLineRemove = async (line: ChartLine) => {
    if (line.preview) {
      if (line.kind === "sl") ticket.setSl("");
      if (line.kind === "tp") ticket.setTp("");
      return;
    }
    const p = positions.find((x) => x.id === line.positionId);
    if (!p) return;
    if (line.kind === "buy" || line.kind === "sell") {
      const px = prices[p.symbol];
      if (px != null) await doClose(p, px, "manual");
      return;
    }
    try {
      await updateTradeLevels(p.id, {
        stop_loss: line.kind === "sl" ? null : p.stop_loss,
        take_profit: line.kind === "tp" ? null : p.take_profit,
      });
      await qc.invalidateQueries({ queryKey: ["trades", "open-demo"] });
      toast.success(`${line.kind === "sl" ? "Stop loss" : "Take profit"} removed`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not remove level");
    }
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <SymbolBar
        symbol={symbol}
        onSymbol={setSymbol}
        timeframe={timeframe}
        onTimeframe={setTimeframe}
        tickers={tickers}
        right={
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Radio className="h-3.5 w-3.5 text-buy" /> Live
          </span>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_320px]">
        <div className="relative min-h-[360px]">
          <PriceChart
            candles={candles}
            viewKey={`${symbol}-${timeframe}`}
            timeframe={timeframe}
            lines={lines}
            digits={INSTRUMENTS[symbol].digits}
            drawingsKey={`demo:${symbol}`}
            pick={ticket.pick}
            onPick={ticket.onPick}
            onLineDrag={onLineDrag}
            onLineRemove={(line) => void onLineRemove(line)}
            currentPrice={prices[symbol]}
            captureRef={captureRef}
          />
          {candles.length === 0 && (
            <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
              {chartError ?? "Loading chart…"}
            </div>
          )}
          {symbol === "XAUUSD" && (
            <div className="pointer-events-none absolute bottom-8 left-3 text-[11px] text-muted-foreground">
              Gold priced from the PAXG live feed (tracks spot gold, trades 24/7)
            </div>
          )}
        </div>
        <aside className="space-y-4 overflow-y-auto border-l bg-panel p-4">
          <div className="grid grid-cols-2 gap-2">
            <StatTile label="Balance" value={formatMoney(balance)} />
            <StatTile label="Equity" value={formatMoney(equity)} />
            <StatTile label="Floating P&L" value={formatMoney(floating, true)} tone={toneOf(floating)} className="col-span-2" />
          </div>
          <OrderPanel symbol={symbol} price={prices[symbol]} balance={balance} ticket={ticket} onSubmit={placeOrder} />
          <p className="text-xs text-muted-foreground">
            Drag SL / TP lines on the chart to move them. Stop loss and take profit are watched while this page is open.
          </p>
        </aside>
      </div>
      <div className="h-64 shrink-0 overflow-y-auto border-t bg-panel">
        <Tabs defaultValue="open">
          <div className="flex items-center justify-between border-b px-3">
            <TabsList className="bg-transparent">
              <TabsTrigger value="open">Open positions ({positions.length})</TabsTrigger>
              <TabsTrigger value="history">Recent history</TabsTrigger>
            </TabsList>
            <Link to="/review" className="text-xs text-primary hover:underline">Open monthly review →</Link>
          </div>
          <TabsContent value="open" className="mt-0">
            <PositionsTable
              positions={positions}
              prices={prices}
              closing={closing}
              onClose={(id) => {
                const p = positions.find((x) => x.id === id);
                const px = p && prices[p.symbol];
                if (p && px != null) void doClose(p, px, "manual");
              }}
            />
          </TabsContent>
          <TabsContent value="history" className="mt-0">
            <ClosedTable trades={recent} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
