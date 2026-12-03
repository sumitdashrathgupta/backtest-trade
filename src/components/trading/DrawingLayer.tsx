import { useId, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi, Logical } from "lightweight-charts";
import type { Candle } from "@/lib/market";
import {
  FIB_RATIOS,
  createDrawing,
  measureStats,
  positionDrawingStats,
  type ChartPoint,
  type Drawing,
  type DrawingTool,
  type DrawingStyle,
} from "@/lib/drawings";
import { drawingAnchors, logicalAtTime } from "@/lib/drawing-geometry";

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
  palette: Record<DrawingStyle["color"], string>;
  selectedId: string | null;
  defaultStyle: DrawingStyle;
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

  const times = candles.map((c) => c.time);

  const xAtTime = (time: number): number | null => {
    if (!chart) return null;
    return chart
      .timeScale()
      .logicalToCoordinate(logicalAtTime(times, time, barMs / 1000) as Logical);
  };
  const xy = (p: ChartPoint): XY | null => {
    if (!series) return null;
    const x = xAtTime(p.time);
    const y = series.priceToCoordinate(p.price);
    return x == null || y == null ? null : { x, y };
  };

  const renderDrawing = (d: Drawing, preview = false): ReactNode => {
    const color = props.palette[d.style?.color ?? "primary"];
    const strokeWidth = d.style?.width ?? 2;
    const strokeDasharray =
      preview || d.style?.dash === "dashed"
        ? "6 4"
        : d.style?.dash === "dotted"
          ? "2 4"
          : undefined;
    const line = (a: XY, b: XY, dashed = false, arrow = false) => (
      <line
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? "5 4" : strokeDasharray}
        markerEnd={arrow ? `url(#${markerId})` : undefined}
        vectorEffect="non-scaling-stroke"
      />
    );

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
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    if (d.type === "hline") return null; // Rendered as a draggable chart price line.
    const a = xy(d.a);
    const b = xy(d.b);
    if (!a || !b) return null;

    if (d.type === "long" || d.type === "short") {
      const c = xy(d.c);
      if (!c) return null;
      const x = Math.min(a.x, b.x);
      const w = Math.max(1, Math.abs(b.x - a.x));
      const stats = positionDrawingStats(d);
      const label = (y: number, text: string, fill: string) => (
        <text
          x={x + w / 2}
          y={Math.max(14, Math.min(height - 32, y))}
          textAnchor="middle"
          fill={fill}
          fontSize={10}
          fontFamily="JetBrains Mono, monospace"
        >
          {text}
        </text>
      );
      return (
        <g>
          <rect
            x={x}
            y={Math.min(a.y, b.y)}
            width={w}
            height={Math.abs(a.y - b.y)}
            fill={props.palette.buy}
            fillOpacity={0.2}
            stroke={props.palette.buy}
            strokeWidth={strokeWidth}
            strokeDasharray={strokeDasharray}
          />
          <rect
            x={x}
            y={Math.min(a.y, c.y)}
            width={w}
            height={Math.abs(a.y - c.y)}
            fill={props.palette.sell}
            fillOpacity={0.2}
            stroke={props.palette.sell}
            strokeWidth={strokeWidth}
            strokeDasharray={strokeDasharray}
          />
          {line({ x, y: a.y }, { x: x + w, y: a.y })}
          {label(
            b.y - 7,
            `TP ${d.b.price.toFixed(digits)} · ${stats.reward.toFixed(digits)}`,
            props.palette.buy,
          )}
          {label(
            c.y + 15,
            `SL ${d.c.price.toFixed(digits)} · ${stats.risk.toFixed(digits)}`,
            props.palette.sell,
          )}
          {label(
            a.y - 7,
            `${d.type === "long" ? "Long" : "Short"} ${d.a.price.toFixed(digits)} · R:R ${stats.ratio.toFixed(2)}`,
            props.palette.foreground,
          )}
        </g>
      );
    }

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
            strokeWidth={strokeWidth}
            strokeDasharray={d.type === "measure" || dash ? "5 4" : strokeDasharray}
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

  if (preview) preview = { ...preview, style: props.defaultStyle };
  const selected = drawings.find((d) => d.id === props.selectedId);
  let handles = selected
    ? drawingAnchors(selected)
        .map(xy)
        .filter((p): p is XY => p != null)
    : [];
  if (selected?.type === "hline") {
    const y = series?.priceToCoordinate(selected.price);
    if (y != null) handles = [{ x: width / 2, y }];
  }
  if (selected?.type === "vline") {
    const x = xAtTime(selected.time);
    if (x != null) handles = [{ x, y: height / 2 }];
  }

  return (
    <svg
      ref={props.svgRef}
      data-version={props.version}
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-hidden"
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
          <path d="M0,0 L8,4 L0,8 Z" fill="context-stroke" />
        </marker>
      </defs>
      {drawings.map((d) => (
        <g key={d.id}>{renderDrawing(d)}</g>
      ))}
      {preview && <g opacity={0.75}>{renderDrawing(preview, true)}</g>}
      {handles.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={4}
          fill={props.palette.foreground}
          stroke={color}
          strokeWidth={2}
        />
      ))}
    </svg>
  );
}
