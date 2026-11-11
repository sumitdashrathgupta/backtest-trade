import { cn } from "@/lib/utils";

export function StatTile({
  label,
  value,
  tone,
  className,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "up" | "down" | "neutral";
  className?: string;
}) {
  return (
    <div className={cn("rounded-md border bg-card px-3 py-2", className)}>
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("num mt-0.5 text-base font-semibold", tone === "up" && "text-buy", tone === "down" && "text-sell")}>
        {value}
      </div>
    </div>
  );
}

export const toneOf = (n: number | null | undefined): "up" | "down" | "neutral" =>
  n == null || n === 0 ? "neutral" : n > 0 ? "up" : "down";
