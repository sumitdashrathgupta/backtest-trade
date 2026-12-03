import { describe, expect, it } from "vitest";
import { hitDrawing, logicalAtTime, moveDrawing, timeAtLogical } from "./drawing-geometry";
import type { Drawing } from "./drawings";

const line: Drawing = {
  id: "trend",
  type: "trend",
  a: { time: 100, price: 200 },
  b: { time: 200, price: 300 },
};
describe("drawing editing", () => {
  it("moves every position level together and resizes target independently", () => {
    const d: Drawing = {
      id: "p",
      type: "long",
      a: { time: 100, price: 2000 },
      b: { time: 200, price: 2040 },
      c: { time: 200, price: 1980 },
    };
    expect(moveDrawing(d, { time: 60, price: 10 })).toMatchObject({
      a: { time: 160, price: 2010 },
      b: { time: 260, price: 2050 },
      c: { time: 260, price: 1990 },
    });
    expect(moveDrawing(d, { time: 60, price: 20 }, 1)).toMatchObject({
      a: d.a,
      b: { time: 260, price: 2060 },
      c: { time: 260, price: 1980 },
    });
    expect(hitDrawing(d, { x: 150, y: 1990 }, (p) => ({ x: p.time, y: p.price }))).toBeNull();
  });
  it("keeps short position stop and target on their correct sides when dragged", () => {
    const d: Drawing = {
      id: "p",
      type: "short",
      a: { time: 100, price: 2000 },
      b: { time: 200, price: 1980 },
      c: { time: 200, price: 2020 },
    };
    const moved = moveDrawing(d, { time: 0, price: 100 }, 1);
    if (moved.type !== "short") throw new Error("Missing short drawing");
    expect(moved.b.price).toBeLessThan(2000);
    expect(moved.c.price).toBe(2020);
  });
  it("moves both anchors together without changing their separation", () => {
    expect(moveDrawing(line, { time: 60, price: 10 })).toMatchObject({
      a: { time: 160, price: 210 },
      b: { time: 260, price: 310 },
    });
  });
  it("resizes only the selected anchor", () => {
    expect(moveDrawing(line, { time: 60, price: 10 }, 1)).toMatchObject({
      a: { time: 100, price: 200 },
      b: { time: 260, price: 310 },
    });
  });
  it("distinguishes endpoint, body and empty-chart hits", () => {
    const project = (p: { time: number; price: number }) => ({ x: p.time, y: p.price });
    expect(hitDrawing(line, { x: 100, y: 200 }, project)).toBe(0);
    expect(hitDrawing(line, { x: 150, y: 250 }, project)).toBeNull();
    expect(hitDrawing(line, { x: 150, y: 400 }, project)).toBeUndefined();
  });
  it("keeps future anchors outside current history instead of collapsing them to the last candle", () => {
    expect(logicalAtTime([100, 160, 220], 340, 60)).toBe(4);
    expect(timeAtLogical([100, 160, 220], 4, 60)).toBe(340);
  });
  it("maps the same timestamp correctly on different timeframes", () => {
    expect(logicalAtTime([100, 160, 220], 160, 60)).toBe(1);
    expect(logicalAtTime([100, 220], 160, 120)).toBe(0.5);
  });
});
