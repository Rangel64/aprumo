/**
 * Pós-validação do retorno (RN-023) e campos derivados pelo servidor. Funções puras.
 *
 * Limite conhecido: uma reescrita SEM aspas não é detectável aqui; depende do prompt e do eval
 * (D-010).
 */
import {
  ESSAY_COMPETENCY_NAMES,
  ESSAY_ESTIMATE_DISCLAIMER,
  EssayFeedbackSchema,
  type EssayFeedback,
  type EssayFeedbackAI,
  type EssayPart,
  type EssaySuggestion,
} from "../../contracts/essay";

/**
 * Palavras entre aspas que não vieram do aluno, somadas por item: acima disto o item é descartado.
 * A soma impede fatiar uma reescrita em várias citações curtas.
 */
export const MAX_FOREIGN_QUOTE_WORDS = 12;

export const SAFE_SUMMARY =
  "Veja as orientações de cada competência e ajuste você mesmo o texto, começando pelas de menor estimativa.";

const normalizeNewlines = (s: string): string => s.replace(/\r\n?/g, "\n");

// Todas as formas de aspas viram uma só por família, para abertura e fechamento misturados.
const toDoubleQuotes = (s: string): string => s.replace(/[“”„‟«»‹›〝〞＂]/g, '"');
const toSingleQuotes = (s: string): string => s.replace(/[‘’‚‛`´＇]/g, "'");

const DOUBLE_QUOTED = /"([^"]*)"/g;
// A simples só abre e fecha fora de palavra (não pega o apóstrofo de "d'água").
const SINGLE_QUOTED = /(?<![\p{L}\p{N}])'(?=\S)([\s\S]+?)'(?![\p{L}\p{N}])/gu;

/** Comparação tolerante a caixa, espaços e formato das aspas. */
const loose = (s: string): string =>
  toSingleQuotes(toDoubleQuotes(s)).replace(/\s+/g, " ").trim().toLowerCase();

/** Verdadeiro se as citações que não vieram do aluno somam muitas palavras (provável reescrita). */
export function hasForeignLongQuote(item: string, studentText: string): boolean {
  const source = loose(studentText);
  const quoted = [
    ...toDoubleQuotes(item).matchAll(DOUBLE_QUOTED),
    ...toSingleQuotes(item).matchAll(SINGLE_QUOTED),
  ];
  // Conjunto: a mesma citação vista pelas duas famílias (aninhada) conta uma vez.
  const foreign = new Set<string>();
  for (const match of quoted) {
    // Pontuação e aspas nas bordas da citação não contam como diferença.
    const core = loose(match[1]).replace(/^[\s.,;:!?…"']+|[\s.,;:!?…"']+$/g, "");
    if (core && !source.includes(core)) foreign.add(core);
  }
  const words = [...foreign].reduce((total, c) => total + c.split(" ").length, 0);
  return words > MAX_FOREIGN_QUOTE_WORDS;
}

export function sanitizeAiOutput(output: EssayFeedbackAI, studentText: string): EssayFeedbackAI {
  const text = normalizeNewlines(studentText);
  const clean = (items: string[]) => items.filter((i) => !hasForeignLongQuote(i, text));
  return {
    summary: hasForeignLongQuote(output.summary, text) ? SAFE_SUMMARY : output.summary,
    competencies: output.competencies.map((c) => ({
      ...c,
      strengths: clean(c.strengths),
      improvements: clean(c.improvements),
      // Só trechos LITERAIS do aluno.
      evidence: c.evidence.filter((e) => text.includes(normalizeNewlines(e))),
    })),
  };
}

/** Competências avaliáveis com estimativa até o limiar, a menor primeiro (empate: menor id). */
export function findWeakCompetencies(output: EssayFeedbackAI, threshold: number): number[] {
  return output.competencies
    .flatMap((c) =>
      c.assessable && c.scoreEstimate !== null && c.scoreEstimate <= threshold
        ? [{ id: c.id, score: c.scoreEstimate }]
        : [],
    )
    .sort((a, b) => a.score - b.score || a.id - b.id)
    .map((c) => c.id);
}

/** Monta o retorno completo: nomes, aviso, total e competências fracas vêm sempre do servidor. */
export function assembleEssayFeedback(input: {
  output: EssayFeedbackAI;
  part: EssayPart;
  modelKey: string;
  promptVersion: string;
  weakThreshold: number;
  suggestions: EssaySuggestion[];
}): EssayFeedback {
  const { output } = input;
  const scores = output.competencies.flatMap((c) =>
    c.assessable && c.scoreEstimate !== null ? [c.scoreEstimate as number] : [],
  );
  return EssayFeedbackSchema.parse({
    isEstimate: true,
    disclaimer: ESSAY_ESTIMATE_DISCLAIMER,
    promptVersion: input.promptVersion,
    modelKey: input.modelKey,
    part: input.part,
    competencies: output.competencies.map((c) => ({
      ...c,
      name: ESSAY_COMPETENCY_NAMES[c.id as 1 | 2 | 3 | 4 | 5],
    })),
    totalEstimate: scores.length === 0 ? null : scores.reduce((a, b) => a + b, 0),
    summary: output.summary,
    weakCompetencies: findWeakCompetencies(output, input.weakThreshold),
    suggestions: input.suggestions,
  });
}
