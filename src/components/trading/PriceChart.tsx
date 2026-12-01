import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type {
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  MouseEventParams,
  Time,
} from "lightweight-charts";
import {
  ArrowRight,
  ArrowUpRight,
  Copy,
  ListOrdered,
  Minus,
  MousePointer2,
  MoveVertical,
  Pencil,
  Ruler,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
} from "lucide-react";
import { DrawingLayer } from "@/components/trading/DrawingLayer";
import type { Candle } from "@/lib/market";
import { barEndMs, timeframeMs, type Timeframe } from "@/lib/instruments";
import {
  createDrawing,
  formatCountdown,
  requiredClicks,
  type ChartPoint,
  type Drawing,
  type DrawingTool,
} from "@/lib/drawings";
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

export type { Drawing } from "@/lib/drawings";

interface Props {
  candles: Candle[];
  /** Changing this resets the view (new symbol, timeframe or session). */
  viewKey: string;
  timeframe: Timeframe;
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
  /** Replay countdown uses this step interval instead of the wall-clock candle close. */
  replayIntervalMs?: number;
  playing?: boolean;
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

const TOOLS: { id: DrawingTool; label: string; icon: typeof Minus }[] = [
  { id: "pointer", label: "Pointer / pan chart", icon: MousePointer2 },
  { id: "trend", label: "Trend line", icon: TrendingUp },
  { id: "hline", label: "Horizontal level", icon: Minus },
  { id: "ray", label: "Ray", icon: ArrowRight },
  { id: "vline", label: "Vertical line", icon: MoveVertical },
  { id: "rect", label: "Rectangle", icon: Square },
  { id: "channel", label: "Parallel channel (3 clicks)", icon: Copy },
  { id: "fib", label: "Fibonacci retracement", icon: ListOrdered },
  { id: "brush", label: "Freehand brush (drag)", icon: Pencil },
  { id: "arrow", label: "Arrow", icon: ArrowUpRight },
  { id: "text", label: "Text note", icon: Type },
  { id: "measure", label: "Measure price, percent and bars", icon: Ruler },
];

export function PriceChart({
  candles,
  viewKey,
  timeframe,
  lines = [],
  markers,
  digits = 2,
  drawingsKey,
  pick = null,
  onPick,
  onLineDrag,
  captureRef,
  replayIntervalMs,
  playing = false,
}: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const lwRef = useRef<LW | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const posLinesRef = useRef<{ line: ChartLine; pl: IPriceLine }[]>([]);
  const hLinesRef = useRef<{ id: string; pl: IPriceLine }[]>([]);
  const pendingRef = useRef<ChartPoint[]>([]);
  const hoverRef = useRef<ChartPoint | null>(null);
  const brushingRef = useRef<ChartPoint[] | null>(null);
  const suppressClickRef = useRef(false);
  const dragRef = useRef<DragTarget | null>(null);
  const colorsRef = useRef({ buy: "#3c9", sell: "#e55", primary: "#db3" });
  const prevRef = useRef<{ key: string; len: number; first: number | undefined } | null>(null);
  const readyRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [overlayVersion, setOverlayVersion] = useState(0);

  // Drawings are scoped to a market, not a timeframe, so analysis survives timeframe changes.
  const scope = drawingsKey ? `aurum:drawings:${drawingsKey}` : `view:${viewKey}`;
  const [drawState, setDrawState] = useState<{ scope: string; items: Drawing[] }>({
    scope: "",
    items: [],
  });
  const drawings = useMemo(
    () => (drawState.scope === scope ? drawState.items : []),
    [drawState.scope, drawState.items, scope],
  );
  const [tool, setToolState] = useState<DrawingTool>("pointer");
  const toolRef = useRef<DrawingTool>("pointer");
  const [pendingCount, setPendingCount] = useState(0);
  const [noteText, setNoteText] = useState("Note");
  const noteTextRef = useRef(noteText);
  noteTextRef.current = noteText;

  const redrawRef = useRef<() => void>(() => {});
  redrawRef.current = () => setOverlayVersion((v) => v + 1);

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

  const latest = useRef({
    candles,
    lines,
    markers,
    viewKey,
    drawings,
    pick,
    onPick,
    onLineDrag,
    digits,
    updateDrawings,
  });
  latest.current = {
    candles,
    lines,
    markers,
    viewKey,
    drawings,
    pick,
    onPick,
    onLineDrag,
    digits,
    updateDrawings,
  };

  const round = (p: number) => Number(p.toFixed(latest.current.digits));

  const clearPending = () => {
    pendingRef.current = [];
    hoverRef.current = null;
    brushingRef.current = null;
    setPendingCount(0);
    redrawRef.current();
  };

  const setTool = (t: DrawingTool) => {
    toolRef.current = t;
    setToolState(t);
    clearPending();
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
    const data = candles as unknown as {
      time: Time;
      open: number;
      high: number;
      low: number;
      close: number;
    }[];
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
        if (n > 0)
          chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 140), to: n + 8 });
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
    redrawRef.current();
  };

  const applyDrawingsRef = useRef<() => void>(() => {});
  applyDrawingsRef.current = () => {
    const series = seriesRef.current;
    const lw = lwRef.current;
    if (!series || !lw) return;
    for (const h of hLinesRef.current) series.removePriceLine(h.pl);
    hLinesRef.current = [];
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
      }
    }
    redrawRef.current();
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
      const pointAt = (x: number, y: number): ChartPoint | null => {
        const time = timeAt(x);
        const raw = series.coordinateToPrice(y);
        return time == null || raw == null ? null : { time, price: round(raw) };
      };

      // Clicks: pick an order level, or place a drawing.
      const onClick = (param: MouseEventParams<Time>) => {
        if (!param.point || suppressClickRef.current) return;
        const point = pointAt(param.point.x, param.point.y);
        if (!point) return;
        const L = latest.current;
        if (L.pick && L.onPick) {
          L.onPick(point.price);
          return;
        }
        const t = toolRef.current;
        if (t === "pointer" || t === "brush") return;
        const needed = requiredClicks(t);
        if (needed === 1) {
          const drawing = createDrawing(uid(), t, [point], noteTextRef.current);
          if (drawing) L.updateDrawings((d) => [...d, drawing]);
          setTool("pointer");
          return;
        }
        const previous = pendingRef.current;
        const last = previous[previous.length - 1];
        if (last && last.time === point.time && last.price === point.price) return;
        const points = [...previous, point];
        if (points.length < needed) {
          pendingRef.current = points;
          setPendingCount(points.length);
          redrawRef.current();
          return;
        }
        const drawing = createDrawing(uid(), t, points, noteTextRef.current);
        if (drawing) L.updateDrawings((d) => [...d, drawing]);
        setTool("pointer");
      };
      chart.subscribeClick(onClick);

      // Live preview between the points already clicked and the cursor.
      const onCross = (param: MouseEventParams<Time>) => {
        if (pendingRef.current.length === 0 || !param.point) return;
        const point = pointAt(param.point.x, param.point.y);
        if (!point) return;
        hoverRef.current = point;
        redrawRef.current();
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
          if ((line.positionId || line.preview) && (line.kind === "sl" || line.kind === "tp"))
            consider({ type: "line", line, pl, price: line.price });
        }
        for (const h of hLinesRef.current) {
          const d = latest.current.drawings.find((x) => x.id === h.id);
          if (d?.type === "hline")
            consider({ type: "drawing", id: h.id, pl: h.pl, price: d.price });
        }
        return best;
      };
      let interactive = true;
      const setInteractive = (on: boolean) => {
        if (on === interactive) return;
        interactive = on;
        chart.applyOptions({ handleScroll: on, handleScale: on });
      };
      const localX = (e: MouseEvent) => e.clientX - el.getBoundingClientRect().left;
      const localY = (e: MouseEvent) => e.clientY - el.getBoundingClientRect().top;
      const onMove = (e: MouseEvent) => {
        const brush = brushingRef.current;
        if (brush) {
          const point = pointAt(localX(e), localY(e));
          const last = brush[brush.length - 1];
          if (
            point &&
            (!last ||
              last.time !== point.time ||
              Math.abs(last.price - point.price) >= 1 / 10 ** digits)
          ) {
            brush.push(point);
            redrawRef.current();
          }
          return;
        }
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
        if (toolRef.current === "brush") {
          const point = pointAt(localX(e), localY(e));
          if (!point) return;
          brushingRef.current = [point];
          setInteractive(false);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const hit = findHit(localY(e));
        if (!hit) return;
        dragRef.current = hit;
        e.preventDefault();
        e.stopPropagation();
      };
      const onUp = () => {
        const brush = brushingRef.current;
        if (brush) {
          brushingRef.current = null;
          setInteractive(true);
          suppressClickRef.current = true;
          if (brush.length > 1) {
            latest.current.updateDrawings((d) => [
              ...d,
              { id: uid(), type: "brush", points: brush },
            ]);
          }
          setTool("pointer");
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          return;
        }
        const drag = dragRef.current;
        if (!drag) {
          setInteractive(true);
          return;
        }
        dragRef.current = null;
        if (drag.type === "line") {
          latest.current.onLineDrag?.(drag.line, drag.price);
          applyRef.current();
        } else {
          latest.current.updateDrawings((d) =>
            d.map((x) =>
              x.id === drag.id && x.type === "hline" ? { ...x, price: drag.price } : x,
            ),
          );
        }
      };
      const onLeave = () => {
        if (!dragRef.current && !brushingRef.current) {
          setInteractive(true);
          el.style.cursor = "";
          hoverRef.current = null;
          redrawRef.current();
        }
      };
      el.addEventListener("mousemove", onMove);
      el.addEventListener("mousedown", onDown, true);
      el.addEventListener("mouseleave", onLeave);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      const onRange = () => redrawRef.current();
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      const resizeObserver = new ResizeObserver(() => redrawRef.current());
      resizeObserver.observe(el);
      // Also tracks price-scale changes, which lightweight-charts does not expose as an event.
      const redrawTimer = window.setInterval(() => redrawRef.current(), 100);
      cleanups.push(() => {
        el.removeEventListener("mousemove", onMove);
        el.removeEventListener("mousedown", onDown, true);
        el.removeEventListener("mouseleave", onLeave);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        chart.unsubscribeClick(onClick);
        chart.unsubscribeCrosshairMove(onCross);
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
        resizeObserver.disconnect();
        window.clearInterval(redrawTimer);
      });

      if (captureRef) {
        captureRef.current = async () => {
          const c = chartRef.current;
          if (!c) return null;
          const base = await new Promise<Blob | null>((resolve) =>
            c.takeScreenshot().toBlob(resolve, "image/png"),
          );
          const svg = svgRef.current;
          if (!base || !svg || latest.current.drawings.length === 0) return base;
          try {
            const load = (blob: Blob) =>
              new Promise<HTMLImageElement>((resolve, reject) => {
                const url = URL.createObjectURL(blob);
                const image = new Image();
                image.onload = () => {
                  URL.revokeObjectURL(url);
                  resolve(image);
                };
                image.onerror = () => {
                  URL.revokeObjectURL(url);
                  reject(new Error("Could not capture drawing layer"));
                };
                image.src = url;
              });
            const baseImage = await load(base);
            const copy = svg.cloneNode(true) as SVGSVGElement;
            copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            const overlayBlob = new Blob([new XMLSerializer().serializeToString(copy)], {
              type: "image/svg+xml;charset=utf-8",
            });
            const overlayImage = await load(overlayBlob);
            const canvas = document.createElement("canvas");
            canvas.width = baseImage.naturalWidth;
            canvas.height = baseImage.naturalHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) return base;
            ctx.drawImage(baseImage, 0, 0);
            ctx.drawImage(overlayImage, 0, 0, canvas.width, canvas.height);
            return await new Promise<Blob | null>((resolve) =>
              canvas.toBlob(resolve, "image/jpeg", 0.85),
            );
          } catch {
            return base;
          }
        };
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
      pendingRef.current = [];
      hoverRef.current = null;
      brushingRef.current = null;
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

  // Esc cancels the active tool; Ctrl/Cmd+Z undoes the last drawing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTool("pointer");
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "z" &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault();
        updateDrawings((d) => d.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // Live candle-close clock, or time until the next replay step.
  const [now, setNow] = useState(0);
  const stepStartedRef = useRef(0);
  const lastBar = candles[candles.length - 1];
  const lastBarTime = lastBar?.time;
  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    stepStartedRef.current = Date.now();
  }, [lastBarTime, playing, replayIntervalMs]);
  const countdown =
    now === 0
      ? "--:--"
      : replayIntervalMs != null
        ? playing
          ? formatCountdown(stepStartedRef.current + replayIntervalMs - now)
          : "Paused"
        : lastBar
          ? formatCountdown(barEndMs(timeframe, lastBar.time) - now)
          : "--:--";
  const lastPriceY = ready && lastBar ? seriesRef.current?.priceToCoordinate(lastBar.close) : null;
  const chartHeight = elRef.current?.clientHeight ?? 0;
  const countdownTop =
    lastPriceY == null
      ? 64
      : Math.min(Math.max(48, lastPriceY - 15), Math.max(48, chartHeight - 50));

  const activeLabel = TOOLS.find((t) => t.id === tool)?.label ?? "Drawing";
  const hint = pick
    ? `Click the chart to set your ${pick === "sl" ? "stop loss" : "take profit"}`
    : tool === "pointer"
      ? null
      : tool === "brush"
        ? "Drag on the chart to draw freehand · Esc to cancel"
        : requiredClicks(tool) === 1
          ? tool === "text"
            ? "Click to place your note · Esc to cancel"
            : `Click to place ${activeLabel.toLowerCase()} · Esc to cancel`
          : `Click point ${pendingCount + 1} of ${requiredClicks(tool)} for ${activeLabel.toLowerCase()} · Esc to cancel`;

  return (
    <div className="relative h-full w-full">
      <div
        ref={elRef}
        className={cn("h-full w-full", (tool !== "pointer" || pick) && "cursor-crosshair")}
      />
      <DrawingLayer
        chart={chartRef.current}
        series={seriesRef.current}
        candles={candles}
        drawings={drawings}
        tool={tool}
        pending={pendingRef.current}
        hover={hoverRef.current}
        brushing={brushingRef.current}
        color={colorsRef.current.primary}
        digits={digits}
        barMs={timeframeMs(timeframe)}
        width={elRef.current?.clientWidth ?? 0}
        height={chartHeight}
        version={overlayVersion}
        svgRef={svgRef}
      />
      <div className="absolute left-2 top-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-0.5 overflow-x-auto rounded-md border bg-panel/95 p-0.5 shadow-lg backdrop-blur">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.label}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            onClick={() => setTool(t.id)}
            className={cn(
              "grid h-7 w-7 shrink-0 place-items-center rounded transition-colors",
              tool === t.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" />
          </button>
        ))}
        {tool === "text" && (
          <input
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            aria-label="Note text"
            className="h-7 w-24 shrink-0 rounded bg-secondary px-2 text-xs text-foreground outline-none ring-ring focus:ring-1"
            placeholder="Note text"
          />
        )}
        <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />
        <button
          type="button"
          title="Undo last drawing (Ctrl+Z)"
          aria-label="Undo last drawing"
          disabled={drawings.length === 0}
          onClick={() => updateDrawings((d) => d.slice(0, -1))}
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="Clear drawings"
          aria-label="Clear drawings"
          disabled={drawings.length === 0}
          onClick={() => updateDrawings(() => [])}
          className="grid h-7 w-7 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {hint && (
        <div className="pointer-events-none absolute left-1/2 top-12 z-10 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded-md border border-primary/40 bg-panel/95 px-3 py-1 text-center text-xs text-foreground">
          {hint}
        </div>
      )}
      {lastBar && now > 0 && (
        <div
          role="timer"
          aria-label={
            replayIntervalMs != null ? "Next replay candle countdown" : "Candle close countdown"
          }
          className="num pointer-events-none absolute right-0.5 z-[6] rounded-sm bg-primary px-1.5 py-0.5 text-center text-[10px] font-semibold leading-tight text-primary-foreground shadow-md"
          style={{ top: countdownTop }}
        >
          <div>{lastBar.close.toFixed(digits)}</div>
          <div>{countdown}</div>
        </div>
      )}
    </div>
  );
}
