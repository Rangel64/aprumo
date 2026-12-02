import { beforeEach, describe, expect, it, vi } from "vitest";
import { essayFeedbackFixture } from "@/contracts/fixtures";

vi.mock("server-only", () => ({}));

let result: { data: unknown; error: unknown };
let filters: [string, unknown][];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit"]) chain[m] = () => chain;
      chain.eq = (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      };
      chain.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return chain;
    },
  }),
}));

const { getFallbackExample } = await import("../essay");

const row = (payload: unknown, key = "a") => ({
  part: "conclusion",
  body: "texto do exemplo",
  example_key: key,
  essay_topics: { title: "Tema" },
  essay_feedbacks: [{ payload }],
});

beforeEach(() => {
  result = { data: [], error: null };
  filters = [];
});

describe("getFallbackExample", () => {
  it("lê só reservas concluídas", async () => {
    await getFallbackExample();
    expect(filters).toEqual([
      ["is_example", true],
      ["status", "completed"],
    ]);
  });

  it("sem reservas: null", async () => {
    expect(await getFallbackExample()).toBeNull();
  });

  it("devolve a primeira reserva com retorno válido e pula as inválidas", async () => {
    result = { data: [row({ lixo: true }, "a"), row(essayFeedbackFixture, "b")], error: null };
    expect(await getFallbackExample()).toMatchObject({
      part: "conclusion",
      topicTitle: "Tema",
      body: "texto do exemplo",
      feedback: essayFeedbackFixture,
    });
  });

  it("falha de leitura lança", async () => {
    result = { data: null, error: { message: "x" } };
    await expect(getFallbackExample()).rejects.toThrow("exemplo");
  });
});
