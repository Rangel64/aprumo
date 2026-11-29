import { beforeEach, describe, expect, it, vi } from "vitest";
import config from "../../../../../content/config.json";
import { EssayFeedbackResponseSchema } from "@/contracts/essay";

vi.mock("server-only", () => ({}));

const TOPIC = "00000000-0000-4000-8000-0000000000d1";
const RESERVATION = "00000000-0000-4000-8000-0000000000e1";
const SUBMISSION = "00000000-0000-4000-8000-0000000000f1";
const TEXT = "Parágrafo fictício para o teste da rota de retorno. ".repeat(6);

interface Write {
  table: string;
  op: "insert" | "update";
  values: Record<string, unknown>;
}

const state = {
  user: { id: "00000000-0000-4000-8000-000000000001" } as { id: string } | null,
  config: { ...config } as Record<string, unknown>,
  topic: true,
  reserve: {} as unknown,
  /** `tabela:operação` que deve falhar, com o código do Postgres. */
  fail: {} as Record<string, string>,
  writes: [] as Write[],
  rpc: [] as { name: string; args: unknown }[],
  modelError: null as unknown,
  modelCalls: 0,
  /** Atraso simulado do banco na leitura do tema (ms no relógio de `performance.now`). */
  dbDelayMs: 0,
  clock: 0,
};

