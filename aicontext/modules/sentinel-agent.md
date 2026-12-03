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
  **Saída da IA** e fim do texto do plano na **aba do plano**. Desvios: aba Sentinela; na Saída da IA, logo após a
  implementação, só o card curto de resumo desde a OPE-249 (ver "Apresentação dos desvios"). Interativos enquanto a mesa aguarda; somente leitura depois. **A mesma regra vale
  nos três lugares** (revisão da prévia, 01/12/2026: o dono decide de qualquer lugar onde o card aparece), por
  uma única função pura (`decisionsInteractive`/`deviationsInteractive` em `workbench-gate.ts`).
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

### Decisões das revisões da prévia (01/12/2026, planos v2 e v3)

- **D11 — plano sem duplicata.** Na prévia, a mesa OPE-234 ficou com dois planos "v1" iguais (13 ms de
  diferença), provavelmente porque produção e prévia (mesmo banco e mesmo OpenCode) fecharam o mesmo turno. A
  gravação do plano passou a ser condicional (`agentic-dev.md`, "Fim do planejamento"): um segundo fechamento
  do mesmo turno não grava, não muda a etapa e não dispara triagem nem arquiteto. Os dados já duplicados da
  OPE-234 não foram corrigidos.
- **Versão vigente = numeração do último plano** (`currentPlanVersion`), nunca a quantidade de planos: com a
  duplicata, a comparação com a quantidade deixava os cards da Saída da IA e do plano só para leitura e
  desligava a trava D7. Vale nos cards, na barra (`SentinelActions`, `ActionBar`) e na guarda do `implement()`.
- **D12 — fallbacks** (ver "Modelos de fallback"): (a) uma lista para o redator e outra para a nota, até 5
  cada; (b) de **qualquer provedor**, com a lista e o componente que os outros agentes já usam; (c) a lista da
  nota aceita o JEV e modelos de texto; (d) troca **só em falha do provedor**; (e) **só no padrão global** (a aba
  da central continua só com a política).

### Explicação dos desvios pelo redator (OPE-238, dono em 02/12/2026)

Cada trecho `deviation` da conferência passa pelo **redator**, que recebe o trecho do diff, o arquivo, as linhas,
as categorias, os temas, o motivo e o **plano aprovado** e devolve em pt-BR, sem citar código, três partes. O
card mostra essas partes em destaque (ver "Explicação dos desvios"). O diff ficava recolhido em "Ver código" até a
OPE-249, que tirou o código da mesa (P4).

- **R1 — só desvios.** Trechos `flag` (previstos no plano), `ok` e `carried` não passam pelo redator. Vale nos
  modos Pausar e **Só sinalizar** e na conferência de **correção** (`scope: fix`). A lista "Previstos no plano, com
  nota alta" não mudou.
- **R2 — ao planejador vai o texto.** Em "Enviar decisões ao planejador" (`deviationsFeedback`), o desvio
  explicado vai com as três linhas, **sem o diff**. O desvio sem explicação (o redator falhou ou a conferência é
  anterior à OPE-238) continua indo com o diff. Essa reserva é uma suposição do plano (D1 do plano da OPE-238), sem
  decisão explícita do dono.
