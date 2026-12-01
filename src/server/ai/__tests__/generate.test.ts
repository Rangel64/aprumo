import { describe, expect, it, vi } from "vitest";
import type { EssayAiConfig } from "../factory";
import { FakeEssayModel } from "../fake-essay-model";
import { estimateAttemptUsd, generateWithRetry, usageCostUsd } from "../generate";
import { EssayModelError, type EssayFeedbackModel } from "../types";

const input = {
  topic: { title: "Tema fictício", motivatingText: "Texto motivador fictício." },
  part: "development" as const,
  text: "Um parágrafo fictício de teste.",
};
const fake: EssayAiConfig = { provider: "fake", modelKey: null, timeoutMs: 45_000 };
const real: EssayAiConfig = { provider: "ai-sdk", modelKey: "anthropic-haiku-5.5", timeoutMs: 45_000 };
const usage = { inputTokens: 1_000_000, outputTokens: 0 };

const okResult = async () => ({ ...(await new FakeEssayModel().generate(input)), modelKey: "anthropic-haiku-5.5" });
const model = (generate: EssayFeedbackModel["generate"]) => ({ generate: vi.fn(generate) });
const invalid = (withUsage = false) =>
  new EssayModelError("INVALID_OUTPUT", "inválido", withUsage ? { usage } : {});

describe("custo", () => {
  it("fake não custa; modelo real estima o pior caso", () => {
    expect(estimateAttemptUsd(fake, input)).toBe(0);
    expect(estimateAttemptUsd(real, input)).toBeGreaterThan(0.002);
    expect(usageCostUsd("fake", usage)).toBe(0);
  });

  it("custo minúsculo arredonda para cima, nunca some", () => {
    expect(usageCostUsd("anthropic-haiku-5.5", { inputTokens: 1, outputTokens: 0 })).toBe(0.000001);
  });
});

describe("generateWithRetry", () => {
  it("sucesso de primeira", async () => {
    const m = model(okResult);
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome.ok).toBe(true);
    expect(m.generate).toHaveBeenCalledTimes(1);
    expect(outcome.spend.costUsd).toBeGreaterThan(0);
  });

  it.each([
    { inputTokens: 0, outputTokens: 0 },
    { inputTokens: 100, outputTokens: 0 },
  ])("sucesso sem contagem completa do provedor cobra o pior caso (%o)", async (partial) => {
    const m = model(async () => ({ ...(await okResult()), usage: partial }));
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome.spend.costUsd).toBe(estimateAttemptUsd(real, input));
  });

  it("sucesso com contagem completa cobra o contado", async () => {
    const counted = { inputTokens: 1000, outputTokens: 100 };
    const m = model(async () => ({ ...(await okResult()), usage: counted }));
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome.spend.costUsd).toBe(usageCostUsd("anthropic-haiku-5.5", counted));
  });

  it("saída inválida: 1 nova tentativa e soma o gasto das duas", async () => {
    let n = 0;
    const m = model(async () => {
      if (n++ === 0) throw invalid(true);
      return { ...(await okResult()), usage };
    });
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome.ok).toBe(true);
    expect(outcome.spend).toMatchObject({ inputTokens: 2_000_000 });
    expect(m.generate).toHaveBeenCalledTimes(2);
  });

  it("saída inválida duas vezes vira AI_INVALID_OUTPUT, sem 3ª chamada", async () => {
    const m = model(async () => {
      throw invalid();
    });
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_INVALID_OUTPUT" });
    expect(m.generate).toHaveBeenCalledTimes(2);
    expect(outcome.spend.costUsd).toBeCloseTo(estimateAttemptUsd(real, input) * 2, 6);
  });

  it("não tenta de novo sem tempo no orçamento", async () => {
    const m = model(async () => {
      throw invalid();
    });
    let clock = 0;
    const outcome = await generateWithRetry({
      model: m,
      config: real,
      input,
      now: () => (clock++ === 0 ? 0 : 30_000),
    });
    expect(outcome).toMatchObject({ ok: false, code: "AI_INVALID_OUTPUT" });
    expect(m.generate).toHaveBeenCalledTimes(1);
  });

  it("indisponível: sem nova tentativa e sem custo", async () => {
    const m = model(async () => {
      throw new EssayModelError("UNAVAILABLE", "fora");
    });
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_UNAVAILABLE", spend: { costUsd: 0 } });
    expect(m.generate).toHaveBeenCalledTimes(1);
  });

  it("timeout: sem nova tentativa e cobra o pior caso", async () => {
    const m = model(async () => {
      throw new EssayModelError("TIMEOUT", "demorou");
    });
    const outcome = await generateWithRetry({ model: m, config: real, input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_TIMEOUT" });
    expect(outcome.spend.costUsd).toBe(estimateAttemptUsd(real, input));
  });

  it("orçamento estourado: mesmo erro genérico do adapter vira AI_TIMEOUT", async () => {
    const m = model(
      (_input, opts) =>
        new Promise((_, reject) => {
          opts?.signal?.addEventListener("abort", () =>
            reject(new EssayModelError("ABORTED", "cancelada")),
          );
        }),
    );
    const outcome = await generateWithRetry({ model: m, config: { ...fake, timeoutMs: 20 }, input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_TIMEOUT" });
  });
});
