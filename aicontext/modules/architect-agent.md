# Módulo: Agente Arquiteto (`src/features/architect-agent/`)

Agente **paralelo** ao desenvolvimento agêntico (OPE-105): quando o planejador entrega um plano (mesa
em "Plano em revisão"), um agente (OpenCode somente leitura ou um provedor direto) lê **todos os planos
da mesa** e a tarefa e desenha a **arquitetura da funcionalidade** como um grafo semântico de **alto nível**: quem participa, quais
processos acontecem, quais estruturas e informações existem e como se ligam — para quem não lê código,
como num quadro branco. **Nunca** traz nomes de arquivos, diretórios, funções, componentes, rotas,
coleções nem variáveis. O diagrama aparece na aba **"Arquitetura (N)"** da mesa, em tempo real.


Página `/agente-arquiteto` (categoria **Agentes** da sidebar, OPE-122): Visão geral (tamanho e duração
da geração dos diagramas), Histórico das versões e Memórias — ver `modules/agent-metrics.md`.

## Diagrama de ideias (não de código)

- **Fonte**: todos os planos da mesa, consolidados (ver "Fonte: os planos da tarefa"). O agente só lê o
  código para entender um processo que os planos citam e nunca o cita.
- **Vocabulário** (`constants.ts`): tipos de nó `objective` (Objetivo), `actor` (Pessoa/ator),
  `process` (Processo), `structure` (Estrutura: uma parte do sistema vista como ideia), `information`
  (Informação guardada ou trocada), `external` (Serviço externo), `decision` e `risk`; camadas `people`
  (Pessoas e canais), `processes`, `structures`, `information`, `external`, `other`; ligações
  `contains` (contém), `triggers` (dispara), `flow` (segue para), `uses` (usa), `produces` (gera/grava)
  e `notifies` (avisa).
- **Proibição no prompt** (`NO_CODE_RULE`): nenhum texto do diagrama (rótulo, descrição, grupo, ligação
  e nota) traz arquivos, caminhos, funções, componentes, hooks, rotas, coleções, variáveis, bibliotecas,
  `camelCase`, `snake_case`, `/`, extensão ou `()`. Nomes de produtos (GitHub, OpenCode, Pusher) podem.
  Rótulos de 2 a 5 palavras em português comum; descrição de 1 a 3 frases (pedido de até 400 caracteres).
- **Sem arquivos**: o saneamento sempre esvazia `files` (o campo segue no schema só por compatibilidade,
  sempre vazio); a tela, o painel e a exportação não mostram arquivos, e a opção "Mostrar arquivos" da
  configuração saiu.
- **Guarda** (`looksLikeCode`, puro): rótulo ou descrição com cara de código (caminho, extensão, `x()`,
  `snake_case`, `camelCase` iniciado em minúscula, método HTTP com rota, diretório) vira aviso da
  versão. Com **um terço ou mais** dos rótulos assim (`needsIdeaRepair`), o servidor usa a **correção
  única** com um pedido próprio (`buildIdeaRepairPrompt`: lista os rótulos e pede ideias; num ajuste,
  só as diferenças). Se a correção ainda vier assim, ou não vier legível, a versão é gravada com os
  avisos, sem falhar.
- **Versões antigas** (gravadas no vocabulário de código): `normalizeLegacyGraph` mapeia na leitura
  (`toDiagramDto`, rascunho e grafo base de ajuste) `module`/`feature`/`lib` → `structure`, `route` →
  `process`, `data` → `information`; camadas `ui` → `people`, `routes` → `processes`, `features`/`lib`
  → `structures`, `data` → `information`; ligações `event` → `notifies`, `data` → `produces`; e esvazia
  os arquivos. Não corta pelos tetos novos (eles valem só para gerar). A configuração salva com tipos
  antigos carrega com os equivalentes (`withDefaults`), e `showFiles` é descartado.

O arquiteto **nunca bloqueia nem altera a mesa**: não é etapa (fora da trilha e de `WORKBENCH_STAGES`),
não ocupa vaga da central, não publica na Saída da IA e não muda `stage`/`runState`. Falha, tempo
esgotado ou resposta inválida ficam só na versão do diagrama (aba com "Tentar novamente").

## Fluxo

```
Planejador entrega o plano ─► mesa em plan_review ─► runAfterResponse ─► onPlanReady ─► versão "gerando" ─► grafo saneado ─► "pronto"
Implementar (reserva)      ─► runAfterResponse ─► onPlanApproved ─► só gera se o plano ainda não tem versão gerando/pronta
                                                                    falha/tempo/JSON inválido ─► "falhou" (Tentar novamente)
```

