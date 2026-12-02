import { describe, expect, it, vi } from "vitest";
import { FakeEssayModel } from "../../src/server/ai/fake-essay-model";
import { EssayModelError } from "../../src/server/ai/types";
import { CALLS, CONFIRM_ENV_VALUE, main, renderReport, type MeasureDeps } from "../measure-essay-latency";
import { readFileSync } from "node:fs";

const read = (p: string) => JSON.parse(readFileSync(p, "utf8")) as unknown;
const realEnv = { AI_PROVIDER: "ai-sdk", AI_ESSAY_MODEL_KEY: "anthropic-haiku-5.5" };

function deps(model = new FakeEssayModel(), tick = 1_000) {
  const logs: string[] = [];
  let t = 0;
  const written: Record<string, string> = {};
  const d: MeasureDeps = {
    createModel: vi.fn(() => model),
    readJson: read,
    writeText: (p, text) => void (written[p] = text),
    now: () => (t += tick),
    today: () => "2026-12-02",
    log: (l) => void logs.push(l),
  };
  return { d, logs, written };
}

describe("measure-essay-latency", () => {
  it("recusa sem as duas confirmações e não chama o modelo", async () => {
    for (const [args, env] of [
      [[], realEnv],
      [["--confirm-spend"], realEnv],
      [[], { ...realEnv, LATENCY_CONFIRM_SPEND: CONFIRM_ENV_VALUE }],
    ] as const) {
      const { d } = deps();
      expect(await main([...args], { ...env }, d)).toBe(2);
      expect(d.createModel).not.toHaveBeenCalled();
    }
  });

  it("dry-run valida e não chama o provedor", async () => {
    const { d, logs } = deps();
    expect(await main(["--dry-run"], realEnv, d)).toBe(0);
    expect(d.createModel).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("Nada foi chamado");
  });

  it("exige o modelo real", async () => {
    const { d } = deps();
    expect(await main(["--dry-run"], { AI_PROVIDER: "fake" }, d)).toBe(1);
  });

  it("20 chamadas, só métricas gravadas e falha sem texto do provedor", async () => {
    let n = 0;
    const flaky = {
      generate: (...a: Parameters<FakeEssayModel["generate"]>) =>
        ++n === 3 ? Promise.reject(new EssayModelError("UNAVAILABLE", "segredo-do-provedor")) : new FakeEssayModel().generate(...a),
    };
    const { d, logs, written } = deps(flaky as unknown as FakeEssayModel);
    const env = { ...realEnv, LATENCY_CONFIRM_SPEND: CONFIRM_ENV_VALUE };
    expect(await main(["--confirm-spend"], env, d)).toBe(0);
    expect(n).toBe(CALLS);
    const report = Object.values(written)[0];
    expect(report).toContain("20 (1 com falha");
    expect(report).toMatch(/p95 \| 1,0 s/);
    expect(logs.join("\n")).not.toContain("segredo-do-provedor");
    expect(logs.join("\n")).toContain("UNAVAILABLE");
    expect(report).not.toMatch(/Aluno|parágrafo/);
  });

  it("sinaliza streaming só com p95 acima de 15 s", () => {
    expect(renderReport("m", "2026-12-02", [20_000], 0)).toContain("relatar ao grupo");
    expect(renderReport("m", "2026-12-02", [1_000], 0)).toContain("streaming não é necessário");
  });
});