function builder(table: string) {
  let op = "select";
  const result = () => {
    if (table === "essay_topics") state.clock += state.dbDelayMs;
    const code = state.fail[`${table}:${op}`];
    if (code) return { data: null, count: null, error: { code, message: "db" } };
    const data: Record<string, unknown> = {
      app_config: Object.entries(state.config).map(([key, value]) => ({ key, value })),
      essay_topics: state.topic ? { title: "Tema", motivating_text: "Motivador" } : null,
      essay_submissions: { id: SUBMISSION },
      profiles: { is_demo: false, essay_daily_limit_override: null },
      competency_contents: [],
    };
    return { data: data[table] ?? null, count: 1, error: null };
  };
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "or", "order", "single", "maybeSingle"]) {
    chain[m] = () => chain;
  }
  for (const m of ["insert", "update"] as const) {
    chain[m] = (values: Record<string, unknown>) => {
      op = m;
      state.writes.push({ table, op: m, values });
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(result());
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: builder,
    rpc: async (name: string, args: unknown) => {
      state.rpc.push({ name, args });
      return { data: name === "reserve_ai_usage" ? state.reserve : 0, error: null };
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/server/ai/factory", async (original) => {
  const real = await original<typeof import("@/server/ai/factory")>();
  return {
    ...real,
    readEssayAiConfig: () => ({ provider: "fake", modelKey: null, timeoutMs: 45_000 }),
    createEssayModel: () => ({
      generate: async (...args: Parameters<InstanceType<typeof import("@/server/ai/fake-essay-model").FakeEssayModel>["generate"]>) => {
        state.modelCalls++;
        if (state.modelError) throw state.modelError;
        const { FakeEssayModel } = await import("@/server/ai/fake-essay-model");
        return new FakeEssayModel().generate(...args);
      },
    }),
  };
});

const { POST } = await import("./route");
const { EssayModelError } = await import("@/server/ai/types");

const send = (body: unknown = { topicId: TOPIC, part: "development", text: TEXT }, type = "application/json") =>
  POST(
    new Request("http://localhost/api/essays/feedback", {
      method: "POST",
      headers: { "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const code = async (res: Response) => (await res.json()).error.code as string;
const writes = (table: string, op: Write["op"]) =>
  state.writes.filter((w) => w.table === table && w.op === op).map((w) => w.values);

beforeEach(() => {
  Object.assign(state, {
    user: { id: "00000000-0000-4000-8000-000000000001" },
    config: { ...config },
    topic: true,
    reserve: { ok: true, reservation_id: RESERVATION, used: 0, limit: 3 },
    fail: {},
    writes: [],
    rpc: [],
    modelError: null,
    modelCalls: 0,
    dbDelayMs: 0,
    clock: 0,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(performance, "now").mockImplementation(() => state.clock);
});

describe("POST /api/essays/feedback", () => {
  it("devolve o retorno, grava a redação e confirma o uso", async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = EssayFeedbackResponseSchema.parse(await res.json());
    expect(body.submissionId).toBe(SUBMISSION);
    expect(body.quota).toMatchObject({ used: 1, limit: 3, remaining: 2 });
    expect(writes("essay_submissions", "insert")[0]).toMatchObject({
      user_id: state.user!.id,
      status: "pending",
      is_example: false,
    });
    expect(writes("ai_usage", "update").map((w) => w.status ?? "vinculo")).toEqual(["vinculo", "succeeded"]);
    expect(writes("essay_submissions", "update")).toEqual([{ status: "completed" }]);
  });

  it("sem sessão: 401, sem reserva e sem IA", async () => {
    state.user = null;
    const res = await send();
    expect(res.status).toBe(401);
    expect(state.rpc).toEqual([]);
    expect(state.modelCalls).toBe(0);
  });

  it.each([
    ["JSON quebrado", "{", "application/json"],
    ["tipo errado", { topicId: TOPIC, part: "development", text: TEXT }, "text/plain"],
    ["parte inválida", { topicId: TOPIC, part: "title", text: TEXT }, "application/json"],
  ])("%s: 400 VALIDATION sem reserva", async (_, body, type) => {
    const res = await send(body, type);
    expect(res.status).toBe(400);
    expect(await code(res)).toBe("VALIDATION");
    expect(state.rpc).toEqual([]);
  });

  it.each([
    ["curto", "pouco", "TEXT_TOO_SHORT"],
    ["só espaços", " ".repeat(500), "TEXT_TOO_SHORT"],
    ["longo", "a".repeat(config.essay_max_chars + 1), "TEXT_TOO_LONG"],
  ])("texto %s não consome uso nem chama a IA", async (_, text, expected) => {
    const res = await send({ topicId: TOPIC, part: "development", text });
    expect(await code(res)).toBe(expected);
    expect(state.rpc).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(state.modelCalls).toBe(0);
  });

  it("tema inexistente: 404 sem reserva", async () => {
    state.topic = false;
    const res = await send();
    expect(res.status).toBe(404);
    expect(state.rpc).toEqual([]);
  });

  it.each([
    ["QUOTA_USER_EXCEEDED", 429],
    ["QUOTA_GLOBAL_EXCEEDED", 429],
    ["AI_DISABLED", 503],
  ])("%s: %i, nenhuma chamada de IA e nenhuma redação", async (denial, status) => {
    state.reserve = { ok: false, code: denial, used: 3, limit: 3 };
    const res = await send();
    expect(res.status).toBe(status);
    expect(await code(res)).toBe(denial);
    expect(state.modelCalls).toBe(0);
    expect(state.writes).toEqual([]);
  });

  it("falha na reserva: 500 e nenhuma chamada de IA", async () => {
    state.reserve = null;
    expect((await send()).status).toBe(500);
    expect(state.modelCalls).toBe(0);
  });

  it.each([
    ["UNAVAILABLE", "AI_UNAVAILABLE", 503],
    ["TIMEOUT", "AI_TIMEOUT", 504],
    ["INVALID_OUTPUT", "AI_INVALID_OUTPUT", 502],
  ] as const)("falha %s da IA não conta no limite", async (modelCode, expected, status) => {
    state.modelError = new EssayModelError(modelCode, "detalhe do provedor");
    const res = await send();
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body.error.code).toBe(expected);
    expect(body.error.message).not.toContain("detalhe do provedor");
    expect(writes("ai_usage", "update").at(-1)).toMatchObject({ status: "failed" });
    expect(writes("essay_submissions", "update")).toEqual([{ status: "failed" }]);
    expect(writes("essay_feedbacks", "insert")).toEqual([]);
  });

  it.each(["essay_submissions:insert", "essay_feedbacks:insert"])(
    "erro ao gravar (%s): 500 e libera a reserva",
    async (key) => {
      state.fail[key] = "XX000";
      expect((await send()).status).toBe(500);
      expect(writes("ai_usage", "update").at(-1)).toMatchObject({ status: "failed" });
    },
  );

  it("redação apagada durante a correção: o uso continua contando", async () => {
    state.fail["essay_feedbacks:insert"] = "23503";
    const res = await send();
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toMatch(/apagada/);
    expect(writes("ai_usage", "update").at(-1)).toMatchObject({ status: "succeeded" });
  });

  it("falha ao marcar concluída: tenta 2 vezes, entrega o retorno e mantém o uso", async () => {
    state.fail["essay_submissions:update"] = "XX000";
    expect((await send()).status).toBe(200);
    expect(writes("essay_submissions", "update")).toEqual([{ status: "completed" }, { status: "completed" }]);
    expect(writes("ai_usage", "update").at(-1)).toMatchObject({ status: "succeeded" });
  });

  it("contador ilegível: responde, mas sem prometer teto disponível", async () => {
    state.fail["profiles:select"] = "XX000";
    const res = await send();
    expect(res.status).toBe(200);
    expect((await res.json()).quota).toEqual({ used: 1, limit: 3, remaining: 2, globalAvailable: false });
  });

  it("banco lento consumiu o prazo: 504 sem chamar a IA e sem custo", async () => {
    state.dbDelayMs = 46_000;
    const res = await send();
    expect(res.status).toBe(504);
    expect(state.modelCalls).toBe(0);
    expect(writes("ai_usage", "update").at(-1)).toMatchObject({ status: "failed", cost_usd: 0 });
  });

  it("não escreve o texto do aluno no log", async () => {
    state.modelError = new Error(TEXT);
    await send();
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("requestId=");
    expect(logged).not.toContain("Parágrafo fictício");
  });
});
