import { FIB_RATIOS, type ChartPoint, type Drawing } from "./drawings";

export interface XY {
  x: number;
  y: number;
}
export type ProjectPoint = (point: ChartPoint) => XY | null;

/** Interpolate within history and extrapolate beyond it, never clamp future anchors. */
export function logicalAtTime(times: number[], time: number, barSeconds: number): number {
  const first = times[0];
  const last = times[times.length - 1];
  if (first == null || last == null) return 0;
  if (time < first) return (time - first) / barSeconds;
  if (time > last) return times.length - 1 + (time - last) / barSeconds;
  let lo = 0;
  let hi = times.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((times[mid] ?? first) < time) lo = mid + 1;
    else hi = mid - 1;
  }
  const right = times[lo];
  const left = times[lo - 1];
  if (right === time || left == null || right == null) return lo;
  return lo - 1 + (time - left) / (right - left);
}

export function timeAtLogical(times: number[], logical: number, barSeconds: number): number | null {
  const first = times[0];
  const last = times[times.length - 1];
  if (first == null || last == null) return null;
  if (logical < 0) return first + logical * barSeconds;
  if (logical > times.length - 1) return last + (logical - times.length + 1) * barSeconds;
  const index = Math.floor(logical);
  const a = times[index];
  const b = times[index + 1] ?? a;
  return a == null || b == null ? null : a + (b - a) * (logical - index);
}

export function drawingAnchors(d: Drawing): ChartPoint[] {
  if (d.type === "hline" || d.type === "vline") return [];
  if (d.type === "text") return [d.at];
  if (d.type === "brush") return [];
  if (d.type === "channel" || d.type === "long" || d.type === "short") return [d.a, d.b, d.c];
  return [d.a, d.b];
}

export function moveDrawing(d: Drawing, delta: ChartPoint, handle: number | null = null): Drawing {
  const move = (p: ChartPoint, index: number): ChartPoint =>
    handle == null || handle === index
      ? { time: p.time + delta.time, price: p.price + delta.price }
      : p;
  if (d.type === "hline") return { ...d, price: d.price + delta.price };
  if (d.type === "vline") return { ...d, time: d.time + delta.time };
  if (d.type === "text") return { ...d, at: move(d.at, 0) };
  if (d.type === "brush") return { ...d, points: d.points.map((p, i) => move(p, i)) };
  if (d.type === "long" || d.type === "short") {
    if (handle == null) return { ...d, a: move(d.a, 0), b: move(d.b, 1), c: move(d.c, 2) };
    const direction = d.type === "long" ? 1 : -1;
    const epsilon = 0.000001;
    if (handle === 0) {
      const lower = Math.min(d.b.price, d.c.price) + epsilon;
      const upper = Math.max(d.b.price, d.c.price) - epsilon;
      return {
        ...d,
        a: { ...move(d.a, 0), price: Math.max(lower, Math.min(upper, d.a.price + delta.price)) },
      };
    }
    const time = (handle === 1 ? d.b.time : d.c.time) + delta.time;
    if (handle === 1)
      return {
        ...d,
        b: {
          time,
          price:
            d.a.price +
            direction * Math.max(epsilon, direction * (d.b.price + delta.price - d.a.price)),
        },
        c: { ...d.c, time },
      };
    return {
      ...d,
      c: {
        time,
        price:
          d.a.price -
          direction * Math.max(epsilon, -direction * (d.c.price + delta.price - d.a.price)),
      },
      b: { ...d.b, time },
    };
  }
  if (d.type === "channel") return { ...d, a: move(d.a, 0), b: move(d.b, 1), c: move(d.c, 2) };
  return { ...d, a: move(d.a, 0), b: move(d.b, 1) };
}

function segmentDistance(p: XY, a: XY, b: XY, ray = false): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(ray ? Infinity : 1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Returns an anchor index, null for the body, or undefined for no hit. */
export function hitDrawing(
  d: Drawing,
  p: XY,
  project: ProjectPoint,
  tolerance = 7,
): number | null | undefined {
  const points = drawingAnchors(d).map(project);
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    if (a && Math.hypot(p.x - a.x, p.y - a.y) <= tolerance) return i;
  }
  if (d.type === "hline") {
    const a = project({ time: 0, price: d.price });
    return a && Math.abs(p.y - a.y) <= tolerance ? null : undefined;
  }
  if (d.type === "vline") {
    const a = project({ time: d.time, price: 0 });
    return a && Math.abs(p.x - a.x) <= tolerance ? null : undefined;
  }
  if (d.type === "brush") {
    for (let i = 1; i < d.points.length; i++) {
      const left = d.points[i - 1];
      const right = d.points[i];
      const a = left && project(left);
      const b = right && project(right);
      if (a && b && segmentDistance(p, a, b) <= tolerance) return null;
    }
    return undefined;
  }
  const a = points[0];
  if (!a) return undefined;
  if (d.type === "text")
    return p.x >= a.x && p.x <= a.x + d.text.length * 8 + 10 && Math.abs(p.y - a.y + 8) <= 14
      ? null
      : undefined;
  const b = points[1];
  if (!b) return undefined;
  if (d.type === "rect" || d.type === "measure" || d.type === "long" || d.type === "short") {
    const x1 = Math.min(a.x, b.x),
      x2 = Math.max(a.x, b.x);
    const c = points[2];
    const y1 = Math.min(a.y, b.y, c?.y ?? a.y),
      y2 = Math.max(a.y, b.y, c?.y ?? a.y);
    return p.x >= x1 - tolerance &&
      p.x <= x2 + tolerance &&
      p.y >= y1 - tolerance &&
      p.y <= y2 + tolerance
      ? null
      : undefined;
  }
  if (d.type === "fib") {
    for (const ratio of FIB_RATIOS) {
      const y = a.y + (b.y - a.y) * ratio;
      if (segmentDistance(p, { x: a.x, y }, { x: b.x, y }) <= tolerance) return null;
    }
    return undefined;
  }
  if (d.type === "channel") {
    const c = points[2];
    if (c && b.x !== a.x) {
      const offset = c.y - a.y - ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x);
      if (segmentDistance(p, { x: a.x, y: a.y + offset }, { x: b.x, y: b.y + offset }) <= tolerance)
        return null;
    }
  }
  return segmentDistance(p, a, b, d.type === "ray") <= tolerance ? null : undefined;
}
