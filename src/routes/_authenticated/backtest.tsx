import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FastForward, Pause, Play, SkipForward, Square } from "lucide-react";
import { PriceChart, type ChartLine, type ChartMarker } from "@/components/trading/PriceChart";
import { OrderPanel, useOrderTicket, type OrderRequest } from "@/components/trading/OrderPanel";
import {
  ClosedTable,
  PositionsTable,
  type ClosedView,
  type PositionView,
} from "@/components/trading/PositionsTable";
import { StatTile, toneOf } from "@/components/trading/StatTile";
import { SymbolBar } from "@/components/trading/SymbolBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  canEnterSession,
  canRevealSessionBar,
  formatIndiaTime,
  INDIA_TIME_ZONE,
  replaySessionWindow,
  type TradingSessionOption,
} from "@/lib/trading-session";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  INSTRUMENTS,
  TIMEFRAMES,
  barEndMs,
  formatMoney,
  type Symbol,
  type Timeframe,
} from "@/lib/instruments";
import { fetchCandles, type Candle } from "@/lib/market";
import {
  calcPnl,
  dayKey,
  levelError,
  mergeCandles,
  partialSourceTf,
  resolveBar,
  snapToBar,
  splitAtClock,
  summarize,
  type CloseReason,
  type SimPosition,
} from "@/lib/trading";
import {
  profileQuery,
  recentClosedQuery,
  saveClosedTrade,
  uploadTradeScreenshot,
} from "@/lib/trades-api";
import { cn } from "@/lib/utils";
import { positionChartLines } from "@/lib/chart-trade-lines";

export const Route = createFileRoute("/_authenticated/backtest")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(profileQuery()),
      context.queryClient.ensureQueryData(recentClosedQuery("backtest", 30)),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Backtest — TradeScope" },
      {
        name: "description",
        content: "Replay past XAUUSD and BTC charts candle by candle and practise your strategy.",
      },
      { property: "og:title", content: "Backtest — TradeScope" },
      {
        property: "og:description",
        content: "Replay past XAUUSD and BTC charts candle by candle and practise your strategy.",
      },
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
  /** Chart timeframe when the trade was placed (saved to the review). */
  timeframe: Timeframe;
  tags: string[];
  /** Upload of the chart picture taken at entry (storage path, or null if it failed). */
  entryShot: Promise<string | null>;
}

interface BtClosed extends ClosedView {
  entryTime: number;
  exitTime: number;
  timeframe: Timeframe;
  tags: string[];
  entryShot: Promise<string | null>;
}

type Shot = Promise<Blob | null> | null;

