import { describe, expect, it } from "vitest";
import {
  blockReason,
  GENERIC_SUBMIT_ERROR,
  normalizeEssayText,
  PENDING_STALE_MS,
  quotaLabel,
  readSubmitError,
  sampleNotice,
  showExample,
  groupSuggestions,
  submissionState,
  textProblem,
} from "../essay-model";

describe("textProblem", () => {
  it("conta como o servidor: sem espaços nas pontas e CRLF como uma quebra", () => {
    expect(normalizeEssayText("  a\r\nb  ")).toBe("a\nb");
    expect(textProblem(`  ${"a".repeat(9)}   `, 10, 20)).toMatch(/faltam 1\)/);
    expect(textProblem("a".repeat(10), 10, 20)).toBeNull();
    expect(textProblem("a".repeat(20), 10, 20)).toBeNull();
  });

  it("orienta e avisa que nada foi consumido", () => {
    expect(textProblem("", 200, 3000)).toMatch(/pelo menos 200.*Nenhum uso/);
    expect(textProblem("a".repeat(21), 10, 20)).toMatch(/sobram 1\).*Nenhum uso/);
  });
});

describe("contador e bloqueio", () => {
  const quota = { used: 1, limit: 3, remaining: 2, globalAvailable: true };

  it("rótulo no singular e no plural", () => {
    expect(quotaLabel(quota)).toBe("2 de 3 retornos restantes hoje");
    expect(quotaLabel({ ...quota, remaining: 1 })).toBe("1 de 3 retorno restante hoje");
  });

  it("bloqueia sem usos ou com a IA indisponível", () => {
    expect(blockReason(quota)).toBeNull();
    expect(blockReason({ ...quota, remaining: 0 })).toMatch(/todos os retornos/);
    expect(blockReason({ ...quota, globalAvailable: false })).toMatch(/indisponível/);
    // Sem usos e com a IA fora do ar: vale o aviso de indisponibilidade.
    expect(blockReason({ ...quota, remaining: 0, globalAvailable: false })).toMatch(/indisponível/);
  });
});

describe("readSubmitError", () => {
  it("usa a mensagem da rota e marca o que vale tentar de novo", () => {
    expect(readSubmitError({ error: { code: "AI_TIMEOUT", message: "demorou" } })).toEqual({
      code: "AI_TIMEOUT",
      message: "demorou",
      retryable: true,
    });
    expect(readSubmitError({ error: { code: "QUOTA_USER_EXCEEDED", message: "acabou" } }).retryable).toBe(false);
  });

  it.each([null, "texto", {}, { error: { code: "OUTRO", message: "stack interna" } }])(
    "corpo inesperado vira erro genérico (%o)",
    (body) => {
      expect(readSubmitError(body)).toEqual({ code: null, message: GENERIC_SUBMIT_ERROR, retryable: true });
    },
  );
});

describe("sampleNotice", () => {
  it("identifica retorno fake e de exemplo; modelo real não tem aviso", () => {
    expect(sampleNotice("fake")).toMatch(/nenhuma IA avaliou/);
    expect(sampleNotice("exemplo-manual")).toMatch(/Não foi gerado por IA/);
    expect(sampleNotice("anthropic-haiku-5.5")).toBeNull();
  });
});

describe("submissionState", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const at = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("com retorno gravado está pronta, qualquer que seja o status", () => {
    expect(submissionState({ status: "pending", hasFeedback: true, createdAt: at(0), now })).toBe("ready");
  });

  it("pending recente aguarda; antiga vira não concluída", () => {
    expect(submissionState({ status: "pending", hasFeedback: false, createdAt: at(1000), now })).toBe("pending");
    expect(
      submissionState({ status: "pending", hasFeedback: false, createdAt: at(PENDING_STALE_MS + 1), now }),
    ).toBe("failed");
  });

  it("failed, ou completed sem retorno, é não concluída", () => {
    expect(submissionState({ status: "failed", hasFeedback: false, createdAt: at(0), now })).toBe("failed");
    expect(submissionState({ status: "completed", hasFeedback: false, createdAt: at(0), now })).toBe("failed");
  });
});

describe("exemplo e sugestões (T20)", () => {
  it("mostra o exemplo só quando a IA não está disponível globalmente", () => {
    expect(showExample({ used: 0, limit: 3, remaining: 3, globalAvailable: false })).toBe(true);
    expect(showExample({ used: 3, limit: 3, remaining: 0, globalAvailable: true })).toBe(false);
  });

  const s = (competency: 1 | 2 | 3 | 4 | 5, slug: string) => ({
    competency,
    contentId: "00000000-0000-4000-8000-000000000001",
    slug,
    title: slug,
  });

  it("agrupa por competência, na ordem recebida, sem repetir o conteúdo", () => {
    const groups = groupSuggestions([s(4, "a"), s(4, "b"), s(4, "a"), s(1, "a")]);
    expect(groups.map((g) => [g.competency, g.items.map((i) => i.slug)])).toEqual([
      [4, ["a", "b"]],
      [1, ["a"]],
    ]);
  });

  it("sem sugestões, sem grupos (nada é prometido)", () => {
    expect(groupSuggestions([])).toEqual([]);
  });
});
