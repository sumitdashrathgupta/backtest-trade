import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type {
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  MouseEventParams,
  Time,
} from "lightweight-charts";
import { Minus, MousePointer2, Trash2, TrendingUp, Undo2 } from "lucide-react";
import type { Candle } from "@/lib/market";
import { cn } from "@/lib/utils";

export interface ChartLine {
  price: number;
  kind: "buy" | "sell" | "sl" | "tp";
  title: string;
  /** Open position this level belongs to. SL/TP lines with an id (or preview lines) can be dragged. */
  positionId?: string;
  /** Not-yet-placed order level (drawn dotted). */
  preview?: boolean;
}

export interface ChartMarker {
  time: number;
  kind: "buy" | "sell" | "exit";
  text?: string;
}

interface Point {
  time: number;
  price: number;
}

export type Drawing =
  | { id: string; type: "hline"; price: number }
  | { id: string; type: "trend"; a: Point; b: Point };

type Tool = "pointer" | "hline" | "trend";

interface Props {
  candles: Candle[];
  /** Changing this resets the view (new symbol, timeframe or session). */
  viewKey: string;
  lines?: ChartLine[];
  markers?: ChartMarker[];
  digits?: number;
  /** Saves drawings in this browser under this key. Without it drawings last for the view only. */
  drawingsKey?: string;
  /** When set, the next chart click reports a price for this level. */
  pick?: "sl" | "tp" | null;
  onPick?: (price: number) => void;
  onLineDrag?: (line: ChartLine, price: number) => void;
  captureRef?: MutableRefObject<(() => Promise<Blob | null>) | null>;
}

/** Resolves a CSS color token (oklch) to rgb() the chart canvas understands. */
function cssColor(name: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx || !raw) return "#888";
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

type LW = typeof import("lightweight-charts");
type DragTarget =
  | { type: "line"; line: ChartLine; pl: IPriceLine; price: number }
  | { type: "drawing"; id: string; pl: IPriceLine; price: number };

const HIT_PX = 6;
const uid = () => Math.random().toString(36).slice(2, 10);

