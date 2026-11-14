import { useEffect, useState, type KeyboardEvent } from "react";
import { Crosshair, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INSTRUMENTS, formatMoney, formatPrice, type Side, type Symbol } from "@/lib/instruments";
import { lotsForRisk, validateOrder } from "@/lib/trading";
import type { ChartLine } from "@/components/trading/PriceChart";
import { cn } from "@/lib/utils";

export interface OrderRequest {
  side: Side;
  lots: number;
  stopLoss: number | null;
  takeProfit: number | null;
  tags: string[];
}

export const PRESET_TAGS = ["Breakout", "Pullback", "Reversal", "Trend", "Range", "News", "London", "New York", "Asia"];

const parseLevel = (v: string) => {
  const n = Number(v);
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
};

type Sizing = "lots" | "risk";

/** Order ticket state, shared between the order panel and the chart (preview lines, click-to-set). */
export function useOrderTicket(symbol: Symbol) {
  const [lots, setLots] = useState(String(INSTRUMENTS[symbol].defaultLots));
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [pick, setPick] = useState<"sl" | "tp" | null>(null);
  const [sizing, setSizing] = useState<Sizing>("lots");
  const [risk, setRisk] = useState("1");
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    setLots(String(INSTRUMENTS[symbol].defaultLots));
    setSl("");
    setTp("");
    setPick(null);
  }, [symbol]);

  const previewLines: ChartLine[] = [];
  const slNum = parseLevel(sl);
  const tpNum = parseLevel(tp);
  if (slNum != null) previewLines.push({ price: slNum, kind: "sl", title: "New SL", preview: true });
  if (tpNum != null) previewLines.push({ price: tpNum, kind: "tp", title: "New TP", preview: true });

  /** Chart click while picking a level. */
  const onPick = (price: number) => {
    if (pick === "sl") setSl(String(price));
    if (pick === "tp") setTp(String(price));
    setPick(null);
  };

  /** Dragging a dotted "New SL / New TP" line on the chart. */
  const onPreviewDrag = (line: ChartLine, price: number) => {
    if (line.kind === "sl") setSl(String(price));
    if (line.kind === "tp") setTp(String(price));
  };

  return { lots, setLots, sl, setSl, tp, setTp, pick, setPick, sizing, setSizing, risk, setRisk, tags, setTags, previewLines, onPick, onPreviewDrag };
}

export type OrderTicket = ReturnType<typeof useOrderTicket>;

interface Props {
  symbol: Symbol;
  price: number | null;
  /** Account balance used for risk-based sizing. */
  balance: number;
  ticket: OrderTicket;
  disabled?: boolean;
  onSubmit: (o: OrderRequest) => Promise<void> | void;
}

