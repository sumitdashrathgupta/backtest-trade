import type { Side, Symbol } from "./instruments";
import { calcPnl } from "./trading";

export interface ChartLine {
  price: number;
  kind: "buy" | "sell" | "sl" | "tp";
  title: string;
  positionId?: string;
  preview?: boolean;
  trade?: { symbol: Symbol; side: Side; lots: number; entry: number };
}

export function positionChartLines(p: {
  id: string; symbol: Symbol; side: Side; lots: number;
  entryPrice: number; stopLoss: number | null; takeProfit: number | null;
}): ChartLine[] {
  const trade = { symbol: p.symbol, side: p.side, lots: p.lots, entry: p.entryPrice };
  const shared = { positionId: p.id, trade };
  const lines: ChartLine[] = [{ ...shared, price: p.entryPrice, kind: p.side, title: p.side.toUpperCase() }];
  if (p.stopLoss != null) lines.push({ ...shared, price: p.stopLoss, kind: "sl", title: "SL" });
  if (p.takeProfit != null) lines.push({ ...shared, price: p.takeProfit, kind: "tp", title: "TP" });
  return lines;
}

/** Entry badges show floating P&L; SL/TP badges show P&L if that level fills. */
export function chartLinePnl(line: ChartLine, currentPrice: number | null): number | null {
  if (!line.trade) return null;
  const exit = line.kind === "sl" || line.kind === "tp" ? line.price : currentPrice;
  if (exit == null) return null;
  const t = line.trade;
  return calcPnl(t.symbol, t.side, t.entry, exit, t.lots);
}