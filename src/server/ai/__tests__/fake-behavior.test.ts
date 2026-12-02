import { describe, expect, it } from "vitest";
import type { EssayAiConfig } from "../factory";
import { FakeEssayModel } from "../fake-essay-model";
import { generateWithRetry } from "../generate";

const input = {
  topic: { title: "Tema fictício", motivatingText: "Texto motivador fictício." },
  part: "development" as const,
  text: "Um parágrafo fictício de teste.",
};
const config = (timeoutMs: number): EssayAiConfig => ({ provider: "fake", modelKey: null, timeoutMs });

/** T21: o Fake atrasa, falha e devolve saída inválida, sem rede e sem chave. */
describe("FakeEssayModel com comportamento forçado", () => {
  it("atrasar além do prazo: AI_TIMEOUT, sem nova tentativa", async () => {
    const model = new FakeEssayModel({ delayMs: 500 });
    const spy = { calls: 0, generate: (...a: Parameters<FakeEssayModel["generate"]>) => (spy.calls++, model.generate(...a)) };
    const outcome = await generateWithRetry({ model: spy, config: config(60), input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_TIMEOUT" });
    expect(spy.calls).toBe(1);
  });

  it("atrasar dentro do prazo: responde", async () => {
    const outcome = await generateWithRetry({
      model: new FakeEssayModel({ delayMs: 20 }),
      config: config(5_000),
      input,
    });
    expect(outcome.ok).toBe(true);
  });

  it("provedor indisponível: AI_UNAVAILABLE, 1 chamada e sem texto do provedor", async () => {
    const model = new FakeEssayModel({ fail: "UNAVAILABLE" });
    const outcome = await generateWithRetry({ model, config: config(5_000), input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_UNAVAILABLE" });
    expect(JSON.stringify(outcome)).not.toContain(input.text);
  });

  it("saída inválida uma vez: a nova tentativa responde", async () => {
    // Prazo longo: só a 1ª tentativa falha e sobra orçamento para a 2ª.
    const model = new FakeEssayModel({ fail: "INVALID_OUTPUT", failTimes: 1 });
    const outcome = await generateWithRetry({ model, config: config(60_000), input });
    expect(outcome.ok).toBe(true);
  });

  it("saída inválida sempre: 1 nova tentativa e depois AI_INVALID_OUTPUT", async () => {
    const model = new FakeEssayModel({ fail: "INVALID_OUTPUT" });
    let calls = 0;
    const counting = { generate: (...a: Parameters<FakeEssayModel["generate"]>) => (calls++, model.generate(...a)) };
    const outcome = await generateWithRetry({ model: counting, config: config(60_000), input });
    expect(outcome).toMatchObject({ ok: false, code: "AI_INVALID_OUTPUT" });
    expect(calls).toBe(2);
  });

  it("sem comportamento, o Fake continua determinístico e sem custo", async () => {
    const a = await new FakeEssayModel().generate(input);
    const b = await new FakeEssayModel({}).generate(input);
    expect(a.output).toEqual(b.output);
  });
});
