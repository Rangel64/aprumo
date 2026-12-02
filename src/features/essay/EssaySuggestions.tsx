"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import type { EssaySuggestion } from "@/contracts/essay";
import { ADD_MESSAGES, decideAddToJourney, type AddToJourneyOutcome } from "@/features/map/add-to-journey";
import { addContentsToJourney } from "@/server/actions/journey";
import { groupSuggestions } from "./essay-model";

/**
 * Conteúdos do Mapa para as competências com pontos a melhorar (US-044). A lista vem do servidor
 * (tabela `competency_contents`), nunca do modelo. Nada é adicionado sem o clique (RN-001).
 */
export function EssaySuggestions({ suggestions }: { suggestions: EssaySuggestion[] }) {
  const router = useRouter();
  const busy = useRef(false);
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  const [message, setMessage] = useState<{ title: string; text: string; error: boolean } | null>(null);
  const groups = groupSuggestions(suggestions);
  if (groups.length === 0) return null;

  async function add(item: EssaySuggestion) {
    if (busy.current) return;
    busy.current = true;
    setPendingSlug(item.slug);
    setMessage(null);
    let outcome: AddToJourneyOutcome;
    try {
      outcome = decideAddToJourney(
        await addContentsToJourney({ contentIds: [item.contentId], source: "essay_suggestion" }),
        item.slug,
      );
    } catch {
      outcome = { kind: "error", message: ADD_MESSAGES.error };
    }
    if (outcome.kind === "redirect") {
      router.push(outcome.href); // Mantém o botão travado até a navegação.
      return;
    }
    busy.current = false;
    setPendingSlug(null);
    setMessage({ title: item.title, text: outcome.message, error: outcome.kind === "error" });
  }

  return (
    <Card role="region" aria-labelledby="sugestoes-titulo" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="sugestoes-titulo" className="font-display text-xl font-bold text-ink">
          Conteúdos do Mapa para praticar
        </h2>
        <p className="text-sm text-muted">
          Estes conteúdos tratam das competências com pontos a melhorar. Adicione à sua Jornada só os que quiser.
        </p>
      </div>
      {groups.map((g) => (
        <div key={g.competency} className="flex flex-col gap-2">
          <h3 className="text-xs font-bold tracking-wide text-muted">COMPETÊNCIA {g.competency}</h3>
          <ul className="flex flex-col gap-2">
            {g.items.map((item) => (
              <li
                key={item.slug}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3"
              >
                <span className="font-bold text-ink">{item.title}</span>
                <Button
                  type="button"
                  disabled={pendingSlug !== null}
                  aria-label={`Adicionar à Jornada: ${item.title}`}
                  onClick={() => void add(item)}
                >
                  {pendingSlug === item.slug ? "Adicionando..." : "Adicionar à Jornada"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div role="status" aria-live="polite" aria-atomic="true">
        {message && (
          <p className={`rounded-md p-3 font-bold text-ink ${message.error ? "bg-coral-light" : "bg-mint-light"}`}>
            {message.title}: {message.text}
          </p>
        )}
      </div>
    </Card>
  );
}
