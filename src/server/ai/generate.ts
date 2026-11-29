/**
 * Chamada ao modelo com 1 nova tentativa para saída inválida, dentro de um orçamento único de
 * tempo (plano §4, B-021), e a conta do custo de cada tentativa.
 */
import { ESSAY_MODELS, computeCostUsd, getEssayModelSpec } from "./models";
import { essayFeedbackV1 } from "./prompts/essay-feedback.v1";
import { MAX_OUTPUT_TOKENS } from "./ai-sdk-essay-model";
import type { EssayAiConfig } from "./factory";
import {
  EssayModelError,
  type EssayFeedbackInput,
  type EssayFeedbackModel,
  type EssayFeedbackResult,
  type EssayModelUsage,
} from "./types";

export const MAX_ATTEMPTS = 2;
/** Só vale tentar de novo se sobrar ao menos isto (e ao menos o tempo da 1ª tentativa). */
export const MIN_RETRY_MS = 5_000;

/** `ai_usage.cost_usd` tem 6 casas: arredonda para cima para o gasto nunca sumir. */
const ceilUsd = (value: number): number => Math.ceil(value * 1e6 - 1e-6) / 1e6;

/** Pior caso de uma tentativa (entrada folgada, saída no teto). O modelo fake não custa nada. */
export function estimateAttemptUsd(config: EssayAiConfig, input: EssayFeedbackInput): number {
  if (config.provider === "fake" || !config.modelKey) return 0;
  const spec = getEssayModelSpec(config.modelKey);
  if (!spec) return 0;
  const chars = essayFeedbackV1.system.length + essayFeedbackV1.buildUser(input).length;
  return ceilUsd(
    computeCostUsd(spec, { inputTokens: Math.ceil(chars / 3), outputTokens: MAX_OUTPUT_TOKENS }),
  );
}

export function usageCostUsd(modelKey: string, usage: EssayModelUsage): number {
  if (!(modelKey in ESSAY_MODELS)) return 0;
  return ceilUsd(computeCostUsd(getEssayModelSpec(modelKey)!, usage));
}

export interface Spend {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export type GenerateOutcome =
  | { ok: true; result: EssayFeedbackResult; spend: Spend }
  | { ok: false; code: "AI_TIMEOUT" | "AI_UNAVAILABLE" | "AI_INVALID_OUTPUT"; spend: Spend };

export async function generateWithRetry(options: {
  model: EssayFeedbackModel;
  config: EssayAiConfig;
  input: EssayFeedbackInput;
  now?: () => number;
}): Promise<GenerateOutcome> {
  const { model, config, input } = options;
  const now = options.now ?? (() => performance.now());
  const signal = AbortSignal.timeout(config.timeoutMs);
  const start = now();
  const attemptEstimate = estimateAttemptUsd(config, input);
  const spend: Spend = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  /**
   * Registra uma tentativa que pode ter sido cobrada. Sem as duas contagens do provedor, vale o
   * maior entre o contado e o pior caso: o teto global nunca conta a menos.
   */
  const charge = (modelKey: string, usage: EssayModelUsage | undefined) => {
    const counted = usage ? usageCostUsd(modelKey, usage) : 0;
    const complete = usage !== undefined && usage.inputTokens > 0 && usage.outputTokens > 0;
    spend.inputTokens += usage?.inputTokens ?? 0;
    spend.outputTokens += usage?.outputTokens ?? 0;
    spend.costUsd = ceilUsd(spend.costUsd + (complete ? counted : Math.max(counted, attemptEstimate)));
  };

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await model.generate(input, { signal });
      charge(result.modelKey, result.usage);
      return { ok: true, result, spend };
    } catch (error) {
      const code = error instanceof EssayModelError ? error.code : null;
      const usage = error instanceof EssayModelError ? error.usage : undefined;
      const timedOut = code === "TIMEOUT" || signal.aborted;
      const counted = usage !== undefined && usage.inputTokens + usage.outputTokens > 0;
      if (counted || timedOut || code === "ABORTED" || code === "INVALID_OUTPUT") {
        charge(config.modelKey ?? "", usage);
      }

      if (timedOut) return { ok: false, code: "AI_TIMEOUT", spend };
      if (code !== "INVALID_OUTPUT") return { ok: false, code: "AI_UNAVAILABLE", spend };

      const elapsed = now() - start;
      const enoughTime = config.timeoutMs - elapsed >= Math.max(elapsed, MIN_RETRY_MS);
      if (attempt >= MAX_ATTEMPTS || !enoughTime) {
        return { ok: false, code: "AI_INVALID_OUTPUT", spend };
      }
    }
  }
}