interface Session {
  id: string;
  symbol: Symbol;
  option: TradingSessionOption;
  endMs: number | null;
  /** Current chart timeframe; can change mid-replay. */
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
  const [sessionOption, setSessionOption] = useState<TradingSessionOption>("india-evening");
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
  const [switching, setSwitching] = useState(false);
  const activeSymbol = session?.symbol ?? symbol;
  const ticket = useOrderTicket(activeSymbol);
  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null);

  /** Chart picture now, or after the next paint so a just-revealed candle is included. */
  const capture = (afterPaint: boolean): Shot =>
    afterPaint
      ? new Promise((r) =>
          setTimeout(
            () => void (captureRef.current?.() ?? Promise.resolve(null)).then(r, () => r(null)),
            80,
          ),
        )
      : (captureRef.current?.().catch(() => null) ?? null);

  const state = useRef({ bars, cursor, positions, session });
  /** Separate from `state` because `state` is rebuilt on every render. */
  const loadingMore = useRef(false);
  /** Replay time in ms: the end of the latest candle revealed. Never moves backwards, whatever the timeframe. */
  const clockRef = useRef(0);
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
        .then((screenshots) =>
          saveClosedTrade({
            id: r.id,
            tags: r.tags,
            screenshots,
            mode: "backtest",
            symbol: s.symbol,
            timeframe: r.timeframe,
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
          }),
        )
        .then(() => qc.invalidateQueries({ queryKey: ["trades"] }))
        .catch((e) =>
          toast.error(e instanceof Error ? e.message : "Could not save backtest trade"),
        );
    }
  };

  const toClosed = (
    p: BtPosition,
    exitPrice: number,
    exitTime: number,
    reason: CloseReason,
    pnl: number,
  ): BtClosed => ({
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
    timeframe: p.timeframe,
    tags: p.tags,
    entryShot: p.entryShot,
  });

  const step = async () => {
    const st = state.current;
    if (!st.session) return;
    let all = st.bars;
    if (loadingMore.current) return;
    if (st.cursor >= all.length) {
      loadingMore.current = true;
      try {
        const last = all[all.length - 1];
        const more = last
          ? await fetchCandles(st.session.symbol, st.session.timeframe, {
              startTime: last.time * 1000 + 1,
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
        loadingMore.current = false;
      }
    }
    const bar = all[st.cursor];
    if (!bar) return;
    if (!canRevealSessionBar(st.session.timeframe, bar.time, st.session.endMs)) {
      setPlaying(false);
      toast.info(
        clockRef.current >= (st.session.endMs ?? Infinity)
          ? "India session finished at 11:00 PM IST"
          : "Choose a smaller timeframe to replay up to 11:00 PM IST",
      );
      return;
    }
    let nextCursor = st.cursor + 1;
    // The last shown candle was a still-forming larger candle rebuilt after a timeframe switch: replace it with the full one.
    if (all[st.cursor - 1]?.time === bar.time) {
      all = [...all.slice(0, st.cursor - 1), ...all.slice(st.cursor)];
      state.current.bars = all;
      setBars(all);
      nextCursor = st.cursor;
    }
    clockRef.current = Math.max(clockRef.current, barEndMs(st.session.timeframe, bar.time));
    state.current.cursor = nextCursor;
    setCursor(nextCursor);
    if (st.session.endMs != null && clockRef.current >= st.session.endMs) {
      setPlaying(false);
      toast.info("India session finished at 11:00 PM IST");
    }
    const { open, closed: hits } = resolveBar(st.positions, bar);
    if (hits.length) {
      const rows = hits.map((h) =>
        toClosed(h.position, h.price, clockRef.current / 1000, h.reason, h.pnl),
      );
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
    const id = setInterval(() => void stepRef.current(), (SPEEDS[speed] ?? SPEEDS[0])?.ms ?? 1000);
    return () => clearInterval(id);
  }, [playing, speed]);

  const start = async () => {
    const { startMs, endMs } = replaySessionWindow(startDate, sessionOption);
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
      const { shown, upcoming } = splitAtClock(history, timeframe, startMs);
      const forming = upcoming.find((b) => b.time * 1000 < startMs);
      if (forming) {
        const src = partialSourceTf(timeframe, forming.time * 1000, startMs);
        const parts = src
          ? await fetchCandles(symbol, src, {
              startTime: forming.time * 1000,
              endTime: startMs - 1,
              limit: 1000,
            })
          : [];
        const partial = mergeCandles(parts, forming.time);
        if (partial) shown.push(partial);
      }
      const seen = new Set(upcoming.map((b) => b.time));
      const all = [...shown, ...upcoming, ...future.filter((b) => !seen.has(b.time))];
      clockRef.current = startMs;
      setBars(all);
      setCursor(shown.length);
      setPositions([]);
      setClosed([]);
      setEndOfData(false);
      setPlaying(false);
      setSession({ id: crypto.randomUUID(), symbol, timeframe, option: sessionOption, endMs });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load chart history");
    } finally {
      setLoading(false);
    }
  };

  /**
   * Switches the chart timeframe mid-replay without jumping ahead:
   * the new candles stop at the current replay time, and a candle still forming is revealed on the next step.
   */
  const changeTimeframe = async (tf: Timeframe) => {
    const st = state.current;
    const s = st.session;
    if (!s) return setTimeframe(tf);
    if (tf === s.timeframe || loadingMore.current) return;
    const clock = clockRef.current;
    if (!clock) return;
    const wasPlaying = playing;
    setPlaying(false);
    setSwitching(true);
    loadingMore.current = true;
    try {
      const [before, after] = await Promise.all([
        fetchCandles(s.symbol, tf, { endTime: clock - 1, limit: HISTORY_BARS + 1 }),
        fetchCandles(s.symbol, tf, { startTime: clock, limit: 1000 }),
      ]);
      const { shown, upcoming } = splitAtClock(before, tf, clock);
      const seen = new Set(upcoming.map((b) => b.time));
      const future = [...upcoming, ...after.filter((b) => !seen.has(b.time))];
      // A larger candle still forming right now is rebuilt from smaller candles up to the replay time.
      const forming = upcoming.find((b) => b.time * 1000 < clock);
      if (forming) {
        const src = partialSourceTf(tf, forming.time * 1000, clock);
        const parts = src
          ? await fetchCandles(s.symbol, src, {
              startTime: forming.time * 1000,
              endTime: clock - 1,
              limit: 1000,
            })
          : [];
        const partial = mergeCandles(parts, forming.time);
        if (partial) shown.push(partial);
      }
      if (shown.length === 0) {
        toast.error(`Not enough ${tf} history before this point`);
        return;
      }
      const all = [...shown, ...future];
      state.current.bars = all;
      state.current.cursor = shown.length;
      setBars(all);
      setCursor(shown.length);
      setTimeframe(tf);
      const next = { ...s, timeframe: tf };
      state.current.session = next;
      setSession(next);
      setEndOfData(future.length === 0);
      if (wasPlaying && future.length > 0) setPlaying(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load that timeframe");
    } finally {
      loadingMore.current = false;
      setSwitching(false);
    }
  };

  const closePosition = (id: string) => {
    const p = positions.find((x) => x.id === id);
    if (!p || !current || !session) return;
    const pnl = calcPnl(p.symbol, p.side, p.entryPrice, current.close, p.lots);
    const row = toClosed(p, current.close, clockRef.current / 1000, "manual", pnl);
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
        toClosed(
          p,
          current.close,
          clockRef.current / 1000,
          "manual",
          calcPnl(p.symbol, p.side, p.entryPrice, current.close, p.lots),
        ),
      );
      persist(session, rows, capture(false));
    }
    const s = summarize(closed.map((c) => ({ pnl: c.pnl, closed_at: c.exit_time ?? "" })));
    toast.success(`Session ended · ${s.count + positions.length} trades saved to your review`);
    setSession(null);
    clockRef.current = 0;
    setBars([]);
    setCursor(0);
    setPositions([]);
    setClosed([]);
  };

  const placeOrder = async (o: OrderRequest) => {
    if (!current || !session) throw new Error("Start a replay first");
    if (!canEnterSession(clockRef.current, session.endMs))
      throw new Error("India session finished at 11:00 PM IST");
    const p: BtPosition = {
      id: crypto.randomUUID(),
      symbol: session.symbol,
      side: o.side,
      lots: o.lots,
      entryPrice: current.close,
      stopLoss: o.stopLoss,
      takeProfit: o.takeProfit,
      entryTime: clockRef.current / 1000,
      timeframe: session.timeframe,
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
      x.id === p.id
        ? { ...x, ...(line.kind === "sl" ? { stopLoss: level } : { takeProfit: level }) }
        : x,
    );
    state.current.positions = next;
    setPositions(next);
  };

  // Account figures for this session
  const realized = closed.reduce((s, c) => s + c.pnl, 0);
  const floating =
    price == null
      ? 0
      : positions.reduce((s, p) => s + calcPnl(p.symbol, p.side, p.entryPrice, price, p.lots), 0);
  const balance = Number(profile.starting_balance) + realized;
  const stats = summarize(closed.map((c) => ({ pnl: c.pnl, closed_at: c.exit_time ?? "" })));

  const lines: ChartLine[] = useMemo(
    () =>
      positions
        .flatMap((p) => {
          return positionChartLines(p);
        })
        .concat(ticket.previewLines),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [positions, ticket.sl, ticket.tp],
  );

  const markers: ChartMarker[] = useMemo(() => {
    const times = visible.map((b) => b.time);
    const raw: ChartMarker[] = [
      ...positions.map((p) => ({ time: p.entryTime, kind: p.side })),
      ...closed.flatMap((c) => [
        { time: c.entryTime, kind: c.side },
        { time: c.exitTime, kind: "exit" as const, text: formatMoney(c.pnl, true) },
      ]),
    ];
    // Trades placed on another timeframe sit on the candle that contains them.
    return raw.flatMap((m) => {
      const t = snapToBar(times, m.time);
      return t == null ? [] : [{ ...m, time: t }];
    });
  }, [positions, closed, visible]);

  const onLineRemove = (line: ChartLine) => {
    if (line.preview) {
      if (line.kind === "sl") ticket.setSl("");
      if (line.kind === "tp") ticket.setTp("");
      return;
    }
    if (!line.positionId) return;
    if (line.kind === "buy" || line.kind === "sell") return closePosition(line.positionId);
    const next = positions.map((p) => p.id === line.positionId
      ? { ...p, ...(line.kind === "sl" ? { stopLoss: null } : { takeProfit: null }) } : p);
    state.current.positions = next;
    setPositions(next);
  };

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

  const replayTime = session ? `${formatIndiaTime(clockRef.current)} IST` : null;
  const sessionFinished = session != null && !canEnterSession(clockRef.current, session.endMs);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <SymbolBar
        symbol={activeSymbol}
        onSymbol={session ? undefined : setSymbol}
        timeframe={session?.timeframe ?? timeframe}
        onTimeframe={(tf) => void changeTimeframe(tf)}
        right={
          session && (
            <div className="flex items-center gap-2">
              <span className="num hidden text-xs text-muted-foreground md:inline">
                {replayTime}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setPlaying((p) => !p)}
                disabled={endOfData || switching || sessionFinished}
                aria-label={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause /> : <Play />} {playing ? "Pause" : "Play"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void step()}
                disabled={playing || endOfData || switching || sessionFinished}
                aria-label="Next candle"
              >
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
                      i === speed
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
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
      {session && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-session-highlight px-3 py-2 text-xs">
          <span className="flex items-center gap-2 text-session-accent">
            <span className="h-2 w-2 rounded-full bg-session-accent" aria-hidden="true" />
            {session.option === "india-evening"
              ? "India session · 8:00 PM–11:00 PM IST"
              : "All day · India time (IST)"}
          </span>
          <span className="num text-muted-foreground">
            {replayTime}
            {sessionFinished ? " · Session finished" : ""}
          </span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_320px]">
        <div className="relative min-h-[360px]">
          {session ? (
            <PriceChart
              candles={visible}
              viewKey={`${session.id}:${session.timeframe}`}
              timeframe={session.timeframe}
              timeZone={INDIA_TIME_ZONE}
              highlightIndiaSession
              replayIntervalMs={(SPEEDS[speed] ?? SPEEDS[0])?.ms ?? 1000}
              playing={playing}
              lines={lines}
              markers={markers}
              digits={INSTRUMENTS[session.symbol].digits}
              drawingsKey={`backtest:${session.symbol}`}
              pick={ticket.pick}
              onPick={ticket.onPick}
              onLineDrag={onLineDrag}
              onLineRemove={onLineRemove}
              currentPrice={price}
              captureRef={captureRef}
            />
          ) : (
            <div className="grid h-full place-items-center bg-panel p-6">
              <div className="w-full max-w-sm space-y-5 rounded-lg border bg-card p-6">
                <div>
                  <h1 className="text-xl font-semibold">Start a replay</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Choose a market and timeframe above, then pick the day to start from. Candles
                    reveal one at a time, you can switch timeframe at any point without seeing the
                    future, and every trade is saved to your monthly review.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="start"
                    className="text-xs uppercase tracking-wider text-muted-foreground"
                  >
                    Start date
                  </Label>
                  <Input
                    id="start"
                    type="date"
                    value={startDate}
                    max={dayKey(new Date())}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="num"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="trading-session"
                    className="text-xs uppercase tracking-wider text-muted-foreground"
                  >
                    Trading session (IST)
                  </Label>
                  <Select
                    value={sessionOption}
                    onValueChange={(v) => {
                      if (v === "india-evening" || v === "all-day") setSessionOption(v);
                    }}
                  >
                    <SelectTrigger id="trading-session">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="india-evening">India · 8:00 PM–11:00 PM</SelectItem>
                      <SelectItem value="all-day">All day</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Market</span>
                  <span className="font-medium">
                    {symbol} · {TIMEFRAMES.find((t) => t.value === timeframe)?.title}
                  </span>
                </div>
                <Button
                  variant="hero"
                  size="lg"
                  className="w-full"
                  onClick={start}
                  disabled={loading}
                >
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
            <StatTile
              label="Floating P&L"
              value={formatMoney(floating, true)}
              tone={toneOf(floating)}
            />
            <StatTile
              label="Session P&L"
              value={formatMoney(realized, true)}
              tone={toneOf(realized)}
            />
            <StatTile label="Trades" value={stats.count} />
            <StatTile label="Win rate" value={stats.count ? `${stats.winRate.toFixed(0)}%` : "—"} />
          </div>
          <OrderPanel
            symbol={activeSymbol}
            price={session ? price : null}
            balance={balance}
            ticket={ticket}
            disabled={!session || sessionFinished}
            onSubmit={placeOrder}
          />
          <p className="text-xs text-muted-foreground">
            Orders fill at the close of the current candle. If a candle touches both stop loss and
            take profit, the stop loss counts first.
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
              prices={{
                XAUUSD: activeSymbol === "XAUUSD" ? price : null,
                BTCUSD: activeSymbol === "BTCUSD" ? price : null,
              }}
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
