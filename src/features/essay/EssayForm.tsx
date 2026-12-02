"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Card, ProgressBar } from "@/components/ui";
import { ESSAY_PARTS, type EssayFeedbackResponse, type EssayPart } from "@/contracts/essay";
import { API_ROUTES, ROUTES } from "@/contracts/routes";
import type { EssayQuota } from "@/contracts/views";
import type { EssayTopicView } from "@/server/queries/essay";
import {
  blockReason,
  GENERIC_SUBMIT_ERROR,
  INTERVENTION_ELEMENTS,
  normalizeEssayText,
  PART_INFO,
  quotaLabel,
  readSubmitError,
  textProblem,
  type SubmitError,
} from "./essay-model";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-dark";

type Props = {
  topics: EssayTopicView[];
  quota: EssayQuota;
  minChars: number;
  maxChars: number;
  /** Partes em que o aluno já recebeu retorno. */
  practiced: EssayPart[];
};

/** Treino por partes (US-042, US-043). O texto fica só no estado da tela e vai direto à rota. */
export function EssayForm({ topics, quota, minChars, maxChars, practiced }: Props) {
  const router = useRouter();
  const [topicId, setTopicId] = useState(topics[0].id);
  const [part, setPart] = useState<EssayPart>("introduction");
  // Um rascunho por tema e parte: trocar de etapa não apaga o que foi escrito.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [guidance, setGuidance] = useState<string | null>(null);
  const [error, setError] = useState<SubmitError | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  const topic = topics.find((t) => t.id === topicId) ?? topics[0];
  const key = `${topic.id}:${part}`;
  const text = drafts[key] ?? "";
  const length = normalizeEssayText(text).length;
  const blocked = error?.code === "QUOTA_USER_EXCEEDED" ? error.message : blockReason(quota);
  const step = ESSAY_PARTS.indexOf(part) + 1;

  function clearMessages() {
    setGuidance(null);
    setError(null);
  }

  async function send() {
    if (sending.current || blocked) return;
    clearMessages();
    const problem = textProblem(text, minChars, maxChars);
    if (problem) {
      setGuidance(problem);
      textRef.current?.focus();
      return;
    }
    sending.current = true;
    setPending(true);
    try {
      const res = await fetch(API_ROUTES.essayFeedback, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topicId: topic.id, part, text }),
      });
      const body: unknown = await res.json().catch(() => null);
      const submissionId = (body as Partial<EssayFeedbackResponse> | null)?.submissionId;
      if (res.ok && submissionId) {
        router.push(ROUTES.essayResult(submissionId));
        return; // Mantém o botão travado até a navegação.
      }
      setError(readSubmitError(body));
    } catch {
      setError({ code: null, message: GENERIC_SUBMIT_ERROR, retryable: true });
    }
    sending.current = false;
    setPending(false);
    // O aviso recebe o foco depois de renderizar, para o erro ser lido e "Tentar de novo" ficar à mão.
    requestAnimationFrame(() => noticeRef.current?.focus());
    router.refresh(); // Atualiza o contador sem apagar o texto.
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr] lg:items-start">
      <Card className="p-4">
        <fieldset className="flex flex-col gap-2" disabled={pending}>
          <legend className="mb-3 text-xs font-bold tracking-wide text-muted">
            ESTRUTURA DA REDAÇÃO
          </legend>
          {ESSAY_PARTS.map((p, i) => {
            const done = practiced.includes(p);
            return (
              <label
                key={p}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-transparent p-2 has-[:checked]:bg-purple-light has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-purple-dark"
              >
                <input
                  type="radio"
                  name="parte"
                  value={p}
                  checked={part === p}
                  onChange={() => {
                    clearMessages();
                    setPart(p);
                  }}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`flex size-7 shrink-0 items-center justify-center rounded-pill text-sm font-bold ${
                    done ? "bg-mint text-ink" : part === p ? "bg-purple-dark text-white" : "border border-line text-muted"
                  }`}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="flex flex-col">
                  <span className="text-sm font-bold text-ink">{PART_INFO[p].label}</span>
                  <span className="text-xs text-muted">
                    {PART_INFO[p].hint}
                    {done && <span className="sr-only">, já praticada</span>}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <div className="mt-4 flex flex-col gap-2 border-t border-line pt-3">
          <p className="text-xs font-bold text-ink">
            {practiced.length} de {ESSAY_PARTS.length} partes praticadas
          </p>
          <ProgressBar value={practiced.length} max={ESSAY_PARTS.length} label="Partes praticadas" />
        </div>
      </Card>

      <div className="flex min-w-0 flex-col gap-4">
        <section aria-labelledby="tema-titulo" className="flex flex-col gap-3 rounded-lg bg-purple-dark p-6 text-white shadow-purple">
          <h2 id="tema-titulo" className="text-xs font-bold tracking-wide">
            TEMA DE HOJE
          </h2>
          <p className="font-display text-xl font-bold">{topic.title}</p>
          {topics.length > 1 && (
            <label className="flex flex-col gap-1 text-sm font-bold">
              Trocar de tema
              <select
                value={topic.id}
                disabled={pending}
                onChange={(e) => {
                  clearMessages();
                  setTopicId(e.target.value);
                }}
                className="w-full rounded-md bg-white px-3 py-2 font-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <details key={topic.id}>
            <summary className="cursor-pointer text-sm font-bold underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              Ver textos motivadores
            </summary>
            <p className="mt-2 whitespace-pre-line">{topic.motivatingText}</p>
            {topic.sourceCitation && <p className="mt-2 text-xs">Fonte: {topic.sourceCitation}</p>}
          </details>
        </section>

        <Card className="flex flex-col gap-3">
          <p className="text-xs font-bold tracking-wide text-purple-text">
            PARTE {step} DE {ESSAY_PARTS.length}
          </p>
          <h2 id="parte-titulo" className="font-display text-2xl font-bold text-ink">
            {PART_INFO[part].label}
          </h2>
          <p id="parte-guia" className="text-muted">
            {PART_INFO[part].guide}
          </p>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="flex flex-col gap-3"
          >
            <textarea
              ref={textRef}
              aria-labelledby="parte-titulo"
              aria-describedby="parte-guia parte-contador"
              value={text}
              readOnly={pending}
              rows={9}
              onChange={(e) => {
                setGuidance(null);
                setDrafts((d) => ({ ...d, [key]: e.target.value }));
              }}
              placeholder="Escreva esta parte com as suas palavras."
              className={`w-full resize-y rounded-md border border-line bg-cream p-4 leading-relaxed text-ink ${focus}`}
            />
            <p id="parte-contador" className="text-sm text-muted">
              {length} de {maxChars} caracteres (mínimo {minChars})
            </p>
            {part === "conclusion" && (
              <p className="rounded-md bg-yellow-light p-3 text-sm text-ink">
                <strong>5 elementos da proposta de intervenção:</strong> {INTERVENTION_ELEMENTS.join(", ")}.
              </p>
            )}

            {/* Região viva sempre no DOM, com uma mensagem por vez. */}
            <div role="status" aria-live="polite" aria-atomic="true">
              {pending ? (
                <p className="font-bold text-purple-text">Corrigindo sua redação...</p>
              ) : blocked ? (
                <p
                  ref={noticeRef}
                  tabIndex={-1}
                  className="rounded-md bg-orange-light p-3 font-bold text-ink outline-none"
                >
                  {blocked}
                </p>
              ) : error ? (
                <p
                  ref={noticeRef}
                  tabIndex={-1}
                  className="rounded-md bg-coral-light p-3 font-bold text-ink outline-none"
                >
                  {error.message}
                </p>
              ) : guidance ? (
                <p className="rounded-md bg-yellow-light p-3 font-bold text-ink">{guidance}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-bold text-ink">{quotaLabel(quota)}</p>
              <Button type="submit" disabled={pending || blocked !== null}>
                {pending ? "Corrigindo..." : error?.retryable ? "Tentar de novo" : "Ver retorno desta parte"}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
