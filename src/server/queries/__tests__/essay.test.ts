import { beforeEach, describe, expect, it, vi } from "vitest";
import { essayFeedbackFixture } from "@/contracts/fixtures";

vi.mock("server-only", () => ({}));

const ID = "00000000-0000-4000-8000-0000000000f1";
const USER = "00000000-0000-4000-8000-000000000001";

let result: { data: unknown; error: unknown };
let filters: [string, unknown][];
let queries: number;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      queries++;
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "order", "maybeSingle"]) chain[m] = () => chain;
      chain.eq = (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      };
      chain.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return chain;
    },
  }),
}));

const { getEssayHistory, getEssaySubmission, getEssayTopics, RECENT_ESSAYS } = await import("../essay");

const submission = (feedback: unknown, status = "completed") => ({
  id: ID,
  status,
  part: "conclusion",
  body: "texto",
  created_at: "2026-12-01T10:00:00Z",
  essay_topics: { title: "Tema" },
  essay_feedbacks: feedback,
});

beforeEach(() => {
  result = { data: null, error: null };
  filters = [];
  queries = 0;
});

describe("getEssaySubmission", () => {
  it("id que não é uuid: null sem consultar o banco", async () => {
    expect(await getEssaySubmission("../x", USER)).toBeNull();
    expect(queries).toBe(0);
  });

  it("filtra pelo dono e devolve null quando não há linha", async () => {
    expect(await getEssaySubmission(ID, USER)).toBeNull();
    expect(filters).toEqual([
      ["id", ID],
      ["user_id", USER],
    ]);
  });

  it.each([
    ["objeto", { payload: essayFeedbackFixture }],
    ["lista", [{ payload: essayFeedbackFixture }]],
  ])("lê o retorno vindo como %s", async (_, embedded) => {
    result = { data: submission(embedded), error: null };
    const view = await getEssaySubmission(ID, USER);
    expect(view).toMatchObject({ topicTitle: "Tema", feedback: essayFeedbackFixture });
  });

  it.each([null, []])("sem retorno (%o): feedback nulo", async (embedded) => {
    result = { data: submission(embedded, "pending"), error: null };
    expect((await getEssaySubmission(ID, USER))?.feedback).toBeNull();
  });

  it("retorno gravado fora do formato (ex.: aviso alterado) lança", async () => {
    result = {
      data: submission({ payload: { ...essayFeedbackFixture, disclaimer: "outro" } }),
      error: null,
    };
    await expect(getEssaySubmission(ID, USER)).rejects.toThrow();
  });

  it("erro do banco lança sem repassar a mensagem", async () => {
    result = { data: null, error: { message: "detalhe interno" } };
    await expect(getEssaySubmission(ID, USER)).rejects.toThrow("Falha ao carregar a redação");
  });
});

describe("getEssayHistory", () => {
  it("lista partes praticadas na ordem fixa e limita os recentes", async () => {
    const row = (i: number, part: string) => ({
      id: `${i}`,
      part,
      created_at: "2026-12-01T10:00:00Z",
      essay_topics: { title: "Tema" },
    });
    result = {
      data: [row(1, "conclusion"), ...Array.from({ length: 8 }, (_, i) => row(i + 2, "introduction"))],
      error: null,
    };
    const history = await getEssayHistory(USER);
    expect(history.practiced).toEqual(["introduction", "conclusion"]);
    expect(history.recent).toHaveLength(RECENT_ESSAYS);
    expect(filters).toContainEqual(["status", "completed"]);
  });
});

describe("getEssayTopics", () => {
  it("converte para a visão da tela", async () => {
    result = {
      data: [{ id: ID, title: "T", motivating_text: "M", source_citation: null }],
      error: null,
    };
    expect(await getEssayTopics()).toEqual([
      { id: ID, title: "T", motivatingText: "M", sourceCitation: null },
    ]);
  });
});
