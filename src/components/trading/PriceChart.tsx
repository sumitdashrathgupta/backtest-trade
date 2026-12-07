import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type {
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  Logical,
  MouseEventParams,
  Time,
} from "lightweight-charts";
import { DrawingLayer } from "@/components/trading/DrawingLayer";
import { DrawingToolbar } from "@/components/trading/DrawingToolbar";
import { SessionHighlight } from "@/components/trading/SessionHighlight";
import { TradeLineLabels } from "@/components/trading/TradeLineLabels";
import type { ChartLine } from "@/lib/chart-trade-lines";
import { toast } from "sonner";
import { Maximize, Minimize } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Candle } from "@/lib/market";
import { barEndMs, timeframeMs, type Timeframe } from "@/lib/instruments";
import {
  createDrawing,
  formatCountdown,
  requiredClicks,
  type ChartPoint,
  type Drawing,
  type DrawingTool,
  DEFAULT_DRAWING_STYLE,
  type DrawingStyle,
} from "@/lib/drawings";
import { hitDrawing, logicalAtTime, moveDrawing, timeAtLogical } from "@/lib/drawing-geometry";
import { cn } from "@/lib/utils";

export type { ChartLine } from "@/lib/chart-trade-lines";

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
  timeZone?: string;
  highlightIndiaSession?: boolean;
  lines?: ChartLine[];
  markers?: ChartMarker[];
  digits?: number;
  /** Saves drawings in this browser under this key. Without it drawings last for the view only. */
  drawingsKey?: string;
  /** When set, the next chart click reports a price for this level. */
  pick?: "sl" | "tp" | null;
  onPick?: (price: number) => void;
  onLineDrag?: (line: ChartLine, price: number) => void;
  onLineRemove?: (line: ChartLine) => void;
  currentPrice?: number | null;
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
  | {
      type: "shape";
      original: Drawing;
      current: Drawing;
      start: ChartPoint;
      handle: number | null;
    };

const HIT_PX = 6;
const uid = () => Math.random().toString(36).slice(2, 10);

