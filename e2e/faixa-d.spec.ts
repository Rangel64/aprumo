import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { ESSAY_ESTIMATE_DISCLAIMER } from "../src/contracts/essay";
import { essayFeedbackFixture } from "../src/contracts/fixtures";

/**
 * Faixa D, redação por partes (T19, KAN-50). O servidor sob teste precisa de AI_PROVIDER=fake.
 *
 * Variáveis (só os nomes; valores no ambiente de quem roda):
 *   E2E_USER_EMAIL, E2E_USER_PASSWORD  conta com usos de redação disponíveis hoje
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  opcionais: apagam o que o teste criou
 * Sem as duas primeiras, os testes são pulados.
 */
const email = process.env.E2E_USER_EMAIL;
const password = process.env.E2E_USER_PASSWORD;
const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SKIP_REASON = "Sem E2E_USER_EMAIL/E2E_USER_PASSWORD: o cenário precisa de login e banco semeado.";

const TEXT =
  "Em muitas cidades brasileiras, o tempo gasto no deslocamento reduz as horas de descanso e de estudo. " +
  "Por isso, a mobilidade urbana precisa ser tratada como parte da qualidade de vida, e não apenas como um problema de trânsito nas grandes avenidas.";

const created: string[] = [];

async function login(page: Page) {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(email as string);
  await page.getByLabel("Senha").fill(password as string);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/entrar"));
}

const editor = (page: Page) => page.locator("textarea");
const send = (page: Page) => page.getByRole("button", { name: "Ver retorno desta parte" });
const status = (page: Page) => page.getByRole("status");

test.describe.configure({ mode: "serial" });

