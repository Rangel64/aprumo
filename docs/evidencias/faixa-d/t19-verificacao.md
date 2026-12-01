# T19 (KAN-50): telas de redação, verificação em Supabase local

Data: 2026-12-01. Branch `faixa-d/KAN-50-telas-redacao`, sobre a T18 já mergeada (PR 20, merge 437026e). Supabase local (Docker), `AI_PROVIDER=fake`. Nenhuma chamada a provedor de IA, nada em `aprumo-dev` ou produção, dados fictícios.

## Resultado

| Verificação | Estado |
|---|---|
| lint, typecheck, `pnpm test` (546), build | passou |
| `pnpm test:e2e` (Edge, 1 worker, conta demo, `pnpm start`) | passou, 29 de 29 (8 novos em `e2e/faixa-d.spec.ts`) |
| Erros de console nas telas capturadas | 0 |
| Rolagem horizontal em 375 px (escrita e retorno) | nenhuma |

## Cobertura do e2e novo
Contador de usos, 3 partes e aviso de demonstração; troca de parte pelo teclado com rascunho por parte; texto curto orienta, foca o editor e não chama a rota; falha da IA mantém o texto e oferece "Tentar de novo" (resposta simulada); limite esgotado trava o envio (resposta simulada); envio real com "Corrigindo sua redação..." em região viva, 5 competências, estimativa e aviso literal; redação inexistente; 375 px.

## Evidências
`redacao-lado-a-lado.png` (comparação com `docs/design/figma-prototipo/07-redacao.jpg`), `redacao-tela.png`, `redacao-retorno.png`, `redacao-celular-375.png`.

## Diferenças aceitas em relação ao Figma
- 3 partes (Introdução, Desenvolvimento, Conclusão) em vez de 5 (D-037a em aberto).
- Sem "Guardar rascunho" e "Salvo agora" (rascunho só em memória, por tema e parte).
- Sem repertório e sem "Experimentar sugestão" (T20).
- Sem o cartão "Completar uma redação" e sem a seta de voltar.
- Sem "Modo prova".
- Acréscimos: aviso de que o retorno é de demonstração e nenhuma IA avaliou o texto (R-20) e a lista "Seus últimos retornos" (até 5), necessária para chegar às redações da conta demo.

## Não verificado
Leitor de tela real (só papéis e região viva conferidos por teste); revisão visual além da comparação lado a lado; migration 0003 segue sem aplicação em banco remoto.
