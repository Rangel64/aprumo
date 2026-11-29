import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DemoEssaysJsonSchema } from "../../../contracts/content";
import { ESSAY_ESTIMATE_DISCLAIMER, type EssayFeedbackAI } from "../../../contracts/essay";
import {
  assembleEssayFeedback,
  findWeakCompetencies,
  hasForeignLongQuote,
  SAFE_SUMMARY,
  sanitizeAiOutput,
} from "../post-validate";

const STUDENT =
  "O transporte lento reduz o tempo de descanso.\nAs calçadas ruins tornam o trajeto cansativo para quem mora longe do centro da cidade grande.";

const REWRITE =
  "A mobilidade urbana precária compromete profundamente o descanso, o estudo e a convivência de milhões de brasileiros todos os dias";

function output(over: Partial<EssayFeedbackAI["competencies"][number]>[] = []): EssayFeedbackAI {
  return {
    summary: "Siga desenvolvendo.",
    competencies: [1, 2, 3, 4, 5].map((id, i) => ({
      id,
      assessable: id !== 5,
      scoreEstimate: id === 5 ? null : 160,
      strengths: [],
      improvements: [],
      evidence: [],
      ...over[i],
    })),
  } as EssayFeedbackAI;
}

describe("hasForeignLongQuote (RN-023)", () => {
  it.each([
    ["retas", `Troque por "${REWRITE}".`],
    ["curvas", `Troque por “${REWRITE}”.`],
    ["angulares", `Troque por «${REWRITE}».`],
    ["simples", `Troque por '${REWRITE}'.`],
    ["simples curvas", `Troque por ‘${REWRITE}’.`],
  ])("acusa reescrita entre aspas %s", (_, item) => {
    expect(hasForeignLongQuote(item, STUDENT)).toBe(true);
  });

  it("aceita citação longa que veio do aluno, mesmo com quebra de linha e pontuação diferentes", () => {
    const item =
      'Veja "descanso. As calçadas ruins tornam o trajeto cansativo para quem mora longe do centro," com atenção.';
    expect(hasForeignLongQuote(item, STUDENT)).toBe(false);
  });

  it("aceita citação curta (até 12 palavras) e texto sem aspas", () => {
    expect(hasForeignLongQuote('Prefira termos como "um dois três quatro cinco seis sete oito nove dez onze doze".', STUDENT)).toBe(false);
    expect(hasForeignLongQuote("Explique melhor a relação de causa.", STUDENT)).toBe(false);
  });

  it.each([
    ["curva abrindo e reta fechando", `Use “${REWRITE}".`],
    ["baixa alemã", `Use „${REWRITE}“.`],
    ["angulares simples", `Use ‹${REWRITE}›.`],
    ["crases", `Use \`${REWRITE}\`.`],
    ["simples dentro de duplas", `Use "'${REWRITE}'".`],
    ["apóstrofo dentro da citação", `Use 'a caixa d'água ${REWRITE}'.`],
  ])("acusa reescrita com aspas misturadas: %s", (_, item) => {
    expect(hasForeignLongQuote(item, STUDENT)).toBe(true);
  });

  it("acusa reescrita fatiada em citações curtas", () => {
    const words = REWRITE.split(" ");
    const item = `Comece com "${words.slice(0, 7).join(" ")}" e siga com "${words.slice(7, 14).join(" ")}".`;
    expect(hasForeignLongQuote(item, STUDENT)).toBe(true);
  });

  it("citações do próprio aluno não entram na soma", () => {
    const item = 'Compare "O transporte lento reduz o tempo de descanso" com "calçadas ruins" e "centro da cidade grande".';
    expect(hasForeignLongQuote(item, STUDENT)).toBe(false);
  });

  it("não confunde apóstrofo dentro de palavra com aspas", () => {
    expect(hasForeignLongQuote(`A caixa d'água ${REWRITE} e o copo d'água.`, STUDENT)).toBe(false);
  });
});

