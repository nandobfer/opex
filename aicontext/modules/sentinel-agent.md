# Módulo: Agente Sentinela (`src/features/sentinel-agent/`)

Etapa extra do desenvolvimento agêntico que coloca o **dono no meio do caminho**: antes de implementar,
o Sentinela lê o plano aprovado e transforma em **cards de decisão** só o que precisa do dono; depois de
implementar, confere o **diff** contra o plano aprovado e para a mesa quando há **desvio** — antes do
Agente Adversário e antes da prévia/PR. Ele **não procura bugs** e não substitui o Adversário nem o
Revisor.

Implementado na OPE-232. A triagem do plano e o gate de desvios convivem com o Adversário: com o
Sentinela desligado (padrão) o fluxo da mesa é idêntico ao anterior.

> **Colisão de nome.** Existe um agente **rotineiro** "Sentinela" (`routine_agents`, slug `sentinela`,
> página `/agentes-rotineiros/<id>`, identidade Engramind `opex/rotineiro-sentinela`, canal
> `agentes/rotineiros/sentinela`, origem de consumo `routine-agent`). O **Agente Sentinela** é outro
> agente e usa identificadores próprios (tabela abaixo). `__tests__/features/sentinel-agent/naming.test.ts`
> garante que nenhum deles coincide.

| Item | Agente Sentinela |
|---|---|
| Página | `/agente-sentinela` |
| Id no catálogo de agentes | `sentinela` (`AgentId`) |
| Aba de `/integracoes/ia` | `agente-sentinela` |
| Feature em `ai_feature_settings` | `sentinel-agent` |
| Origens de consumo | `sentinel-agent`, `sentinel-agent-calibration` |
| Feature do JEV (`ai_usage_logs`) | `sentinel-agent-score`, `sentinel-agent-calibration` |
| Entidade de auditoria | `AgenteSentinela` |
| Memórias / identidade Engramind | nenhuma |
| Eventos | `sentinel-updated`, `sentinel-calibration-updated` |
| Coleções | `sentinel_triages`, `sentinel_reviews`, `sentinel_calibrations` |

## Decisões do dono (01/12/2026, planejamento da OPE-232)

Cada decisão é requisito e está coberta por teste (o nome do teste cita a decisão).

- **D1 — triagem como etapa própria.** `plan_triage` ("Triagem do Sentinela") entre Planejando e Plano
  pronto, encadeada no **mesmo turno** do planejamento.
- **D2 — onde aparecem os cards.** Decisões: aba **"Sentinela (N)"** da mesa, fim do texto do plano na
  **Saída da IA** e fim do texto do plano na **aba do plano**. Desvios: aba Sentinela e Saída da IA,
  logo após a implementação. Interativos enquanto a mesa aguarda; somente leitura depois.
- **D3 — navegação.** Item "Sentinela" na categoria Agentes da sidebar e página `/agente-sentinela`
  (`AgentPage`) com Visão geral, Avaliações e Calibração.
- **D4 — calibração.** Seção na aba de configuração **e** na página do agente: rodar, progresso,
  cancelar, histórico e relatório.
- **D5 — Revisão humana.** Card na mesa (Prévia pronta e PR aberto) e seção "Revisão humana" na
  descrição do PR.
- **D6 — configuração.** Padrão global na aba **"Sentinela"** de `/integracoes/ia`; a central
  personaliza numa nova aba **"Sentinela"** da página dela (Padrão global ou Personalizar).
- **D7 — Implementar bloqueado.** Só implementa com **todas as decisões respondidas e iguais ao que o
  plano adotou**. Com alguma resposta diferente, a ação é **"Aplicar decisões e revisar o plano"**. A
  rota responde **409** (`SENTINEL_DECISIONS_PENDING` / `SENTINEL_DECISIONS_CHANGED`), e a mesma regra
  vale para a tela e para o Agente Opex (que chama `implement()`). "Solicitar correção do plano"
  continua livre.
- **D8 — a recomendada já conta.** A opção que o plano adotou vem pré-selecionada **e conta como
  decidida**; ficam pendentes só as decisões sem recomendada (resposta livre).
