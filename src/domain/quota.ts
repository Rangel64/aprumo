import type { EssayQuota } from "../contracts/views";

/**
 * Regra do limite de uso da IA na redação (US-043, RNF-018, D-020). Função pura, sem banco: espelha
 * `reserve_ai_usage` (migration 0003), que é quem decide de fato, com trava, na hora de reservar.
 */

/**
 * Reserva 'reserved' mais velha que isto (chamada que morreu no meio) deixa de contar no limite
 * do ALUNO. No gasto do teto global ela continua contando.
 */
export const RESERVATION_TTL_MS = 3 * 60 * 1000;

export const QUOTA_DENIALS = ["AI_DISABLED", "QUOTA_USER_EXCEEDED", "QUOTA_GLOBAL_EXCEEDED"] as const;
export type QuotaDenial = (typeof QUOTA_DENIALS)[number];

export function resolveDailyLimit(input: {
  override: number | null;
  isDemo: boolean;
  perUser: number;
  demo: number;
}): number {
  return input.override ?? (input.isDemo ? input.demo : input.perUser);
}

export interface QuotaState {
  aiEnabled: boolean;
  /** Retornos de hoje que contam: concluídos e reservas ainda válidas. */
  used: number;
  limit: number;
  spentUsd: number;
  budgetUsd: number;
}

/** `null` libera a reserva. Ordem: kill switch, limite do aluno, teto global. */
export function decideQuota(state: QuotaState & { estimateUsd: number }): QuotaDenial | null {
  if (!state.aiEnabled) return "AI_DISABLED";
  if (state.used >= state.limit) return "QUOTA_USER_EXCEEDED";
  if (state.spentUsd >= state.budgetUsd || state.spentUsd + state.estimateUsd > state.budgetUsd) {
    return "QUOTA_GLOBAL_EXCEEDED";
  }
  return null;
}

/** Contador mostrado na tela. `globalAvailable` é falso com IA desligada ou teto atingido. */
export function buildEssayQuota(state: QuotaState): EssayQuota {
  return {
    used: state.used,
    limit: state.limit,
    remaining: Math.max(0, state.limit - state.used),
    globalAvailable: state.aiEnabled && state.spentUsd < state.budgetUsd,
  };
}
