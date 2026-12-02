# T21 (KAN-52): endurecer a redação, verificação em Supabase local

Data: 2026-12-02. Branch `faixa-d/KAN-52-endurecer-redacao`, sobre a main com T18, T19 e T20. Supabase local (Docker), `AI_PROVIDER=fake`. Nenhuma chamada a provedor de IA, nenhuma migration, nada em `aprumo-dev` ou produção.

## Resultado

| Verificação | Estado |
|---|---|
| lint, typecheck, `pnpm test` (567), build | passou |
| `pnpm test:e2e` (Edge, 1 worker, conta demo, `pnpm start`) | passou, 32 de 32 |
| `pnpm latency:essay --dry-run` (sem provedor) | passou; sem `--confirm-spend` o script recusa |
| p50 e p95 com 20 chamadas reais | **não medido**: exige a chave do provedor e uma pessoa que a tenha |

## Auditoria dos itens da tarefa
| # | Item | Estado |
|---|---|---|
| 1 | `AbortSignal.timeout(AI_TIMEOUT_MS)` (padrão 45 s) e `maxDuration = 60` na rota | já estava (T17/T18): `generate.ts` e `route.ts`; conferido |
| 2 | 1 nova tentativa só para saída inválida e só com tempo no orçamento; `AI_TIMEOUT` 504, `AI_UNAVAILABLE` 503, `AI_INVALID_OUTPUT` 502; toda falha marca reserva e submissão `failed` | já estava (T18) com testes da rota e de `generateWithRetry`; agora também exercitado com o Fake |
| 3 | Mensagens amigáveis, "Tentar de novo" e **foco no aviso** | mensagens e botão já existiam; **novo**: o aviso de falha ou de limite recebe o foco (e2e confere) |
| 4 | Testes com o Fake atrasando, falhando e devolvendo saída inválida | **novo**: `FakeEssayModel({ delayMs, fail, failTimes })`, só por construtor (nunca por variável de ambiente) |
| 5 | p50 e p95 com 20 chamadas reais; streaming só se p95 > 15 s | **novo**: `pnpm latency:essay` (limite duro de 20 chamadas, `--confirm-spend` e `LATENCY_CONFIRM_SPEND`, só métricas). A medição em si ficou pendente |
| 6 | `router.refresh` a cada 3 s em `pending` com fim | já estava (T19, B-047): `PendingRefresh` para após o prazo |

## Pendência para quem tem a chave
```
AI_PROVIDER=ai-sdk AI_ESSAY_MODEL_KEY=<modelo escolhido> LATENCY_CONFIRM_SPEND=yes-latency-spend <CHAVE_DO_PROVEDOR>=... pnpm latency:essay --confirm-spend
```
Grava `docs/evidencias/faixa-d/latencia-redacao.md` (só métricas). Se o p95 passar de 15 s, relatar ao grupo antes de implementar streaming.

## Não verificado
Leitor de tela real; p95 real; o `/security-review` (perfil hackathon, não exigido).