- **D9 — obrigatório sempre para no gate.** Tema ou caminho em `alwaysOwner` vira decisão no plano e
  **sempre** para o gate de desvios, mesmo previsto no plano. Depois de aprovado ("Manter"), não volta a
  parar enquanto o trecho não mudar (estabilidade pelo hash do trecho).
- **D10 — desvios voltam ao planejador.** Cada desvio é respondido com **Manter a mudança**,
  **Reverter ao plano** ou **Outra resposta**. Saídas:
  - **"Aprovar e seguir"** quando nenhum desvio pede mudança (os sem resposta ficam "Manter"): segue
    para o Adversário ou para a prévia/PR.
  - **"Enviar decisões ao planejador"** com todos respondidos e alguma resposta diferente: nova versão
    do plano com as respostas → triagem (reaproveita decisões) → **sem decisão nova a implementação
    começa sozinha** (`sentinel.autoImplementNext`); com decisão nova, para em Plano pronto. Depois vêm
    o implementador e o gate outra vez.
  - **Não existe "Corrigir"** direto ao implementador.
- Consequências sem escolha nova: o modo **Só sinalizar** registra os desvios e segue; os cards de
  desvio **não têm pré-seleção**.

## Fluxo

```
planning ─► plan_triage ─┬─ sem decisões + autoApprove (ou ciclo de desvios, D10) ─► implementing
                         ├─ com decisões / sem autoApprove ────────────────────────► plan_review
                         └─ falha do Sentinela ────────────────────────────────────► plan_review (aviso)
plan_review ─┬─ Implementar (D7) ─────────────────────────────────────────────────► implementing
             └─ Aplicar decisões e revisar o plano ─► planning ─► plan_triage (reaproveita respostas)
implementing ─► sentinel_review ─┬─ sem desvio (ou modo Só sinalizar) ─► adversarial_review | build/PR
                                 ├─ desvios (modo Pausar) ──────────────► sentinel_blocked
                                 └─ falha ──────────────────────────────► segue o fluxo normal (aviso)
sentinel_blocked ─┬─ Aprovar e seguir (todos "Manter") ─► adversarial_review | build_queued | building | opening_pr
                  └─ Enviar decisões ao planejador ─► planning ─► plan_triage ─► (auto) implementing ─► sentinel_review
```

