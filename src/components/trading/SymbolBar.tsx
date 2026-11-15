import { INSTRUMENTS, SYMBOLS, TIMEFRAMES, formatPrice, type Symbol, type Timeframe } from "@/lib/instruments";
import type { Ticker } from "@/lib/market";
import { cn } from "@/lib/utils";

interface Props {
  symbol: Symbol;
  onSymbol?: ((s: Symbol) => void) | undefined;
  timeframe: Timeframe;
  onTimeframe?: ((t: Timeframe) => void) | undefined;
  tickers?: Partial<Record<Symbol, Ticker>>;
  right?: React.ReactNode | undefined;
}

export function SymbolBar({ symbol, onSymbol, timeframe, onTimeframe, tickers, right }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-panel px-4 py-2">
      {SYMBOLS.map((s) => {
        const t = tickers?.[s];
        const chg = t ? ((t.price - t.open24h) / t.open24h) * 100 : null;
        const active = s === symbol;
        return (
          <button
            key={s}
            type="button"
            disabled={!onSymbol}
            onClick={() => onSymbol?.(s)}
            className={cn(
              "flex items-center gap-3 rounded-md border px-3 py-1.5 text-left transition-colors",
              active ? "border-primary bg-accent" : "border-transparent hover:bg-secondary",
              !onSymbol && !active && "hidden",
            )}
          >
            <div>
              <div className="font-display text-sm font-semibold">{s}</div>
              <div className="text-[11px] text-muted-foreground">{INSTRUMENTS[s].label}</div>
            </div>
            {tickers && (
              <div className="text-right">
                <div className="num text-sm">{formatPrice(s, t?.price)}</div>
                <div className={cn("num text-[11px]", chg == null ? "text-muted-foreground" : chg >= 0 ? "text-buy" : "text-sell")}>
                  {chg == null ? "—" : `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`}
                </div>
              </div>
            )}
          </button>
        );
      })}
      <div className="ml-auto flex items-center gap-3">
        {right}
        <div className="flex rounded-md border p-0.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.value}
              type="button"
              disabled={!onTimeframe}
              title={tf.title}
              aria-label={tf.title}
              aria-pressed={tf.value === timeframe}
              onClick={() => onTimeframe?.(tf.value)}
              className={cn(
                "num rounded px-1.5 py-1 text-xs transition-colors",
                tf.value === timeframe ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                !onTimeframe && tf.value !== timeframe && "hidden",
              )}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
