import type { IChartApi, Logical } from "lightweight-charts";
import type { Candle } from "@/lib/market";
import { timeframeMs, type Timeframe } from "@/lib/instruments";
import { logicalAtTime, timeAtLogical } from "@/lib/drawing-geometry";
import { replaySessionWindow } from "@/lib/trading-session";

interface Props {
  chart: IChartApi | null;
  candles: Candle[];
  timeframe: Timeframe;
  height: number;
}

/** Time-aligned shading only; it neither changes candles nor exposes future prices. */
export function SessionHighlight({ chart, candles, timeframe, height }: Props) {
  if (!chart || candles.length === 0 || timeframeMs(timeframe) >= 86400_000) return null;
  const scale = chart.timeScale();
  const range = scale.getVisibleLogicalRange();
  if (!range) return null;
  const times = candles.map((c) => c.time);
  const seconds = timeframeMs(timeframe) / 1000;
  const first = timeAtLogical(times, range.from, seconds);
  const last = timeAtLogical(times, range.to, seconds);
  if (first == null || last == null) return null;
  const offset = 5.5 * 3600_000;
  const dayMs = 86400_000;
  const firstDay = Math.floor((first * 1000 + offset) / dayMs) * dayMs;
  const lastDay = Math.floor((last * 1000 + offset) / dayMs) * dayMs;
  const bands: { key: string; x: number; width: number }[] = [];
  for (let day = firstDay; day <= lastDay; day += dayMs) {
    const date = new Date(day).toISOString().slice(0, 10);
    const { startMs, endMs } = replaySessionWindow(date, "india-evening");
    if (endMs == null) continue;
    const left = scale.logicalToCoordinate(
      logicalAtTime(times, startMs / 1000, seconds) as Logical,
    );
    const right = scale.logicalToCoordinate(logicalAtTime(times, endMs / 1000, seconds) as Logical);
    if (left == null || right == null) continue;
    const x = Math.max(0, left);
    const width = Math.min(scale.width(), right) - x;
    if (width > 0) bands.push({ key: date, x, width });
  }
  return (
    <svg
      aria-label="India trading session highlight: 8 PM to 11 PM IST"
      className="pointer-events-none absolute left-0 top-0 z-[3] overflow-hidden"
      width={scale.width()}
      height={Math.max(0, height - scale.height())}
    >
      {bands.map((band) => (
        <g key={band.key}>
          <rect
            x={band.x}
            y={0}
            width={band.width}
            height="100%"
            className="fill-session-highlight"
          />
          <line
            x1={band.x}
            x2={band.x}
            y1={0}
            y2="100%"
            className="stroke-session-accent"
            strokeDasharray="4 4"
          />
          <line
            x1={band.x + band.width}
            x2={band.x + band.width}
            y1={0}
            y2="100%"
            className="stroke-session-accent"
            strokeDasharray="4 4"
          />
          {band.width >= 145 && (
            <text
              x={band.x + band.width / 2}
              y={20}
              textAnchor="middle"
              className="fill-session-accent font-mono text-[10px]"
            >
              8 PM–11 PM IST
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
