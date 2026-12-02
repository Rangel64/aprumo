import Link from "next/link";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { ROUTES } from "@/contracts/routes";
import { EssayForm } from "@/features/essay/EssayForm";
import { EssayExample } from "@/features/essay/EssayExample";
import { formatDay, PART_INFO, sampleNotice, showExample } from "@/features/essay/essay-model";
import { createClient } from "@/lib/supabase/server";
import { readEssayAiConfig } from "@/server/ai/server";
import { getAppConfig } from "@/server/config";
import { getEssayHistory, getEssayQuota, getEssayTopics, getFallbackExample } from "@/server/queries/essay";

export default async function Page() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(ROUTES.signIn);

  const [topics, quota, config, history] = await Promise.all([
    getEssayTopics(),
    getEssayQuota(user.id),
    getAppConfig(),
    getEssayHistory(user.id),
  ]);
  // IA desligada ou teto atingido: aviso (no formulário) e um exemplo gravado, sem erro técnico.
  // O exemplo é opcional: falha ao ler não derruba a tela.
  const example = showExample(quota) ? await getFallbackExample().catch(() => null) : null;
  // Em modo fake a tela avisa antes do envio (R-20).
  const notice = readEssayAiConfig(process.env).provider === "fake" ? sampleNotice("fake") : null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-bold tracking-wide text-purple-text">TREINO POR PARTES</p>
        <h1 className="font-display text-3xl font-bold text-ink">Uma ideia de cada vez</h1>
        <p className="text-muted">
          Construa sua redação por etapas e entenda como cada trecho impacta as competências.
        </p>
      </header>

      {notice && <p className="rounded-md bg-orange-light p-4 text-sm font-bold text-ink">{notice}</p>}

      {topics.length > 0 ? (
        <EssayForm
          topics={topics}
          quota={quota}
          minChars={config.essay_min_chars}
          maxChars={config.essay_max_chars}
          practiced={history.practiced}
        />
      ) : (
        <Card>
          <p className="text-muted">Ainda não há temas de redação disponíveis.</p>
        </Card>
      )}

      {example && <EssayExample example={example} />}

      {history.recent.length > 0 && (
        <section aria-labelledby="recentes-titulo" className="flex flex-col gap-3">
          <h2 id="recentes-titulo" className="font-display text-xl font-bold text-ink">
            Seus últimos retornos
          </h2>
          <ul className="flex flex-col gap-2">
            {history.recent.map((e) => (
              <li key={e.id}>
                <Link
                  href={ROUTES.essayResult(e.id)}
                  className="flex flex-col rounded-md border border-line bg-white p-4 hover:bg-purple-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-dark"
                >
                  <span className="font-bold text-ink">
                    {PART_INFO[e.part].label}: {e.topicTitle}
                  </span>
                  <span className="text-sm text-muted">{formatDay(e.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
