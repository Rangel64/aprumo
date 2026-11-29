import "server-only";
import { z } from "zod";
import { fail, ok, type ActionResult, type ErrorCode } from "@/contracts/errors";
import type { EssayFeedbackRequest, EssayFeedbackResponse } from "@/contracts/essay";
import { buildEssayQuota, QUOTA_DENIALS } from "@/domain/quota";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppConfig } from "@/server/config";
import { getCompetencySuggestions, getEssayQuota } from "@/server/queries/essay";
import { createEssayModel, readEssayAiConfig } from "./factory";
import { estimateAttemptUsd, generateWithRetry, MAX_ATTEMPTS, type Spend } from "./generate";
import { assembleEssayFeedback, findWeakCompetencies, sanitizeAiOutput } from "./post-validate";
import { essayFeedbackV1 } from "./prompts/essay-feedback.v1";

/** Prazo da requisição inteira até a resposta do modelo: sobra folga para gravar antes dos 60 s. */
export const REQUEST_BUDGET_MS = 50_000;
/** Com menos tempo que isto não vale chamar o modelo. */
export const MIN_MODEL_BUDGET_MS = 5_000;

export const ESSAY_MESSAGES = {
  tooShort: (min: number) =>
    `Escreva um pouco mais: envie pelo menos ${min} caracteres. Nenhum uso foi consumido.`,
  tooLong: (max: number) =>
    `O texto passou de ${max} caracteres. Reduza e envie de novo. Nenhum uso foi consumido.`,
  topicNotFound: "Tema não encontrado.",
  AI_DISABLED: "A correção por IA está pausada no momento. Nenhum uso foi consumido.",
  QUOTA_USER_EXCEEDED: "Você usou todos os retornos de redação de hoje. Volte amanhã.",
  QUOTA_GLOBAL_EXCEEDED: "A correção por IA atingiu o limite da demonstração. Nenhum uso foi consumido.",
  AI_TIMEOUT: "A correção demorou demais. Tente de novo; este envio não contou no seu limite.",
  AI_UNAVAILABLE: "A correção por IA está indisponível. Tente de novo; este envio não contou no seu limite.",
  AI_INVALID_OUTPUT: "Não conseguimos gerar um retorno válido. Tente de novo; este envio não contou no seu limite.",
  internal: "Não foi possível corrigir sua redação agora. Tente de novo.",
  deleted: "A redação foi apagada durante a correção.",
} as const;

const ReservationSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    reservation_id: z.uuid(),
    used: z.number().int().min(0),
    limit: z.number().int().min(0),
  }),
  z.object({ ok: z.literal(false), code: z.enum(QUOTA_DENIALS) }),
]);

type Result = ActionResult<EssayFeedbackResponse>;

/** Log sem texto do aluno, resposta do modelo, chaves ou mensagem do provedor. */
function logFailure(requestId: string, step: string, code?: string) {
  console.error(`[essay-feedback] requestId=${requestId} etapa=${step}${code ? ` code=${code}` : ""}`);
}

/**
 * Fluxo do retorno (plano §4): limites de tamanho e tema (sem consumir), reserva, redação
 * `pending`, modelo, pós-validação, confirmação. `userId` vem de `getUser()`, nunca do corpo.
 * Falha de IA ou do servidor antes de gravar o retorno marca a reserva `failed`: não conta no
 * limite do aluno, mas o custo já gasto continua no teto global. Com o retorno gravado, o uso
 * fica confirmado. `startedAt` (`performance.now()`) é o início da requisição.
 */