export function PriceChart({
  candles,
  viewKey,
  lines = [],
  markers,
  digits = 2,
  drawingsKey,
  pick = null,
  onPick,
  onLineDrag,
  captureRef,
}: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const lwRef = useRef<LW | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const posLinesRef = useRef<{ line: ChartLine; pl: IPriceLine }[]>([]);
  const hLinesRef = useRef<{ id: string; pl: IPriceLine }[]>([]);
  const trendsRef = useRef<ISeriesApi<"Line">[]>([]);
  const previewRef = useRef<ISeriesApi<"Line"> | null>(null);
  const pendingRef = useRef<Point | null>(null);
  const dragRef = useRef<DragTarget | null>(null);
  const colorsRef = useRef({ buy: "#3c9", sell: "#e55", primary: "#db3" });
  const prevRef = useRef<{ key: string; len: number; first: number | undefined } | null>(null);
  const readyRef = useRef(false);
  const [ready, setReady] = useState(false);

  // Drawings, scoped to the storage key (or the current view when not persisted).
  const scope = drawingsKey ? `aurum:drawings:${drawingsKey}` : `view:${viewKey}`;
  const [drawState, setDrawState] = useState<{ scope: string; items: Drawing[] }>({ scope: "", items: [] });
  const drawings = drawState.scope === scope ? drawState.items : [];
  const [tool, setToolState] = useState<Tool>("pointer");
  const toolRef = useRef<Tool>("pointer");
  const [pendingTrend, setPendingTrend] = useState(false);

  useEffect(() => {
    let items: Drawing[] = [];
    if (drawingsKey) {
      try {
        items = JSON.parse(localStorage.getItem(scope) ?? "[]") as Drawing[];
      } catch {
        items = [];
      }
    }
    setDrawState({ scope, items });
  }, [scope, drawingsKey]);

  const updateDrawings = (fn: (d: Drawing[]) => Drawing[]) => {
    setDrawState((s) => {
      const items = fn(s.scope === scope ? s.items : []);
      if (drawingsKey) localStorage.setItem(scope, JSON.stringify(items));
      return { scope, items };
    });
  };

  const latest = useRef({ candles, lines, markers, viewKey, drawings, pick, onPick, onLineDrag, digits, updateDrawings });
  latest.current = { candles, lines, markers, viewKey, drawings, pick, onPick, onLineDrag, digits, updateDrawings };

  const round = (p: number) => Number(p.toFixed(latest.current.digits));

  const clearPreview = () => {
    pendingRef.current = null;
    setPendingTrend(false);
    if (previewRef.current && chartRef.current) chartRef.current.removeSeries(previewRef.current);
    previewRef.current = null;
  };

  const setTool = (t: Tool) => {
    toolRef.current = t;
    setToolState(t);
    clearPreview();
  };

  const applyRef = useRef<() => void>(() => {});
  applyRef.current = () => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const lw = lwRef.current;
    if (!chart || !series || !lw) return;
    const { candles, lines, markers, viewKey } = latest.current;

    // Candles: incremental update when possible, full reset otherwise.
    const prev = prevRef.current;
    const data = candles as unknown as { time: Time; open: number; high: number; low: number; close: number }[];
    if (
      prev &&
      prev.key === viewKey &&
      candles.length > 0 &&
      prev.first === candles[0]?.time &&
      (candles.length === prev.len || candles.length === prev.len + 1)
    ) {
      const lastBar = data[data.length - 1];
      if (lastBar) series.update(lastBar);
    } else {
      series.setData(data);
      if (!prev || prev.key !== viewKey) {
        const n = candles.length;
        if (n > 0) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 140), to: n + 8 });
      }
    }
    prevRef.current = { key: viewKey, len: candles.length, first: candles[0]?.time };

    // Position and order-preview levels (left alone while one is being dragged).
    if (!dragRef.current) {
      for (const l of posLinesRef.current) series.removePriceLine(l.pl);
      const c = colorsRef.current;
      posLinesRef.current = lines.map((l) => ({
        line: l,
        pl: series.createPriceLine({
          price: l.price,
          color: l.kind === "buy" || l.kind === "tp" ? c.buy : c.sell,
          lineWidth: 1,
          lineStyle: l.preview
            ? lw.LineStyle.Dotted
            : l.kind === "sl" || l.kind === "tp"
              ? lw.LineStyle.Dashed
              : lw.LineStyle.Solid,
          axisLabelVisible: true,
          title: l.title,
        }),
      }));
    }

    if (markersRef.current) {
      const c = colorsRef.current;
      const sorted = [...(markers ?? [])].sort((a, b) => a.time - b.time);
      markersRef.current.setMarkers(
        sorted.map((m) => ({
          time: m.time as Time,
          position: m.kind === "sell" ? "aboveBar" : m.kind === "buy" ? "belowBar" : "inBar",
          shape: m.kind === "buy" ? "arrowUp" : m.kind === "sell" ? "arrowDown" : "circle",
          color: m.kind === "buy" ? c.buy : m.kind === "sell" ? c.sell : c.primary,
          ...(m.text ? { text: m.text } : {}),
        })),
      );
    }
  };

  const addTrendSeries = (a: Point, b: Point, dotted: boolean) => {
    const chart = chartRef.current!;
    const lw = lwRef.current!;
    const s = chart.addSeries(lw.LineSeries, {
      color: colorsRef.current.primary,
      lineWidth: 2,
      lineStyle: dotted ? lw.LineStyle.Dashed : lw.LineStyle.Solid,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      pointMarkersVisible: true,
      autoscaleInfoProvider: () => null,
    });
    const pts = [a, b].sort((x, y) => x.time - y.time);
    s.setData(pts.map((p) => ({ time: p.time as Time, value: p.price })));
    return s;
  };

  const applyDrawingsRef = useRef<() => void>(() => {});
  applyDrawingsRef.current = () => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const lw = lwRef.current;
    if (!chart || !series || !lw) return;
    for (const h of hLinesRef.current) series.removePriceLine(h.pl);
    for (const t of trendsRef.current) chart.removeSeries(t);
    hLinesRef.current = [];
    trendsRef.current = [];
    for (const d of latest.current.drawings) {
      if (d.type === "hline") {
        hLinesRef.current.push({
          id: d.id,
          pl: series.createPriceLine({
            price: d.price,
            color: colorsRef.current.primary,
            lineWidth: 1,
            lineStyle: lw.LineStyle.LargeDashed,
            axisLabelVisible: true,
            title: "",
          }),
        });
      } else if (d.a.time !== d.b.time) {
        trendsRef.current.push(addTrendSeries(d.a, d.b, false));
      }
    }
  };

  useEffect(() => {
    let disposed = false;
    const el = elRef.current;
    const cleanups: (() => void)[] = [];
    (async () => {
      const lw = await import("lightweight-charts");
      if (disposed || !el) return;
      lwRef.current = lw;
      const colors = {
        bg: cssColor("--chart-bg"),
        grid: cssColor("--chart-grid"),
        text: cssColor("--muted-foreground"),
        border: cssColor("--border"),
        buy: cssColor("--buy"),
        sell: cssColor("--sell"),
        primary: cssColor("--primary"),
      };
      colorsRef.current = colors;
      const chart = lw.createChart(el, {
        autoSize: true,
        layout: {
          background: { type: lw.ColorType.Solid, color: colors.bg },
          textColor: colors.text,
          fontFamily: "JetBrains Mono, monospace",
          fontSize: 11,
        },
        grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
        rightPriceScale: { borderColor: colors.border },
        timeScale: { borderColor: colors.border, timeVisible: true, secondsVisible: false },
        crosshair: { mode: lw.CrosshairMode.Normal },
      });
      const series = chart.addSeries(lw.CandlestickSeries, {
        upColor: colors.buy,
        downColor: colors.sell,
        wickUpColor: colors.buy,
        wickDownColor: colors.sell,
        borderVisible: false,
        priceFormat: { type: "price", precision: digits, minMove: 1 / 10 ** digits },
      });
      chartRef.current = chart;
      seriesRef.current = series;
      if (latest.current.markers) markersRef.current = lw.createSeriesMarkers(series, []);

      const timeAt = (x: number): number | null => {
        const cs = latest.current.candles;
        const logical = chart.timeScale().coordinateToLogical(x);
        if (logical == null || cs.length === 0) return null;
        const idx = Math.min(cs.length - 1, Math.max(0, Math.round(logical)));
        return cs[idx]?.time ?? null;
      };

      // Clicks: pick an order level, or place a drawing.
      const onClick = (param: MouseEventParams<Time>) => {
        if (!param.point) return;
        const raw = series.coordinateToPrice(param.point.y);
        if (raw == null) return;
        const price = round(raw);
        const L = latest.current;
        if (L.pick && L.onPick) {
          L.onPick(price);
          return;
        }
        const t = toolRef.current;
        if (t === "hline") {
          L.updateDrawings((d) => [...d, { id: uid(), type: "hline", price }]);
          setTool("pointer");
        } else if (t === "trend") {
          const time = timeAt(param.point.x);
          if (time == null) return;
          const a = pendingRef.current;
          if (!a) {
            pendingRef.current = { time, price };
            setPendingTrend(true);
          } else if (a.time !== time) {
            L.updateDrawings((d) => [...d, { id: uid(), type: "trend", a, b: { time, price } }]);
            setTool("pointer");
          }
        }
      };
      chart.subscribeClick(onClick);

      // Live preview of a trend line between the first click and the cursor.
      const onCross = (param: MouseEventParams<Time>) => {
        const a = pendingRef.current;
        if (!a || !param.point) return;
        const time = timeAt(param.point.x);
        const raw = series.coordinateToPrice(param.point.y);
        if (time == null || raw == null || time === a.time) return;
        if (previewRef.current) chart.removeSeries(previewRef.current);
        previewRef.current = addTrendSeries(a, { time, price: raw }, true);
      };
      chart.subscribeCrosshairMove(onCross);

      // Dragging stop loss / take profit levels and horizontal drawings.
      const findHit = (y: number): DragTarget | null => {
        if (toolRef.current !== "pointer" || latest.current.pick) return null;
        let best: DragTarget | null = null;
        let bestDist = HIT_PX;
        const consider = (t: DragTarget) => {
          const c = series.priceToCoordinate(t.price);
          if (c == null) return;
          const dist = Math.abs(c - y);
          if (dist <= bestDist) {
            best = t;
            bestDist = dist;
          }
        };
        for (const { line, pl } of posLinesRef.current) {
          if ((line.positionId || line.preview) && (line.kind === "sl" || line.kind === "tp")) consider({ type: "line", line, pl, price: line.price });
        }
        for (const h of hLinesRef.current) {
          const d = latest.current.drawings.find((x) => x.id === h.id);
          if (d?.type === "hline") consider({ type: "drawing", id: h.id, pl: h.pl, price: d.price });
        }
        return best;
      };
      let interactive = true;
      const setInteractive = (on: boolean) => {
        if (on === interactive) return;
        interactive = on;
        chart.applyOptions({ handleScroll: on, handleScale: on });
      };
      const localY = (e: MouseEvent) => e.clientY - el.getBoundingClientRect().top;
      const onMove = (e: MouseEvent) => {
        const drag = dragRef.current;
        if (drag) {
          const p = series.coordinateToPrice(localY(e));
          if (p != null) {
            drag.price = round(p);
            drag.pl.applyOptions({ price: drag.price });
          }
          return;
        }
        const hit = findHit(localY(e));
        setInteractive(!hit);
        el.style.cursor = hit ? "ns-resize" : "";
      };
      const onDown = (e: MouseEvent) => {
        if (e.button !== 0) return;
        const hit = findHit(localY(e));
        if (!hit) return;
        dragRef.current = hit;
        e.preventDefault();
        e.stopPropagation();
      };
      const onUp = () => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        if (drag.type === "line") {
          latest.current.onLineDrag?.(drag.line, drag.price);
          applyRef.current();
        } else {
          latest.current.updateDrawings((d) => d.map((x) => (x.id === drag.id && x.type === "hline" ? { ...x, price: drag.price } : x)));
        }
      };
      const onLeave = () => {
        if (!dragRef.current) {
          setInteractive(true);
          el.style.cursor = "";
        }
      };
      el.addEventListener("mousemove", onMove);
      el.addEventListener("mousedown", onDown, true);
      el.addEventListener("mouseleave", onLeave);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      cleanups.push(() => {
        el.removeEventListener("mousemove", onMove);
        el.removeEventListener("mousedown", onDown, true);
        el.removeEventListener("mouseleave", onLeave);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        chart.unsubscribeClick(onClick);
        chart.unsubscribeCrosshairMove(onCross);
      });

      if (captureRef) {
        captureRef.current = () =>
          new Promise((resolve) => {
            const c = chartRef.current;
            if (!c) return resolve(null);
            c.takeScreenshot().toBlob((b) => resolve(b), "image/jpeg", 0.85);
          });
      }

      readyRef.current = true;
      setReady(true);
      applyRef.current();
      applyDrawingsRef.current();
    })();
    return () => {
      disposed = true;
      for (const c of cleanups) c();
      if (captureRef) captureRef.current = null;
      chartRef.current?.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      posLinesRef.current = [];
      hLinesRef.current = [];
      trendsRef.current = [];
      previewRef.current = null;
      pendingRef.current = null;
      prevRef.current = null;
      readyRef.current = false;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);

  useEffect(() => {
    if (readyRef.current) applyRef.current();
  }, [candles, lines, markers, viewKey]);

  useEffect(() => {
    if (ready) applyDrawingsRef.current();
  }, [drawings, ready]);

  // Esc cancels the active tool.
  useEffect(() => {
    if (tool === "pointer" && !pendingTrend) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setTool("pointer");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, pendingTrend]);

  const hint = pick
    ? `Click the chart to set your ${pick === "sl" ? "stop loss" : "take profit"}`
    : tool === "hline"
      ? "Click to place a horizontal level · Esc to cancel"
      : tool === "trend"
        ? pendingTrend
          ? "Click the second point"
          : "Click the first point of the trend line · Esc to cancel"
        : null;

  const tools: { id: Tool; label: string; icon: typeof Minus }[] = [
    { id: "pointer", label: "Pointer", icon: MousePointer2 },
    { id: "hline", label: "Horizontal level", icon: Minus },
    { id: "trend", label: "Trend line", icon: TrendingUp },
  ];

  return (
    <div className="relative h-full w-full">
      <div ref={elRef} className={cn("h-full w-full", (tool !== "pointer" || pick) && "cursor-crosshair")} />
      <div className="absolute left-2 top-2 z-10 flex items-center gap-0.5 rounded-md border bg-panel/90 p-0.5 backdrop-blur">
        {tools.map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.label}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            onClick={() => setTool(t.id)}
            className={cn(
              "grid h-7 w-7 place-items-center rounded transition-colors",
              tool === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" />
          </button>
        ))}
        <span className="mx-0.5 h-5 w-px bg-border" />
        <button
          type="button"
          title="Undo last drawing"
          aria-label="Undo last drawing"
          disabled={drawings.length === 0}
          onClick={() => updateDrawings((d) => d.slice(0, -1))}
          className="grid h-7 w-7 place-items-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="Clear drawings"
          aria-label="Clear drawings"
          disabled={drawings.length === 0}
          onClick={() => updateDrawings(() => [])}
          className="grid h-7 w-7 place-items-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {hint && (
        <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-md border border-primary/40 bg-panel/95 px-3 py-1 text-xs text-foreground">
          {hint}
        </div>
      )}
    </div>
  );
}