export function OrderPanel({ symbol, price, balance, ticket, disabled, onSubmit }: Props) {
  const inst = INSTRUMENTS[symbol];
  const { lots, setLots, sl, setSl, tp, setTp, pick, setPick, sizing, setSizing, risk, setRisk, tags, setTags } = ticket;
  const [busy, setBusy] = useState(false);
  const [customTag, setCustomTag] = useState("");

  const slNum = parseLevel(sl);
  const riskNum = Number(risk);
  const riskCalc =
    sizing === "risk" && price != null && slNum != null && Number.isFinite(riskNum)
      ? lotsForRisk({ balance, riskPct: riskNum, entry: price, stopLoss: slNum, contractSize: inst.contractSize, minLots: inst.minLots, lotStep: inst.lotStep })
      : null;
  const lotsNum = sizing === "risk" ? (riskCalc?.lots ?? NaN) : Number(lots);

  const step = (dir: 1 | -1) => {
    const next = Math.max(inst.minLots, (Number(lots) || 0) + dir * inst.lotStep);
    setLots(String(Number(next.toFixed(3))));
  };

  const submit = async (side: Side) => {
    if (sizing === "risk") {
      if (slNum == null) return void toast.error("Set a stop loss to size by risk");
      if (!riskCalc || riskCalc.lots === 0) return void toast.error(`Risk too small for the minimum size of ${inst.minLots} lots`);
    }
    const order: OrderRequest = { side, lots: lotsNum, stopLoss: slNum, takeProfit: parseLevel(tp), tags };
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
      setPick(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Order failed");
    } finally {
      setBusy(false);
    }
  };

  const toggleTag = (t: string) => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const addCustom = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const t = customTag.trim().slice(0, 30);
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setCustomTag("");
  };
  const customTags = tags.filter((t) => !PRESET_TAGS.includes(t));

  const perMove = Number.isFinite(lotsNum) ? lotsNum * inst.contractSize : 0;
  const levelInput = (kind: "sl" | "tp", value: string, set: (v: string) => void, label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={kind} className="text-xs uppercase tracking-wider text-muted-foreground">{label}</Label>
      <div className="flex gap-1">
        <Input id={kind} inputMode="decimal" placeholder="Optional" value={value} onChange={(e) => set(e.target.value)} className="num min-w-0" />
        <Button
          type="button"
          size="icon"
          variant={pick === kind ? "default" : "outline"}
          className="shrink-0"
          disabled={disabled}
          aria-label={`Set ${label.toLowerCase()} on the chart`}
          title={`Click the chart to set ${label.toLowerCase()}`}
          onClick={() => setPick(pick === kind ? null : kind)}
        >
          <Crosshair />
        </Button>
      </div>
    </div>
  );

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
        <div className="flex items-center justify-between">
          <Label htmlFor={sizing === "lots" ? "lots" : "risk"} className="text-xs uppercase tracking-wider text-muted-foreground">
            {sizing === "lots" ? "Size (lots)" : "Risk (% of balance)"}
          </Label>
          <div className="flex rounded-md border p-0.5 text-[11px]">
            {(["lots", "risk"] as Sizing[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSizing(m)}
                className={cn("rounded px-2 py-0.5 transition-colors", sizing === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {m === "lots" ? "Lots" : "Risk %"}
              </button>
            ))}
          </div>
        </div>
        {sizing === "lots" ? (
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" onClick={() => step(-1)} aria-label="Decrease size">
              <Minus />
            </Button>
            <Input id="lots" inputMode="decimal" value={lots} onChange={(e) => setLots(e.target.value)} className="num text-center" />
            <Button type="button" variant="outline" size="icon" onClick={() => step(1)} aria-label="Increase size">
              <Plus />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {["0.5", "1", "2"].map((r) => (
              <Button key={r} type="button" size="sm" variant={risk === r ? "default" : "outline"} onClick={() => setRisk(r)} className="num">
                {r}%
              </Button>
            ))}
            <Input id="risk" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} className="num text-center" aria-label="Risk percent" />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {sizing === "risk" ? (
            slNum == null ? (
              "Set a stop loss to work out the size."
            ) : riskCalc && riskCalc.lots > 0 ? (
              <>
                Risking <span className="num text-foreground">{formatMoney(riskCalc.riskUsd)}</span> →{" "}
                <span className="num text-foreground">{riskCalc.lots} lots</span>
              </>
            ) : (
              `Risk too small for the minimum size (${inst.minLots} lots).`
            )
          ) : (
            <>1 lot = {inst.contractSize} {inst.unit} · {formatMoney(perMove)} per $1 move</>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {levelInput("sl", sl, setSl, "Stop loss")}
        {levelInput("tp", tp, setTp, "Take profit")}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs uppercase tracking-wider text-muted-foreground">Setup tags</Label>
        <div className="flex flex-wrap gap-1">
          {[...PRESET_TAGS, ...customTags].map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tags.includes(t)}
              onClick={() => toggleTag(t)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                tags.includes(t) ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground hover:border-primary/50 hover:text-foreground",
              )}
            >
              {t}
              {customTags.includes(t) && <X className="h-3 w-3" />}
            </button>
          ))}
        </div>
        <Input value={customTag} onChange={(e) => setCustomTag(e.target.value)} onKeyDown={addCustom} placeholder="Add your own tag + Enter" className="h-8 text-xs" />
      </div>
    </div>
  );
}
