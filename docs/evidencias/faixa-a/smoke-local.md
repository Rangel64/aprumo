# T22 (KAN-53): smoke do fluxo principal, verificação em Supabase local

Data: 2026-12-02. Branch `faixa-a/KAN-53-smoke-readme-monitor`, sobre a main com T18 a T21. Supabase local (Docker), `AI_PROVIDER=fake`, `pnpm start`. Nenhuma chamada a provedor de IA, nenhuma migration, nada em `aprumo-dev` ou produção. Sem credenciais neste arquivo.

## Resultado

| Verificação | Estado |
|---|---|
| lint, typecheck | passou |
| `pnpm test:e2e` completo (Edge, 1 worker, conta demo) | passou, 39 de 39 |
| Smoke "fluxo principal" (conta nova `@example.com`, senha aleatória) | passou: cadastro, Mapa, Jornada, estudo, mini-simulado 4 de 5 com nó aceso, redação com retorno, flashcards |
| Smoke contra a URL de **produção** | **não rodado**: a T8 (KAN-39, deploy de produção) ainda não foi feita |
| Monitor externo em `/api/health` a cada 5 min | **não criado**: exige uma pessoa com a conta no serviço |

## O que o smoke cobre
Cadastro com e-mail único e senha gerada na hora (nada no repositório) → criar Jornada com o conteúdo do fluxo → estudar a partir da Jornada → mini-simulado aprovado e nó "dominado" no Mapa → redação (retorno com 5 competências, estimativa e aviso RN-014) → sessão de flashcards até "Sessão concluída". Em banco descartável, com a service role, a conta de teste é apagada no fim. `E2E_SMOKE_SKIP_ESSAY=1` pula a redação (em produção ela faz 1 chamada real de IA).

## Pendências (dependem da T8 e de uma pessoa)
1. Rodar na URL de produção, poucas vezes: `E2E_BASE_URL=<url de prod> pnpm test:e2e e2e/smoke.spec.ts` (sem service role, a conta de teste fica no banco de produção; é fictícia). Salvar a saída em `docs/evidencias/faixa-a/smoke-prod.md`, sem credenciais.
2. Criar o monitor (ex.: UptimeRobot) em `/api/health`, a cada 5 min, com alerta para os 4 integrantes, e anotar quem confere (D-029).
3. Preencher no README o link da demo e a senha de demonstração pública da conta demo.
