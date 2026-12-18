import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ESSAY_ESTIMATE_DISCLAIMER } from "../src/contracts/essay";

/**
 * Smoke do fluxo principal (T5, esqueleto; T22, KAN-53, fluxo completo). Roda contra `E2E_BASE_URL`
 * (preview ou produção) ou `pnpm start` local.
 *
 * O fluxo cria uma conta nova com e-mail único em `@example.com` (domínio reservado, sem dado
 * pessoal) e senha aleatória gerada na hora: nada de credencial no repositório. Passos: cadastro,
 * Jornada, estudo do conteúdo, mini-simulado aprovado (nó aceso no Mapa), redação com retorno e
 * revisão de flashcards. Roda UMA vez por execução (nunca em laço).
 *
 * Variáveis opcionais (só os nomes; valores no ambiente de quem roda):
 *   E2E_SMOKE_SLUG          conteúdo do fluxo; padrão "estrutura-em-4-paragrafos"
 *   E2E_SMOKE_SKIP_ESSAY=1  pula a redação (em produção ela faz 1 chamada real de IA, custo de centavos)
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  só em banco descartável: apagam a conta criada
 *
 * O gabarito sai de `content/<slug>.json` (a fonte do seed), lido pelo Node do teste.
 */
const slug = process.env.E2E_SMOKE_SLUG ?? "estrutura-em-4-paragrafos";
const skipEssay = process.env.E2E_SMOKE_SKIP_ESSAY === "1";
const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const ESSAY_TEXT =
  "Em muitas cidades brasileiras, o tempo gasto no deslocamento reduz as horas de descanso e de estudo. " +
  "Por isso, a mobilidade urbana precisa ser tratada como parte da qualidade de vida, e não apenas como um problema de trânsito nas grandes avenidas.";

type KeyedQuestion = { stem: string; options: string[]; correctIndex: number };

function loadKey(): { title: string; questions: KeyedQuestion[] } {
  const raw = readFileSync(join(process.cwd(), "content", `${slug}.json`), "utf8");
  return JSON.parse(raw) as { title: string; questions: KeyedQuestion[] };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("a Entrada abre e mostra o botão Começar agora", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Começar agora").first()).toBeVisible();
});

test("GET /api/health retorna 200", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect((await res.json()).status).toBe("ok");
});

