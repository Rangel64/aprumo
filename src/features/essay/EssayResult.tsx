import { Card, Chip } from "@/components/ui";
import type { EssayCompetency, EssayFeedback } from "@/contracts/essay";
import { EssaySuggestions } from "./EssaySuggestions";
import { sampleNotice } from "./essay-model";

/** Retorno pelas 5 competências (US-042, US-043): toda nota rotulada como estimativa (RN-014). */
export function EssayResult({
  feedback,
  showSuggestions = true,
}: {
  feedback: EssayFeedback;
  /** Falso no exemplo gravado: ele não é uma redação do aluno. */
  showSuggestions?: boolean;
}) {
  const assessed = feedback.competencies.filter((c) => c.assessable).length;
  const notice = sampleNotice(feedback.modelKey);

  return (
    <div className="flex flex-col gap-4">
      {notice && <p className="rounded-md bg-orange-light p-4 font-bold text-ink">{notice}</p>}

      <Card className="flex flex-col gap-3">
        <p className="text-xs font-bold tracking-wide text-purple-text">RETORNO DA PARTE</p>
        {feedback.totalEstimate !== null ? (
          <p className="font-display text-2xl font-bold text-ink">
            Estimativa: {feedback.totalEstimate} de {assessed * 200}
          </p>
        ) : (
          <p className="font-display text-2xl font-bold text-ink">Sem estimativa para este trecho</p>
        )}
        {feedback.totalEstimate !== null && (
          <p className="text-sm text-muted">
            Soma das competências avaliadas nesta parte ({assessed} de 5).
          </p>
        )}
        <p className="text-ink">{feedback.summary}</p>
        <p className="rounded-md bg-yellow-light p-3 text-sm text-ink">{feedback.disclaimer}</p>
      </Card>

      <ul className="flex flex-col gap-4">
        {feedback.competencies.map((c) => (
          <li key={c.id}>
            <Competency competency={c} />
          </li>
        ))}
      </ul>

      {showSuggestions && <EssaySuggestions suggestions={feedback.suggestions} />}
    </div>
  );
}

function Competency({ competency: c }: { competency: EssayCompetency }) {
  const headingId = `competencia-${c.id}`;
  return (
    <Card role="group" aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="font-display text-xl font-bold text-ink">
          Competência {c.id}
        </h2>
        {c.assessable ? (
          <Chip tone="purple">Estimativa: {c.scoreEstimate} de 200</Chip>
        ) : (
          <Chip>Não avaliada nesta parte</Chip>
        )}
      </div>
      <p className="text-sm text-muted">{c.name}</p>
      <ItemList title="Ponto forte" items={c.strengths} tone="bg-mint-light" />
      <ItemList title="Pode ficar mais preciso" items={c.improvements} tone="bg-orange-light" />
      {c.evidence.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-bold tracking-wide text-muted">TRECHOS DO SEU TEXTO</h3>
          {c.evidence.map((e, i) => (
            <blockquote key={i} className="border-l-4 border-purple pl-3 text-ink">
              {e}
            </blockquote>
          ))}
        </div>
      )}
    </Card>
  );
}

function ItemList({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  if (items.length === 0) return null;
  return (
    <div className={`flex flex-col gap-1 rounded-md p-3 ${tone}`}>
      <h3 className="text-xs font-bold tracking-wide text-ink">{title.toUpperCase()}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