describe("sanitizeAiOutput", () => {
  it("descarta evidência que não é trecho literal", () => {
    const result = sanitizeAiOutput(
      output([{ evidence: ["O transporte lento", "o transporte LENTO", "frase inventada"] }]),
      STUDENT,
    );
    expect(result.competencies[0].evidence).toEqual(["O transporte lento"]);
  });

  it("descarta itens com reescrita e troca o resumo que a contenha", () => {
    const result = sanitizeAiOutput(
      {
        ...output([{ strengths: [`Ficaria: "${REWRITE}"`, "Boa clareza."], improvements: [`Use “${REWRITE}”`] }]),
        summary: `Reescreva assim: "${REWRITE}"`,
      },
      STUDENT,
    );
    expect(result.competencies[0].strengths).toEqual(["Boa clareza."]);
    expect(result.competencies[0].improvements).toEqual([]);
    expect(result.summary).toBe(SAFE_SUMMARY);
  });
});

describe("campos derivados no servidor", () => {
  const scores = output([
    { scoreEstimate: 120 },
    { scoreEstimate: 40 },
    { scoreEstimate: 200 },
    { scoreEstimate: 40 },
  ]);

  it("competências fracas: até o limiar, a menor primeiro, empate por id", () => {
    expect(findWeakCompetencies(scores, 120)).toEqual([2, 4, 1]);
    expect(findWeakCompetencies(scores, 0)).toEqual([]);
  });

  it("monta nomes, aviso literal e total só das avaliáveis", () => {
    const feedback = assembleEssayFeedback({
      output: scores,
      part: "development",
      modelKey: "fake",
      promptVersion: "essay-feedback@v1",
      weakThreshold: 120,
      suggestions: [],
    });
    expect(feedback.isEstimate).toBe(true);
    expect(feedback.disclaimer).toBe(ESSAY_ESTIMATE_DISCLAIMER);
    expect(feedback.totalEstimate).toBe(400);
    expect(feedback.competencies[4]).toMatchObject({ id: 5, assessable: false, scoreEstimate: null });
    expect(feedback.competencies[0].name).toMatch(/modalidade escrita formal/);
  });

  it("total nulo quando nada é avaliável", () => {
    const none = output(Array.from({ length: 5 }, () => ({ assessable: false, scoreEstimate: null })));
    const feedback = assembleEssayFeedback({
      output: none,
      part: "introduction",
      modelKey: "fake",
      promptVersion: "essay-feedback@v1",
      weakThreshold: 120,
      suggestions: [],
    });
    expect(feedback.totalEstimate).toBeNull();
  });
});

describe("content/essays/demo-essays.json", () => {
  const read = (p: string) => JSON.parse(readFileSync(resolve(process.cwd(), p), "utf8")) as unknown;
  const demo = DemoEssaysJsonSchema.parse(read("content/essays/demo-essays.json"));
  const config = read("content/config.json") as Record<string, number>;
  const all = [...demo.demoAccountEssays, ...demo.fallbackExamples];

  it("tem 2 redações da conta demo e uma reserva por parte", () => {
    expect(demo.demoAccountEssays).toHaveLength(2);
    expect(demo.fallbackExamples.map((e) => e.part).sort()).toEqual(["conclusion", "development", "introduction"]);
  });

  it("segue as mesmas regras de um retorno gerado", () => {
    for (const essay of all) {
      expect(essay.body.length).toBeGreaterThanOrEqual(config.essay_min_chars);
      expect(essay.body.length).toBeLessThanOrEqual(config.essay_max_chars);
      expect(essay.feedback.part).toBe(essay.part);
      const output = { summary: essay.feedback.summary, competencies: essay.feedback.competencies };
      expect(sanitizeAiOutput(output, essay.body)).toEqual(output);
      expect(essay.feedback.weakCompetencies).toEqual(
        findWeakCompetencies(output, config.essay_weak_score_threshold),
      );
    }
  });
});