- **Etapas** (`agentic/constants.ts`): `plan_triage` ("Triagem do Sentinela") e `sentinel_review`
  ("Conferência de desvios") ocupam vaga (`RUNNING_STAGES`); `sentinel_blocked` ("Desvios para
  decidir") não ocupa (`SLOT_EXEMPT_STAGES`). Passo da trilha: `plan_triage` em "Plano"; os dois
  `sentinel_*` em "Implementação". `STAGE_MODEL_ROLE`: `plan_triage → planning`, `sentinel_* →
  implementation`. Filtros da Central de desenvolvimento: `plan_triage` em Planejando; os `sentinel_*`
  em Implementando (`sentinel_blocked` também conta como Requer interação pelo motivo da espera).
- **Aplicação** (`sentinelApplies(centralId)`, `server/settings.ts`): agente ativo + política da central
  ligada (`resolveCentralSentinel`). **Nunca lança**: na dúvida, não se aplica — o fluxo segue como
  sempre.
- **Fim do planejamento** (`afterTurn` em `agentic/server/workflow.ts`): com o Sentinela aplicado, o
  turno encadeado é `plan_triage`; o arquiteto (`onPlanReady`) continua como antes.
- **Fim da implementação** (`implementationDone`): com o gate ativo, encadeia `sentinel_review` (o texto
  é a resposta do implementador). O "seguir" do `sentinelReviewTurn` chama `afterSentinel` — o antigo
  corpo de `implementationDone` (Adversário ou `afterImplementation`), inclusive na **Mesa Plugin**
  (diff pelo par `PLUGIN_WORK_BRANCH`/`PLUGIN_BASE_BRANCH`).
- **Correções do Adversário** (automática no `adversarialTurn` "fix" e na ação `adversarialFix`) gravam
  `sentinel.nextScope = "fix"`: a conferência seguinte avalia só `<último head avaliado>..HEAD` mais o
  que não foi commitado, e o campo é limpo depois. O head avaliado (`sentinel.lastHeadSha`) **só avança com
  a conferência concluída**: depois de uma falha, a correção seguinte ainda é conferida desde o último head
  que o Sentinela de fato avaliou (revisão adversária da OPE-232, F6).
- **Falha nunca trava a mesa.** Provedor, JEV, diff ou JSON inválido viram `state: "failed"` na
  avaliação, com aviso `warn` na saída; o fluxo segue como se o Sentinela estivesse desligado. O
  `git rev-parse`/`git diff` com código de saída ≠ 0 (worktree ausente, ref inválida, objeto ausente) e uma
  saída que não é diff também são **falha** — nunca "sem desvios" (F3). Só o diff dos arquivos novos
  (`--no-index`, que sai com 1 quando há diferença) tem o código tolerado; diff só de binários é lido normalmente.
- **Reinício do app** (`reconcile`): a avaliação `running` vira falha (`failOrphanEvaluations`), a mesa
  fica `interrupted` com **Tentar novamente** e, em `plan_triage`/`sentinel_review`, **Seguir sem o
  Sentinela** (`sentinel-skip`).

## Ações da mesa (`logic.ts`, rota `[action]` existente)

| Ação | Corpo | Pendente (`PENDING_TURN_ACTIONS`) | Rótulo da espera |
|---|---|---|---|
| `sentinel-apply` | — | sim | "Aplicar decisões e revisar o plano" |
| `sentinel-approve` | `{ deviationIds? }` | sim | "Seguir com os desvios aprovados" |
| `sentinel-replan` | — | sim | "Enviar decisões ao planejador" |
| `sentinel-skip` | — | — | só em `plan_triage`/`sentinel_review` interrompidos |

`sentinel-apply` e `sentinel-replan` seguem o desenho do `revisePlan` (planejador via `launchOrQueue`);
`sentinel-approve` segue o do `adversarialSkip` (`launchOrQueue` para o Adversário ou PR automático e
`enterBuildQueueOrWait` para a prévia). O "seguir" de "Aprovar e seguir" leva ao Adversário a **resposta do
implementador** guardada na conferência (`lastPrompt` do `sentinel_review`), com as contestações de uma
correção (F2). Se a mesa não puder sair da espera, a triagem/conferência volta ao estado anterior
(`restoreTriage`/`restoreReview`, só o desfecho que a própria chamada gravou).

Revisão adversária da OPE-232 (rodada 1):

- **Reivindicação atômica (F8):** aplicar, aprovar e enviar ao planejador gravam o desfecho com
  `updateOne` condicionado ao desfecho esperado (`review`/`blocked`); a segunda chamada (duplo clique, outra
  aba) recebe 409 sem regravar nada.
- **Espera por vaga cancelada ou descartada (F1):** com a central no limite, a ação fica em `pendingTurn`
  com a triagem já "aplicada" ou a conferência "aprovada"/"enviada". Ao cancelar (`cancelWait`) ou quando
  `startPendingTurn` descarta a espera, `restoreForCancelledWait` devolve a avaliação a "aguardando o dono"
  (e desliga `autoImplementNext` do "Enviar decisões ao planejador"); as respostas e as ações voltam a valer.
- **Decisão de desvio não salva (F7):** "Manter a mudança" e "Reverter ao plano" salvam ao escolher;
  "Outra resposta" (e o texto opcional do Reverter) só ao "Salvar decisão". Enquanto houver escolha ou
  texto diferente do salvo, o card mostra **"Não salvo"** e a barra bloqueia "Aprovar e seguir" e "Enviar
  decisões ao planejador" (estado `unsavedDeviations` no `SentinelNav` da mesa). Trocar de opção não leva o
  texto da opção anterior.

## Tabela de decisão (`decide.ts`, módulo puro)

**Plano:** nota ≥ limiar **ou** tema/caminho obrigatório ⇒ virou card de decisão.

**Desvio** (por trecho do diff):

| Situação | Classificação |
|---|---|
| Nota < limiar | `ok` — segue |
| Nota ≥ limiar e "previsto no plano" > 0,7 | `flag` — só sinaliza (Revisão humana) |
| Nota ≥ limiar e previsto < 0,3 | `deviation` |
| Nota ≥ limiar e previsão incerta (0,3–0,7) | `deviation` |
| Tema/caminho obrigatório (D9) | `deviation`, mesmo previsto e com nota baixa |
| Hash já aprovado nesta mesa | `carried` — não para |

`flag` nunca para a mesa; só `deviation` no modo **Pausar**. No modo **Só sinalizar**, desvio é
registrado e segue.

## Notas (quem dá a nota, `score.ts` + `server/scorer.ts`)

Duas opções, escolhidas na configuração:

- **JEV** (`askJevSystemOne`): uma chamada por item/trecho, com concorrência limitada
  (`SCORE_CONCURRENCY = 4`). Perguntas: a pergunta `score` com **5 níveis descritos como situações**
  (sem julgamento; mecânico; mudança local que segue um padrão; decisão; decisão cara de errar), valendo
  0/25/50/75/100% pelo **valor esperado** das probabilidades; `noul` atômicas por categoria
  (`permission`, `dataModel`, `publicContract`, `weakenedTest`, `billing`, `newDependency`,
  `businessRule`); uma `noul` por tema obrigatório; e, no desvio, a `noul` **"o plano aprovado descreve
  esta mudança?"** (a previsão).
- **Modelo de texto**: um JSON por lote de 15 itens, validado (`parseTextScores`); o custo entra como
  origem `sentinel-agent`.

Item/trecho sem nota fica `null` (não vira decisão nem desvio); **todos** sem nota = falha da avaliação.
Nota `null` num trecho segue como `ok`, mas **nunca em silêncio** (F4): a triagem guarda em `coverage` os
itens propostos, **descartados** (trecho fora do plano), **cortados** (além de `PLAN_ITEMS_MAX = 40`) e os
criados para caminho obrigatório, e conta os **sem nota**; a conferência conta os trechos sem nota e lista-os
em "Não avaliados (sem nota): confira você mesmo". O aviso ("Não avaliados: …", `triageCoverageNote`/
`reviewCoverageNote`) vai no topo da lista de cards e na Saída da IA como `warn`.

O **redator** (`server/writer` dentro de `triage.ts`) é sempre modelo de texto: divide o plano em itens
com **trecho literal** (validado por offsets — item que não existe no texto é descartado e contado) e redige os
cards (pergunta curta, tipo, opções e a recomendada = o que o plano adotou). Se o redator falhar nos
cards, entra um card de **resposta livre** de reserva com o resumo do item.

**Caminho obrigatório fora dos itens do redator (F4):** os caminhos citados em **todo o texto do plano** são
comparados com `alwaysOwner.paths`; o caminho que nenhum item do redator cobre vira um item criado pelo código
(a linha do plano que o cita, resumo "Trecho do plano que cita <caminho>"), que recebe nota e vira decisão
(`forcedBy: "path"`). A regra "sempre exige o dono" não depende do redator.

## Dados

- `sentinel_triages`: uma por versão do plano — itens (trecho, offsets, seção, hash, nota, categorias,
  temas, caminhos, motivo, `forcedBy`, decisão perguntada/respondida, `status: pending|answered|reused`,
  `reusedFrom`, `decidedIn`), `coverage` (`proposed`, `discarded`, `cut`, `pathItems`), `state`, `outcome`,
  `threshold`, `scorer`, custo e duração.
- `sentinel_reviews`: uma por implementação — versão aprovada, `scope: full|fix`, `baseRef`, `headSha`,
  modo, trechos (nota, categorias, `inPlan`, motivo, `cls`, resposta), `outcome`, `truncated`,
  `excludedFiles` (lockfiles e gerados), custo.
- `sentinel_calibrations`: parâmetros, progresso, relatório, estado, custo, limiar aplicado, batimento.
- Índices criados no primeiro uso (`sentinelDb()`); nenhuma migração.
- **Motivo da espera sem consulta extra**: `sentinel.pendingDecisions` e `sentinel.pendingDeviations` ficam no
  próprio documento da mesa (`agentic_workbenches`), gravados pela triagem, pela conferência e por cada
  resposta/aprovação — a lista de "Trabalhos em andamento" mostra "O Agente Sentinela pede N decisão(ões)"
  sem ler as coleções do Sentinela. O campo `sentinel` nasce `null` nas mesas, por isso os contadores regravam o
  objeto inteiro (`server/counters.ts`). Uma triagem nova zera as decisões pendentes ao começar, e a triagem que
  falha ou é pulada ("Seguir sem o Sentinela") as deixa em zero (F9).

Reaproveitamento (`reuse.ts`): mesmo hash de trecho reaproveita a resposta; se a resposta **mudava o
plano**, o card continua aberto (pré-preenchido, `source: "reused"`); o redator pode apontar
`previousDecisionId` e o item fica "decidido em vN", sem card novo.

## Configuração (`/integracoes/ia?aba=agente-sentinela`, D6)

- **Geral**: ativação, **redator** (provedor/modelo/variante pelo `ProviderModelCard`), **quem dá a
  nota** (JEV ou modelo de texto), instruções e tempo máximo por chamada (20–900 s, padrão 120).
- **Padrão das centrais** (`SentinelPolicyFields`): ativação por central, limiar (0–100, padrão **70**),
  modo dos desvios (Pausar/Só sinalizar), **aprovar sozinho o plano sem decisões**, temas e caminhos
  obrigatórios.
- **Calibração** (D4).

Cada central escolhe **Padrão global** ou **Personalizar** na aba "Sentinela" da página dela
(`SentinelCentralSection`), que faz parte do formulário da central (`centralConfigSchema.sentinel`,
`inherit: true` por padrão — inclusive nas centrais antigas, por `parseCentralConfig`).

## Calibração (backtest, D4)

Roda a **mesma** avaliação da mesa (modo seco, `cards: false`) sobre planos e PRs antigos, **sem tocar
em nenhuma mesa**, e compara com o que aconteceu:

- **Planos**: até 4 versões das `sampleSize` mesas mais recentes com plano. "Revisada" = houve pedido de
  correção do **plano** antes da versão seguinte (evento de métrica `correction` com `kind: "plan"`);
  nas mesas anteriores às métricas, a heurística é "versão seguinte com pedido e esta não aprovada".
- **Desvios**: PRs **mergeados** das `sampleSize` mesas mais recentes, diff lido do GitHub; "achado" =
  trecho que coincide (arquivo e linha ±3) com um achado **bloqueante** do Adversário.
- Limiares avaliados: 50–90%, de 5 em 5. Métricas por limiar: cobertura e ruído dos planos, decisões por
  plano e cobertura/ruído dos trechos. **Limiar sugerido** = maior cobertura − ruído (empate: o maior
  limiar).
- Uma calibração por vez, cancelável, com progresso, custo e batimento (a interrompida pelo reinício
  vira falha). **"Usar como limiar padrão"** grava no padrão global, com auditoria.

### Estado da primeira execução (pendência registrada)

O limiar padrão é **70%** (`DEFAULT_THRESHOLD`), **provisório**: a primeira calibração **não pôde ser
executada no ambiente da implementação** (a base de desenvolvimento não tem chave de provedor de IA nem
integração JEV configuradas — `ai_provider_keys` vazio —, e não havia instância desta branch servindo a
calibração). Sem base, não há relatório para escolher outro limiar. **Pendência do dono:** rodar a
calibração pela seção Calibração (aba `/integracoes/ia?aba=agente-sentinela` ou
`/agente-sentinela?aba=calibracao`), conferir o relatório e usar o limiar sugerido se ele diferir de 70%;
até lá, 70% é o valor em uso.

## Interfaces

- **Aba "Sentinela (N)"** da mesa (`SentinelTab`), depois de "Plano vN": decisões do plano e desvios,
  seletor das versões/rodadas anteriores, Revisão humana, "Avaliando…" com skeleton.
- **Aba do plano**: abaixo de cada versão, o bloco de decisões daquela versão (`PlanDecisions`); só a
  versão vigente em `plan_review` é interativa. "Ver no plano" acende o trecho usando os
  `data-md-start`/`data-md-end` gravados pelo `rehypeSourceOffsets`.
- **Saída da IA**: `sentinel-triage` depois do texto do plano e `sentinel-deviations` depois da
  implementação (`SentinelTimelineItem`).
- **Barra da mesa** (`SentinelActions`): progresso e "Aplicar decisões e revisar o plano" em Plano
  pronto; "Aprovar e seguir" e "Enviar decisões ao planejador" (ambos com confirmação) em Desvios para
  decidir; "Seguir sem o Sentinela" quando a avaliação foi interrompida.
- **Revisão humana** (`HumanReviewCard`, D5) em Prévia pronta e PR aberto.
- **Cards**: `DecisionCard` (pergunta, selos de nota/motivo, trecho, opções na variante `cards` do
  `AgentQuestionOptions` com o selo "Recomendada", "Outra resposta" e resposta livre) e `DeviationCard`
  (arquivo, linhas, nota, previsão no plano, diff, Manter/Reverter/Outra resposta, sem pré-seleção).

## APIs (só o dono; sem OpenAPI)

| Rota | Uso |
|---|---|
| `GET/PUT /api/ai/features/sentinel-agent` | Configuração e disponibilidade |
| `GET /api/sentinel/workbenches/[id]` | Triagens, conferências e Revisão humana da mesa |
| `PUT /api/sentinel/triages/[id]/decisions/[decisionId]` | Resposta de uma decisão (409 fora da vigente) |
| `PUT /api/sentinel/reviews/[id]/deviations/[deviationId]` | Resposta de um desvio |
| `POST /api/agentic/workbenches/[id]/actions/sentinel-apply \| sentinel-approve \| sentinel-replan \| sentinel-skip` | Ações da mesa |
| `GET /api/sentinel/evaluations?q&kinds&outcomes&centrals&from&to&page&limit` | Aba Avaliações |
| `GET/POST /api/sentinel/calibrations`, `GET …/preview-count`, `GET …/[id]`, `POST …/[id]/cancel`, `POST …/[id]/apply-threshold` | Calibração |
| `GET /api/agent-metrics/sentinela` | Visão geral (rota existente de métricas) |

## Tempo real e auditoria

- `sentinel-updated` (`{ workbenchId, kind: "triage" | "review", id }`) em `private-app` a cada
  avaliação criada, concluída ou respondida e ao aprovar/enviar ao planejador.
- `sentinel-calibration-updated` (`{ id }`) em `private-app` a cada passo da calibração.
- Auditoria `AgenteSentinela`: `CRIAR` (triagem/conferência), `ATUALIZAR` (resposta e limiar aplicado),
  `APROVAR` (desvios), `EXECUTAR` (rodar a calibração) e `ABORTAR` (cancelar). A aprovação automática do
  plano é auditada na mesa (`MesaDeTrabalho`) com `aprovadoPor: "Agente Sentinela"`.
- Consumo: redator e nota por modelo de texto em `sentinel-agent`; JEV em `sentinel-agent-score`;
  calibração em `sentinel-agent-calibration`.

## Visão geral do agente (`/agente-sentinela`, D3)

KPIs: triagens, decisões por plano, % de planos com decisão, aprovações automáticas, desvios encontrados,
% de desvios mantidos, falhas (e o custo comum das execuções). Gráfico por data: % de planos com decisão,
% aprovados sozinhos e % de implementações paradas por desvio (séries em `SERIES_STYLE`: `withDecisions`,
`autoApproved`, `withDeviations`). Execuções em `agent_runs` vêm de `sentinelRuns` (`sync.ts`).

## Testes

`__tests__/features/sentinel-agent/`: `rules` (tabela de decisão, D9, política, configuração), `text`
(itens do plano, diff, notas), `progress` (D7/D8, reaproveitamento, D10, textos), `calibration`,
`engine` (triagem e conferência com provedor/JEV/shell mockados, falha sem lançar, escopo `fix`),
`workflow` (etapas, D7 no `implement`, `sentinel-apply`, Pausar × Só sinalizar, D10, reinício, Sentinela
desligado), `routes` (feature, respostas com 409, ações), `naming` (colisão com o rotineiro),
`decisions` (reivindicação atômica, espera cancelada e contadores), `deviation-card` ("Não salvo" bloqueia as saídas), `decision-cards`, `sentinel-actions`, `sentinel-tab`, `human-review-card` e `agent-question-options`
(variante `cards`).

## Pendências de conferência visual

Os testes de DOM provam papéis e estados, não leiaute. **Falta conferir na prévia**, em 360 px, 390 px e
≥ 1024 px: altura e rolagem da aba Sentinela, dos cards de decisão/desvio (inclusive o diff longo), do
card de Revisão humana junto da barra de ações e da seção Calibração (tabela do relatório com rolagem
horizontal). Nada disso foi medido no ambiente da implementação (sem prévia desta branch).
