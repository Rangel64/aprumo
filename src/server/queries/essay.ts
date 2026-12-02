import "server-only";
import { z } from "zod";
import {
  ESSAY_PARTS,
  EssayFeedbackSchema,
  type EssayFeedback,
  type EssayPart,
  type EssaySuggestion,
} from "@/contracts/essay";
import type { EssayQuota } from "@/contracts/views";
import { buildEssayQuota, RESERVATION_TTL_MS, resolveDailyLimit } from "@/domain/quota";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getAppConfig } from "@/server/config";
import { localDateIso } from "@/server/demo-reset";

/**
 * Contador de usos da redação (US-043). Lê com a service role (`app_config` e o gasto global não
 * têm política para o aluno): passe SEMPRE o id vindo de `supabase.auth.getUser()`, nunca do
 * cliente. Lança em falha de leitura.
 */
export async function getEssayQuota(userId: string, now: Date = new Date()): Promise<EssayQuota> {
  const admin = createAdminClient();
  const cutoff = new Date(now.getTime() - RESERVATION_TTL_MS).toISOString();

  const [config, profile, usage, spent] = await Promise.all([
    getAppConfig(),
    admin.from("profiles").select("is_demo, essay_daily_limit_override").eq("id", userId).single(),
    admin
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("feature", "essay_feedback")
      .eq("usage_date", localDateIso(now))
      .or(`status.eq.succeeded,and(status.eq.reserved,created_at.gt.${cutoff})`),
    admin.rpc("ai_budget_spent_usd"),
  ]);

  if (profile.error || !profile.data) throw new Error("Falha ao ler o perfil");
  if (usage.error || usage.count === null) throw new Error("Falha ao ler o uso de IA");
  const spentUsd = Number(spent.data);
  if (spent.error || spent.data === null || !Number.isFinite(spentUsd)) {
    throw new Error("Falha ao ler o gasto de IA");
  }

  return buildEssayQuota({
    aiEnabled: config.ai_enabled,
    used: usage.count,
    limit: resolveDailyLimit({
      override: profile.data.essay_daily_limit_override,
      isDemo: profile.data.is_demo,
      perUser: config.essay_daily_limit_per_user,
      demo: config.essay_daily_limit_demo,
    }),
    spentUsd,
    budgetUsd: config.ai_global_budget_usd,
  });
}

/**
 * Conteúdos do Mapa para as competências fracas (US-044), pela tabela `competency_contents`:
 * determinístico, o modelo não escolhe. Ordem: a das competências recebidas, depois `position`.
 */
export async function getCompetencySuggestions(
  competencies: readonly number[],
): Promise<EssaySuggestion[]> {
  if (competencies.length === 0) return [];
  const { data, error } = await createAdminClient()
    .from("competency_contents")
    .select("competency, position, content_id, contents(slug, title)")
    .in("competency", [...competencies])
    .order("position");
  if (error) throw new Error("Falha ao ler as sugestões de conteúdo");

  return competencies.flatMap((competency) =>
    (data ?? [])
      .filter((row) => row.competency === competency && row.contents)
      .map((row) => ({
        competency,
        contentId: row.content_id,
        slug: row.contents!.slug,
        title: row.contents!.title,
      })),
  );
}

// ---- Telas (T19): sempre pela sessão do aluno, com a RLS ----

export interface EssayTopicView {
  id: string;
  title: string;
  motivatingText: string;
  sourceCitation: string | null;
}

export async function getEssayTopics(): Promise<EssayTopicView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("essay_topics")
    .select("id, title, motivating_text, source_citation")
    .order("slug");
  if (error) throw new Error("Falha ao carregar os temas de redação");
  return (data ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    motivatingText: t.motivating_text,
    sourceCitation: t.source_citation,
  }));
}

export interface EssayHistoryItem {
  id: string;
  part: EssayPart;
  topicTitle: string;
  createdAt: string;
}

export interface EssayHistory {
  /** Partes com retorno concluído, em qualquer tema. */
  practiced: EssayPart[];
  recent: EssayHistoryItem[];
}

export const RECENT_ESSAYS = 5;

/** Redações do aluno com retorno concluído. */
export async function getEssayHistory(userId: string): Promise<EssayHistory> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("essay_submissions")
    .select("id, part, created_at, essay_topics(title)")
    .eq("user_id", userId)
    .eq("status", "completed")
    .order("created_at", { ascending: false });
  if (error) throw new Error("Falha ao carregar suas redações");
  const rows = data ?? [];
  return {
    practiced: ESSAY_PARTS.filter((p) => rows.some((r) => r.part === p)),
    recent: rows.slice(0, RECENT_ESSAYS).map((r) => ({
      id: r.id,
      part: r.part as EssayPart,
      topicTitle: r.essay_topics?.title ?? "",
      createdAt: r.created_at,
    })),
  };
}

export interface EssaySubmissionView {
  id: string;
  status: "pending" | "completed" | "failed";
  part: EssayPart;
  body: string;
  topicTitle: string;
  createdAt: string;
  feedback: EssayFeedback | null;
}

/** Uma redação do próprio aluno; `null` se não existir ou for de outra pessoa. */
export async function getEssaySubmission(
  submissionId: string,
  userId: string,
): Promise<EssaySubmissionView | null> {
  if (!z.uuid().safeParse(submissionId).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("essay_submissions")
    .select("id, status, part, body, created_at, essay_topics(title), essay_feedbacks(payload)")
    .eq("id", submissionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Falha ao carregar a redação");
  if (!data) return null;

  // A relação é 1 para 1 (submission_id único), mas o cliente pode devolver lista.
  const embedded: unknown = data.essay_feedbacks;
  const row = (Array.isArray(embedded) ? embedded[0] : embedded) as { payload: unknown } | null | undefined;
  const feedback = row ? EssayFeedbackSchema.safeParse(row.payload) : null;
  if (feedback && !feedback.success) throw new Error("Retorno de redação em formato inválido");

  return {
    id: data.id,
    status: data.status as EssaySubmissionView["status"],
    part: data.part as EssayPart,
    body: data.body,
    topicTitle: data.essay_topics?.title ?? "",
    createdAt: data.created_at,
    feedback: feedback?.data ?? null,
  };
}

// ---- Exemplo gravado (T20): reserva para IA desligada ou teto atingido ----

export interface EssayExampleView {
  part: EssayPart;
  topicTitle: string;
  body: string;
  feedback: EssayFeedback;
}

/**
 * Primeira reserva (`is_example=true`) com retorno válido. Só no servidor, com a service role: a
 * RLS esconde as reservas do aluno. `null` se não houver nenhuma; lança em falha de leitura.
 */
export async function getFallbackExample(): Promise<EssayExampleView | null> {
  const { data, error } = await createAdminClient()
    .from("essay_submissions")
    .select("part, body, example_key, essay_topics(title), essay_feedbacks(payload)")
    .eq("is_example", true)
    .eq("status", "completed")
    .order("example_key")
    .limit(10);
  if (error) throw new Error("Falha ao ler o exemplo de redação");

  for (const row of data ?? []) {
    const embedded: unknown = row.essay_feedbacks;
    const fb = (Array.isArray(embedded) ? embedded[0] : embedded) as { payload: unknown } | null | undefined;
    const parsed = fb ? EssayFeedbackSchema.safeParse(fb.payload) : null;
    if (!parsed?.success) continue;
    return {
      part: row.part as EssayPart,
      topicTitle: row.essay_topics?.title ?? "",
      body: row.body,
      feedback: parsed.data,
    };
  }
  return null;
}
