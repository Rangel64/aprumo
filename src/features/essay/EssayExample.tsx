import { Card } from "@/components/ui";
import type { EssayExampleView } from "@/server/queries/essay";
import { EssayResult } from "./EssayResult";
import { PART_INFO } from "./essay-model";

/** Exemplo gravado, rotulado como tal, para quando a correção por IA não está disponível. */
export function EssayExample({ example }: { example: EssayExampleView }) {
  return (
    <section aria-labelledby="exemplo-titulo" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="exemplo-titulo" className="font-display text-xl font-bold text-ink">
          Exemplo de retorno
        </h2>
        <p className="text-sm text-muted">
          Enquanto a correção por IA está indisponível, veja como é um retorno: {PART_INFO[example.part].label}
          {example.topicTitle ? ` sobre ${example.topicTitle}` : ""}.
        </p>
      </div>
      <Card className="flex flex-col gap-2">
        <h3 className="text-xs font-bold tracking-wide text-muted">TEXTO DO EXEMPLO</h3>
        <p className="whitespace-pre-line break-words text-ink">{example.body}</p>
      </Card>
      <EssayResult feedback={example.feedback} showSuggestions={false} />
    </section>
  );
}