- **R3 — três linhas rotuladas**, em campos separados: "O plano previa" (`planned`, ou "O plano não falava
  disso."), "A implementação fez" (`changed`) e "Efeito" (`effect`).
- **Fora do escopo:** a nota, a previsão (`inPlan`), a tabela `decide.ts`, as opções do card e a calibração, que
  continua sem o redator nos trechos (o backtest não gasta chamadas extras).

### Cards de decisão sem opções (OPE-244, dono em 02/12/2026)

Sintoma: na triagem do OPE-241 (plano v1) as 11 decisões vieram só com a resposta livre. Causa: o redator principal
estourou o `timeoutSeconds` na chamada dos cards; o `streamAi` encerra o abort em silêncio (sem `error` nem `done`),
o `generateText` devolvia `""` como sucesso, a corrente (D12) não tentava o fallback e todos os itens caíram no
card de reserva (`fallbackCard`). A tela (`DecisionCard`, `AgentQuestionOptions` variante `cards`) não tinha defeito.

- **D1 — correção no servidor.** `generateText` (`server/generate.ts`) lança no tempo esgotado ("o modelo não
  terminou em N min (tempo máximo da configuração)", `sentinelTimeoutMessage`) e no fim sem `done` ("o provedor
  encerrou a resposta sem concluir"): a corrente troca para o fallback. Vale para todas as chamadas de texto (divisão,
  cards, nota por texto, explicação dos desvios). A interface das opções não mudou.
- **D2 — resposta vazia com `done`** não é falha (segue ao parser), como nos outros agentes (`runDirectTurn` do
  Agente Arquiteto).
- **D3 — sem aviso** quando os cards caem na reserva (corrente esgotada): comportamento anterior mantido.
- **D4 — botão "Aplicar decisões e revisar o plano" transferido para a OPE-245.** O critério de aceite da OPE-244
  pedia o botão no canto superior direito do card "Decisões do Agente Sentinela no plano"; passou a valer o D2/D6 do
  plano v1 da OPE-245 (ícone no canto superior direito do card do Sentinela, desktop e celular) e o D7 (título
  "Decisões do Agente Sentinela"). Motivo: as duas tarefas mexem no mesmo trecho do `SentinelActions.tsx`; a OPE-244
  não o altera. O critério de conferir o botão em 360/390/≥ 1024 px vai junto para a OPE-245.
- **Dado já gravado:** a triagem do OPE-241 continua com os cards de resposta livre (sem correção de dados); uma
  nova versão do plano gera triagem nova.

## Fluxo

```
planning ─► plan_triage ─┬─ sem decisões + autoApprove (ou ciclo de desvios, D10) ─► implementing
                         ├─ com decisões / sem autoApprove ────────────────────────► plan_review
                         └─ falha do Sentinela ────────────────────────────────────► plan_review (aviso)
plan_review ─┬─ Implementar (D7) ─────────────────────────────────────────────────► implementing
             ├─ Aplicar decisões e revisar o plano ─► planning ─► plan_triage (reaproveita respostas)
             └─ Tentar a triagem novamente (triagem vigente falhou, OPE-235) ─► plan_triage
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
  turno encadeado é `plan_triage`; o arquiteto (`onPlanReady`) continua como antes. A gravação do plano é
  condicional (D11).
- **Saída ao vivo na Saída da IA (OPE-235).** Os turnos `plan_triage`/`sentinel_review` publicam, como os outros
  agentes, `turn` (título "Agente Sentinela · triagem do plano vN" ou "… · conferência de desvios" com " (correção)",
  agente "Agente Sentinela", modelo principal do redator/da nota), o texto ao vivo (`text`) e `turn-end` com
  desfecho, duração, custo e `stage` (o motivo da falha fica no aviso; o cabeçalho mostra "falhou"/"interrompido").
  O destino `onText` desce de `runPlanTriage`/`runDeviationReview` até `SentinelCall.onText`; cada chamada de
  modelo (`generateText`, com `step`) vira um bloco: título em negrito com `provedor/modelo` e o texto num bloco de
  código de 4 crases (válido mesmo se o modelo usar 3), sempre fechado em `finally`. Blocos: "Dividindo o
  plano em itens" → "Nota dos itens — lote i de n" → "Redigindo os cards de decisão"; na conferência, "Diff lido: X
  trechos em Y arquivos" → "Nota dos trechos — lote i de n" → "Explicando os desvios — lote i de n" (só com desvio,
  OPE-238). A nota pelo JEV (sem texto) mostra "Nota pelo JEV — lote
  i de n (k itens)…" e "x de k com nota.". O fallback abre o próprio bloco (a resposta parcial do modelo que falhou
  fica visível). Formatação em `output.ts` (puro). Sem `onText` (calibração), nada é publicado. O texto vai para
  `agentic_events` pelo hub (fica na transcrição) e os `turn-end` com `stage` do Sentinela ficam fora das execuções
  do desenvolvedor nas métricas (o Sentinela tem `sentinelRuns`).
- **Aviso antes dos cards.** Na triagem e na conferência, o aviso da Saída da IA é publicado **antes** do
  evento dos cards e aponta para eles: "Agente Sentinela: N decisão(ões) no plano vX. Decida nos cards abaixo."
  e "O Agente Sentinela encontrou N desvio(s) do plano aprovado. Decida na aba Sentinela." (OPE-249: a Saída da IA
  só tem o card curto dos desvios). As trocas de modelo
  da corrente de fallback (D12) vêm antes, como `warn`.
- **Tempo real na mesa inteira.** `useSentinelRealtime` fica no `WorkbenchView` (não só na aba Sentinela), e
  `useSentinelSummarySync` relê as avaliações da mesa quando o resumo `WorkbenchDto.sentinel` muda (vem por
  `agentic-updated`): os cards da Saída da IA e do plano não ficam presos no cache com a aba fechada.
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
  A **explicação dos desvios** (OPE-238) é a exceção: a falha dela (provedor, corrente esgotada, JSON fora do
  formato ou desvio omitido na resposta) **não** falha a conferência. O desvio fica com `explanation: null`, o card
  mostra só o código e a `note` ganha "O redator não explicou N desvio(s); esses cards mostram só o código.", que
  sai como `warn` na Saída da IA. Só o cancelamento da mesa é relançado.
- **Leitura do JSON do redator e da nota** (OPE-239): `parseSplit`, `parseCards`, `parseExplanations` e
  `parseTextScores` leem pelo `parseModelJson` de `src/lib/ai/model-json.ts` (ver `aicontext/modules/ai.md`,
  "Leitura do JSON das respostas dos modelos"). Como o `excerpt` copia o plano literalmente, as strings trazem
  cercas de código ("bloco ```diff"), chaves soltas e escapes; a leitura antiga quebrava o texto em ``` e a triagem
  falhava com a lista válida. Prefixos antes do JSON (a marcação de mensagem do Magic Context do OpenCode do host)
  são tolerados. As 4 crases (````json) da Saída da IA são só da exibição (`stepOpening`/`stepClosing`), não fazem
  parte da resposta lida. Sem a lista de itens, a triagem falha com o motivo na mensagem — "O redator do Agente
  Sentinela respondeu sem a lista de itens do plano (resposta sem JSON | JSON inválido | JSON fora do formato
  esperado)" — e o `log.warn` registra só o diagnóstico (`reason`, `candidates`, `invalid`, `issues` como
  `caminho:código` do Zod e o tamanho da resposta), nunca o texto. Cards, explicações e notas sem formato também
  registram o diagnóstico antes de seguir com a reserva (card livre, desvio sem explicação, item sem nota).
