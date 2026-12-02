import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { ROUTES } from "@/contracts/routes";
import { EssayResult } from "@/features/essay/EssayResult";
import { PART_INFO, quotaLabel, submissionState } from "@/features/essay/essay-model";
import { PendingRefresh } from "@/features/essay/PendingRefresh";
import { createClient } from "@/lib/supabase/server";
import { getEssayQuota, getEssaySubmission } from "@/server/queries/essay";

const link =
  "font-bold text-purple-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-dark";

export default async function Page({ params }: { params: Promise<{ submissionId: string }> }) {
  const { submissionId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(ROUTES.signIn);

  const [essay, quota] = await Promise.all([
    getEssaySubmission(submissionId, user.id),
    getEssayQuota(user.id),
  ]);
  if (!essay) notFound();

  const state = submissionState({
    status: essay.status,
    hasFeedback: essay.feedback !== null,
    createdAt: essay.createdAt,
    now: new Date(),
  });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link href={ROUTES.essay} className={`w-fit text-sm ${link}`}>
          Voltar à redação
        </Link>
        <h1 className="font-display text-3xl font-bold text-ink">
          Retorno: {PART_INFO[essay.part].label}
        </h1>
        <p className="text-muted">{essay.topicTitle}</p>
        <p className="text-sm font-bold text-ink">{quotaLabel(quota)}</p>
      </header>

      {/* Região viva sempre no DOM: anuncia a mudança de "corrigindo" para o resultado. */}
      <div role="status" aria-live="polite" aria-atomic="true">
        {state === "pending" ? (
          <p className="font-bold text-purple-text">Corrigindo sua redação...</p>
        ) : state === "ready" ? (
          <p className="sr-only">Retorno pronto.</p>
        ) : (
          <p className="rounded-md bg-coral-light p-3 font-bold text-ink">
            A correção não foi concluída. Envie esta parte de novo.
          </p>
        )}
      </div>
      {state === "pending" && <PendingRefresh />}

      {essay.feedback && <EssayResult feedback={essay.feedback} />}

      <Card className="flex flex-col gap-2">
        <h2 className="font-display text-xl font-bold text-ink">Seu texto</h2>
        <p className="whitespace-pre-line break-words text-ink">{essay.body}</p>
      </Card>

      <Link href={ROUTES.essay} className={`w-fit ${link}`}>
        Praticar outra parte
      </Link>
    </div>
  );
}
