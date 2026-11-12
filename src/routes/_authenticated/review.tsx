import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download, NotebookPen } from "lucide-react";
import { StatTile, toneOf } from "@/components/trading/StatTile";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, formatPrice, type Symbol } from "@/lib/instruments";
import { dailyPnl, dayKey, monthRange, summarize } from "@/lib/trading";
import { monthTradesQuery, updateTradeNotes, type TradeRow } from "@/lib/trades-api";
import { cn } from "@/lib/utils";

const currentMonth = () => {
  const now = new Date();
  return monthRange(now.getFullYear(), now.getMonth());
};

export const Route = createFileRoute("/_authenticated/review")({
  loader: async ({ context }) => {
    const { start, end } = currentMonth();
    await context.queryClient.ensureQueryData(monthTradesQuery(start.toISOString(), end.toISOString()));
  },
  head: () => ({
    meta: [
      { title: "Monthly review — Aurum Terminal" },
      { name: "description", content: "Review every demo and backtest trade by month: P&L, win rate, daily calendar and journal." },
      { property: "og:title", content: "Monthly review — Aurum Terminal" },
      { property: "og:description", content: "Review every demo and backtest trade by month: P&L, win rate, daily calendar and journal." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Review,
});

type ModeFilter = "all" | "demo" | "backtest";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const REASON: Record<string, string> = { manual: "Manual", stop_loss: "Stop loss", take_profit: "Take profit" };

interface Row {
  id: string;
  mode: string;
  symbol: Symbol;
  side: "buy" | "sell";
  lots: number;
  entry: number;
  exit: number;
  pnl: number;
  reason: string;
  closed_at: string;
  entry_time: string;
  timeframe: string;
  notes: string;
}

const toRow = (t: TradeRow): Row => ({
  id: t.id,
  mode: t.mode,
  symbol: t.symbol as Symbol,
  side: t.side as "buy" | "sell",
  lots: Number(t.lots),
  entry: Number(t.entry_price),
  exit: Number(t.exit_price),
  pnl: Number(t.pnl ?? 0),
  reason: t.close_reason ?? "manual",
  closed_at: t.closed_at ?? t.created_at,
  entry_time: t.entry_time,
  timeframe: t.timeframe,
  notes: t.notes ?? "",
});

function Review() {
  const today = new Date();
  const [ym, setYm] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [mode, setMode] = useState<ModeFilter>("all");
  const [day, setDay] = useState<string | null>(null);
  const { start, end } = monthRange(ym.y, ym.m);

  const { data = [], isFetching } = useQuery({
    ...monthTradesQuery(start.toISOString(), end.toISOString()),
    placeholderData: keepPreviousData,
  });

  const rows = useMemo(() => data.map(toRow).filter((r) => mode === "all" || r.mode === mode), [data, mode]);
  const summary = summarize(rows);
  const daily = dailyPnl(rows);
  const journal = day ? rows.filter((r) => dayKey(new Date(r.closed_at)) === day) : rows;

  const shift = (d: number) => {
    const next = new Date(ym.y, ym.m + d, 1);
    setYm({ y: next.getFullYear(), m: next.getMonth() });
    setDay(null);
  };

  const monthLabel = start.toLocaleString("en-US", { month: "long", year: "numeric" });
  const isFuture = new Date(ym.y, ym.m + 1, 1) > today;

  // Calendar cells, weeks starting Monday.
  const lead = (start.getDay() + 6) % 7;
  const daysInMonth = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const keyFor = (d: number) => dayKey(new Date(ym.y, ym.m, d));

  // Cumulative P&L curve by day.
  const curve = useMemo(() => {
    let run = 0;
    return Object.keys(daily)
      .sort()
      .map((k) => {
        run += daily[k]!.pnl;
        return { day: Number(k.slice(8)), pnl: Math.round(run * 100) / 100 };
      });
  }, [daily]);

  const bySymbol = (["XAUUSD", "BTCUSD"] as Symbol[]).map((s) => ({ symbol: s, ...summarize(rows.filter((r) => r.symbol === s)) }));
  const byMode = (["demo", "backtest"] as const).map((m) => ({ mode: m, ...summarize(rows.filter((r) => r.mode === m)) }));

  const exportCsv = () => {
    const head = ["closed_at", "mode", "symbol", "timeframe", "side", "lots", "entry", "exit", "reason", "pnl", "notes"];
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = rows.map((r) =>
      [r.closed_at, r.mode, r.symbol, r.timeframe, r.side, r.lots, r.entry, r.exit, REASON[r.reason] ?? r.reason, r.pnl, r.notes].map(esc).join(","),
    );
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `trades-${dayKey(start).slice(0, 7)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" onClick={() => shift(-1)} aria-label="Previous month">
            <ChevronLeft />
          </Button>
          <h1 className="min-w-48 text-center text-2xl font-semibold">{monthLabel}</h1>
          <Button variant="outline" size="icon" onClick={() => shift(1)} disabled={isFuture} aria-label="Next month">
            <ChevronRight />
          </Button>
        </div>
        {isFetching && <span className="text-xs text-muted-foreground">Updating…</span>}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border p-0.5">
            {(["all", "demo", "backtest"] as ModeFilter[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "rounded px-3 py-1 text-sm capitalize transition-colors",
                  m === mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m === "all" ? "All trades" : m}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={rows.length === 0}>
            <Download /> CSV
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">
        <StatTile label="Net P&L" value={formatMoney(summary.net, true)} tone={toneOf(summary.net)} className="col-span-2" />
        <StatTile label="Trades" value={summary.count} />
        <StatTile label="Win rate" value={summary.count ? `${summary.winRate.toFixed(1)}%` : "—"} />
        <StatTile label="Profit factor" value={summary.profitFactor == null ? "—" : summary.profitFactor.toFixed(2)} />
        <StatTile label="Avg win" value={formatMoney(summary.avgWin)} tone={summary.avgWin ? "up" : "neutral"} />
        <StatTile label="Avg loss" value={formatMoney(summary.avgLoss)} tone={summary.avgLoss ? "down" : "neutral"} />
        <StatTile label="Best / worst" value={<span className="text-sm">{formatMoney(summary.best, true)} / {formatMoney(summary.worst, true)}</span>} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className="rounded-lg border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Daily results</h2>
          <div className="grid grid-cols-[repeat(7,1fr)_auto] gap-1.5 text-xs">
            {WEEKDAYS.map((w) => (
              <div key={w} className="px-1 text-muted-foreground">{w}</div>
            ))}
            <div className="px-1 text-right text-muted-foreground">Week</div>
            {weeks.map((week, wi) => {
              const weekPnl = week.reduce<number>((s, d) => s + (d ? daily[keyFor(d)]?.pnl ?? 0 : 0), 0);
              const weekHas = week.some((d) => d && daily[keyFor(d)]);
              return (
                <div key={wi} className="contents">
                  {week.map((d, di) => {
                    if (!d) return <div key={di} />;
                    const k = keyFor(d);
                    const info = daily[k];
                    const selected = day === k;
                    return (
                      <button
                        key={di}
                        type="button"
                        onClick={() => setDay(selected ? null : k)}
                        className={cn(
                          "flex h-16 flex-col justify-between rounded-md border p-1.5 text-left transition-colors hover:border-primary",
                          info && info.pnl > 0 && "border-buy/40 bg-buy/15",
                          info && info.pnl < 0 && "border-sell/40 bg-sell/15",
                          info && info.pnl === 0 && "bg-secondary",
                          selected && "ring-2 ring-primary",
                        )}
                      >
                        <span className="text-muted-foreground">{d}</span>
                        {info && (
                          <span>
                            <span className={cn("num block font-semibold", info.pnl > 0 ? "text-buy" : info.pnl < 0 ? "text-sell" : "")}>
                              {formatMoney(info.pnl, true)}
                            </span>
                            <span className="text-[10px] text-muted-foreground">{info.count} trade{info.count > 1 ? "s" : ""}</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                  <div className={cn("num flex items-center justify-end px-1 font-semibold", weekPnl > 0 ? "text-buy" : weekPnl < 0 ? "text-sell" : "text-muted-foreground")}>
                    {weekHas ? formatMoney(weekPnl, true) : "—"}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="space-y-6">
          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Cumulative P&L</h2>
            {curve.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No closed trades this month.</p>
            ) : (
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={curve} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="pnlFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.4} />
                        <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} />
                    <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} width={60} tickFormatter={(v: number) => `$${v}`} />
                    <Tooltip
                      contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 }}
                      labelFormatter={(d) => `Day ${d}`}
                      formatter={(v: number) => [formatMoney(v, true), "Total"]}
                    />
                    <Area type="monotone" dataKey="pnl" stroke="var(--primary)" strokeWidth={2} fill="url(#pnlFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Breakdown</h2>
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 text-left font-medium" />
                  <th className="pb-2 text-right font-medium">Trades</th>
                  <th className="pb-2 text-right font-medium">Win rate</th>
                  <th className="pb-2 text-right font-medium">Net</th>
                </tr>
              </thead>
              <tbody>
                {[...bySymbol.map((b) => ({ label: b.symbol, ...b })), ...byMode.map((b) => ({ label: b.mode === "demo" ? "Demo" : "Backtest", ...b }))].map((b) => (
                  <tr key={b.label} className="border-t">
                    <td className="py-1.5 font-medium">{b.label}</td>
                    <td className="num py-1.5 text-right">{b.count}</td>
                    <td className="num py-1.5 text-right">{b.count ? `${b.winRate.toFixed(0)}%` : "—"}</td>
                    <td className={cn("num py-1.5 text-right font-semibold", b.net > 0 ? "text-buy" : b.net < 0 ? "text-sell" : "")}>{formatMoney(b.net, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>

      <section className="rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            <NotebookPen className="h-4 w-4" /> Journal {day ? `· ${new Date(`${day}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "· whole month"}
          </h2>
          {day && (
            <Button variant="ghost" size="sm" onClick={() => setDay(null)}>Show whole month</Button>
          )}
        </div>
        {journal.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No closed trades {day ? "on this day" : "this month"} yet.</p>
        ) : (
          <ul className="divide-y">
            {journal.map((r) => (
              <JournalItem key={r.id} row={r} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function JournalItem({ row }: { row: Row }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState(row.notes);
  const [saved, setSaved] = useState(row.notes);

  const save = async () => {
    if (notes === saved) return;
    try {
      await updateTradeNotes(row.id, notes);
      setSaved(notes);
      await qc.invalidateQueries({ queryKey: ["trades", "month"] });
      toast.success("Note saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save note");
    }
  };

  const when = new Date(row.closed_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <li className="grid gap-3 px-4 py-3 md:grid-cols-[1fr_1.2fr]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="num w-28 text-xs text-muted-foreground">{when}</span>
        <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] uppercase tracking-wider text-muted-foreground">{row.mode}</span>
        <span className="font-medium">{row.symbol}</span>
        <span className={cn("font-semibold uppercase", row.side === "buy" ? "text-buy" : "text-sell")}>{row.side} {row.lots}</span>
        <span className="num text-muted-foreground">
          {formatPrice(row.symbol, row.entry)} → {formatPrice(row.symbol, row.exit)}
        </span>
        <span className="text-xs text-muted-foreground">{REASON[row.reason] ?? row.reason} · {row.timeframe}</span>
        <span className={cn("num ml-auto font-semibold", row.pnl > 0 ? "text-buy" : row.pnl < 0 ? "text-sell" : "")}>{formatMoney(row.pnl, true)}</span>
      </div>
      <Textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={save}
        placeholder="Why did you take this trade? What did you learn?"
        rows={2}
        className="min-h-0 resize-y text-sm"
        aria-label={`Notes for ${row.symbol} ${row.side} trade`}
      />
    </li>
  );
}