- **Leitura do diff** (`server/host-shell.ts`, revisão da prévia): o `runOpencodeShell` da lib lê só os
  primeiros **20.000 caracteres** da saída (e faz `trim`); o diff da OPE-234 (52.982) chegava cortado no meio de um
  trecho e a conferência falhava inteira ("a saída do git diff não pôde ser lida"). `runHostCommandFull` lê a
  saída inteira em páginas (`shell.output` com `cursor`/`limit`) até `DIFF_BYTES_MAX` (400 KB), sem `trim`, e
  remove o shell no `finally`; continua rodando **no host** pelo OpenCode. A página seguinte pede a partir do
  `cursor` devolvido; se ele não avançar, o deslocamento segue pelo tamanho lido. **Pendência:** a semântica do
  `cursor` foi tirada do contrato do cliente (`ShellOutputInput`), sem a chamada real prevista no plano — um
  script avulso (`npx tsx`) não carrega o `@opencode/client` (só ESM) fora do Next; conferir na prévia com um
  diff grande. Se falhar, a conferência falha com aviso (nunca trava a mesa).
- **Parse por arquivo** (`parseUnifiedDiff`): cada seção `diff --git` é lida à parte; a que não pode ser lida
  (ex.: a última, cortada no teto) entra em `unreadableFiles` e aparece em "Não avaliados: confira você mesmo"
  ("diff não lido") e no aviso. A conferência só falha quando a saída não é vazia e **nenhuma** seção foi lida.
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
| `sentinel-retriage` | — | sim | "Tentar a triagem novamente" (Plano pronto, triagem vigente `failed`; OPE-235) |

`sentinel-apply` e `sentinel-replan` seguem o desenho do `revisePlan` (planejador via `launchOrQueue`);
`sentinel-approve` segue o do `adversarialSkip` (`launchOrQueue` para o Adversário ou PR automático e
`enterBuildQueueOrWait` para a prévia). O "seguir" de "Aprovar e seguir" leva ao Adversário a **resposta do
implementador** guardada na conferência (`lastPrompt` do `sentinel_review`), com as contestações de uma
correção (F2). Se a mesa não puder sair da espera, a triagem/conferência volta ao estado anterior
(`restoreTriage`/`restoreReview`, só o desfecho que a própria chamada gravou).

O texto do `sentinel-replan` (`deviationsFeedback`) leva, por desvio respondido, o arquivo e as linhas, o motivo do
Sentinela e a decisão do dono. Desde a OPE-238 (R2), o desvio explicado vai com as três linhas da explicação e
**sem o diff**; o desvio sem explicação vai com o diff (até 1.500 caracteres). Com a explicação, o planejador não
recebe o código: ele tem o arquivo e as linhas e pode ler o worktree.

Revisão adversária da OPE-232 (rodada 1):

