# T20 (KAN-51): sugestões, reservas e kill switch, verificação em Supabase local

Data: 2026-12-01. Branch `faixa-d/KAN-51-sugestoes-reservas`, sobre a main com T18 e T19. Supabase local (Docker), `AI_PROVIDER=fake`. Nenhuma chamada a provedor de IA, nenhuma migration nova, nada em `aprumo-dev` ou produção, dados fictícios.

## Resultado

| Verificação | Estado |
|---|---|
| lint, typecheck, `pnpm test` (553), build | passou |
| `pnpm test:e2e` (Edge, 1 worker, conta demo, `pnpm start`), repetido depois das correções do revisor | passou, 32 de 32 (3 novos) |
| Revisor em opus | sem bloqueante; importantes corrigidos (abaixo) |

## O que foi feito
- Retorno: bloco "Conteúdos do Mapa para praticar" com "Adicionar à Jornada" (`addContentsToJourney`, `source: essay_suggestion`). Sem Jornada ativa leva a `/jornada/nova?conteudos=<slug>`. Nada é adicionado sem o clique. Competência sem conteúdo no Mapa não gera bloco nem texto que o prometa.
- IA desligada ou teto global atingido (`quota.globalAvailable=false`): a tela `/redacao` mostra o aviso de indisponibilidade e um exemplo gravado rotulado "Retorno de exemplo, escrito para a demonstração. Não foi gerado por IA." O exemplo vem de uma reserva (`is_example=true`) lida só no servidor, com a service role (`getFallbackExample`); falha ao ler o exemplo não derruba a tela. O exemplo não mostra o bloco de sugestões.
- Com a IA fora do ar o aviso de indisponibilidade vale mesmo sem usos restantes.

## Roteiro de segurança
| # | Item | Como foi coberto |
|---|---|---|
| 1 | REST do aluno nunca devolve reserva (`user_id` nulo) | RLS inalterada (política `not is_example`, migration 0001); `pnpm rls:check` 77 de 77 na T18, sem migration nova desde então; não repetido nesta tarefa |
| 2 | Reserva lida só no servidor com service role | `getFallbackExample` em módulo `server-only`; `EssayExample` é componente de servidor; só `part`, título do tema, texto e retorno validado saem dele (sem id nem `example_key`) |
| 3 | `ai_enabled=false` checado no servidor | e2e: com `ai_enabled=false`, POST direto em `/api/essays/feedback` responde erro `AI_DISABLED` |
| 4 | Limite esgotado não chama o provedor | coberto na T18 (rota); aqui o aviso aparece e o envio fica desabilitado |
| 5 | Sugestões vêm de `competency_contents`, não do modelo | `getCompetencySuggestions` (T18) no servidor; a tela só exibe |
| 6 | Sem chave nem texto de aluno em log | nenhum log novo |

Kill switch: o e2e altera `app_config.ai_enabled` por service role em banco local e restaura o valor lido antes (o teste aborta se não conseguir lê-lo ou se a URL não for local). A tela mudou sem redeploy; o getAppConfig não guarda cache.

## Revisor (opus, 2026-12-01)
Sem bloqueante. Importantes corrigidos: e2e do kill switch só em banco local, com valor anterior obrigatório; falha ao ler o exemplo não derruba `/redacao`; aviso de indisponibilidade antes do "volte amanhã"; limpeza do teste da conta demo registrada antes do clique. Nits corrigidos: exemplo sem bloco de sugestões, ponto solto sem título de tema, regex do e2e mais estreito. Não aplicados: `aria-disabled` no lugar de `disabled` (foco), `role="alert"` para erro de adicionar, anúncio de redirecionamento, limpeza do e2e. As correções não passaram por nova revisão.

## Evidência visual
`redacao-ia-desligada.png`: `/redacao` com a IA desligada (aviso, botão travado e exemplo rotulado).

## Não verificado
- Kill switch e teto no `aprumo-dev` (painel do Supabase): exige acesso ao projeto remoto, que não foi usado. Pendente para quem tem o acesso.
- Baixar `ai_global_budget_usd` no painel e ver a tela mudar: coberto só pela mesma lógica de `globalAvailable`, não alterado de fato.
- `/security-review` e leitor de tela real.
