import { describe, expect, it } from "vitest";
import { percentile, STREAMING_P95_LIMIT_MS, summarizeLatency } from "../lib/latency";

describe("percentile", () => {
  it("posto mais próximo, sem depender da ordem", () => {
    const v = Array.from({ length: 20 }, (_, i) => (20 - i) * 100); // 100..2000
    expect(percentile(v, 50)).toBe(1000);
    expect(percentile(v, 95)).toBe(1900);
    expect(percentile(v, 100)).toBe(2000);
    expect(percentile([7], 95)).toBe(7);
  });

  it("recusa lista vazia e percentil inválido", () => {
    expect(() => percentile([], 50)).toThrow();
    expect(() => percentile([1], 0)).toThrow();
    expect(() => percentile([1], 101)).toThrow();
  });
});

describe("summarizeLatency", () => {
  it("conta as falhas e só pede streaming com p95 acima de 15 s", () => {
    const fast = summarizeLatency([1000, 2000, 3000], 1);
    expect(fast).toMatchObject({ calls: 4, failures: 1, p50Ms: 2000, p95Ms: 3000, maxMs: 3000, streamingNeeded: false });
    const slow = summarizeLatency(Array(19).fill(1000).concat([STREAMING_P95_LIMIT_MS + 1]), 0);
    expect(slow.p95Ms).toBe(1000);
    expect(slow.streamingNeeded).toBe(false);
    expect(summarizeLatency([STREAMING_P95_LIMIT_MS + 1], 0).streamingNeeded).toBe(true);
  });
});
