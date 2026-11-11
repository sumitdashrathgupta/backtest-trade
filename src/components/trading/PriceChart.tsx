import { useEffect, useRef } from "react";
import type { IChartApi, IPriceLine, ISeriesApi, ISeriesMarkersPluginApi, Time } from "lightweight-charts";
import type { Candle } from "@/lib/market";

export interface ChartLine {
  price: number;
  kind: "buy" | "sell" | "sl" | "tp";
  title: string;
}

export interface ChartMarker {
  time: number;
  kind: "buy" | "sell" | "exit";
  text?: string;
}

interface Props {
  candles: Candle[];
  /** Changing this resets the view (new symbol, timeframe or session). */
  viewKey: string;
  lines?: ChartLine[];
  markers?: ChartMarker[];
  digits?: number;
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

export function PriceChart({ candles, viewKey, lines = [], markers, digits = 2 }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const lineStyleRef = useRef<{ dashed: number; solid: number }>({ dashed: 2, solid: 0 });
  const colorsRef = useRef({ buy: "#3c9", sell: "#e55", primary: "#db3" });
  const prevRef = useRef<{ key: string; len: number; first: number | undefined } | null>(null);
  const latest = useRef({ candles, lines, markers, viewKey });
  latest.current = { candles, lines, markers, viewKey };
  const readyRef = useRef(false);
  const applyRef = useRef<() => void>(() => {});

  applyRef.current = () => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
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

    // Price lines for open positions.
    for (const l of priceLinesRef.current) series.removePriceLine(l);
    const c = colorsRef.current;
    priceLinesRef.current = lines.map((l) =>
      series.createPriceLine({
        price: l.price,
        color: l.kind === "buy" || l.kind === "tp" ? c.buy : c.sell,
        lineWidth: 1,
        lineStyle: l.kind === "sl" || l.kind === "tp" ? lineStyleRef.current.dashed : lineStyleRef.current.solid,
        axisLabelVisible: true,
        title: l.title,
      }),
    );

    if (markersRef.current) {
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

  useEffect(() => {
    let disposed = false;
    (async () => {
      const lw = await import("lightweight-charts");
      if (disposed || !elRef.current) return;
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
      lineStyleRef.current = { dashed: lw.LineStyle.Dashed, solid: lw.LineStyle.Solid };
      const chart = lw.createChart(elRef.current, {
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
      readyRef.current = true;
      applyRef.current();
    })();
    return () => {
      disposed = true;
      chartRef.current?.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      priceLinesRef.current = [];
      prevRef.current = null;
      readyRef.current = false;
    };
  }, [digits]);

  useEffect(() => {
    if (readyRef.current) applyRef.current();
  }, [candles, lines, markers, viewKey]);

  return <div ref={elRef} className="h-full w-full" />;
}
