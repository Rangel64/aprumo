# Aprumo

Plataforma de estudos para a redação e as competências do ENEM, feita para o Hack Brasil 2026, na trilha **Acesso à educação**. O aluno vê o caminho de estudo num Mapa de conteúdos, monta uma Jornada com meta e prazo, estuda, confere no mini-simulado, revisa com flashcards e recebe um retorno de redação por competência.

Next.js (App Router) + TypeScript + Tailwind + Supabase.

## Aviso: dados fictícios e IA de demonstração
- Todo o conteúdo de demonstração (redações, contas, textos de exemplo) é **fictício**. Não use dados pessoais reais.
- O retorno da redação é uma **estimativa** gerada por inteligência artificial com base nas 5 competências do ENEM. Não é a nota oficial e pode diferir da correção de uma banca humana (RN-014). A tela repete o aviso em todo retorno.
- Há limite diário de retornos por conta e um teto global de gasto com IA. Com o teto atingido ou a IA desligada, a tela mostra um exemplo gravado, rotulado como exemplo.

## Demonstração
- Link da demo: _a definir quando a produção entrar no ar (T8, KAN-39)_.
- Conta demo: e-mail `demo@example.com`. Senha de demonstração pública: _a definir pelo grupo junto com a T8; escrita só aqui, nunca no código_.
- A conta demo é reposta todo dia pelo cron (senha e as 2 redações de exemplo).

## Como rodar localmente
Requisitos: Node 24, pnpm 11.25.0 (campo `packageManager`; use só pnpm, sem `package-lock.json` nem `yarn.lock`), Docker (para o Supabase local) e a CLI do Supabase (já vem como dependência: `pnpm exec supabase`).

1. `pnpm install --frozen-lockfile`
2. Copie `.env.example` para `.env.local` e preencha **você mesmo** os valores (a URL e as chaves vêm de `pnpm exec supabase status` no banco local). Nunca versione valores nem cole chaves em issues, PRs ou chats.
3. Banco: `pnpm exec supabase start` e `pnpm exec supabase db reset --local` (aplica as migrations). Para um projeto remoto de desenvolvimento, `pnpm exec supabase link` e `db push`, só com o ok do grupo.
4. `pnpm seed:config` e `pnpm seed` (idempotente; cria os 18 conteúdos, a Trilha, os flashcards e a conta demo com `DEMO_USER_EMAIL` e `DEMO_USER_PASSWORD`). O seed recusa destino remoto sem confirmação explícita e nunca roda em produção sem o procedimento da operação.
5. `AI_PROVIDER=fake` no `.env.local` para desenvolver sem chamar nenhuma IA.
6. `pnpm dev` e abra `http://localhost:3000`.

## Comandos
| Comando | O que faz |
|---|---|
| `pnpm lint`, `pnpm typecheck` | ESLint e TypeScript |
| `pnpm test` | testes unitários (Vitest) |
| `pnpm build` e `pnpm start` | build e servidor de produção |
| `pnpm test:e2e` | Playwright contra `E2E_BASE_URL` (padrão `http://localhost:3000`) |
| `pnpm seed`, `pnpm seed:config` | carga idempotente do `content/` e das configurações |

O smoke `e2e/smoke.spec.ts` cria uma conta nova com e-mail único `@example.com` e percorre cadastro, Mapa, Jornada, estudo, mini-simulado, redação e flashcards. Em produção a redação faz 1 chamada real de IA (custo de centavos): rode poucas vezes, ou pule com `E2E_SMOKE_SKIP_ESSAY=1`.

## Arquitetura
```mermaid
flowchart LR
  A[Aluno no navegador] --> B[Next.js na Vercel]
  B --> C[(Supabase: Postgres + Auth + RLS)]
  B --> D[IA da redação via AI SDK]
  E[Cron diário da Vercel] --> B
  F[Monitor externo] --> B
```
- App único: telas em `src/app`, regras em `src/server` e `src/features`, contratos em `src/contracts`, conteúdo em `content/` (fonte do seed).
- O aluno só lê e escreve o que é dele (RLS). Só a service role, no servidor, escreve o catálogo.
- A IA fica atrás de uma interface (`src/server/ai`), com um modelo fake para testes e desenvolvimento.
- Plano técnico completo: [`docs/arquitetura/plano-hackathon.md`](docs/arquitetura/plano-hackathon.md). Política do pnpm e limites dos planos gratuitos: [`docs/adr/ADR-002-rascunho.md`](docs/adr/ADR-002-rascunho.md). Avaliação de modelos de IA: [`docs/arquitetura/avaliacao-modelos.md`](docs/arquitetura/avaliacao-modelos.md). Requisitos e histórias: [`docs/requisitos`](docs/requisitos).

## Operação
- **Health:** `GET /api/health` devolve `{ status, db, ai, commit }`, não chama a IA e responde 503 se o banco falhar.
- **Monitor externo (obrigatório):** um monitor gratuito (ex.: UptimeRobot) em `/api/health` a cada 5 minutos, com alerta para os 4 integrantes. Ele também mantém o banco do plano gratuito ativo. Qualquer integrante confere todo dia, sem escala (D-029).
- **Cron diário:** `/api/cron/daily`, protegido por `CRON_SECRET`, faz keep-alive e repõe a conta demo.
- **Dump:** `supabase db dump` do banco de produção antes de cada `db push` e uma vez por dia entre 29/11 e 12/12, guardado fora do repositório.
- **Kill switch da IA:** `ai_enabled=false` em `app_config` faz a demo mostrar os exemplos gravados.
- **Recuperação:** se o projeto pausar, retomar pelo painel; se o banco for perdido, reaplicar as migrations e rodar `pnpm seed`.

## Limites conhecidos
- Estimativa de nota por IA, não oficial (RN-014); sem correção humana.
- Redação avaliada por parte (introdução, desenvolvimento, conclusão); 3 retornos por dia por conta (15 na conta demo).
- Planos gratuitos do Supabase e da Vercel; teto global de gasto com IA em `app_config`.
- Conteúdo de estudo curado para a demonstração: 18 conteúdos de redação.

## Mudanças
[`CHANGELOG.md`](CHANGELOG.md) e [`docs/backlog/mudancas.md`](docs/backlog/mudancas.md).