- **Gatilho: o plano pronto.** No fim do turno de planejamento (`afterTurn`, caso `planning`, em
  `agentic/server/workflow.ts`), depois de gravar o plano e a mesa ir para `plan_review`, o fluxo agenda
  `onPlanReady` por import dinâmico (`server/workflow-hook.ts`). O dono analisa o plano já com o diagrama
  (a aba aparece com o plano pronto). Vale para o primeiro plano e para cada rodada (v2, v3…).
- **Reserva: a aprovação.** `implement()` grava `approvedPlanVersion` na mesa (histórico) e agenda
  `onPlanApproved`, que só gera quando o plano mais recente não tem versão `running` nem `done` (o
  arquiteto foi ligado depois, ou a geração do plano pronto falhou). A resposta do Implementar nunca
  espera o arquiteto, e uma exceção dele não chega à mesa.
- `onPlanReady`/`onPlanApproved` (`server/diagrams.ts`, `autoGenerate`) nunca lançam; cada pulo vai ao
  log informativo: arquiteto desativado ou central fora do escopo, disparo **manual**, modelo
  indisponível, sem plano ou o plano já tem diagrama. Erro de configuração vira aviso no log.
- **Plano novo pronto** (v2, v3…): a geração em curso do plano anterior é abortada e marcada
  **Descartada** (`superseded`, "um plano mais novo ficou pronto"), e a do plano novo começa. Resultado
  que chega atrasado de um plano antigo (pedido automático) também é descartado. As descartadas ficam
  fora da aba e de N, mas aparecem no Histórico.
- **Pedido manual** ("Gerar arquitetura") e **ajuste** ("Pedir ajustes") exigem o arquiteto ativo para a
  central e disponível (409 `ARCHITECT_DISABLED`/`ARCHITECT_UNAVAILABLE`), a mesa com ao menos um plano
  (409 `ARCHITECT_NO_PLAN`; vale em "Plano em revisão", sem aprovação) e nenhuma geração em curso na mesa
  (409 `ARCHITECT_BUSY`).
- **Versão do plano** (`diagramPlanVersionOf`, `plan-version.ts`): o plano mais recente da mesa, em
  qualquer etapa. `WorkbenchDto.architect` = `{ applies, planVersion }`.

## Fonte: os planos da tarefa (`prompt.ts`)

O diagrama mostra a **funcionalidade consolidada** (decisão do plano v6 da OPE-105, depois de a CIL-4
sair com um diagrama da prévia: o último plano era só a rodada "ChunkLoadError na prévia").

- O pedido leva **todos os planos** até a versão do diagrama, em ordem (`plansSection`): "Plano v1
  (original)", as rodadas com o pedido que gerou cada uma, e o mais recente marcado como o que vale nos
  conflitos; a marca do histórico (`§N§`) do começo do texto sai. Acima de 150.000 caracteres somados
  (`ARCHITECT_PLANS_MAX_CHARS`), o primeiro e o último plano ficam inteiros e os do meio são encurtados
  (com a marca do corte, ao menos o começo de cada um).
- As instruções (`SOURCE_RULES`, nos dois caminhos de provedor) mandam consolidar (o mais recente vence),
  deixar de fora o **processo de entrega** (merge da principal, conflitos, prévia, build, deploy, CI,
  testes, versão, erros de publicação, endereço da prévia) a menos que mude o que a funcionalidade faz, e
  não acrescentar **nada** que não esteja nos planos ou na tarefa: as memórias só servem para vocabulário
  e estilo; o código, só para entender um processo que os planos citam.
- O exemplo do formato só tem marcadores ("objetivo da tarefa", "processo dos planos"), sem um assunto
  concreto que o modelo possa copiar.
- O ⓘ do cabeçalho diz "Consolida os planos v1 a vN" quando há mais de um plano.

- **Sem corrida**: a conferência "há geração em curso?" e a gravação da versão como gerando rodam sob uma
  trava por mesa (`withWorkbenchLock`, processo único): dois cliques ou duas abas criam UMA versão (o
  outro recebe 409). O "Tentar novamente" ainda grava a transição de forma atômica (só uma versão que
  continua `failed`/`interrupted` volta a `running`; senão 409 `ARCHITECT_BUSY`).
- **Tentar novamente de um plano já substituído**: uma versão **automática** que falhou num plano que
  já não é o mais novo é recusada (409 `ARCHITECT_PLAN_OUTDATED`), porque o resultado seria descartado
  no fim. A aba troca o botão por "Gerar do plano atual" (pedido manual com a mesma profundidade) e diz
  qual plano é o mais novo. Versão manual ou de ajuste de um plano antigo continua podendo ser refeita.
