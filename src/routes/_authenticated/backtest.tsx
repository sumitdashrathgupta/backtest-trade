import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FastForward, Pause, Play, SkipForward, Square } from "lucide-react";
import { PriceChart, type ChartLine, type ChartMarker } from "@/components/trading/PriceChart";
import { OrderPanel, useOrderTicket, type OrderRequest } from "@/components/trading/OrderPanel";
import { ClosedTable, PositionsTable, type ClosedView, type PositionView } from "@/components/trading/PositionsTable";
import { StatTile, toneOf } from "@/components/trading/StatTile";
import { SymbolBar } from "@/components/trading/SymbolBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { INSTRUMENTS, formatMoney, timeframeMs, type Symbol, type Timeframe } from "@/lib/instruments";
import { fetchCandles, type Candle } from "@/lib/market";
import { calcPnl, dayKey, levelError, resolveBar, summarize, type CloseReason, type SimPosition } from "@/lib/trading";
import { profileQuery, recentClosedQuery, saveClosedTrade, uploadTradeScreenshot } from "@/lib/trades-api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/backtest")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(profileQuery()),
      context.queryClient.ensureQueryData(recentClosedQuery("backtest", 30)),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Backtest — Aurum Terminal" },
      { name: "description", content: "Replay past XAUUSD and BTC charts candle by candle and practise your strategy." },
      { property: "og:title", content: "Backtest — Aurum Terminal" },
      { property: "og:description", content: "Replay past XAUUSD and BTC charts candle by candle and practise your strategy." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Backtest,
});

const HISTORY_BARS = 150;
const SPEEDS = [
  { label: "1x", ms: 1000 },
  { label: "2x", ms: 500 },
  { label: "5x", ms: 200 },
  { label: "10x", ms: 100 },
  { label: "25x", ms: 40 },
];

interface BtPosition extends SimPosition {
  entryTime: number; // unix seconds of the candle it opened on
  tags: string[];
  /** Upload of the chart picture taken at entry (storage path, or null if it failed). */
  entryShot: Promise<string | null>;
}

interface BtClosed extends ClosedView {
  entryTime: number;
  exitTime: number;
  tags: string[];
  entryShot: Promise<string | null>;
}

type Shot = Promise<Blob | null> | null;

interface Session {
  id: string;
  symbol: Symbol;
  timeframe: Timeframe;
}

const toIso = (sec: number) => new Date(sec * 1000).toISOString();

function defaultStartDate(): string {
  const d = new Date();
  d.setDate(d.getDate() - 14);
  return dayKey(d);
}

