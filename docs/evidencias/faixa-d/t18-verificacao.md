# T18 (KAN-49): verificação em Supabase local

Data: 2026-11-29. Branch `faixa-d/KAN-49-quota-rota`. Supabase local (Docker, CLI 3.3.0), `AI_PROVIDER=fake`. Nenhuma chamada a provedor de IA, nada em `aprumo-dev` ou produção, dados fictícios.

## Resultado

| Verificação | Estado |
|---|---|
| lint, typecheck, `pnpm test` (523), validador `--strict`, build | passou |
| Migrations 0001, 0002 e 0003 aplicadas por `supabase start` | passou |
| SQL de `reserve_ai_usage` e `ai_budget_spent_usd` | passou, 29 de 29 |
| `pnpm seed --strict` 2 vezes, com `demo-essays.json` | passou, contagens iguais |
| Rota no `pnpm start` | passou, 29 de 29 |
| Service role ausente de `.next/static` | passou |
| `pnpm rls:check` | passou, 77 de 77 |
| `pnpm test:e2e` (Edge, 1 worker, conta demo) | passou, 21 de 21 |
| Tipos das 2 funções novas contra `supabase gen types --local` | mesmas assinaturas; a CLI local escreve `Record<PropertyKey, never>` onde o arquivo tem `never` |

## Revisor (opus, 2026-11-29)
Sem bloqueante para o merge com IA fake. Corrigidos depois da revisão: reserva vencida continua no teto global (migration 0003 e `/api/health`); prazo da requisição limita a chamada ao modelo; sucesso sem contagem completa de tokens cobra o pior caso; falha ao concluir a redação mantém o uso; citações fatiadas ou com aspas misturadas; contador ilegível não promete teto; mensagem de redação apagada. Abertos: D-067/B-044, B-046 e B-047. As correções não passaram por nova revisão. Depois delas: lint, typecheck e testes; banco local recriado e repetidos o SQL, o seed (2 execuções sem erro, contagens não reconferidas), o build, a rota, `rls:check` e o e2e, todos passando. Validador e comparação de tipos não foram repetidos (conteúdo e assinaturas não mudaram).

## SQL
- `anon` e aluno recebem 42501 nas 2 funções; aluno não insere em `ai_usage`.
- 12 reservas simultâneas com limite 3: exatamente 3. Oito alunos simultâneos com teto para 3: exatamente 3, sem passar do teto.
- No limite do aluno não contam: `failed`, reserva com mais de 3 min, uso de outro dia. `succeeded` antiga do dia conta. No teto global toda linha conta, inclusive reserva vencida.
- Override do perfil (inclusive 0) vence; conta demo usa `essay_daily_limit_demo`.
- `ai_enabled=false` e teto 0 bloqueiam sem criar linha.
- Feature inválida, estimativa negativa, nula ou NaN, perfil inexistente e `app_config` incompleta dão erro sem criar linha.

## Rota
- 401 sem sessão; 400 para texto curto ou longo e 404 para tema inexistente, sem consumo.
- 200 com 5 competências, aviso, contador, sugestões só de competências fracas, redação `completed` e uso `succeeded`.
- Dono lê o retorno; outro aluno não; aluno não apaga o próprio uso; apagar a redação mantém o uso.
- 5 envios simultâneos com 2 restantes: 2 com 200 e 3 com 429.
- Kill switch 503 `AI_DISABLED`; teto 429 `QUOTA_GLOBAL_EXCEEDED`.
- Conta demo: 2 redações semeadas sem `ai_usage`, limite 15. As 3 reservas não são lidas pelo aluno.

## Não verificado
- `aprumo-dev` (migration 0003 não aplicada) e produção.
- Modelo real: custo, latência, timeout e saída inválida só em teste unitário.
- Falha da IA e de gravação contra banco real: só em teste unitário.
- Tela (T19) e exibição das reservas (T20).
- `/security-review` (perfil sensível).

Os roteiros de SQL e de rota foram temporários e não estão no repositório.