- **Triagem que falhou (OPE-235):** a falha leva a mesa a "Plano pronto" (nunca trava), e ali a barra do
  Sentinela oferece **"Tentar a triagem novamente"** (`sentinel-retriage`). Regra pura `sentinelCanRetriage`
  (`workbench-gate.ts`, a mesma na barra e no servidor): Sentinela aplicado à central **e** a triagem mais recente
  é da versão vigente **e** está `failed`; fora disso o servidor responde 409 `SENTINEL_NOTHING_TO_RETRIAGE`.
  `sentinelRetriage` lança `plan_triage` por `launchOrQueue` (mensagem "Tentar a triagem do Agente Sentinela
  novamente", auditoria `MesaDeTrabalho` `agenteSentinela: "triagem refeita"`) e o turno é o mesmo da triagem
  normal (saída ao vivo, triagem nova, Plano pronto ou implementação automática). Nada é gravado antes do turno:
  cancelar a espera por vaga deixa a mesa em Plano pronto com a triagem falha e o botão (o
  `restoreForCancelledWait` não age). Sem limite de tentativas.
- **Conferência de desvios que falhou** (pendência, D5 da OPE-235): não há "conferir de novo" — a mesa já
  seguiu para o Adversário/prévia, e refazê-la ali mudaria o fluxo de etapas.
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

Com os fallbacks (D12), a nota roda em **lotes de até 15** itens pela corrente da nota: um lote do JEV em que
**todas** as perguntas falham é falha do provedor e troca de modelo — inclusive para um modelo de texto, que dá
a nota no mesmo formato; item que falha sozinho no JEV (com os outros respondidos) fica sem nota, como antes.

O **redator** (`server/writer` dentro de `triage.ts`) é sempre modelo de texto: divide o plano em itens
com **trecho literal** (validado por offsets — item que não existe no texto é descartado e contado) e redige os
cards (pergunta curta, tipo, opções e a recomendada = o que o plano adotou). Se o redator falhar nos
cards, entra um card de **resposta livre** de reserva com o resumo do item.

### Explicação dos desvios (OPE-238, `server/explain.ts`)

Na conferência, depois da nota e antes de gravar o desfecho, `explainDeviations` manda ao redator os trechos
`deviation` (R1), em lotes de até `EXPLAIN_BATCH = 8` por chamada.

- **Pedido** (`explainPrompt`, `prompt.ts`): a tarefa, o plano aprovado (cortado em 30.000 caracteres, o mesmo corte
  da nota) e, por trecho, arquivo, linhas, categorias, temas, motivo, previsão e o diff cortado em
  `EXPLAIN_HUNK_MAX = 3.000` caracteres. As instruções do dono entram como nos outros pedidos.
- **Resposta**: JSON `{"items":[{"id","planned","changed","effect"}]}` lido por `parseExplanations`. Item inválido ou
  de outro lote é descartado sozinho, e cada parte é cortada em `EXPLANATION_PART_MAX = 600` caracteres.
- **Segredos** (critério 7): o diff vai ao redator já com os segredos removidos, e cada parte da resposta passa de
  novo pela remoção antes de ser gravada (`redactSecretText`, `src/lib/secrets/redact-text.ts`, os mesmos padrões
  do foco das memórias: tokens do Engramind/Opex, Bearer, chaves `sk-`/`ghp_`/AWS/Slack, JWT e `NOME_KEY=valor`). A
  instrução também proíbe repetir valores. Um valor sem padrão conhecido (texto arbitrário fora de `KEY=`) depende
  só da instrução ao modelo.
- **Modelos e consumo**: a mesma corrente do redator (principal + fallbacks D12, `runSentinelChain("writer")`), com o
  custo na origem `sentinel-agent` e as trocas em `modelSwitches`.
- **Prazo**: cada lote pode levar até (1 + nº de fallbacks do redator) × `timeoutSeconds`. A conferência continua
  `running` (skeleton na aba) até a explicação terminar.
- **Falha** (ver "Falha nunca trava a mesa"): o desvio fica sem explicação e o card mostra o código, como antes.
- A **calibração** usa `evaluateHunks` e não chama o redator nos trechos.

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
  modo, trechos (nota, categorias, `inPlan`, motivo, `cls`, resposta e, nos desvios, `explanation: { planned,
  changed, effect } | null` — OPE-238; campo opcional, as conferências antigas não o têm e mostram só o diff),
  `outcome`, `truncated`,
  `excludedFiles` (lockfiles e gerados), `unreadableFiles` (seções do diff não lidas), custo.
- Nas duas: `modelSwitches` (`{ part, from, to, reason, index, total, at }`), as trocas de modelo da corrente
  de fallback (D12), mostradas no topo da avaliação ("Redator: X falhou (motivo); usou Y").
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
  nota** (JEV ou modelo de texto), cada um seguido do bloco **"Modelos de fallback"** (D12), instruções e
  tempo máximo por chamada (20–900 s, padrão 120).
- **Padrão das centrais** (`SentinelPolicyFields`): ativação por central, limiar (0–100, padrão **70**),
  modo dos desvios (Pausar/Só sinalizar), **aprovar sozinho o plano sem decisões**, temas e caminhos
  obrigatórios.
- **Calibração** (D4).

Cada central escolhe **Padrão global** ou **Personalizar** na aba "Sentinela" da página dela
(`SentinelCentralSection`), que faz parte do formulário da central (`centralConfigSchema.sentinel`,
`inherit: true` por padrão — inclusive nas centrais antigas, por `parseCentralConfig`).

## Modelos de fallback (D12, dono em 01/12/2026)

- **Listas**: `writer.fallbacks` e `scorer.fallbacks` (`fallbackListSchema` da lib: até 5 itens `{ model,
  variant }`), cada `model` no formato **`provedor/modelo`** — o Sentinela chama os provedores direto
  (`streamAi` e JEV), não pelo OpenCode. O provedor é separado no **primeiro** `/` (ids do Vercel AI Gateway têm
  `/` depois do provedor).
- **Validação** (mesmo schema na tela e na API): igual ao principal e repetido pelo `addFallbackIssues`; o
  prefixo precisa ser aceito na parte (`fallbackProviderAllowed`) — **redator**: provedores de texto;
  **nota**: `jev` ou provedores de texto; **nunca** o OpenCode de sessão. Mensagem: "Provedor não permitido para
  este modelo". Configuração salva antes dos fallbacks recebe listas vazias (`withSentinelDefaults`).
- **Tela** (OPE-246): na seção Geral, abaixo do card do redator e do card da nota, o
  `ProviderFallbackModelsField` (`src/features/ai/components/shared/`, via `SentinelFallbacksField`).
  **Adicionar fallback** abre o mesmo fluxo do modelo principal: abas de **Provedor** (só os aceitos na parte,
  `sentinelFallbackProviders` — redator: texto, inclusive Vercel AI Gateway e customizados; nota: também o JEV;
  nunca o OpenCode; os não conectados ficam desabilitados) → **Modelo** do catálogo daquele provedor →
  **Variante** quando houver → **Adicionar** (ou Cancelar). O rascunho não entra no formulário; "Adicionar" fica
  desabilitado com o item igual ao principal ou repetido (mensagem no bloco). As abas põem os conectados primeiro e o
  foco vai para a primeira habilitável ao abrir (teclado). Cada linha mostra o provedor, o modelo e a variante
  editáveis no catálogo dele, arrastar, **Trocar** (o mesmo bloco, já com a escolha atual, para mudar também o
  provedor; "Aplicar" grava na mesma posição e só com escolha válida, recusando igual ao principal ou repetido;
  com o provedor salvo desconectado ou excluído, o bloco mostra "Atual: Provedor · modelo — provedor
  indisponível" e as abas começam sem marcação, com o primeiro conectado na tabulação; um bloco em animação de
  saída fica desabilitado e o campo recusa aplicar sobre uma lista que já mudou) e remover; com 5
  itens o botão vira "Limite de 5 modelos de fallback.". Trocar o principal não apaga fallbacks: o igual ao
  principal fica apontado pela validação. Só no padrão global: a aba Sentinela da central não tem fallbacks.
- **Execução** (`server/model-chain.ts`, `runSentinelChain` sobre o `runModelChain` da lib): troca **só em falha
  do provedor** — erro do `streamAi`, erro do JEV, indisponível, 429, tempo esgotado (`timeoutSeconds`) e fim do
  stream sem `done` (OPE-244: o `streamAi` encerra o abort em silêncio, então o `generateText` confere o sinal de
  prazo e o `done` e lança; resposta vazia **com** `done` não troca e vai ao parser). Não
  trocam: o cancelamento da mesa e a resposta fora do formato (conferida depois, fora da corrente: card livre de
  reserva ou item sem nota). A corrente é **"pegajosa"** na avaliação: depois de uma troca, as próximas chamadas
  começam pelo modelo que funcionou (com o JEV fora, os lotes seguintes não tentam o JEV de novo).
- **Registro**: `modelSwitches` na avaliação, aviso `warn` na Saída da IA com o texto dos outros agentes
  ("Agente Sentinela (redator): X falhou (motivo): continuando com Y — fallback 1 de 2.") e as trocas nas notas
  do relatório da calibração. Custo e consumo seguem a origem de cada chamada (`sentinel-agent`,
  `sentinel-agent-score` no JEV, `sentinel-agent-calibration` na calibração).
- **Corrente esgotada**: a avaliação falha com "Todos os modelos de fallback também falharam (motivo)" e a mesa
  segue sem o Sentinela. A disponibilidade continua exigindo o modelo principal; os fallbacks só entram em falha.
- **Prazo**: no pior caso, uma chamada pode levar até (1 + nº de fallbacks) × `timeoutSeconds`.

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
até lá, 70% é o valor em uso. A triagem já rodou na prévia com provedor configurado, então a calibração pode
rodar pela prévia (`http://189.24.7.73:7001/agente-sentinela?aba=calibracao`); ela gera custo de IA.

## Interfaces

- **Aba "Sentinela (N)"** da mesa (`SentinelTab`), depois de "Plano vN": decisões do plano e desvios,
  seletor das versões/rodadas anteriores, Revisão humana, "Avaliando…" com skeleton. N = execuções do Sentinela
  na mesa (triagens + conferências, inclusive em andamento ou que falharam; OPE-235), pela mesma consulta da aba
  (`useWorkbenchSentinel`) e em tempo real pelo `sentinel-updated`. A aba aparece quando o Sentinela se aplica à
  central ou já avaliou a mesa.
- **Saída da IA ao vivo** (OPE-235): o cabeçalho do turno do Sentinela e o texto de cada chamada (ver "Fluxo").
- **Aba do plano**: abaixo de cada versão, o bloco de decisões daquela versão (`PlanDecisions`); só a
  versão vigente em `plan_review` é interativa (`decisionsInteractive`, a mesma regra da aba e da Saída da IA). "Ver no plano" acende o trecho usando os
  `data-md-start`/`data-md-end` gravados pelo `rehypeSourceOffsets`.
- **Saída da IA**: `sentinel-triage` depois do texto do plano (cards de decisão interativos pela mesma regra — o
  dono decide ali, sem trocar de aba) e `sentinel-deviations` depois da implementação, que desde a OPE-249 é só o
  **card curto de resumo** (`DeviationSummaryCard`, ver "Apresentação dos desvios").
- **Barra da mesa** (`SentinelActions`): em Plano pronto, o card "Decisões do Agente Sentinela" com o progresso e
  "Aplicar decisões e revisar o plano" como botão de ícone no canto superior direito, na linha do título (OPE-245,
  D6/D7, 02/12/2026, desktop e celular; bloqueado com o motivo na dica: "Aguarde a ação em andamento" ou
  "Disponível quando todas estão respondidas e alguma muda o plano"); "Aprovar e seguir" e "Enviar decisões ao planejador" (ambos com confirmação) em Desvios para
  decidir; "Seguir sem o Sentinela" quando a avaliação foi interrompida; "Tentar a triagem novamente" (sem
  confirmação, resposta otimista) quando a triagem da versão vigente falhou (OPE-235).
- **Revisão humana** (D5) em Prévia pronta e PR aberto: na mesa, o card curto `HumanReviewSummaryCard` (via
  `HumanReviewGate`) só com a aba Saída da IA aberta; a lista completa (`HumanReviewCard`) só na aba Sentinela
  (OPE-249, P1).
- **Cards**: `DecisionCard` (pergunta, selos de nota/motivo, trecho, opções na variante `cards` do
  `AgentQuestionOptions` com o selo "Recomendada", "Outra resposta" e resposta livre) e `DeviationCard`
  (título "Desvio i de N", nota, previsão no plano; a explicação do redator em destaque, `DeviationExplanation`, com
  as três linhas "O plano previa", "A implementação fez" e "Efeito"; Manter/Reverter/Outra resposta, sem
  pré-seleção). Sem arquivo, linhas nem código (OPE-249). Sem explicação (o redator falhou ou a conferência é
  antiga), o bloco "Motivo da nota" fica no lugar dela.
- **Skeleton dos desvios** (`DeviationListSkeleton`, `DeviationList.tsx`): topo e dois cards com a explicação e a
  faixa de opções, com as mesmas classes do card (`DEVIATION_CARD_CLASS`, `DEVIATION_EXPLANATION_CLASS`). Aparece na
  conferência em andamento, na aba Sentinela. Na Saída da IA, o carregamento é o `SentinelSummarySkeleton`, na
  mesma altura do card curto.

### Apresentação dos desvios (OPE-249, dono em 03/12/2026)

Pedido do dono: o Sentinela "poluía" a mesa — a Revisão humana listava 19 trechos com arquivo e linhas fora das
abas, sem limite de altura, e espremia a Saída da IA e o Plano a zero (a página rolava no lugar da aba). O dono não
revisa por arquivo/linha. Só apresentação: notas, limiares, quais trechos pausam e o formato gravado não mudaram.

- **Card curto na Saída da IA** (`SentinelSummaryCard.tsx`): altura fixa (`SENTINEL_SUMMARY_CARD_CLASS`, `h-32`,
  `overflow-hidden`) com 1 ou 19 desvios. Os indicadores ficam em células de uma grade de contêiner
  (`SENTINEL_SUMMARY_GRID_CLASS`: 2 colunas no card estreito, 3 a partir de 28rem, 5 a partir de 42rem), sempre todas
  presentes e sem reticências — nada fica cortado no celular. A conferência (`DeviationSummaryCard`) mostra Avaliados,
  Aprovados, Pedem mudança, Para decidir e Maior nota (conta pura `deviationSummary` em `progress.ts`: avaliados =
  trechos com nota; aprovados = `kept`), a barra dos desvios decididos e **"Ver no Sentinela"**, que abre a aba
  Sentinela em Desvios na rodada do card (`openSentinel` / `sentinelTarget` com `nonce` no `SentinelNav`; um clique
  novo volta à rodada pedida). Em falha: o aviso.
- **Card desde o início da rodada:** `runDeviationReview` chama `onStart(reviewId)` logo depois de criar a
  conferência, e a mesa publica `sentinel-deviations` com `running: true` — o card entra na Saída da IA em
  carregamento (skeleton na mesma classe) durante toda a conferência — também quando a consulta em cache ainda não
  tem a rodada nova (o `running` do evento chega ao `SentinelTimelineItem`). Ao concluir (ou falhar, com
  `failed: true` e sem contagens), o evento final move o mesmo item (mesma chave `sentinel-review-<id>`) para depois
  do aviso; nunca há dois cards da mesma rodada. A transcrição do Agente Mentor ignora os eventos `running` e
  `failed` (a falha já está no aviso).
- **Saída ao vivo só com o andamento:** na conferência de desvios, as chamadas de modelo (nota e explicação) usam
  `progressOnly` (`SentinelCall`): a Saída da IA recebe só o título do passo e o modelo (`stepProgress`), sem as
  respostas por trecho, que ficam só na aba Sentinela. Mesas gravadas antes: o texto dos turnos `sentinel_review`
  (marcado `sentinelReview` na timeline) é exibido com `hideModelBlocks`, que tira os blocos de 4 crases com a resposta
  bruta. A triagem do plano continua mostrando o texto ao vivo (P2).
- **Motivo sem arquivo nem linha:** `ownerFacingReason` tira o caminho de "Caminho que sempre exige o dono (<glob>)",
  as referências a linhas ("linha 42", "linhas 10 a 20", "L399–464") e troca por "um arquivo", junto com a linha
  anexada (":42", ":42:5", "#L10-L20"): os arquivos da rodada (pelo caminho, ou pelo nome quando tem ponto ou começa com
  maiúscula, mesmo sem extensão; o nome minúsculo sem extensão, como "gitignore", só com a linha anexada — "o
  template do e-mail" fica), qualquer arquivo com extensão e o caminho relativo sem extensão com linha anexada
  ("plugin-sdk/template/gitignore:3"); a rota HTTP ("GET /api/v1/whoami") fica, nos cards de desvio, em "Previstos no plano" e na Revisão humana da mesa; o motivo gravado não muda (a
  tabela do PR e o planejador continuam com ele).
- **P1 — Revisão humana na mesa:** vira o card curto (`HumanReviewSummaryCard`: Trechos para ler, Desvios aprovados,
  Desvios sinalizados, Maior nota e "Ver no Sentinela"), num invólucro `shrink-0`, **só com a aba Saída da IA
  aberta**; a lista completa fica só na aba Sentinela. Aprovado (`HumanReviewItem.approved`) é só o desvio que o dono
  manteve ou que veio de uma aprovação anterior (`carried`); o resto aparece como **"desvio sinalizado"** (ex.: modo
  Só sinalizar). O atalho leva à conferência **concluída** mais recente (`humanReviewSourceId`), de onde vem a lista —
  nunca a uma tentativa posterior que falhou.
- **P2 — decisões do plano** na Saída da IA continuam como antes (cards interativos).
- **P3 — a tabela "Revisão humana" da descrição do PR** continua com Arquivo, Linhas, Nota e Motivo
  (`humanReviewPrSection`); `HumanReviewItem` guarda `file`/`lines` só para ela e leva `explanation` para a mesa.
- **P4 — sem código na mesa:** o card de desvio não tem mais "Ver código" nem diff, nem recolhido.
- **Aba Sentinela em linguagem natural:** cards "Desvio i de N"; "Previstos no plano, com nota alta" com a nota e o
  motivo; "Não avaliados" numa frase com contagens (`unreviewedSentence`: "N trecho(s) ficaram sem nota e M
  arquivo(s) não puderam ser lidos; confira no PR."); Revisão humana com a nota, o selo ("desvio aprovado" /
  "desvio sinalizado" / "previsto no plano") e "A implementação fez… Efeito: …" (ou o motivo, sem explicação).
- **Rolagem:** sem o bloco sem limite fora das abas, Plano e Saída da IA rolam dentro do próprio painel. A faixa de
  abas (`WorkbenchTabs`) passou a trazer a aba ativa à vista só na horizontal (`revealScrollLeft` + `scrollTo` na
  própria faixa): o `scrollIntoView` também rolava a mesa e a página na vertical.

## APIs (só o dono; sem OpenAPI)

| Rota | Uso |
|---|---|
| `GET/PUT /api/ai/features/sentinel-agent` | Configuração e disponibilidade |
| `GET /api/sentinel/workbenches/[id]` | Triagens, conferências e Revisão humana da mesa |
| `PUT /api/sentinel/triages/[id]/decisions/[decisionId]` | Resposta de uma decisão (409 fora da vigente) |
| `PUT /api/sentinel/reviews/[id]/deviations/[deviationId]` | Resposta de um desvio |
| `POST /api/agentic/workbenches/[id]/actions/sentinel-apply \| sentinel-approve \| sentinel-replan \| sentinel-skip \| sentinel-retriage` | Ações da mesa |
| `GET /api/sentinel/evaluations?q&kinds&outcomes&centrals&from&to&page&limit` | Aba Avaliações |
| `GET/POST /api/sentinel/calibrations`, `GET …/preview-count`, `GET …/[id]`, `POST …/[id]/cancel`, `POST …/[id]/apply-threshold` | Calibração |
| `GET /api/agent-metrics/sentinela` | Visão geral (rota existente de métricas) |

## Tempo real e auditoria

- `sentinel-updated` (`{ workbenchId, kind: "triage" | "review", id }`) em `private-app` a cada
  avaliação criada, concluída ou respondida e ao aprovar/enviar ao planejador.
- `sentinel-calibration-updated` (`{ id }`) em `private-app` a cada passo da calibração.
- Auditoria `AgenteSentinela`: `CRIAR` (triagem/conferência), `ATUALIZAR` (resposta e limiar aplicado),
  `APROVAR` (desvios), `EXECUTAR` (rodar a calibração) e `ABORTAR` (cancelar). A aprovação automática do
  plano é auditada na mesa (`MesaDeTrabalho`) com `aprovadoPor: "Agente Sentinela"`, e "Tentar a triagem
  novamente" com `agenteSentinela: "triagem refeita"` (OPE-235).
- Saída da IA (barramento da mesa, NDJSON, não Pusher): `turn`, `text` e `turn-end` (com `stage`) dos turnos do
  Sentinela (OPE-235).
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
(variante `cards`). Revisão da prévia: `gate` (versão vigente e regra única, D7 com plano duplicado),
`timeline-decisions` (cards da Saída da IA e do plano interativos com `[v1, v1]`), `summary-sync` (tempo real com a
aba fechada), `host-shell` (paginação, teto, sem `trim`), `text` (diff > 20.000 caracteres e seção cortada),
`workflow` (D11, aviso antes dos cards, D7 com duplicata), `fallbacks` (D12: schema, corrente, nota JEV → texto)
e `settings-tab` (blocos "Modelos de fallback"). OPE-238: `engine` (desvio explicado e gravado, só desvios ao
redator, diff sem segredo, falha e JSON inválido sem derrubar a conferência, fallback do redator, Só sinalizar e
correção, calibração sem redator, cancelamento), `text` (pedido, corte, instruções e leitura com segredos removidos),
`progress` (R2 sem diff, reserva com diff, aviso), `deviation-card` (destaque antes das opções),
`sentinel-tab` (skeleton dos desvios) e `__tests__/components/disclosure.test.tsx`. OPE-244: `output` (fim sem `done`,
tempo esgotado, cancelamento da mesa e `done` vazio no `generateText`) e `engine` (redator dos cards sem concluir →
fallback redige os cards com opções; corrente esgotada → card livre de reserva). OPE-249: `sentinel-summary-card`
(altura fixa com 1 e 19 desvios, contagens, "Ver no Sentinela", skeleton e falha, item da Saída da IA sem cards),
`deviation-card` e `sentinel-tab` (sem arquivo/linha/código, "Ver no Sentinela" abre a rodada), `human-review-card`,
`progress` (`deviationSummary`, `unreviewedSentence`, tabela do PR intacta — P3), `engine` (aviso "Decida na aba
Sentinela."), `WorkbenchView` (Revisão humana curta só na Saída — P1) e `workbench-mobile-logic` (`revealScrollLeft`).

## Pendências de conferência visual

Os testes de DOM provam papéis e estados, não leiaute. **Falta conferir na prévia**, em 360 px, 390 px e
≥ 1024 px: altura e rolagem da aba Sentinela, dos cards de decisão/desvio, do card curto da Saída da IA (OPE-249:
Plano e Saída da IA rolando por dentro na mesa da OPE-242, com 19 trechos) e da seção Calibração (tabela do
relatório com rolagem horizontal). Nada disso foi medido no ambiente da implementação (sem prévia desta branch).
