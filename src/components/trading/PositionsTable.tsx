import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatMoney, formatPrice, type Side, type Symbol } from "@/lib/instruments";
import { calcPnl } from "@/lib/trading";
import { cn } from "@/lib/utils";

export interface PositionView {
  id: string;
  symbol: Symbol;
  side: Side;
  lots: number;
  entry_price: number;
  stop_loss: number | null;
  take_profit: number | null;
}

interface Props {
  positions: PositionView[];
  prices: Partial<Record<Symbol, number | null>>;
  onClose: (id: string) => void;
  closing?: Set<string>;
}

export function PositionsTable({ positions, prices, onClose, closing }: Props) {
  if (positions.length === 0) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">No open positions.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs uppercase tracking-wider text-muted-foreground">
          <tr className="border-b">
            {["Symbol", "Side", "Lots", "Entry", "Price", "SL", "TP", "P&L", ""].map((h) => (
              <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => {
            const px = prices[p.symbol];
            const pnl = px != null ? calcPnl(p.symbol, p.side, p.entry_price, px, p.lots) : null;
            return (
              <tr key={p.id} className="border-b last:border-0">
                <td className="px-3 py-2 font-medium">{p.symbol}</td>
                <td className={cn("px-3 py-2 font-semibold uppercase", p.side === "buy" ? "text-buy" : "text-sell")}>{p.side}</td>
                <td className="num px-3 py-2">{p.lots}</td>
                <td className="num px-3 py-2">{formatPrice(p.symbol, p.entry_price)}</td>
                <td className="num px-3 py-2">{formatPrice(p.symbol, px)}</td>
                <td className="num px-3 py-2 text-muted-foreground">{p.stop_loss != null ? formatPrice(p.symbol, p.stop_loss) : "—"}</td>
                <td className="num px-3 py-2 text-muted-foreground">{p.take_profit != null ? formatPrice(p.symbol, p.take_profit) : "—"}</td>
                <td className={cn("num px-3 py-2 font-semibold", pnl == null ? "" : pnl >= 0 ? "text-buy" : "text-sell")}>
                  {formatMoney(pnl, true)}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button size="sm" variant="outline" disabled={closing?.has(p.id)} onClick={() => onClose(p.id)}>
                    <X /> Close
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export interface ClosedView extends PositionView {
  exit_price: number;
  pnl: number;
  close_reason: string | null;
  exit_time: string | null;
}

const REASON: Record<string, string> = { manual: "Manual", stop_loss: "Stop loss", take_profit: "Take profit" };

export function ClosedTable({ trades }: { trades: ClosedView[] }) {
  if (trades.length === 0) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">No closed trades yet.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs uppercase tracking-wider text-muted-foreground">
          <tr className="border-b">
            {["Symbol", "Side", "Lots", "Entry", "Exit", "Reason", "P&L"].map((h) => (
              <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium">{t.symbol}</td>
              <td className={cn("px-3 py-2 font-semibold uppercase", t.side === "buy" ? "text-buy" : "text-sell")}>{t.side}</td>
              <td className="num px-3 py-2">{t.lots}</td>
              <td className="num px-3 py-2">{formatPrice(t.symbol, t.entry_price)}</td>
              <td className="num px-3 py-2">{formatPrice(t.symbol, t.exit_price)}</td>
              <td className="px-3 py-2 text-muted-foreground">{REASON[t.close_reason ?? "manual"]}</td>
              <td className={cn("num px-3 py-2 font-semibold", t.pnl >= 0 ? "text-buy" : "text-sell")}>{formatMoney(t.pnl, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