function Backtest() {
  const qc = useQueryClient();
  const { data: profile } = useSuspenseQuery(profileQuery());
  const { data: pastRows } = useSuspenseQuery(recentClosedQuery("backtest", 30));

  // Setup
  const [symbol, setSymbol] = useState<Symbol>("XAUUSD");
  const [timeframe, setTimeframe] = useState<Timeframe>("15m");
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [loading, setLoading] = useState(false);

  // Replay
  const [session, setSession] = useState<Session | null>(null);
  const [bars, setBars] = useState<Candle[]>([]);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [positions, setPositions] = useState<BtPosition[]>([]);
  const [closed, setClosed] = useState<BtClosed[]>([]);
  const [endOfData, setEndOfData] = useState(false);
  const activeSymbol = session?.symbol ?? symbol;
  const ticket = useOrderTicket(activeSymbol);
  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null);

  /** Chart picture now, or after the next paint so a just-revealed candle is included. */
  const capture = (afterPaint: boolean): Shot =>
    afterPaint
      ? new Promise((r) => setTimeout(() => void (captureRef.current?.() ?? Promise.resolve(null)).then(r, () => r(null)), 80))
      : (captureRef.current?.().catch(() => null) ?? null);

  const state = useRef({ bars, cursor, positions, session, loadingMore: false });
  state.current = { ...state.current, bars, cursor, positions, session };

  const visible = useMemo(() => bars.slice(0, cursor), [bars, cursor]);
  const current = visible[visible.length - 1];
  const price = current?.close ?? null;

  const persist = (s: Session, rows: BtClosed[], shot: Shot) => {
    for (const r of rows) {
      (async () => {
        const shots: string[] = [];
        const entry = await r.entryShot;
        if (entry) shots.push(entry);
        const blob = await shot;
        if (blob) {
          try {
            shots.push(await uploadTradeScreenshot(r.id, "exit", blob));
          } catch (e) {
            console.warn("Exit screenshot not saved", e);
          }
        }
        return shots;
      })()
        .then((screenshots) => saveClosedTrade({
        id: r.id,
        tags: r.tags,
        screenshots,
        mode: "backtest",
        symbol: s.symbol,
        timeframe: s.timeframe,
        side: r.side,
        lots: r.lots,
        entry_price: r.entry_price,
        stop_loss: r.stop_loss,
        take_profit: r.take_profit,
        entry_time: toIso(r.entryTime),
        exit_price: r.exit_price,
        exit_time: toIso(r.exitTime),
        pnl: r.pnl,
        close_reason: (r.close_reason ?? "manual") as CloseReason,
        session_id: s.id,
      }))
        .then(() => qc.invalidateQueries({ queryKey: ["trades"] }))
        .catch((e) => toast.error(e instanceof Error ? e.message : "Could not save backtest trade"));
    }
  };

  const toClosed = (p: BtPosition, exitPrice: number, exitTime: number, reason: CloseReason, pnl: number): BtClosed => ({
    id: p.id,
    symbol: p.symbol,
    side: p.side,
    lots: p.lots,
    entry_price: p.entryPrice,
    stop_loss: p.stopLoss,
    take_profit: p.takeProfit,
    exit_price: exitPrice,
    pnl,
    close_reason: reason,
    exit_time: toIso(exitTime),
    entryTime: p.entryTime,
    exitTime,
    tags: p.tags,
    entryShot: p.entryShot,
  });

  const step = async () => {
    const st = state.current;
    if (!st.session) return;
    let all = st.bars;
    if (st.cursor >= all.length) {
      if (st.loadingMore) return;
      st.loadingMore = true;
      try {
        const last = all[all.length - 1];
        const more = last
          ? await fetchCandles(st.session.symbol, st.session.timeframe, {
              startTime: last.time * 1000 + timeframeMs(st.session.timeframe),
              limit: 1000,
            })
          : [];
        if (more.length === 0) {
          setPlaying(false);
          setEndOfData(true);
          toast.info("You've reached the latest available candle.");
          return;
        }
        all = [...all, ...more];
        setBars(all);
      } catch (e) {
        setPlaying(false);
        toast.error(e instanceof Error ? e.message : "Could not load more candles");
        return;
      } finally {
        st.loadingMore = false;
      }
    }
    const bar = all[st.cursor];
    if (!bar) return;
    const nextCursor = st.cursor + 1;
    state.current.cursor = nextCursor;
    setCursor(nextCursor);
    const { open, closed: hits } = resolveBar(st.positions, bar);
    if (hits.length) {
      const rows = hits.map((h) => toClosed(h.position, h.price, bar.time, h.reason, h.pnl));
      state.current.positions = open;
      setPositions(open);
      setClosed((prev) => [...rows.reverse(), ...prev]);
      persist(st.session, rows, capture(true));
      for (const r of rows) {
        const label = r.close_reason === "stop_loss" ? "Stop loss hit" : "Take profit hit";
        toast[r.pnl >= 0 ? "success" : "error"](`${label} · ${formatMoney(r.pnl, true)}`);
      }
    }
  };

  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => void stepRef.current(), SPEEDS[speed]!.ms);
    return () => clearInterval(id);
  }, [playing, speed]);

  const start = async () => {
    const startMs = new Date(`${startDate}T00:00:00`).getTime();
    if (!Number.isFinite(startMs) || startMs >= Date.now()) {
      toast.error("Pick a start date in the past");
      return;
    }
    setLoading(true);
    try {
      const [history, future] = await Promise.all([
        fetchCandles(symbol, timeframe, { endTime: startMs - 1, limit: HISTORY_BARS }),
        fetchCandles(symbol, timeframe, { startTime: startMs, limit: 1000 }),
      ]);
      if (future.length === 0) {
        toast.error("No price data from that date. Try a more recent date.");
        return;
      }
      const all = [...history, ...future];
      setBars(all);
      setCursor(Math.max(1, history.length));
      setPositions([]);
      setClosed([]);
      setEndOfData(false);
      setPlaying(false);
      setSession({ id: crypto.randomUUID(), symbol, timeframe });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load chart history");
    } finally {
      setLoading(false);
    }
  };

  const closePosition = (id: string) => {
    const p = positions.find((x) => x.id === id);
    if (!p || !current || !session) return;
    const pnl = calcPnl(p.symbol, p.side, p.entryPrice, current.close, p.lots);
    const row = toClosed(p, current.close, current.time, "manual", pnl);
    const rest = positions.filter((x) => x.id !== id);
    state.current.positions = rest;
    setPositions(rest);
    setClosed((prev) => [row, ...prev]);
    persist(session, [row], capture(false));
  };

  const endSession = () => {
    setPlaying(false);
    if (session && current && positions.length) {
      const rows = positions.map((p) =>
        toClosed(p, current.close, current.time, "manual", calcPnl(p.symbol, p.side, p.entryPrice, current.close, p.lots)),
      );
      persist(session, rows, capture(false));
    }
    const s = summarize(
      closed.map((c) => ({ pnl: c.pnl, closed_at: c.exit_time ?? "" })),
    );
    toast.success(`Session ended · ${s.count + positions.length} trades saved to your review`);
    setSession(null);
    setBars([]);
    setCursor(0);
    setPositions([]);
    setClosed([]);
  };

  const placeOrder = async (o: OrderRequest) => {
    if (!current || !session) throw new Error("Start a replay first");
    const p: BtPosition = {
      id: crypto.randomUUID(),
      symbol: session.symbol,
      side: o.side,
      lots: o.lots,
      entryPrice: current.close,
      stopLoss: o.stopLoss,
      takeProfit: o.takeProfit,
      entryTime: current.time,
      tags: o.tags,
      entryShot: Promise.resolve(null),
    };
    const id = p.id;
    p.entryShot = (async () => {
      const blob = await capture(true);
      return blob ? uploadTradeScreenshot(id, "entry", blob) : null;
    })().catch(() => null);
    setPositions((prev) => [p, ...prev]);
  };

  /** Dragging an SL/TP line: moves the order ticket level, or the open position's level. */
  const onLineDrag = (line: ChartLine, level: number) => {
    if (line.preview) return ticket.onPreviewDrag(line, level);
    const p = positions.find((x) => x.id === line.positionId);
    if (!p || price == null || (line.kind !== "sl" && line.kind !== "tp")) return;
    const err = levelError(p.side, line.kind, level, price);
    if (err) return void toast.error(err);
    const next = positions.map((x) =>
      x.id === p.id ? { ...x, ...(line.kind === "sl" ? { stopLoss: level } : { takeProfit: level }) } : x,
    );
    state.current.positions = next;
    setPositions(next);
  };

  // Account figures for this session
  const realized = closed.reduce((s, c) => s + c.pnl, 0);
  const floating = price == null ? 0 : positions.reduce((s, p) => s + calcPnl(p.symbol, p.side, p.entryPrice, price, p.lots), 0);
  const balance = Number(profile.starting_balance) + realized;
  const stats = summarize(closed.map((c) => ({ pnl: c.pnl, closed_at: c.exit_time ?? "" })));

  const lines: ChartLine[] = useMemo(
    () =>
      positions.flatMap((p) => {
        const out: ChartLine[] = [{ price: p.entryPrice, kind: p.side, title: `${p.side.toUpperCase()} ${p.lots}` }];
        if (p.stopLoss != null) out.push({ price: p.stopLoss, kind: "sl", title: "SL", positionId: p.id });
        if (p.takeProfit != null) out.push({ price: p.takeProfit, kind: "tp", title: "TP", positionId: p.id });
        return out;
      }).concat(ticket.previewLines),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [positions, ticket.sl, ticket.tp],
  );

  const markers: ChartMarker[] = useMemo(
    () => [
      ...positions.map((p) => ({ time: p.entryTime, kind: p.side })),
      ...closed.flatMap((c) => [
        { time: c.entryTime, kind: c.side },
        { time: c.exitTime, kind: "exit" as const, text: formatMoney(c.pnl, true) },
      ]),
    ],
    [positions, closed],
  );

  const positionViews: PositionView[] = positions.map((p) => ({
    id: p.id,
    symbol: p.symbol,
    side: p.side,
    lots: p.lots,
    entry_price: p.entryPrice,
    stop_loss: p.stopLoss,
    take_profit: p.takeProfit,
  }));

  const past: ClosedView[] = pastRows.map((t) => ({
    id: t.id,
    symbol: t.symbol as Symbol,
    side: t.side as "buy" | "sell",
    lots: Number(t.lots),
    entry_price: Number(t.entry_price),
    stop_loss: t.stop_loss == null ? null : Number(t.stop_loss),
    take_profit: t.take_profit == null ? null : Number(t.take_profit),
    exit_price: Number(t.exit_price),
    pnl: Number(t.pnl),
    close_reason: t.close_reason,
    exit_time: t.exit_time,
  }));

  const replayTime = current
    ? new Date(current.time * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
    : null;

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <SymbolBar
        symbol={activeSymbol}
        onSymbol={session ? undefined : setSymbol}
        timeframe={session?.timeframe ?? timeframe}
        onTimeframe={session ? undefined : setTimeframe}
        right={
          session && (
            <div className="flex items-center gap-2">
              <span className="num hidden text-xs text-muted-foreground md:inline">{replayTime}</span>
              <Button size="sm" variant="secondary" onClick={() => setPlaying((p) => !p)} disabled={endOfData} aria-label={playing ? "Pause" : "Play"}>
                {playing ? <Pause /> : <Play />} {playing ? "Pause" : "Play"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void step()} disabled={playing || endOfData} aria-label="Next candle">
                <SkipForward /> Next
              </Button>
              <div className="flex items-center rounded-md border p-0.5">
                <FastForward className="mx-1 h-3.5 w-3.5 text-muted-foreground" />
                {SPEEDS.map((s, i) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setSpeed(i)}
                    className={cn(
                      "num rounded px-1.5 py-1 text-xs transition-colors",
                      i === speed ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <Button size="sm" variant="ghost" onClick={endSession}>
                <Square /> End
              </Button>
            </div>
          )
        }
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_320px]">
        <div className="relative min-h-[360px]">
          {session ? (
            <PriceChart
              candles={visible}
              viewKey={session.id}
              lines={lines}
              markers={markers}
              digits={INSTRUMENTS[session.symbol].digits}
              drawingsKey={`backtest:${session.symbol}`}
              pick={ticket.pick}
              onPick={ticket.onPick}
              onLineDrag={onLineDrag}
              captureRef={captureRef}
            />
          ) : (
            <div className="grid h-full place-items-center bg-panel p-6">
              <div className="w-full max-w-sm space-y-5 rounded-lg border bg-card p-6">
                <div>
                  <h1 className="text-xl font-semibold">Start a replay</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Choose a market and timeframe above, then pick the day to start from. Candles reveal one at a time and every trade is saved to your monthly review.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="start" className="text-xs uppercase tracking-wider text-muted-foreground">Start date</Label>
                  <Input id="start" type="date" value={startDate} max={dayKey(new Date())} onChange={(e) => setStartDate(e.target.value)} className="num" />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Market</span>
                  <span className="font-medium">{symbol} · {timeframe}</span>
                </div>
                <Button variant="hero" size="lg" className="w-full" onClick={start} disabled={loading}>
                  <Play /> {loading ? "Loading candles…" : "Start replay"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-4 overflow-y-auto border-l bg-panel p-4">
          <div className="grid grid-cols-2 gap-2">
            <StatTile label="Balance" value={formatMoney(balance)} />
            <StatTile label="Equity" value={formatMoney(balance + floating)} />
            <StatTile label="Floating P&L" value={formatMoney(floating, true)} tone={toneOf(floating)} />
            <StatTile label="Session P&L" value={formatMoney(realized, true)} tone={toneOf(realized)} />
            <StatTile label="Trades" value={stats.count} />
            <StatTile label="Win rate" value={stats.count ? `${stats.winRate.toFixed(0)}%` : "—"} />
          </div>
          <OrderPanel symbol={activeSymbol} price={session ? price : null} balance={balance} ticket={ticket} disabled={!session} onSubmit={placeOrder} />
          <p className="text-xs text-muted-foreground">
            Orders fill at the close of the current candle. If a candle touches both stop loss and take profit, the stop loss counts first.
          </p>
        </aside>
      </div>

      <div className="h-60 shrink-0 overflow-y-auto border-t bg-panel">
        <Tabs defaultValue="open">
          <div className="border-b px-3">
            <TabsList className="bg-transparent">
              <TabsTrigger value="open">Open positions ({positions.length})</TabsTrigger>
              <TabsTrigger value="session">This session ({closed.length})</TabsTrigger>
              <TabsTrigger value="past">Past backtests</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="open" className="mt-0">
            <PositionsTable
              positions={positionViews}
              prices={{ XAUUSD: activeSymbol === "XAUUSD" ? price : null, BTCUSD: activeSymbol === "BTCUSD" ? price : null }}
              closing={new Set()}
              onClose={closePosition}
            />
          </TabsContent>
          <TabsContent value="session" className="mt-0">
            <ClosedTable trades={closed} />
          </TabsContent>
          <TabsContent value="past" className="mt-0">
            <ClosedTable trades={past} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