test.describe("fluxo principal", () => {
  test.describe.configure({ mode: "serial" });

  // Conta única por execução. A senha nunca é impressa nem gravada.
  const stamp = `${Date.now()}-${randomBytes(3).toString("hex")}`;
  const email = `smoke-${stamp}@example.com`;
  const password = `Sm-${randomBytes(9).toString("base64url")}`;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test.afterAll(async () => {
    await page?.close();
    // Só com service role (banco descartável). Em produção a conta de teste fica, é fictícia.
    if (!supaUrl || !serviceKey) return;
    try {
      const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
      const list = await fetch(`${supaUrl}/auth/v1/admin/users?per_page=200`, { headers });
      const users = ((await list.json()) as { users: { id: string; email: string }[] }).users;
      const id = users.find((u) => u.email === email)?.id;
      if (id) await fetch(`${supaUrl}/auth/v1/admin/users/${id}`, { method: "DELETE", headers });
    } catch {
      console.warn("smoke: falha ao apagar a conta de teste.");
    }
  });

  test("cadastro leva a criar a Jornada", async () => {
    await page.goto("/cadastro");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Senha").fill(password);
    await page.getByRole("button", { name: "Criar conta", exact: true }).click();
    await page.waitForURL(/\/jornada\/nova/);
    await expect(page.getByRole("heading", { level: 1, name: "Criar Jornada" })).toBeVisible();
  });

  test("Mapa mostra os conteúdos e o conteúdo do fluxo", async () => {
    await page.goto("/mapa");
    await expect(page.locator("[data-map-node]").first()).toBeVisible();
    await expect(page.locator(`[data-map-node="${slug}"]`)).toBeVisible();
  });

  test("cria a Jornada com o conteúdo escolhido", async () => {
    await page.goto(`/jornada/nova?conteudos=${slug}`);
    await expect(page.getByRole("radio", { name: "Conteúdos que eu escolher" })).toBeChecked();
    await page.getByLabel("Meta").fill("Smoke: estudar a estrutura da redação");
    await page.getByLabel("Prazo").fill("2099-12-31");
    await page.getByRole("button", { name: "Começar" }).click();
    await page.waitForURL(/\/jornada$/);
    await expect(page.getByRole("heading", { level: 1, name: "Minha Jornada" })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Progresso da Jornada" })).toBeVisible();
  });

  test("estuda o conteúdo a partir da Jornada", async () => {
    const { title } = loadKey();
    await page.getByRole("link", { name: `Estudar ${title}` }).click();
    await expect(page).toHaveURL(new RegExp(`/conteudos/${escapeRegExp(slug)}$`));
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole("region").first()).toBeVisible();
    await page.getByRole("link", { name: "Ir para o mini-simulado" }).click();
    await expect(page).toHaveURL(new RegExp(`/conteudos/${escapeRegExp(slug)}/mini-simulado$`));
  });

  test("mini-simulado aprovado (4 de 5) e nó aceso no Mapa", async () => {
    const key = loadKey();
    const fieldsets = page.getByRole("group");
    await expect(fieldsets).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      const legend = (await fieldsets.nth(i).locator("legend").innerText()).replace(/^\d+\.\s*/, "").trim();
      const q = key.questions.find((k) => k.stem === legend);
      expect(q, "questão do conteúdo não encontrada na tela").toBeTruthy();
      const pick = i < 4 ? q!.correctIndex : (q!.correctIndex + 1) % q!.options.length;
      await fieldsets.nth(i).getByRole("radio").nth(pick).check();
    }
    await page.getByRole("button", { name: "Enviar respostas" }).click();
    await expect(page.getByRole("status")).toHaveText("Você acertou 4 de 5. Conteúdo dominado.");
    await expect(page.getByRole("heading", { level: 2, name: "Conteúdo dominado" })).toBeFocused();

    await page.goto("/mapa");
    await expect(
      page.getByRole("button", { name: new RegExp(`^${escapeRegExp(key.title)}\\s*,\\s*dominado`) }),
    ).toBeVisible();
  });

  test("redação: retorno com 5 competências, estimativa e aviso", async () => {
    test.skip(skipEssay, "E2E_SMOKE_SKIP_ESSAY=1: em produção a redação faz 1 chamada real de IA.");
    test.setTimeout(90_000);
    await page.goto("/redacao");
    await expect(page.getByRole("heading", { level: 1, name: "Uma ideia de cada vez" })).toBeVisible();
    await page.locator("textarea").fill(ESSAY_TEXT);
    await page.getByRole("button", { name: "Ver retorno desta parte" }).click();
    await page.waitForURL(/\/redacao\/[0-9a-f-]{36}$/, { timeout: 75_000 });
    await expect(page.getByRole("heading", { level: 2, name: /^Competência [1-5]$/ })).toHaveCount(5);
    await expect(page.getByText(ESSAY_ESTIMATE_DISCLAIMER)).toBeVisible();
    await expect(page.getByText(/^Estimativa: \d+ de \d+$/).first()).toBeVisible();
  });

  test("flashcards: vira, avalia e conclui a sessão", async () => {
    await page.goto("/revisar");
    const progress = page.getByText(/^1 de \d+ cartas?$/);
    await expect(progress).toBeVisible();
    const total = Number(/de (\d+)/.exec(await progress.innerText())?.[1]);
    expect(total).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < total; i++) {
      if (i > 0) await expect(page.getByText(`${i + 1} de ${total} cartas`, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: /^Ver resposta/ }).click();
      await page.getByRole("button", { name: /^Sabia/ }).click();
    }
    await expect(page.getByRole("heading", { level: 1, name: "Sessão concluída" })).toBeVisible();
  });
});
