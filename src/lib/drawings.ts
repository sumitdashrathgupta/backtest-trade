export interface ChartPoint {
  time: number;
  price: number;
}

export type DrawingTool =
  | "pointer"
  | "trend"
  | "long"
  | "short"
  | "hline"
  | "ray"
  | "vline"
  | "rect"
  | "channel"
  | "fib"
  | "brush"
  | "arrow"
  | "text"
  | "measure";

export interface DrawingStyle {
  color: "primary" | "buy" | "sell" | "chart-4" | "foreground";
  width: 1 | 2 | 3 | 4;
  dash: "solid" | "dashed" | "dotted";
}

export const DEFAULT_DRAWING_STYLE: DrawingStyle = { color: "primary", width: 2, dash: "solid" };

export type Drawing = (
  | { id: string; type: "hline"; price: number }
  | { id: string; type: "vline"; time: number }
  | {
      id: string;
      type: "trend" | "ray" | "rect" | "fib" | "arrow" | "measure";
      a: ChartPoint;
      b: ChartPoint;
    }
  | { id: string; type: "channel"; a: ChartPoint; b: ChartPoint; c: ChartPoint }
  | { id: string; type: "long" | "short"; a: ChartPoint; b: ChartPoint; c: ChartPoint }
  | { id: string; type: "brush"; points: ChartPoint[] }
  | { id: string; type: "text"; at: ChartPoint; text: string }
) & { style?: DrawingStyle; locked?: boolean };

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export function requiredClicks(tool: DrawingTool): number {
  if (tool === "channel") return 3;
  if (["trend", "long", "short", "ray", "rect", "fib", "arrow", "measure"].includes(tool)) return 2;
  return 1;
}

export function createDrawing(
  id: string,
  tool: Exclude<DrawingTool, "pointer" | "brush">,
  points: ChartPoint[],
  text = "Note",
): Drawing | null {
  const a = points[0];
  const b = points[1];
  const c = points[2];
  if (!a) return null;
  if (tool === "hline") return { id, type: "hline", price: a.price };
  if (tool === "vline") return { id, type: "vline", time: a.time };
  if (tool === "text") return { id, type: "text", at: a, text: text.trim() || "Note" };
  if (!b) return null;
  if (tool === "long" || tool === "short") {
    const distance = Math.abs(b.price - a.price);
    if (distance === 0) return null;
    const direction = tool === "long" ? 1 : -1;
    return {
      id,
      type: tool,
      a,
      b: { time: b.time, price: a.price + direction * distance },
      c: { time: b.time, price: a.price - direction * distance },
    };
  }
  if (tool === "channel") return c ? { id, type: "channel", a, b, c } : null;
  return { id, type: tool, a, b };
}

export function positionDrawingStats(d: Extract<Drawing, { type: "long" | "short" }>) {
  const reward = Math.abs(d.b.price - d.a.price);
  const risk = Math.abs(d.c.price - d.a.price);
  return { reward, risk, ratio: risk === 0 ? 0 : reward / risk };
}

/** Countdown display: mm:ss below an hour, hh:mm:ss below a day, then days + hh:mm:ss. */
export function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const total = Math.ceil(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${two(hours)}:${two(minutes)}:${two(seconds)}`;
  if (hours > 0) return `${two(hours)}:${two(minutes)}:${two(seconds)}`;
  return `${two(minutes)}:${two(seconds)}`;
}

export function measureStats(a: ChartPoint, b: ChartPoint, barMs: number) {
  const change = b.price - a.price;
  const percent = a.price === 0 ? 0 : (change / Math.abs(a.price)) * 100;
  const bars = Math.max(1, Math.round(Math.abs(b.time - a.time) / (barMs / 1000)) + 1);
  return { change, percent, bars };
}
