import { describe, expect, it } from "vitest";
import { EssayQuotaSchema } from "../contracts/views";
import { buildEssayQuota, decideQuota, resolveDailyLimit, type QuotaState } from "./quota";

const base: QuotaState & { estimateUsd: number } = {
  aiEnabled: true,
  used: 0,
  limit: 3,
  spentUsd: 0,
  budgetUsd: 20,
  estimateUsd: 0.01,
};

describe("resolveDailyLimit", () => {
  const cfg = { perUser: 3, demo: 15 };

  it("usa o limite por aluno ou o da conta demo", () => {
    expect(resolveDailyLimit({ ...cfg, override: null, isDemo: false })).toBe(3);
    expect(resolveDailyLimit({ ...cfg, override: null, isDemo: true })).toBe(15);
  });

  it("o override do perfil vence, inclusive zero e na conta demo", () => {
    expect(resolveDailyLimit({ ...cfg, override: 0, isDemo: false })).toBe(0);
    expect(resolveDailyLimit({ ...cfg, override: 7, isDemo: true })).toBe(7);
  });
});

describe("decideQuota", () => {
  it("libera dentro do limite e do teto", () => {
    expect(decideQuota(base)).toBeNull();
    expect(decideQuota({ ...base, used: 2 })).toBeNull();
  });

  it("kill switch vence qualquer outra regra", () => {
    expect(decideQuota({ ...base, aiEnabled: false, used: 99, spentUsd: 99 })).toBe("AI_DISABLED");
  });

  it("limite do aluno esgotado, inclusive limite zero", () => {
    expect(decideQuota({ ...base, used: 3 })).toBe("QUOTA_USER_EXCEEDED");
    expect(decideQuota({ ...base, limit: 0 })).toBe("QUOTA_USER_EXCEEDED");
  });

  it("teto global: atingido ou estourado pela estimativa", () => {
    expect(decideQuota({ ...base, spentUsd: 20, estimateUsd: 0 })).toBe("QUOTA_GLOBAL_EXCEEDED");
    expect(decideQuota({ ...base, spentUsd: 19.995 })).toBe("QUOTA_GLOBAL_EXCEEDED");
    expect(decideQuota({ ...base, budgetUsd: 0, estimateUsd: 0 })).toBe("QUOTA_GLOBAL_EXCEEDED");
  });

  it("estimativa que fecha exatamente no teto ainda passa", () => {
    expect(decideQuota({ ...base, spentUsd: 19, estimateUsd: 1 })).toBeNull();
  });
});

describe("buildEssayQuota", () => {
  it("calcula o restante sem ficar negativo e segue o schema", () => {
    const quota = buildEssayQuota({ ...base, used: 5, limit: 3 });
    expect(quota).toEqual({ used: 5, limit: 3, remaining: 0, globalAvailable: true });
    expect(EssayQuotaSchema.safeParse(quota).success).toBe(true);
  });

  it("globalAvailable falso com IA desligada ou teto atingido", () => {
    expect(buildEssayQuota({ ...base, aiEnabled: false }).globalAvailable).toBe(false);
    expect(buildEssayQuota({ ...base, spentUsd: 20 }).globalAvailable).toBe(false);
  });
});