export function PriceChart({
  candles,
  viewKey,
  timeframe,
  timeZone,
  highlightIndiaSession = false,
  lines = [],
  markers,
  digits = 2,
  drawingsKey,
  pick = null,
  onPick,
  onLineDrag,
  onLineRemove,
  currentPrice,
  captureRef,
  replayIntervalMs,
  playing = false,
}: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const isFullScreen = fullScreen || expanded;

  useEffect(() => {
    const sync = () => setFullScreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onEscape);
    };
  }, [expanded]);

  const toggleFullScreen = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    if (document.fullscreenElement === frameRef.current) {
      await document.exitFullscreen().catch(() => toast.error("Could not exit full screen"));
      return;
    }
    const frame = frameRef.current;
    if (!frame) return;
    try {
      if (!document.fullscreenEnabled || !frame.requestFullscreen) {
        setExpanded(true);
        return;
      }
      await frame.requestFullscreen();
    } catch {
      setExpanded(true);
    }
  };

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
  useEffect(() => {
    if (!ready || !timeZone) return;
    chartRef.current?.applyOptions({
      localization: {
        timeFormatter: (time: Time) =>
          typeof time === "number"
            ? new Date(time * 1000).toLocaleString("en-US", {
                timeZone,
                dateStyle: "medium",
                timeStyle: "short",
              })
            : String(time),
      },
      timeScale: {
        tickMarkFormatter: (time: Time, type: number) => {
          if (typeof time !== "number") return null;
          const options: Intl.DateTimeFormatOptions =
            type === 0
              ? { year: "numeric" }
              : type === 1
                ? { month: "short" }
                : type === 2
                  ? { day: "numeric", month: "short" }
                  : { hour: "2-digit", minute: "2-digit", hour12: false };
          return new Date(time * 1000).toLocaleString("en-GB", { ...options, timeZone });
        },
      },
    });
  }, [ready, timeZone]);
  const [overlayVersion, setOverlayVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<Drawing | null>(null);
  const [drawingStyle, setDrawingStyle] = useState<DrawingStyle>(DEFAULT_DRAWING_STYLE);
  const styleRef = useRef(drawingStyle);
  styleRef.current = drawingStyle;
  const [magnet, setMagnet] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [locked, setLocked] = useState(false);
  const [stay, setStay] = useState(false);
  const optionsRef = useRef({ magnet, hidden, locked, stay, timeframe });
  optionsRef.current = { magnet, hidden, locked, stay, timeframe };
  const paletteRef = useRef<Record<DrawingStyle["color"], string>>({
    primary: "",
    buy: "",
    sell: "",
    "chart-4": "",
    foreground: "",
  });
  const historyRef = useRef<{ undo: Drawing[][]; redo: Drawing[][] }>({ undo: [], redo: [] });
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved" | "error">("idle");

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
    setSelectedId(null);
    setSaveStatus("idle");
    historyRef.current = { undo: [], redo: [] };
    setHistoryCounts({ undo: 0, redo: 0 });
  }, [scope, drawingsKey]);

  const updateDrawings = (fn: (d: Drawing[]) => Drawing[]) => {
    setSaveStatus("idle");
    setDrawState((s) => {
      const before = s.scope === scope ? s.items : [];
      const items = fn(before);
      historyRef.current.undo.push(before);
      historyRef.current.undo = historyRef.current.undo.slice(-100);
      historyRef.current.redo = [];
      setHistoryCounts({ undo: historyRef.current.undo.length, redo: 0 });
      if (drawingsKey) localStorage.setItem(scope, JSON.stringify(items));
      return { scope, items };
    });
  };

  const historyAction = (direction: "undo" | "redo") => {
    setSaveStatus("idle");
    const h = historyRef.current;
    const next = h[direction].pop();
    if (!next) return;
    h[direction === "undo" ? "redo" : "undo"].push(drawings);
    if (drawingsKey) localStorage.setItem(scope, JSON.stringify(next));
    setDrawState({ scope, items: next });
    setHistoryCounts({ undo: h.undo.length, redo: h.redo.length });
    setSelectedId(null);
  };
  const deleteSelected = () => {
    if (!selectedId) return;
    updateDrawings((ds) => ds.filter((d) => d.id !== selectedId));
    setSelectedId(null);
  };
  const commandsRef = useRef({ historyAction, deleteSelected });
  commandsRef.current = { historyAction, deleteSelected };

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
          lineStyle: l.preview ? lw.LineStyle.Dotted : lw.LineStyle.Solid,
          axisLabelVisible: true,
          title: "",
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
    for (const d of optionsRef.current.hidden ? [] : latest.current.drawings) {
      if (d.type === "hline") {
        hLinesRef.current.push({
          id: d.id,
          pl: series.createPriceLine({
            price: d.price,
            color: paletteRef.current[d.style?.color ?? "primary"],
            lineWidth: d.style?.width ?? 2,
            lineStyle:
              d.style?.dash === "dashed"
                ? lw.LineStyle.Dashed
                : d.style?.dash === "dotted"
                  ? lw.LineStyle.Dotted
                  : lw.LineStyle.Solid,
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
      paletteRef.current = {
        primary: colors.primary,
        buy: colors.buy,
        sell: colors.sell,
        "chart-4": cssColor("--chart-4"),
        foreground: cssColor("--foreground"),
      };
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
        return timeAtLogical(
          cs.map((c) => c.time),
          Math.round(logical),
          timeframeMs(optionsRef.current.timeframe) / 1000,
        );
      };
      const pointAt = (x: number, y: number): ChartPoint | null => {
        const time = timeAt(x);
        const raw = series.coordinateToPrice(y);
        if (time == null || raw == null) return null;
        const candle = latest.current.candles.find((c) => c.time === time);
        const price =
          optionsRef.current.magnet && candle
            ? [candle.open, candle.high, candle.low, candle.close].reduce(
                (best, p) => (Math.abs(p - raw) < Math.abs(best - raw) ? p : best),
                candle.open,
              )
            : raw;
        return { time, price: round(price) };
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
        if (t === "pointer") {
          setSelectedId(null);
          return;
        }
        if (t === "brush") return;
        const needed = requiredClicks(t);
        if (needed === 1) {
          const drawing = createDrawing(uid(), t, [point], noteTextRef.current);
          if (drawing) {
            L.updateDrawings((d) => [...d, { ...drawing, style: styleRef.current }]);
            if (!optionsRef.current.stay) setSelectedId(drawing.id);
          }
          if (optionsRef.current.stay) clearPending();
          else setTool("pointer");
          return;
        }
        const previous = pendingRef.current;
        const last = previous[previous.length - 1];
        if (last && last.time === point.time && last.price === point.price) return;
        const points = [...previous, point];
        if (points.length < needed) {
          pendingRef.current = points;
          redrawRef.current();
          return;
        }
        const drawing = createDrawing(uid(), t, points, noteTextRef.current);
        if (drawing) {
          L.updateDrawings((d) => [...d, { ...drawing, style: styleRef.current }]);
          if (!optionsRef.current.stay) setSelectedId(drawing.id);
        }
        if (optionsRef.current.stay) clearPending();
        else setTool("pointer");
      };
      // Native clicks avoid the chart library's double-click suppression between drawing anchors.
      const onNativeClick = (e: MouseEvent) => {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        if (x >= chart.timeScale().width() || y >= el.clientHeight - 28) return;
        onClick({ point: { x, y }, seriesData: new Map() } as MouseEventParams<Time>);
      };
      el.addEventListener("click", onNativeClick);

      // Live preview between the points already clicked and the cursor.
      const onCross = (param: MouseEventParams<Time>) => {
        if (pendingRef.current.length === 0 || !param.point) return;
        const point = pointAt(param.point.x, param.point.y);
        if (!point) return;
        hoverRef.current = point;
        redrawRef.current();
      };
      chart.subscribeCrosshairMove(onCross);

      // Select/move any drawing body, or resize individual anchor handles.
      const findHit = (x: number, y: number): DragTarget | null => {
        if (toolRef.current !== "pointer" || latest.current.pick) return null;
        let best: DragTarget | null = null;
        let bestDist = HIT_PX;
        const consider = (t: DragTarget) => {
          if (t.type !== "line") return;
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
        if (best) return best;
        if (optionsRef.current.hidden) return null;
        const start = pointAt(x, y);
        if (!start) return null;
        const times = latest.current.candles.map((c) => c.time);
        const project = (p: ChartPoint) => {
          const px = chart
            .timeScale()
            .logicalToCoordinate(
              logicalAtTime(
                times,
                p.time,
                timeframeMs(optionsRef.current.timeframe) / 1000,
              ) as Logical,
            );
          const py = series.priceToCoordinate(p.price);
          return px == null || py == null ? null : { x: px, y: py };
        };
        for (const d of [...latest.current.drawings].reverse()) {
          const handle = hitDrawing(d, { x, y }, project);
          if (handle !== undefined)
            return { type: "shape", original: d, current: d, start, handle };
        }
        return best;
      };
      let interactive = true;
      const setInteractive = (on: boolean) => {
        if (on === interactive) return;
        interactive = on;
        chart.applyOptions({ handleScroll: on, handleScale: on });
      };
      const localX = (e: PointerEvent) => e.clientX - el.getBoundingClientRect().left;
      const localY = (e: PointerEvent) => e.clientY - el.getBoundingClientRect().top;
      const onMove = (e: PointerEvent) => {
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
          if (drag.type === "shape") {
            const point = pointAt(localX(e), localY(e));
            if (!point) return;
            const anchor =
              drag.handle == null
                ? drag.start
                : drag.original.type === "text"
                  ? drag.original.at
                  : "a" in drag.original
                    ? [
                        drag.original.a,
                        drag.original.b,
                        "c" in drag.original ? drag.original.c : undefined,
                      ][drag.handle]
                    : drag.start;
            const base = anchor ?? drag.start;
            drag.current = moveDrawing(
              drag.original,
              { time: point.time - base.time, price: point.price - base.price },
              drag.handle,
            );
            setDragPreview(drag.current);
            const horizontal = hLinesRef.current.find((h) => h.id === drag.original.id);
            if (horizontal && drag.current.type === "hline")
              horizontal.pl.applyOptions({ price: drag.current.price });
            return;
          }
          const p = series.coordinateToPrice(localY(e));
          if (p != null) {
            drag.price = round(p);
            drag.pl.applyOptions({ price: drag.price });
            redrawRef.current();
          }
          return;
        }
        const hit = findHit(localX(e), localY(e));
        setInteractive(toolRef.current === "pointer" && !latest.current.pick && !hit);
        el.style.cursor =
          toolRef.current !== "pointer"
            ? "crosshair"
            : hit?.type === "shape"
              ? hit.original.locked || optionsRef.current.locked
                ? "pointer"
                : hit.handle == null
                  ? "move"
                  : "crosshair"
              : hit
                ? "ns-resize"
                : "";
      };
      const onDown = (e: PointerEvent) => {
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
        const hit = findHit(localX(e), localY(e));
        if (!hit) return;
        if (hit.type === "shape") {
          setSelectedId(hit.original.id);
          suppressClickRef.current = true;
          if (hit.original.locked || optionsRef.current.locked) {
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 100);
            e.preventDefault();
            return;
          }
        }
        dragRef.current = hit;
        setInteractive(false);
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
              { id: uid(), type: "brush", points: brush, style: styleRef.current },
            ]);
          }
          if (optionsRef.current.stay) clearPending();
          else setTool("pointer");
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          return;
        }
        const drag = dragRef.current;
        if (!drag) {
          setInteractive(toolRef.current === "pointer" && !latest.current.pick);
          return;
        }
        dragRef.current = null;
        if (drag.type === "line") {
          latest.current.onLineDrag?.(drag.line, drag.price);
          applyRef.current();
        } else {
          if (JSON.stringify(drag.original) !== JSON.stringify(drag.current))
            latest.current.updateDrawings((ds) =>
              ds.map((d) => (d.id === drag.original.id ? drag.current : d)),
            );
          setDragPreview(null);
        }
        setInteractive(true);
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
      };
      const onLeave = () => {
        if (!dragRef.current && !brushingRef.current) {
          setInteractive(true);
          el.style.cursor = "";
          hoverRef.current = null;
          redrawRef.current();
        }
      };
      el.addEventListener("pointerdown", onDown, true);
      el.addEventListener("mouseleave", onLeave);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      const onRange = () => redrawRef.current();
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      const resizeObserver = new ResizeObserver(() => redrawRef.current());
      resizeObserver.observe(el);
      // Also tracks price-scale changes, which lightweight-charts does not expose as an event.
      const redrawTimer = window.setInterval(() => redrawRef.current(), 100);
      cleanups.push(() => {
        el.removeEventListener("pointerdown", onDown, true);
        el.removeEventListener("mouseleave", onLeave);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        el.removeEventListener("click", onNativeClick);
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
  }, [drawings, ready, hidden]);

  // Esc cancels the active tool; Ctrl/Cmd+Z undoes the last drawing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.closest("input, textarea, select") || e.target.isContentEditable)
      )
        return;
      if (e.key === "Escape") {
        setTool("pointer");
        setSelectedId(null);
      }
      if (e.key === "Delete" || e.key === "Backspace") commandsRef.current.deleteSelected();
      if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        commandsRef.current.historyAction(
          e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo",
        );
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

  const selected = drawings.find((d) => d.id === selectedId);

  return (
    <div
      ref={frameRef}
      className={cn(
        "relative h-full w-full min-w-0 overflow-hidden bg-background [contain:inline-size]",
        expanded && "fixed inset-0 z-[100] h-dvh w-screen",
      )}
    >
      <div
        ref={elRef}
        className={cn(
          "h-full w-full min-w-0 overflow-hidden",
          (tool !== "pointer" || pick) && "cursor-crosshair touch-none",
        )}
      />
      <Button
        variant="outline"
        size="icon"
        className="absolute right-20 top-2 z-[25] h-8 w-8 bg-panel"
        aria-label={isFullScreen ? "Exit full screen" : "Full screen chart"}
        title={isFullScreen ? "Exit full screen" : "Full screen chart"}
        onClick={() => void toggleFullScreen()}
      >
        {isFullScreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
      </Button>
      {highlightIndiaSession && ready && (
        <SessionHighlight
          chart={chartRef.current}
          candles={candles}
          timeframe={timeframe}
          height={chartHeight}
        />
      )}
      <DrawingLayer
        chart={chartRef.current}
        series={seriesRef.current}
        candles={candles}
        drawings={hidden ? [] : drawings.map((d) => (dragPreview?.id === d.id ? dragPreview : d))}
        tool={tool}
        pending={pendingRef.current}
        hover={hoverRef.current}
        brushing={brushingRef.current}
        color={colorsRef.current.primary}
        palette={paletteRef.current}
        selectedId={hidden ? null : selectedId}
        defaultStyle={drawingStyle}
        digits={digits}
        barMs={timeframeMs(timeframe)}
        width={elRef.current?.clientWidth ?? 0}
        height={chartHeight}
        version={overlayVersion}
        svgRef={svgRef}
      />
      {ready && <TradeLineLabels
        lines={lines.map((line) => {
          const drag = dragRef.current;
          return drag?.type === "line" && drag.line.positionId === line.positionId && drag.line.kind === line.kind && drag.line.preview === line.preview
            ? { ...line, price: drag.price } : line;
        })}
        series={seriesRef.current}
        currentPrice={currentPrice ?? lastBar?.close ?? null}
        width={elRef.current?.clientWidth ?? 0}
        height={chartHeight}
        axisWidth={chartRef.current?.priceScale("right").width() ?? 75}
        onRemove={onLineRemove}
        onDrag={(line, event) => {
          if (event.button !== 0 || !onLineDrag) return;
          const target = posLinesRef.current.find((item) => item.line.positionId === line.positionId && item.line.kind === line.kind && item.line.preview === line.preview);
          if (!target) return;
          event.preventDefault();
          event.stopPropagation();
          dragRef.current = { type: "line", line: target.line, pl: target.pl, price: target.line.price };
          chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
        }}
      />}
      <DrawingToolbar
        tool={tool}
        onTool={(t) => {
          setSelectedId(null);
          setHidden(false);
          setTool(t);
        }}
        selected={selected}
        drawings={drawings}
        saveStatus={saveStatus}
        onSave={() => {
          try {
            localStorage.setItem(scope, JSON.stringify(drawings));
            setSaveStatus("saved");
            toast.success("Drawings saved in this browser");
          } catch {
            setSaveStatus("error");
            toast.error("Could not save drawings. Check your browser storage settings.");
          }
        }}
        onSelect={(id) => {
          setSelectedId(id);
          setHidden(false);
          setTool("pointer");
        }}
        style={drawingStyle}
        onStyle={(style) => {
          setDrawingStyle(style);
          if (selectedId)
            updateDrawings((ds) => ds.map((d) => (d.id === selectedId ? { ...d, style } : d)));
        }}
        magnet={magnet}
        onMagnet={() => setMagnet((v) => !v)}
        hidden={hidden}
        onHide={() => setHidden((v) => !v)}
        stay={stay}
        onStay={() => setStay((v) => !v)}
        locked={locked}
        onLock={() => setLocked((v) => !v)}
        onLockSelected={() =>
          updateDrawings((ds) =>
            ds.map((d) => (d.id === selectedId ? { ...d, locked: !d.locked } : d)),
          )
        }
        canUndo={historyCounts.undo > 0}
        canRedo={historyCounts.redo > 0}
        onUndo={() => historyAction("undo")}
        onRedo={() => historyAction("redo")}
        onDelete={deleteSelected}
        onClear={() => {
          updateDrawings(() => []);
          setSelectedId(null);
        }}
        onDuplicate={() => {
          if (!selected) return;
          const copy = {
            ...moveDrawing(selected, { time: timeframeMs(timeframe) / 1000, price: 0 }),
            id: uid(),
            locked: false,
          };
          updateDrawings((ds) => [...ds, copy]);
          setSelectedId(copy.id);
        }}
        noteText={noteText}
        onNoteText={(text) => {
          setNoteText(text);
          if (selected?.type === "text")
            updateDrawings((ds) =>
              ds.map((d) => (d.id === selectedId && d.type === "text" ? { ...d, text } : d)),
            );
        }}
      />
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
