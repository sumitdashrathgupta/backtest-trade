import type { PointerEvent } from "react";
import type { ISeriesApi } from "lightweight-charts";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chartLinePnl, type ChartLine } from "@/lib/chart-trade-lines";
import { formatMoney } from "@/lib/instruments";
import { cn } from "@/lib/utils";

export function TradeLineLabels({
  lines,
  series,
  currentPrice,
  width,
  height,
  axisWidth,
  onDrag,
  onRemove,
}: {
  lines: ChartLine[];
  series: ISeriesApi<"Candlestick"> | null;
  currentPrice: number | null;
  width: number;
  height: number;
  axisWidth: number;
  onDrag: (line: ChartLine, event: PointerEvent<HTMLDivElement>) => void;
  onRemove?: ((line: ChartLine) => void) | undefined;
}) {
  const labelWidth = width < 500 ? 218 : 238;
  const left = Math.max(52, width - axisWidth - labelWidth - 18);
  let previous = 30;
  const labels = lines
    .flatMap((line) => {
      const y = series?.priceToCoordinate(line.price);
      return y == null || y < 38 || y > height - 35 ? [] : [{ line, y }];
    })
    .sort((a, b) => a.y - b.y)
    .map((item) => {
      const top = Math.max(item.y - 12, previous);
      previous = top + 27;
      return { ...item, top };
    });
  return (
    <div className="pointer-events-none absolute inset-0 z-[7] overflow-hidden">
      {labels.map(({ line, y, top }) => {
        const sell = line.kind === "sl" || line.kind === "sell";
        const pnl = chartLinePnl(line, currentPrice);
        const name =
          line.kind === "sl" ? "stop loss" : line.kind === "tp" ? "take profit" : "position";
        const draggable = line.kind === "sl" || line.kind === "tp";
        return (
          <div key={`${line.positionId ?? "preview"}:${line.kind}`}>
            {Math.abs(top + 12 - y) > 2 && (
              <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
                <path
                  d={`M ${left - 10} ${y} H ${left - 5} V ${top + 12} H ${left}`}
                  fill="none"
                  className={sell ? "stroke-sell" : "stroke-buy"}
                  strokeWidth="1"
                />
              </svg>
            )}
            <div
              className={cn(
                "num pointer-events-auto absolute flex h-6 items-center overflow-hidden rounded-sm border bg-background text-[10px] font-medium touch-none",
                sell ? "border-sell" : "border-buy",
                draggable && "cursor-ns-resize",
              )}
              style={{ left, top, width: labelWidth }}
              onPointerDown={(event) => {
                if (draggable) onDrag(line, event);
              }}
              title={
                draggable
                  ? `Drag ${name} · ${line.price.toFixed(2)}${pnl == null ? "" : ` · ${formatMoney(pnl, true)}`}`
                  : `${line.title} · ${line.price.toFixed(2)}`
              }
            >
              <span
                className={cn(
                  "flex h-full w-9 shrink-0 items-center justify-center border-r",
                  sell ? "border-sell text-sell" : "border-buy text-buy",
                )}
              >
                {line.preview ? line.title.replace("New ", "") : line.title}
              </span>
              <span
                className={cn(
                  "flex h-full w-12 shrink-0 items-center justify-center",
                  sell ? "bg-sell text-sell-foreground" : "bg-buy text-buy-foreground",
                )}
              >
                {line.trade
                  ? `${line.trade.side === "sell" ? "−" : ""}${Number(line.trade.lots.toFixed(3))}`
                  : "New"}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate px-1 text-center",
                  pnl == null ? "text-muted-foreground" : pnl >= 0 ? "text-buy" : "text-sell",
                )}
              >
                {pnl == null ? line.price.toFixed(2) : formatMoney(pnl, true)}
              </span>
              {onRemove && (
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-6 w-6 shrink-0 rounded-none border-l",
                    sell
                      ? "border-sell text-sell hover:bg-sell/15"
                      : "border-buy text-buy hover:bg-buy/15",
                  )}
                  title={draggable ? `Remove ${name}` : "Close position"}
                  aria-label={
                    draggable
                      ? `Remove ${name} ${line.positionId ?? "preview"}`
                      : `Close position ${line.positionId ?? ""}`
                  }
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemove(line);
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