- **Registro antes da gravação**: a geração é registrada (e o diagrama vivo aberto) ANTES de a versão
  ser gravada como "gerando"; a listagem disparada pelo evento nunca a toma por órfã ("o app
  reiniciou") e o stream já a encontra viva. Se a gravação, a auditoria ou o evento falharem, o
  registro é desfeito.
- **Exclusão da mesa** (`finalizeDeletion`): `cleanupWorkbenchDiagrams` aborta as gerações (viram
  interrompidas: "A mesa foi excluída durante a geração") e exclui as sessões pendentes. As versões
  ficam no histórico.
- **Reinício do app**: versão "gerando" sem geração viva neste processo (`server/registry.ts`) vira
  **interrompida** ao listar ("o app reiniciou durante a geração"), com Tentar novamente.

## Provedor (`settings.provider`)

O arquiteto aceita qualquer provedor de texto do app (`AI_TEXT_PROVIDER_IDS`: OpenCode, Gemini,
Anthropic, OpenAI, DeepSeek, OpenCode Go, Command Code e Vercel AI Gateway, mais os provedores customizados pela lista
compartilhada `provider-choices.ts`, OPE-250; o JEV fica de fora). O padrão é o **OpenCode**, e toda configuração
salva antes da escolha carrega como OpenCode (`withDefaults`). Provedor fora da lista é recusado
pelo schema com a lista dos válidos.

- **OpenCode**: como descrito em "Execução" — sessão somente leitura no worktree (ou na base),
  agente, modelo, variante e fallbacks, MCP de memória e aprendizado autônomo.
- **Provedor direto** (`server/direct-turn.ts`): uma chamada `streamAi` por turno, sem sessão,
  ferramentas nem acesso ao código. As instruções dizem que não há acesso ao repositório
  (`buildArchitectInstructions({ codeAccess: false })`) e o pedido não traz diretório
  (`buildDiagramPrompt({ directory: null })`): o diagrama sai do plano, da tarefa e (num ajuste) do
  diagrama anterior. O texto chega em pedaços e alimenta o **mesmo** montador ao vivo. As memórias do
  arquiteto entram nas instruções; o aprendizado autônomo (ferramentas do MCP do OpenCode) não existe
  aqui (log informativo). Tempo máximo da configuração no `signal` da chamada (estourou: "falhou" com
  o motivo); plano novo, mesa excluída ou reinício abortam pelo registro, como no OpenCode.
- **Correção sem conversa**: a chamada direta não guarda a conversa, então a correção (resposta
  ilegível ou nomes de código, no máximo uma por versão) é uma chamada nova com o pedido original, o
  fim da resposta anterior (até 20.000 caracteres, `ARCHITECT_DIRECT_PREVIOUS_MAX_CHARS`) e o pedido
  de correção (`buildDirectFollowUp`).
- **Configuração**: só modelo e raciocínio (a variante do provedor); salvar zera agente e fallbacks
  (`normalizeArchitectSettings`) e confere o modelo no catálogo **do provedor escolhido**; a
  disponibilidade (ativar, gerar) também confere esse provedor conectado.
- **Versão**: grava `provider` e `model`. O provedor direto não informa custo: `usage.costUsd` fica
  nulo e a tela mostra os **tokens** ("12,3k tokens") no lugar de "US$" (`diagramUsageLabel`). Um
  "Tentar novamente" no OpenCode depois de uma tentativa direta volta o custo a número. Versões
  antigas, sem provedor gravado, contam como OpenCode. Consumo no painel pela própria `streamAi`
  (origem `architect-agent`).
- **Faixa ao vivo**: num provedor direto as fases dizem "Chamando o modelo…" e "Lendo o plano…"
  (`architectPhaseLabel`), sem contador de leituras.

## Execução (`server/generate.ts`)

- Com o OpenCode, cada versão abre uma **sessão nova** do OpenCode (`metadata: { app: "opex", kind:
  "architect-diagram" }`) com as permissões só de leitura do Agente Adversário
  (`adversarial-agent/permission-policy.ts`); pedidos de permissão são decididos na hora pelo mesmo
  critério e perguntas são canceladas. A sessão é excluída no fim; se falhar, fica em
  `pendingSessionDeletion` e é tentada de novo na próxima geração da mesa.
- **Diretório**: o worktree da mesa quando já existe no host (conferido pelo shell do OpenCode com
  `git -C <worktree> rev-parse`); senão a base do repositório (`sessionDirectory` da central), com o
  prompt avisando que o plano descreve mudanças sobre ela.
- Cada chamada de preparo (cliente do OpenCode, sessões pendentes, central/worktree, tarefa, memórias,
  criação da sessão e instruções) tem prazo de 60 s (`ARCHITECT_SETUP_STEP_TIMEOUT_MS`): um serviço que
  aceita a conexão e não responde vira **falha** com o motivo ("… não respondeu em 60 s") e libera a
  mesa; a sessão criada depois do prazo é excluída. O turno do agente usa o tempo máximo da configuração.
- A sessão é excluída **antes** de gravar o desfecho, e o registro de execução só é liberado pela própria
  execução: "Tentar novamente" enquanto a anterior ainda encerra responde 409 `ARCHITECT_BUSY`.
- O id do turno é `architect:<diagramId>` (nunca o da mesa): o arquiteto roda junto com a
  implementação e não pode colidir com o turno vivo dela (chat ao vivo, reconexão).
- Instruções duráveis (`buildArchitectInstructions`, chave `opex-architect`): regras de leitura, escopo
  "somente o que o plano toca", o formato JSON com exemplo, as instruções adicionais, as **memórias**
  (`architectMemoryContext`: Memórias do Opex + lista `architect`) e o aprendizado autônomo (MCP
  "Memória própria", consumidor `arquiteto`).
- Pedido (`buildDiagramPrompt`): tarefa (código, título, descrição e especificação técnica), o plano
  aprovado da versão, o diretório e a diretiva do nível de profundidade; no ajuste, o grafo anterior e o
  pedido do usuário.
- Resposta sem diagrama legível (nenhum bloco ` ```architect ` com nós válidos, nem o JSON antigo):
  **uma** nova mensagem na mesma sessão pedindo o diagrama COMPLETO de novo (`buildRepairPrompt`, fase
  "refazendo o diagrama…"); o rascunho recomeça do ponto de partida (operação `reset`). Falhou de novo →
  `failed` com o motivo.
- Agente, modelo, variante e modelos de fallback da configuração (`runWithFallback`); tempo máximo
  configurável (3–60 min, padrão 15). **Cota/limite do provedor (OPE-181)**: cada turno (o primeiro e as
  correções) leva `providerLimit: DEFAULT_PROVIDER_LIMIT_POLICY` e, no limite com espera longa, segue para o
  próximo modelo na mesma sessão: a versão passa a gravar o `model` que continuou, o aviso "X falhou
  (motivo): continuando com Y — fallback N de M." entra nos **avisos** da versão e no log. Sem fallback (ou
  com a corrente esgotada), a versão falha com o motivo real. Os fallbacks são conferidos no catálogo ao
  salvar (só com o OpenCode; o provedor direto não tem corrente). Consumo em `ai_consumption_logs` com origem `architect-agent`
  ("Agente Arquiteto" no painel). O custo **não** soma no uso nem no apontamento da mesa (não é etapa).
- Progresso (fase, leituras, nós e ligações) vai pelo stream ao vivo; a mudança de fase também fica na
  versão e vai pelo Pusher (para quem não está com o stream aberto).
- Subagentes em segundo plano (OPE-216): enquanto o turno do OpenCode espera, `progress.background`
  (`{ subagents, shells, other }`, só ao vivo) troca a fase da faixa por "Aguardando N subagentes em segundo
  plano…" (ampulheta); o diagrama sai do texto da execução final.

## Diagrama ao vivo (`stream-parser.ts`, `server/live-hub.ts`, `server/stream.ts`)

O diagrama é construído na tela enquanto o agente trabalha.

- **Formato**: o agente escreve OPERAÇÕES, uma linha JSON por operação, em blocos ` ```architect `
  (vários ao longo do turno, aos poucos: o objetivo e as grandes partes logo depois de ler o plano;
  depois processos, estruturas e ligações): `meta`, `group`, `node`, `edge`,
  `note`, `remove` (corrigir algo emitido) e `done`. Sem nenhum bloco, vale o formato antigo (um JSON
  no fim, `parse.ts`).
- **Montador** (`createGraphAssembler`, puro, o mesmo `applyOps` no servidor e na tela): só aplica
  **linhas completas** (o pedaço que termina no meio de uma linha espera); cada linha é validada e
  normalizada ao chegar com as funções do saneamento — inválida é descartada com aviso, sem derrubar a
  geração; aresta cuja ponta ainda não chegou fica **pendente** e entra quando o nó chegar (as que
  sobram no fim saem com aviso); `node` repetido **mescla** os campos (o mais recente vence); grupo que
  chega depois é aplicado aos nós que o pediram. Teto com folga durante a geração (nível × 1,25,
  `ARCHITECT_LIVE_CAP_FACTOR`); no fim, o `sanitizeGraph` valida o resultado UMA vez e aplica o teto
  exato com a prioridade de sempre.
- **Ajuste**: o rascunho começa do grafo anterior (operação `reset`) e o agente emite só as diferenças.
- **Correção** (uma vez, quando a resposta não traz diagrama legível): o rascunho volta ao ponto de
  partida e a tentativa anterior é esquecida por inteiro (avisos e o "já vi um bloco", então uma resposta
  no formato JSON antigo é aceita). Num ajuste, a correção segue o contrato do primeiro turno — só as
  diferenças sobre o grafo anterior —, nunca a reescrita completa (que duplicaria os nós antigos).
- **Hub** (memória do processo): rascunho atual, `seq` das operações e assinantes. O rascunho também é
  gravado em `draft` com intervalo (no máximo a cada 1,5 s, `ARCHITECT_DRAFT_SAVE_MS`, com uma gravação
  no fim do intervalo); pronta ou descartada, o `draft` sai; falhou ou interrompida, ele fica como
  contexto (esmaecido atrás da mensagem de erro).
- **Stream** `GET /api/architect/diagrams/[id]/stream` (NDJSON, só o dono): `snapshot` (rascunho,
  progresso e o `seq` em que está) e depois `ops` numeradas, `progress`, `ping` a cada 15 s e `end` com o
  estado final. Assina antes do retrato (nenhuma operação cai entre os dois). Sem geração viva neste
  processo, o retrato vem do grafo/rascunho gravado e fecha com `end`; uma versão ainda "gerando" sem
  geração viva (o app reiniciou) vira **interrompida** antes (e publica), então o `end` traz o estado real
  e o cliente não fica reconectando. No fim, o grafo final vai como
  `reset` antes do `end`. `?snapshot=1` devolve só o retrato em JSON (`diagramStreamSnapshot`, OPE-188): o
  cliente o pede em paralelo e desenha com ele enquanto o stream não entregou nada (inspeções de rede seguram o
  NDJSON por segundos); o `end` continua vindo só pelo stream.
- **Cliente** (`useLiveDiagram`): abre o stream da versão gerando; aplica o retrato e as operações
  (`seq` repetido ou antigo é ignorado); caiu, reconecta (novo retrato, nada se perde) e a faixa mostra
  "Reconectando…"; no `end`, relê as versões da mesa.
  Um `end` com a versão ainda `running` (o stream abriu antes de a geração estar viva) não é fim: o
  cliente reconecta. Um `end` com estado final relê a lista da mesa; quando ela confirma o fim, a aba
  para de pedir o stream. Se a aba ainda considera a versão "gerando" com o mesmo id — o **Tentar
  novamente** otimista, cujo stream chega antes de o servidor reiniciar a versão e recebe
  `end(failed)` —, o hook volta a conectar com espera crescente (2, 4, 8, 16 e 30 s) e recebe o desenho
  ao vivo.

## Grafo (`graph.ts`, `sanitize.ts`, `parse.ts`)

Schema Zod único (`architectGraphSchema`), o mesmo no servidor e na tela:

- `title`, `summary`;
- `groups[]`: `id`, `label`, `layer` (`people`, `processes`, `structures`, `information`, `external`, `other`), `detail`;
- `nodes[]`: `id`, `label`, `groupId`, `kind` (objetivo, pessoa/ator, processo, estrutura, informação,
  serviço externo, decisão, risco), `detail`, `files[]` (sempre vazio) e `status` (`new`, `changed`, `existing`);
- `edges[]`: `source`, `target`, `label` opcional e `kind` (`contains`, `triggers`, `flow`, `uses`, `produces`, `notifies`);
- `notes[]`: decisões, riscos e dúvidas do plano.

Saneamento (`sanitizeGraph`): normaliza textos e ids, deduplica (vale o primeiro), troca grupo
inexistente por nenhum, valores fora da enumeração caem no padrão (`structure`, `existing`, `uses`,
`other`; os do vocabulário antigo, no equivalente), descarta arestas com ponta inexistente, laços e duplicadas, garante o nó do **objetivo**
(criado a partir do título), corta acima do teto do nível — prioridade: objetivo, depois o que o plano
cria, altera e o contexto existente; nas arestas, as relações antes do "contém" — e remove grupos
vazios. Grupos acima do teto do schema (8, `ARCHITECT_GROUPS_MAX`) são desfeitos, ficando os que têm os
nós mais importantes; os nós deles ficam soltos (nunca descartados) e o corte vira aviso — o mesmo teto
vale ao vivo. Id repetido ganha sufixo `_2`, `_3`… sem passar dos 80 caracteres do schema. Textos do modelo (`ARCHITECT_TEXT_LIMITS`): o prompt pede um tamanho (ex.: descrição do nó até
400, nota até 500, resumo até 600) e o schema tem um **teto de proteção** separado e folgado (1.500,
1.000, 2.000…); só o que passa do teto é cortado, e todo corte — título, resumo, rótulos, descrições,
notas — vira aviso da versão ("nota: 2 corte(s) no teto de proteção de 1.000 caracteres"). O texto bruto guardado em `report` são os últimos 50.000
caracteres da resposta (`ARCHITECT_REPORT_MAX_CHARS`). Os cortes ficam em `trimmed` e `warnings` ("N nó(s) cortado(s) pelo teto do nível").

## Profundidade

| Nível | Rótulo | Conteúdo | Teto de nós | Teto de arestas |
|---|---|---|---|---|
| 1 | Visão geral | objetivo e as grandes partes | 5 | 6 |
| 2 | Resumido | + os processos principais | 8 | 10 |
| 3 | Equilibrado (padrão) | + estruturas, informações e serviços externos | 12 | 16 |
| 4 | Detalhado | + etapas dos processos e decisões | 18 | 26 |
| 5 | Minucioso | + regras e riscos de cada bloco | 25 | 36 |

O nível vira diretiva do prompt e teto validado no servidor. O padrão é da configuração; na aba da
mesa, o slider (`DepthControl`, sobre o `LeveledSlider` compartilhado com a criticidade do Adversário)
vale só para aquele pedido.

## Aba "Arquitetura (N)" da mesa (`components/workbench/`)

- Aparece depois de "Adversário (N)" quando a mesa tem versões ou quando o arquiteto se aplica e a
  mesa já tem um plano, inclusive em "Plano em revisão" (`useArchitectTab`). N = versões da mesa (sem as descartadas).
- Estados: **gerando antes do primeiro nó** (o canvas no formato final com o objetivo "fantasma"
  pulsando e a faixa de progresso), **ao vivo** (o diagrama crescendo), **pronto**,
  **falhou/interrompido** (erro, "A mesa segue normalmente", **Tentar novamente** e **Regerar com
  profundidade maior**) e **vazio** (slider + **Gerar arquitetura**, ou o motivo quando o arquiteto não
  se aplica).
- **Cabeçalho compacto** (`ArchitectHeader`, duas linhas de 28 px coladas — `gap-0`, `min-h-7`, seletor
  `h-7` — e só 8 px até o canvas, `gap-2` da aba, para o canvas ficar com o resto da altura):
  - linha do título: o título do diagrama, um ícone **ⓘ "Sobre o diagrama"** com o **resumo na dica**
    (`InfoTooltip`, dica larga com rolagem) e, à direita, o seletor de versão quando há mais de uma
    ("Plano v2 · arquitetura v1", "(atual)" na mais recente);
  - linha de dados: plano, nível, data, custo, duração e cortes à esquerda e, **alinhado à direita**
    (`ml-auto`), **Decisões, riscos e dúvidas (N)** (com "Mostrar riscos e decisões"), que abre num
    **popover ancorado ao próprio botão** (alinhado à borda direita, limitado à janela, rolagem própria):
    abrir não muda a altura do canvas. Em tela estreita a linha quebra e o botão desce, à direita.
- **Barra dentro do canvas** (`ArchitectCanvasToolbar`, canto superior esquerdo, fora do viewport
  transformado e fora do PNG): visão (**Arquitetura** · **Mapa mental**, `OptionTabs` `xs`),
  **Filtros** (tipos de nó e "Só o que o plano cria/altera"; o objetivo fica sempre), **Exportar**
  (Copiar Mermaid, Copiar Markdown, Baixar imagem), **Ajustar visão**, **Restaurar layout**, **Pedir
  ajustes** e, ao vivo, **Acompanhar**; quebra linha em tela estreita. A faixa de progresso ao vivo fica embaixo, no centro.
- **Altura**: o canvas ocupa todo o resto da aba (`flex-1`, piso de 360 px só em telas muito baixas) e a
  aba rola (`overflow-y-auto`) em vez de deixar o canvas vazar por baixo da barra de ações da mesa. O
  skeleton e a espera ao vivo usam as mesmas classes (cabeçalho e barra).
- **Ao vivo**: o mesmo painel do diagrama pronto (`ArchitectDiagramPane`), então a chegada do grafo
  final NÃO remonta o canvas. O layout é recalculado a cada lote (espera de 250 ms) e os nós **deslizam**
  para as posições novas (`useAnimatedLayout`, Framer Motion, 300 ms); nó novo nasce no nó de onde veio
  (a origem da aresta que chega nele) e cresce; nó que sai encolhe e some; aresta nova se desenha com um
  **pulso de luz** que a percorre uma vez (`PathTraveler`, compartilhado com a rede do Engramind). A
  câmera **acompanha** o crescimento até o usuário mover a visão (botão **Acompanhar** religa). Durante a
  geração: sem arrastar, sem exportar, sem Restaurar layout e sem Pedir ajustes; hover, clique, painel,
  filtros, grupos e troca de visão funcionam. Com movimento reduzido: sem deslize, sem pulso e sem
  animação da câmera.
- Canvas com **React Flow** (`@xyflow/react`) no **fundo padrão do app** (tema compartilhado
  `src/components/flow/flow-theme.ts`: `bg-background` com o brilho violeta, pontos discretos e as
  variáveis `--xy-*` por tokens no `style` do elemento — inclusive minimapa e controles —, que vencem o
  cinza da folha do `colorMode="dark"`; grupos em `bg-primary/[0.03]` com borda tracejada da primária).
  O nó de grupo usa o tipo **`architect-group`**, nunca `group`: esse tipo é reservado do React Flow, que
  pinta `.react-flow__node-group` de cinza translúcido (com padding e borda) por trás do nosso visual; o
  tema também zera `--xy-node-group-background-color`:
  - **Arquitetura**: `@dagrejs/dagre` composto, da esquerda para a direita, grupos como caixas
    (`layoutArchitecture`);
  - **Mapa mental**: árvore radial do `d3-hierarchy` a partir do objetivo (BFS sem direção; nós soltos
    viram filhos da raiz; arestas fora da árvore ficam mais apagadas) (`layoutMindMap`); o raio de
    cada anel cresce com a quantidade de nós dele (`ringRadii`: os vizinhos mais próximos ficam a pelo
    menos a largura de um cartão), então os cartões nunca se sobrepõem — nem em estrela de 120 nós;
  - cartão do nó de **260 × 88 px** (`NODE_WIDTH`/`NODE_HEIGHT`/`NODE_SIZE_STYLE` de `layout.ts`, a
    mesma fonte para o layout, os nós, o nó recolhido e os skeletons): o **título ocupa a largura toda e
    quebra em até 2 linhas** (`line-clamp-2`, texto inteiro no `title`), cobrindo os rótulos de ~60
    caracteres pedidos pelo prompt; a linha de baixo traz o tipo, o começo da descrição (1 linha; a
    completa fica no painel) e o selo, que assim nunca cobre o título;
  - arestas e setas na **cor primária do tema** (nunca cinza), em qualquer estado: a **linha** recebe
    `stroke` (`FLOW_EDGE_PRIMARY_STROKE`, `var(--color-primary)`) e `strokeWidth` no `style` inline,
    porque a folha do React Flow, importada fora das camadas do Tailwind, pinta
    `.react-flow__edge-path` de cinza e vence classe utilitária e atributo SVG; a **seta** usa
    `fill-primary`; o foco se destaca pela espessura e o resto esmaece pela opacidade (`edgeOpacity`:
    0,8 normal, 0,35 secundária, 0,12 fora do foco); o rótulo da aresta segue discreto;
  - nós com ícone por tipo e selo **Novo**/**Alterado**; hover destaca o nó, os vizinhos e as arestas
    dele e esmaece o resto; clique abre o **painel lateral** (descrição, vizinhos
    clicáveis e "Recolher o grupo"), numa camada fora do viewport transformado; grupos recolhem pelo
    cabeçalho e expandem pelo nó recolhido (arestas agregadas "×N"); zoom, pan, minimapa, **Ajustar
    visão** e **Restaurar layout**;
  - **posições arrastadas ficam só no navegador** (`usePersistentState`,
    `opex:architect-positions:v1:<mesa>:<versão>:<visão>`), nunca no banco.
- Animações com Framer Motion: entrada dos nós por camada/anel, arestas se desenhando (`pathLength`),
  painel lateral e troca de visão/estado, todas respeitando movimento reduzido.
- **Pedir ajustes** (`ArchitectAdjustButton`, na barra dentro do canvas — sem faixa de rodapé): abre um
  painel preso ao próprio botão (Popover, limitado à janela, fora do viewport transformado) com o
  `FeedbackComposer` e o slider ao lado; cada envio gera uma versão nova com o grafo exibido como
  contexto e fecha o painel. O texto em edição fica guardado com o painel fechado. Desligado durante a
  geração; só com o arquiteto aplicável.
- **Tela cheia** (`ArchitectFullscreenButton`, o último da barra do canvas, depois de "Pedir ajustes"):
  leva o QUADRO do diagrama (canvas, barra, faixa ao vivo e painel do nó) à tela cheia do navegador
  (`useFullscreen`), sem remontar — o desenho ao vivo e a câmera seguem. O botão vira "Sair da tela
  cheia" (`aria-pressed`); Esc ou a saída pelo navegador também saem (o estado segue o
  `fullscreenchange`). Em tela cheia o quadro perde borda e cantos (`data-fullscreen`), os painéis
  flutuantes (visão, filtros, exportar, pedir ajustes, dicas) abrem dentro dele
  (`PortalContainerProvider`) e um `Toaster` próprio mostra os avisos; entrar e sair recentraliza o
  diagrama. Sem tela cheia de elemento no navegador (ex.: iPhone) ou com o pedido recusado, o quadro é
  maximizado sobre a área de conteúdo do app (`useMaximizedFrame`; Esc restaura). O cabeçalho da aba
  fica fora.
- Mutações com resposta otimista (versão "gerando" na hora) e reversão com toast.

## Exportação (`mermaid.ts`)

- `toMermaid`: `flowchart LR`, um `subgraph` por grupo, ids seguros (`n1…`, `g1…`), forma do nó pelo
  tipo, setas pelo tipo da aresta e classes `new`/`changed`; rótulos entre aspas com `#quot;`, `#35;`,
  `#lt;`/`#gt;` e sem quebras de linha (o GitHub renderiza em issue/PR).
- `toMarkdown`: título, resumo, a cerca ` ```mermaid `, notas e a tabela de nós (tipo, situação e o que
  cada bloco faz — nunca arquivos).
- PNG do diagrama inteiro com `html-to-image` (`getNodesBounds` + `getViewportForBounds`), fundo do token.
  A seta de cada aresta é um `<marker>` dentro do SVG da própria aresta (dentro do viewport que o PNG
  clona), então a imagem leva as setas, na mesma cor primária das linhas.
- Cópia por `copyText` (`src/lib/clipboard.ts`), com alternativa fora de contexto seguro.

## Configuração (`/integracoes/ia?aba=agente-arquiteto`)

Aba **Agente Arquiteto** (ícone `Network`), documento `{ feature: "architect-agent" }` em
`ai_feature_settings` (`architectSettingsSchema`, o mesmo na tela e na API; `withDefaults` completa
campos novos). Seções `OptionTabs` **Geral · Diagrama · Agente · Memórias · Histórico**, um Salvar (erro
de validação leva à seção do campo).

- **Geral**: ativação + disponibilidade, **Disparo** (Automático ao aprovar o plano — padrão — ou Manual)
  e **Centrais** (`ScopeCard` compartilhado com o Adversário e o Mentor).
- **Diagrama**: profundidade padrão, tipos de nó exibidos, mostrar riscos/decisões e
  visão padrão.
- **Agente**: `AgentCard` compartilhado com `providerSelect` — título "Provedor e modelo", o seletor
  **Provedor** (`AiProviderTabs`, só os conectados) e, no OpenCode, agente, modelo, variante e
  fallbacks; nos provedores diretos, modelo e raciocínio (`DirectModelFields`), com o aviso "Sem
  acesso ao código". Trocar de provedor limpa modelo, variante, agente e fallbacks. Tempo máximo e
  instruções adicionais valem para todos. O Agente Adversário usa o mesmo cartão sem
  `providerSelect` (sempre OpenCode).
- **Memórias**: aprendizado autônomo (`arquiteto`), a lista `architect` (canal `agentes/arquiteto` do
  Engramind, agente `opex/arquiteto`) e as Memórias do Opex.
- **Histórico**: as 50 versões mais recentes (tarefa, versão, nível, origem, provedor e modelo,
  situação, custo ou tokens e duração).

## APIs

| Método e rota | Uso |
|---|---|
| `GET/PUT /api/ai/features/architect-agent` | Configuração |
| `GET /api/architect/workbenches/[id]/diagrams` | Versões da mesa (reconcilia órfãs) |
| `POST /api/architect/workbenches/[id]/diagrams` | Gerar (`{ depth? }`) ou ajustar (`{ feedback, depth?, baseDiagramId? }`) |
| `GET /api/architect/diagrams` | Histórico (sem o grafo) |
| `GET /api/architect/diagrams/[id]` | Uma versão |
| `GET /api/architect/diagrams/[id]/stream` | Diagrama ao vivo (NDJSON: `snapshot`, `ops`, `progress`, `ping`, `end`) |
| `POST /api/architect/diagrams/[id]/retry` | Tentar novamente (a mesma versão) |

Nenhuma é pública por token (fora da especificação OpenAPI).

## Dados, tempo real e auditoria

- Coleção `architect_diagrams` (`ArchitectDiagram`): mesa, tarefa, `version` (sequencial da mesa),
  `planVersion`/`planSeq`, `depth`, `origin` (`auto`, `manual`, `adjust`), `feedback`/`baseDiagramId`,
  `state` (`running`, `done`, `failed`, `interrupted`, `superseded`), `progress`, `graph`, `draft`, `trimmed`,
  `warnings`, `repaired`, `report`, `error`, `directory`, sessão e `usage`. Índices garantidos no
  primeiro uso.
- Tempo real: `architect-diagram-updated` (`{ workbenchId, diagramId }`) em `private-app`, só pelo
  servidor e depois de persistir e auditar (início, troca de fase e desfecho); `useArchitectRealtime`
  relê a mesa afetada e o histórico. O desenho ao vivo vai pelo stream NDJSON, não pelo Pusher.
- Auditoria `ArquiteturaPlano`: criação de cada versão, o desfecho e o "Tentar novamente".
