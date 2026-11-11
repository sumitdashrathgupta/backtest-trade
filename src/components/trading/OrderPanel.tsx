import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INSTRUMENTS, formatMoney, formatPrice, type Side, type Symbol } from "@/lib/instruments";
import { validateOrder } from "@/lib/trading";

export interface OrderRequest {
  side: Side;
  lots: number;
  stopLoss: number | null;
  takeProfit: number | null;
}

interface Props {
  symbol: Symbol;
  price: number | null;
  disabled?: boolean;
  onSubmit: (o: OrderRequest) => Promise<void> | void;
}

const parseLevel = (v: string) => {
  const n = Number(v);
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
};

export function OrderPanel({ symbol, price, disabled, onSubmit }: Props) {
  const inst = INSTRUMENTS[symbol];
  const [lots, setLots] = useState(String(inst.defaultLots));
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLots(String(INSTRUMENTS[symbol].defaultLots));
    setSl("");
    setTp("");
  }, [symbol]);

  const lotsNum = Number(lots);
  const step = (dir: 1 | -1) => {
    const next = Math.max(inst.minLots, (Number(lots) || 0) + dir * inst.lotStep);
    setLots(String(Number(next.toFixed(3))));
  };

  const submit = async (side: Side) => {
    const order: OrderRequest = { side, lots: lotsNum, stopLoss: parseLevel(sl), takeProfit: parseLevel(tp) };
    const err = validateOrder({ ...order, price: price ?? NaN, minLots: inst.minLots });
    if (err) {
      toast.error(err);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(order);
      setSl("");
      setTp("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Order failed");
    } finally {
      setBusy(false);
    }
  };

  const perMove = Number.isFinite(lotsNum) ? lotsNum * inst.contractSize : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Button variant="sell" size="xl" className="h-16 flex-col gap-0" disabled={disabled || busy || price == null} onClick={() => submit("sell")}>
          <span className="text-xs uppercase tracking-widest opacity-80">Sell</span>
          <span className="num text-base">{formatPrice(symbol, price)}</span>
        </Button>
        <Button variant="buy" size="xl" className="h-16 flex-col gap-0" disabled={disabled || busy || price == null} onClick={() => submit("buy")}>
          <span className="text-xs uppercase tracking-widest opacity-80">Buy</span>
          <span className="num text-base">{formatPrice(symbol, price)}</span>
        </Button>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="lots" className="text-xs uppercase tracking-wider text-muted-foreground">
          Size (lots)
        </Label>
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon" onClick={() => step(-1)} aria-label="Decrease size">
            <Minus />
          </Button>
          <Input id="lots" inputMode="decimal" value={lots} onChange={(e) => setLots(e.target.value)} className="num text-center" />
          <Button type="button" variant="outline" size="icon" onClick={() => step(1)} aria-label="Increase size">
            <Plus />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          1 lot = {inst.contractSize} {inst.unit} · {formatMoney(perMove)} per $1 move
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="sl" className="text-xs uppercase tracking-wider text-muted-foreground">Stop loss</Label>
          <Input id="sl" inputMode="decimal" placeholder="Optional" value={sl} onChange={(e) => setSl(e.target.value)} className="num" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tp" className="text-xs uppercase tracking-wider text-muted-foreground">Take profit</Label>
          <Input id="tp" inputMode="decimal" placeholder="Optional" value={tp} onChange={(e) => setTp(e.target.value)} className="num" />
        </div>
      </div>
    </div>
  );
}
