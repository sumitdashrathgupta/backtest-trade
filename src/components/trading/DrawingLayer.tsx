import { useId, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi, Logical, Time } from "lightweight-charts";
import type { Candle } from "@/lib/market";
import {
  FIB_RATIOS,
  createDrawing,
  measureStats,
  type ChartPoint,
  type Drawing,
  type DrawingTool,
} from "@/lib/drawings";

interface XY {
  x: number;
  y: number;
}

interface Props {
  chart: IChartApi | null;
  series: ISeriesApi<"Candlestick"> | null;
  candles: Candle[];
  drawings: Drawing[];
  tool: DrawingTool;
  pending: ChartPoint[];
  hover: ChartPoint | null;
  brushing: ChartPoint[] | null;
  color: string;
  digits: number;
  barMs: number;
  width: number;
  height: number;
  version: number;
  svgRef: RefObject<SVGSVGElement | null>;
}

/** SVG analysis layer. Coordinates are recalculated whenever the chart pans, zooms or updates. */
export function DrawingLayer(props: Props) {
  const { chart, series, candles, drawings, color, digits, barMs, width, height } = props;
  const markerId = `drawing-arrow-${useId().replace(/:/g, "")}`;

  const logicalAt = (time: number): number => {
    if (candles.length === 0) return 0;
    let lo = 0;
    let hi = candles.length - 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if ((candles[mid]?.time ?? 0) < time) lo = mid + 1;
      else hi = mid - 1;
    }
    const right = Math.min(candles.length - 1, Math.max(0, lo));
    const left = Math.max(0, right - 1);
    if (candles[right]?.time === time) return right;
    const lt = candles[left]?.time ?? time;
    const rt = candles[right]?.time ?? time;
    if (time <= (candles[0]?.time ?? time)) return 0;
    if (time >= (candles[candles.length - 1]?.time ?? time)) return candles.length - 1;
    return rt === lt ? left : left + ((time - lt) / (rt - lt)) * (right - left);
  };

  const xAtTime = (time: number): number | null => {
    if (!chart) return null;
    return chart.timeScale().logicalToCoordinate(logicalAt(time) as Logical);
  };
  const xy = (p: ChartPoint): XY | null => {
    if (!series) return null;
    const x = xAtTime(p.time);
    const y = series.priceToCoordinate(p.price);
    return x == null || y == null ? null : { x, y };
  };

  const line = (a: XY, b: XY, dashed = false, arrow = false) => (
    <line
      x1={a.x}
      y1={a.y}
      x2={b.x}
      y2={b.y}
      stroke={color}
      strokeWidth={1.6}
      strokeDasharray={dashed ? "5 4" : undefined}
      markerEnd={arrow ? `url(#${markerId})` : undefined}
      vectorEffect="non-scaling-stroke"
    />
  );

  const renderDrawing = (d: Drawing, preview = false): ReactNode => {
    const dash = preview;
    if (d.type === "vline") {
      const x = xAtTime(d.time);
      return x == null ? null : line({ x, y: 0 }, { x, y: height }, dash);
    }
    if (d.type === "text") {
      const p = xy(d.at);
      return p ? (
        <text
          x={p.x + 5}
          y={p.y - 6}
          fill={color}
          fontSize={12}
          fontFamily="IBM Plex Sans, sans-serif"
        >
          {d.text}
        </text>
      ) : null;
    }
    if (d.type === "brush") {
      const points = d.points.map(xy).filter((p): p is XY => p != null);
      if (points.length < 2) return null;
      return (
        <polyline
          points={points.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    if (d.type === "hline") return null; // Rendered as a draggable chart price line.
    const a = xy(d.a);
    const b = xy(d.b);
    if (!a || !b) return null;

    if (d.type === "trend" || d.type === "arrow") return line(a, b, dash, d.type === "arrow");
    if (d.type === "ray") {
      const scale = 1000;
      return line(a, { x: a.x + (b.x - a.x) * scale, y: a.y + (b.y - a.y) * scale }, dash);
    }
    if (d.type === "rect" || d.type === "measure") {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(a.x - b.x);
      const h = Math.abs(a.y - b.y);
      return (
        <g>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={color}
            fillOpacity={d.type === "measure" ? 0.06 : 0.12}
            stroke={color}
            strokeWidth={1.4}
            strokeDasharray={d.type === "measure" || dash ? "5 4" : undefined}
          />
          {d.type === "measure" &&
            (() => {
              const stats = measureStats(d.a, d.b, barMs);
              const label = `${stats.change >= 0 ? "+" : ""}${stats.change.toFixed(digits)} (${stats.percent.toFixed(2)}%) · ${stats.bars} bars`;
              return (
                <text
                  x={x + w / 2}
                  y={Math.max(14, y - 7)}
                  fill={color}
                  fontSize={11}
                  textAnchor="middle"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {label}
                </text>
              );
            })()}
        </g>
      );
    }
    if (d.type === "channel") {
      const c = xy(d.c);
      if (!c || b.x === a.x) return line(a, b, dash);
      const atC = a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x);
      const offset = c.y - atC;
      const a2 = { x: a.x, y: a.y + offset };
      const b2 = { x: b.x, y: b.y + offset };
      return (
        <g>
          <polygon
            points={`${a.x},${a.y} ${b.x},${b.y} ${b2.x},${b2.y} ${a2.x},${a2.y}`}
            fill={color}
            fillOpacity={0.08}
          />
          {line(a, b, dash)}
          {line(a2, b2, dash)}
        </g>
      );
    }
    if (d.type === "fib") {
      const x1 = Math.min(a.x, b.x);
      const x2 = Math.max(a.x, b.x);
      return (
        <g>
          {FIB_RATIOS.map((ratio) => {
            const price = d.a.price + (d.b.price - d.a.price) * ratio;
            const y = series?.priceToCoordinate(price);
            if (y == null) return null;
            return (
              <g key={ratio}>
                {line({ x: x1, y }, { x: x2, y }, dash)}
                <text
                  x={x2 + 4}
                  y={y + 3}
                  fill={color}
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {ratio.toFixed(3)} · {price.toFixed(digits)}
                </text>
              </g>
            );
          })}
        </g>
      );
    }
    return null;
  };

  let preview: Drawing | null = null;
  if (props.brushing && props.brushing.length > 1) {
    preview = { id: "brush-preview", type: "brush", points: props.brushing };
  } else if (
    props.pending.length > 0 &&
    props.hover &&
    props.tool !== "pointer" &&
    props.tool !== "brush"
  ) {
    preview = createDrawing("drawing-preview", props.tool, [...props.pending, props.hover]);
  }

  return (
    <svg
      ref={props.svgRef}
      data-version={props.version}
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-visible"
      width={width}
      height={height}
      viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <marker
          id={markerId}
          markerWidth="8"
          markerHeight="8"
          refX="7"
          refY="4"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path d="M0,0 L8,4 L0,8 Z" fill={color} />
        </marker>
      </defs>
      {drawings.map((d) => (
        <g key={d.id}>{renderDrawing(d)}</g>
      ))}
      {preview && <g opacity={0.75}>{renderDrawing(preview, true)}</g>}
    </svg>
  );
}
