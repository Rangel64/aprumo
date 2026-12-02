import { ERROR_CODES, type ErrorCode } from "@/contracts/errors";
import type { EssayPart, EssaySuggestion } from "@/contracts/essay";
import type { EssayQuota } from "@/contracts/views";

/** Regras puras das telas de redação (T19). O servidor revalida tudo. */

export const PART_INFO: Record<EssayPart, { label: string; hint: string; guide: string }> = {
  introduction: {
    label: "Introdução",
    hint: "Tese",
    guide: "Apresente o tema e deixe claro o ponto de vista que você vai defender.",
  },
  development: {
    label: "Desenvolvimento",
    hint: "Argumento",
    guide: "Sustente um argumento e ligue-o ao seu ponto de vista.",
  },
  conclusion: {
    label: "Conclusão",
    hint: "Intervenção",
    guide: "Feche seu raciocínio com uma proposta que respeite os direitos humanos.",
  },
};

export const INTERVENTION_ELEMENTS = ["ação", "agente", "meio", "efeito", "detalhamento"] as const;

/** Depois disto, uma redação ainda `pending` é tratada como não concluída (B-047). */
export const PENDING_STALE_MS = 3 * 60 * 1000;
export const PENDING_REFRESH_MS = 3_000;

/** Mesmo tratamento do servidor antes de contar caracteres. */
export const normalizeEssayText = (text: string): string => text.replace(/\r\n?/g, "\n").trim();

export function textProblem(text: string, min: number, max: number): string | null {
  const length = normalizeEssayText(text).length;
  if (length < min) {
    return `Escreva um pouco mais: envie pelo menos ${min} caracteres (faltam ${min - length}). Nenhum uso foi consumido.`;
  }
  if (length > max) {
    return `O texto passou de ${max} caracteres (sobram ${length - max}). Reduza e envie de novo. Nenhum uso foi consumido.`;
  }
  return null;
}

/** Motivo para não deixar enviar, ou `null`. */
export function blockReason(quota: EssayQuota): string | null {
  // A indisponibilidade vem primeiro: com a IA fora do ar o "volte amanhã" seria enganoso.
  if (!quota.globalAvailable) {
    return "A correção por IA está indisponível no momento. Nenhum uso será consumido.";
  }
  if (quota.remaining <= 0) {
    return "Você usou todos os retornos de redação de hoje. Volte amanhã.";
  }
  return null;
}

export function quotaLabel(quota: EssayQuota): string {
  const noun = quota.remaining === 1 ? "retorno restante" : "retornos restantes";
  return `${quota.remaining} de ${quota.limit} ${noun} hoje`;
}

export interface SubmitError {
  code: ErrorCode | null;
  message: string;
  /** Faz sentido oferecer "Tentar de novo". */
  retryable: boolean;
}

export const GENERIC_SUBMIT_ERROR = "Não foi possível enviar sua redação agora. Tente de novo.";

const NOT_RETRYABLE: ReadonlySet<ErrorCode> = new Set([
  "UNAUTHENTICATED",
  "TEXT_TOO_SHORT",
  "TEXT_TOO_LONG",
  "QUOTA_USER_EXCEEDED",
  "QUOTA_GLOBAL_EXCEEDED",
  "AI_DISABLED",
]);

/** Lê `{ error: { code, message } }` da rota; qualquer outra coisa vira erro genérico. */
export function readSubmitError(body: unknown): SubmitError {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = ERROR_CODES.find((c) => c === error?.code) ?? null;
  const message =
    code && typeof error?.message === "string" && error.message ? error.message : GENERIC_SUBMIT_ERROR;
  return { code, message, retryable: !code || !NOT_RETRYABLE.has(code) };
}

/** Retorno que não veio de um modelo de IA lendo o texto (R-20): a tela precisa dizer isso. */
export function sampleNotice(modelKey: string): string | null {
  if (modelKey === "fake") {
    return "Retorno de demonstração: nenhuma IA avaliou o seu texto. As estimativas e orientações são exemplos.";
  }
  if (modelKey === "exemplo-manual") {
    return "Retorno de exemplo, escrito para a demonstração. Não foi gerado por IA.";
  }
  return null;
}

export type SubmissionState = "ready" | "pending" | "failed";

/** Com retorno gravado a tela o mostra, mesmo que o status não tenha sido atualizado. */
export function submissionState(input: {
  status: "pending" | "completed" | "failed";
  hasFeedback: boolean;
  createdAt: string;
  now: Date;
}): SubmissionState {
  if (input.hasFeedback) return "ready";
  if (input.status !== "pending") return "failed";
  return input.now.getTime() - Date.parse(input.createdAt) > PENDING_STALE_MS ? "failed" : "pending";
}

export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** Com IA desligada ou teto global atingido a tela mostra um exemplo gravado (T20). */
export function showExample(quota: EssayQuota): boolean {
  return !quota.globalAvailable;
}

export interface SuggestionGroup {
  competency: EssaySuggestion["competency"];
  items: EssaySuggestion[];
}

/** Agrupa por competência, na ordem em que aparecem, sem repetir o mesmo conteúdo no grupo. */
export function groupSuggestions(suggestions: readonly EssaySuggestion[]): SuggestionGroup[] {
  const groups: SuggestionGroup[] = [];
  for (const s of suggestions) {
    let group = groups.find((g) => g.competency === s.competency);
    if (!group) {
      group = { competency: s.competency, items: [] };
      groups.push(group);
    }
    if (!group.items.some((i) => i.slug === s.slug)) group.items.push(s);
  }
  return groups;
}
