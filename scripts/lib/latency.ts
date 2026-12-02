/** Estatística de latência das chamadas de IA (T21). Pura: sem rede, sem chave. */

/** Percentil pelo método do posto mais próximo (nearest-rank); `p` em (0, 100]. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new Error("Sem medições.");
  if (!(p > 0 && p <= 100)) throw new Error("Percentil deve estar em (0, 100].");
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1];
}

export interface LatencySummary {
  calls: number;
  failures: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** Regra do plano: streaming só se o p95 passar de 15 s. */
  streamingNeeded: boolean;
}

export const STREAMING_P95_LIMIT_MS = 15_000;

/** `okMs` são as chamadas que responderam; `failures` conta as que falharam ou estouraram o prazo. */
export function summarizeLatency(okMs: readonly number[], failures: number): LatencySummary {
  const p95Ms = percentile(okMs, 95);
  return {
    calls: okMs.length + failures,
    failures,
    p50Ms: percentile(okMs, 50),
    p95Ms,
    maxMs: Math.max(...okMs),
    streamingNeeded: p95Ms > STREAMING_P95_LIMIT_MS,
  };
}