test.describe("redação", () => {
  test.skip(!email || !password, SKIP_REASON);

  test.beforeEach(async ({ page }) => {
    await login(page);
    await page.goto("/redacao");
    await expect(page.getByRole("heading", { level: 1, name: "Uma ideia de cada vez" })).toBeVisible();
  });

  test.afterAll(async () => {
    if (!supaUrl || !serviceKey || created.length === 0) return;
    const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false } });
    // O uso primeiro: apagar a redação só zera o vínculo.
    await admin.from("ai_usage").delete().in("submission_id", created);
    await admin.from("essay_submissions").delete().in("id", created);
  });

  test("abre com o contador de usos, as 3 partes e o aviso de demonstração", async ({ page }) => {
    await expect(page.getByText(/\d+ de \d+ retornos? restantes? hoje/)).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(3);
    await expect(page.getByText(/nenhuma IA avaliou o seu texto/)).toBeVisible();
    await expect(page.getByText(/Modo prova/i)).toHaveCount(0);
  });

  test("troca de parte pelo teclado e guarda o rascunho de cada uma", async ({ page }) => {
    await editor(page).fill("rascunho da introdução");
    await page.getByRole("radio", { name: /Introdução/ }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: /Desenvolvimento/ })).toBeChecked();
    await expect(editor(page)).toHaveValue("");
    await page.keyboard.press("ArrowUp");
    await expect(editor(page)).toHaveValue("rascunho da introdução");
  });

  test("texto curto: orienta, foca o editor e não chama a rota", async ({ page }) => {
    let calls = 0;
    page.on("request", (r) => {
      if (r.url().includes("/api/essays/feedback")) calls++;
    });
    const counter = await page.getByText(/retornos? restantes? hoje/).innerText();
    await editor(page).fill("curto demais");
    await send(page).click();
    await expect(status(page)).toContainText("Escreva um pouco mais");
    await expect(status(page)).toContainText("Nenhum uso foi consumido");
    await expect(editor(page)).toBeFocused();
    await expect(page.getByText(/retornos? restantes? hoje/)).toHaveText(counter);
    expect(calls).toBe(0);
  });

  test("falha da IA: mostra o erro, mantém o texto e oferece tentar de novo", async ({ page }) => {
    await page.route("**/api/essays/feedback", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "AI_UNAVAILABLE", message: "A correção por IA está indisponível." } }),
      }),
    );
    await editor(page).fill(TEXT);
    await send(page).click();
    await expect(status(page)).toHaveText("A correção por IA está indisponível.");
    await expect(status(page).getByText("A correção por IA está indisponível.")).toBeFocused();
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    await expect(editor(page)).toHaveValue(TEXT);
  });

  test("limite esgotado: avisa e trava o envio", async ({ page }) => {
    await page.route("**/api/essays/feedback", (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "QUOTA_USER_EXCEEDED", message: "Você usou todos os retornos de hoje." } }),
      }),
    );
    await editor(page).fill(TEXT);
    await send(page).click();
    await expect(status(page)).toHaveText("Você usou todos os retornos de hoje.");
    await expect(send(page)).toBeDisabled();
  });

  test("envia: corrigindo em região viva, 5 competências, estimativa e aviso literal", async ({ page }) => {
    // Atrasa a rota real para o estado intermediário ser observável.
    await page.route("**/api/essays/feedback", async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await editor(page).fill(TEXT);
    await send(page).click();
    await expect(status(page)).toHaveText("Corrigindo sua redação...");
    await expect(page.getByRole("link", { name: "Mapa" }).first()).toBeEnabled();

    await page.waitForURL(/\/redacao\/[0-9a-f-]{36}$/);
    created.push(new URL(page.url()).pathname.split("/").pop() as string);

    await expect(page.getByRole("heading", { level: 2, name: /^Competência [1-5]$/ })).toHaveCount(5);
    await expect(page.getByText(ESSAY_ESTIMATE_DISCLAIMER)).toBeVisible();
    await expect(page.getByText(/^Estimativa: \d+ de \d+$/).first()).toBeVisible();
    await expect(page.getByText("Não avaliada nesta parte").first()).toBeVisible();
    await expect(page.getByText(/nenhuma IA avaliou o seu texto/)).toBeVisible();
    await expect(page.getByText(TEXT).last()).toBeVisible();

    await page.getByRole("link", { name: "Voltar à redação" }).click();
    await expect(page.getByRole("heading", { name: "Seus últimos retornos" })).toBeVisible();
  });

  test("redação inexistente mostra a tela de não encontrada", async ({ page }) => {
    await page.goto("/redacao/00000000-0000-4000-8000-00000000dead");
    await expect(page.getByRole("heading", { name: "Redação não encontrada" })).toBeVisible();
  });

  test("em 375px não há rolagem horizontal na escrita nem no retorno", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto("/redacao");
    await expect(editor(page)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.goto(`/redacao/${created[0]}`);
    await expect(page.getByText(ESSAY_ESTIMATE_DISCLAIMER)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});

/**
 * T20 (KAN-51): sugestões de competência fraca e exemplo gravado com a IA desligada.
 * Precisa de NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (semeiam e limpam os dados).
 */
test.describe("redação: sugestões e kill switch", () => {
  test.skip(!email || !password || !supaUrl || !serviceKey, `${SKIP_REASON} Também precisa da service role.`);

  const admin = () => createClient(supaUrl as string, serviceKey as string, { auth: { persistSession: false } });
  const createdSubmissions: string[] = [];
  const tempUsers: string[] = [];
  const addedFromSuggestion: { userEmail: string; contentId: string }[] = [];

  async function suggestion() {
    const { data, error } = await admin()
      .from("competency_contents")
      .select("competency, content_id, contents(slug, title)")
      .order("position")
      .limit(1)
      .single();
    if (error || !data?.contents) throw new Error("sem competency_contents semeada");
    const c = data.contents as unknown as { slug: string; title: string };
    return { competency: data.competency as 1 | 2 | 3 | 4 | 5, contentId: data.content_id, slug: c.slug, title: c.title };
  }

  async function seedFeedback(userId: string) {
    const sb = admin();
    const s = await suggestion();
    const { data: topic } = await sb.from("essay_topics").select("id").limit(1).single();
    const { data: sub, error } = await sb
      .from("essay_submissions")
      .insert({ user_id: userId, topic_id: topic!.id, part: "introduction", body: TEXT, status: "completed" })
      .select("id")
      .single();
    if (error || !sub) throw new Error("falha ao semear a redação");
    createdSubmissions.push(sub.id);
    const payload = { ...essayFeedbackFixture, weakCompetencies: [s.competency], suggestions: [s] };
    const fb = await sb.from("essay_feedbacks").insert({
      submission_id: sub.id,
      model_key: payload.modelKey,
      prompt_version: payload.promptVersion,
      payload,
      total_estimate: payload.totalEstimate,
    });
    if (fb.error) throw new Error("falha ao semear o retorno");
    return { submissionId: sub.id, suggestion: s };
  }

  test.afterAll(async () => {
    const sb = admin();
    await sb.from("essay_feedbacks").delete().in("submission_id", createdSubmissions);
    await sb.from("essay_submissions").delete().in("id", createdSubmissions);
    for (const id of tempUsers) await sb.auth.admin.deleteUser(id);
    for (const a of addedFromSuggestion) {
      const { data: users } = await sb.auth.admin.listUsers({ perPage: 1000 });
      const uid = users.users.find((u) => u.email === a.userEmail)?.id;
      if (!uid) continue;
      const { data: journeys } = await sb.from("journeys").select("id").eq("user_id", uid);
      await sb
        .from("journey_contents")
        .delete()
        .in("journey_id", (journeys ?? []).map((j) => j.id))
        .eq("content_id", a.contentId)
        .eq("added_from", "essay_suggestion");
    }
  });

  async function demoUserId() {
    const { data } = await admin().auth.admin.listUsers({ perPage: 1000 });
    const id = data.users.find((u) => u.email === email)?.id;
    if (!id) throw new Error("conta de teste não encontrada");
    return id;
  }

  test("competência fraca: sugere conteúdo e adiciona à Jornada só no clique", async ({ page }) => {
    const { submissionId, suggestion: s } = await seedFeedback(await demoUserId());
    await login(page);
    await page.goto(`/redacao/${submissionId}`);
    await expect(page.getByRole("heading", { name: "Conteúdos do Mapa para praticar" })).toBeVisible();
    const add = page.getByRole("button", { name: `Adicionar à Jornada: ${s.title}` });
    await expect(add).toBeVisible();
    // Limpeza registrada antes do clique; só apaga linhas added_from=essay_suggestion.
    addedFromSuggestion.push({ userEmail: email as string, contentId: s.contentId });
    await add.click();
    await expect(page.getByRole("status").filter({ hasText: s.title })).toContainText(
      /Adicionado à sua Jornada|Já está na sua Jornada/,
    );
  });

  test("sem Jornada ativa: leva a /jornada/nova com o conteúdo escolhido", async ({ page }) => {
    const tempEmail = `e2e-t20-${Date.now()}@example.com`;
    const tempPassword = crypto.randomUUID();
    const { data, error } = await admin().auth.admin.createUser({
      email: tempEmail,
      password: tempPassword,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error("não criou o aluno de teste");
    tempUsers.push(data.user.id);
    const { submissionId, suggestion: s } = await seedFeedback(data.user.id);

    await page.goto("/entrar");
    await page.getByLabel("E-mail").fill(tempEmail);
    await page.getByLabel("Senha").fill(tempPassword);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/entrar"));

    await page.goto(`/redacao/${submissionId}`);
    await page.getByRole("button", { name: `Adicionar à Jornada: ${s.title}` }).click();
    await page.waitForURL(/\/jornada\/nova/);
    expect(new URL(page.url()).searchParams.get("conteudos")).toBe(s.slug);
  });

  test("IA desligada: aviso e exemplo rotulado, sem erro técnico, e a rota também bloqueia", async ({ page }) => {
    // Mexe no kill switch global: só em banco local e só se o valor anterior foi lido.
    expect(supaUrl).toMatch(/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/);
    const sb = admin();
    const { data: before, error: readError } = await sb.from("app_config").select("value").eq("key", "ai_enabled").single();
    expect(readError).toBeNull();
    const off = await sb.from("app_config").update({ value: false }).eq("key", "ai_enabled");
    expect(off.error).toBeNull();
    try {
      await login(page);
      await page.goto("/redacao");
      await expect(page.getByText("A correção por IA está indisponível no momento")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Exemplo de retorno" })).toBeVisible();
      await expect(page.getByText(/Retorno de exemplo, escrito para a demonstração/)).toBeVisible();
      await expect(send(page)).toBeDisabled();
      await expect(page.getByText(/Falha ao|stack trace/i)).toHaveCount(0);

      const { data: topic } = await sb.from("essay_topics").select("id").limit(1).single();
      const res = await page.request.post("/api/essays/feedback", {
        data: { topicId: topic!.id, part: "introduction", text: TEXT },
      });
      expect(res.ok()).toBe(false);
      expect((await res.json()).error.code).toBe("AI_DISABLED");
    } finally {
      await sb.from("app_config").update({ value: before!.value }).eq("key", "ai_enabled");
    }
    await page.goto("/redacao");
    await expect(page.getByRole("heading", { name: "Exemplo de retorno" })).toHaveCount(0);
  });
});
