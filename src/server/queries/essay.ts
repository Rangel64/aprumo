import "server-only";
import type { EssaySuggestion } from "@/contracts/essay";
import type { EssayQuota } from "@/contracts/views";
import { buildEssayQuota, RESERVATION_TTL_MS, resolveDailyLimit } from "@/domain/quota";
import { createAdminClient } from "@/lib/supabase/admin";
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