export async function runEssayFeedback(input: {
  userId: string;
  request: EssayFeedbackRequest;
  requestId: string;
  startedAt: number;
}): Promise<Result> {
  const { userId, requestId } = input;
  const { topicId, part } = input.request;
  const text = input.request.text.replace(/\r\n?/g, "\n").trim();

  const admin = createAdminClient();
  const config = await getAppConfig();
  if (text.length < config.essay_min_chars) {
    return fail("TEXT_TOO_SHORT", ESSAY_MESSAGES.tooShort(config.essay_min_chars), "text");
  }
  if (text.length > config.essay_max_chars) {
    return fail("TEXT_TOO_LONG", ESSAY_MESSAGES.tooLong(config.essay_max_chars), "text");
  }

  const topic = await admin
    .from("essay_topics")
    .select("title, motivating_text")
    .eq("id", topicId)
    .maybeSingle();
  if (topic.error) {
    logFailure(requestId, "tema");
    return fail("INTERNAL", ESSAY_MESSAGES.internal);
  }
  if (!topic.data) return fail("NOT_FOUND", ESSAY_MESSAGES.topicNotFound, "topicId");

  const modelInput = {
    topic: { title: topic.data.title, motivatingText: topic.data.motivating_text },
    part,
    text,
  };

  // Configuração inválida é descoberta antes de reservar.
  let aiConfig: ReturnType<typeof readEssayAiConfig>;
  let model: ReturnType<typeof createEssayModel>;
  try {
    aiConfig = readEssayAiConfig(process.env);
    model = createEssayModel(process.env);
  } catch {
    logFailure(requestId, "configuracao", "CONFIG");
    return fail("AI_UNAVAILABLE", ESSAY_MESSAGES.AI_UNAVAILABLE);
  }

  const reserve = await admin.rpc("reserve_ai_usage", {
    p_user: userId,
    p_feature: "essay_feedback",
    p_estimate_usd: estimateAttemptUsd(aiConfig, modelInput) * MAX_ATTEMPTS,
  });
  const reservation = ReservationSchema.safeParse(reserve.data);
  if (reserve.error || !reservation.success) {
    logFailure(requestId, "reserva");
    return fail("INTERNAL", ESSAY_MESSAGES.internal);
  }
  if (!reservation.data.ok) {
    const { code } = reservation.data;
    return fail(code, ESSAY_MESSAGES[code]);
  }
  const { reservation_id: reservationId, used, limit } = reservation.data;

  let submissionId: string | null = null;
  let spend: Spend = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let modelKey: string | null = aiConfig.provider === "fake" ? "fake" : aiConfig.modelKey;

  /** Desfaz o que der: se a escrita falhar, a reserva vence sozinha em 3 minutos. */
  const abort = async (code: ErrorCode, step: string, message: string): Promise<Result> => {
    logFailure(requestId, step, code);
    try {
      const usage = await admin
        .from("ai_usage")
        .update({
          status: "failed",
          model_key: modelKey,
          input_tokens: spend.inputTokens,
          output_tokens: spend.outputTokens,
          cost_usd: spend.costUsd,
        })
        .eq("id", reservationId);
      if (usage.error) logFailure(requestId, "liberar-reserva");
      if (submissionId) {
        const sub = await admin.from("essay_submissions").update({ status: "failed" }).eq("id", submissionId);
        if (sub.error) logFailure(requestId, "marcar-redacao");
      }
    } catch {
      logFailure(requestId, "liberar-reserva");
    }
    return fail(code, message);
  };

  try {
    const submission = await admin
      .from("essay_submissions")
      .insert({ user_id: userId, topic_id: topicId, part, body: text, status: "pending", is_example: false })
      .select("id")
      .single();
    if (submission.error || !submission.data) {
      return await abort("INTERNAL", "gravar-redacao", ESSAY_MESSAGES.internal);
    }
    submissionId = submission.data.id;

    // Liga o gasto à redação já aqui: se o aluno apagá-la, o banco zera o vínculo e o gasto fica.
    const link = await admin.from("ai_usage").update({ submission_id: submissionId }).eq("id", reservationId);
    if (link.error) logFailure(requestId, "vincular-reserva");

    // O tempo já gasto com o banco sai do orçamento do modelo.
    const timeLeft = REQUEST_BUDGET_MS - (performance.now() - input.startedAt);
    const budgetMs = Math.floor(Math.min(aiConfig.timeoutMs, timeLeft));
    if (budgetMs < Math.min(MIN_MODEL_BUDGET_MS, aiConfig.timeoutMs)) {
      return await abort("AI_TIMEOUT", "prazo", ESSAY_MESSAGES.AI_TIMEOUT);
    }
    const outcome = await generateWithRetry({
      model,
      config: { ...aiConfig, timeoutMs: budgetMs },
      input: modelInput,
    });
    spend = outcome.spend;
    if (!outcome.ok) return await abort(outcome.code, "modelo", ESSAY_MESSAGES[outcome.code]);
    modelKey = outcome.result.modelKey;

    const output = sanitizeAiOutput(outcome.result.output, text);
    const suggestions = await getCompetencySuggestions(
      findWeakCompetencies(output, config.essay_weak_score_threshold),
    );
    const feedback = assembleEssayFeedback({
      output,
      part,
      modelKey,
      promptVersion: essayFeedbackV1.version,
      weakThreshold: config.essay_weak_score_threshold,
      suggestions,
    });

    // O gasto é confirmado ANTES de gravar o retorno, para nunca se perder.
    const confirm = await admin
      .from("ai_usage")
      .update({
        status: "succeeded",
        model_key: modelKey,
        input_tokens: spend.inputTokens,
        output_tokens: spend.outputTokens,
        cost_usd: spend.costUsd,
      })
      .eq("id", reservationId);
    if (confirm.error) return await abort("INTERNAL", "confirmar-uso", ESSAY_MESSAGES.internal);

    const saved = await admin.from("essay_feedbacks").insert({
      submission_id: submissionId,
      model_key: modelKey,
      prompt_version: feedback.promptVersion,
      payload: feedback,
      total_estimate: feedback.totalEstimate,
      latency_ms: outcome.result.latencyMs,
    });
    if (saved.error) {
      // 23503: o aluno apagou a redação durante a correção. O uso continua contando.
      if (saved.error.code === "23503") {
        logFailure(requestId, "redacao-apagada");
        return fail("NOT_FOUND", ESSAY_MESSAGES.deleted);
      }
      return await abort("INTERNAL", "gravar-retorno", ESSAY_MESSAGES.internal);
    }

    // O retorno já está gravado (o aluno consegue lê-lo): daqui em diante o uso não é desfeito.
    const markCompleted = async (): Promise<boolean> => {
      try {
        const done = await admin
          .from("essay_submissions")
          .update({ status: "completed" })
          .eq("id", submissionId!);
        return !done.error;
      } catch {
        return false;
      }
    };
    if (!(await markCompleted()) && !(await markCompleted())) {
      logFailure(requestId, "concluir-redacao");
    }

    // Falha no contador não derruba a resposta; sem leitura, não promete teto disponível.
    const quota = await getEssayQuota(userId).catch(() => {
      logFailure(requestId, "contador");
      return buildEssayQuota({
        aiEnabled: true,
        used: used + 1,
        limit,
        spentUsd: config.ai_global_budget_usd,
        budgetUsd: config.ai_global_budget_usd,
      });
    });

    return ok({ submissionId, feedback, quota });
  } catch {
    return await abort("INTERNAL", "inesperado", ESSAY_MESSAGES.internal);
  }
}
