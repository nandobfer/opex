# Módulo: Desenvolvimento agêntico (`/desenvolvimento` + `/integracoes/ia`)

Agentes do **OpenCode** (só ele) trabalham numa tarefa dO Opex do plano ao merge. Cada
uma tarefa tem uma **mesa de trabalho**; cada **projeto** (repositório vinculado no GitHub) tem uma
**central** que aponta o repositório na máquina do OpenCode. OpenCode, Docker das prévias e o Opex
rodam na mesma máquina.

Código: `src/features/agentic/` (domínio), `@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client` (cliente oficial
`@opencode/client`), `src/lib/ai/opencode-events.ts` (eventos normalizados, puro) e
`src/lib/ai/opencode-run.ts` (runner genérico de um turno — compartilhado com o refinamento de
tarefas, ver `modules/refinement.md`). O texto do turno (`result.text` e os pedaços do `onText`) separa
por linha em branco os blocos de texto distintos — outra parte/mensagem (`assistantMessageID:ordinal`
do evento) ou texto depois de um evento que não é texto — e a releitura do histórico na reconexão junta
as partes do mesmo jeito (`src/lib/ai/opencode-text.ts`, puro); a saída publicada na tela segue com os
deltas originais (OPE-162). Modelos em `src/lib/db/models/Agentic.ts`; a saída gravada
(`agentic_events`) também é usada pelo refinamento. O backup do MongoDB da prévia (OPE-54) tem
caminhos puros em `src/features/agentic/preview-backup.ts` e reserva/conferência em
`src/features/agentic/server/preview-backup.ts`; se ele roda ou não é uma opção da central
(`environment.backupDatabase`, OPE-72 — ver “Backup do MongoDB da prévia”).


Página `/agente-desenvolvedor` (categoria **Agentes** da sidebar, OPE-122): Visão geral com as métricas das
mesas concluídas (regressão, bloqueio, lições, one shot, conflito, CI, tempo por etapa — fatos gravados
em `agent_metric_events` pelo `workflow.ts`), Histórico das mesas e Memórias — ver `modules/agent-metrics.md`.

## Configuração (Integrações › Agentes › aba "Agente Desenvolvedor", ícone `</>` `CodeXml`)

- Configuração geral em `ai_feature_settings` (`feature: "agentic-dev"`,
  `agenticSettingsSchema`): **ativa**, o **agente padrão** (agente, modelo `provedor/modelo`,
  variante, com os **modelos de fallback** — ver "Modelos de fallback") de cada etapa — **Planejamento**, **Implementação**, **Build e ambiente** (também faz a
  limpeza), **Pull Request** e **Guia da entrega** (`guide`, OPE-282; sem modelo próprio, herda o do Pull Request) — e as **colunas globais** (`columns`, OPE-79): a coluna da **fila** e
  os destinos da **movimentação** (ao abrir a mesa, ao abrir o PR e ao concluir), todos "nenhuma/não
  mover" por padrão — e a **correção de CI padrão** (`ci`, OPE-81: `fixCi` ligada e `ciFixLimit`
  vazio = sem limite; configuração antiga sem `ci` cai nesse padrão via `withDefaultAgents`) — e o
  **chat durante a execução** (`liveChat`, desligado por padrão; ver "Chat durante a execução"). Agentes/modelos (inclusive os de fallback) são conferidos no OpenCode ao salvar (com a feature ativa, exige
  o OpenCode conectado).
- Disponível = ativa + OpenCode configurado e conectado (`agenticAvailability`). "Conectado" é
  conferido na hora quando o status gravado diz o contrário (OPE-91, ver `modules/ai.md`, "Conexão
  confirmada na hora"): Implementar, enviar mensagem, abrir mesa e forks não são bloqueados por uma
  verificação periódica que falhou de passagem. Indisponível de fato, o 409 `AGENTIC_UNAVAILABLE`
  traz a falha real: "O OpenCode não está conectado (motivo): confira se o opencode serve está no ar
  e acessível; …". A leitura das configurações (`getAgenticSettings`, que desabilita o botão de
  abrir a mesa) usa um teste curto de 2 s e, se ele só estourar o tempo, não bloqueia: quem decide é a
  ação, com o limite cheio de 8 s.
- A aba tem quatro **abas internas**, nesta ordem (`?abaAgentic=padrao|agentes|memorias|centrais`; padrão
  **Configurações Padrão**; OPE-92, portado da MT-23 do my-tasks):
  - **Configurações Padrão** (`DefaultSettingsSection`): padrões globais que cada central herda ou
    personaliza — card **Chat durante a execução** (`settings.liveChat`), **Fila padrão** (OPE-79) e
    **Movimentação padrão das colunas** (`settings.columns`), **Corrigir CI falho** (padrão global,
    OPE-81) e **Portas da prévia** (`settings.ports`: `previewPortMin`/`previewPortMax`,
    `agenticPortsSchema`, inteiros 1024–65535 com inicial ≤ final; padrão **5002–5998**, também para
    configurações salvas antes das portas — `withDefaultAgents`). Alterar a faixa padrão não muda as
    centrais personalizadas nem as mesas que já têm porta reservada.
  - **Agentes** (`AgentsSettingsSection`): card que liga a feature (ativa) + os **agentes padrão** de
    cada etapa.
  - **Memórias** (OPE-97, `DeveloperMemoriesSection` sem central): card **Memórias globais do agente
    desenvolvedor**, que valem em todas as centrais. Salva sozinho (cada memória grava na hora), sem
    Salvar/Desfazer. Ver "Memórias do agente desenvolvedor".
  - **Centrais de desenvolvimento**: card com a lista das centrais (abaixo). Endereçável por
    `?aba=desenvolvimento-agentico&abaAgentic=centrais`; a troca preserva os demais parâmetros e
    mantém a confirmação de descarte.
  As duas primeiras editam a mesma configuração geral, com os botões **Salvar**/**Desfazer**
  (`SettingsActions`) em cada uma; Salvar grava tudo, audita e reavalia as filas das centrais que
  herdam a coluna global. Trocar de aba com alterações não salvas pede *"Descartar alterações?"* e
  restaura os valores salvos (mesmo efeito do Desfazer). `AGENTIC_SETTINGS_HREF` (voltar da central,
  após excluir e atalho do `/desenvolvimento`) leva a esta aba na aba interna padrão (Configurações
  Padrão).
- Card **Centrais de desenvolvimento**: **busca** + lista (projeto, diretório, repositório, mesas,
  bolinha do último teste) e **Nova central** (projeto — repositório vinculado, um por central — e
  diretório das sessões, caminho absoluto, já sugerido como `<raiz dos repositórios>/<repositório>`).
  Criar leva às configurações da central.
  - A busca (**Buscar centrais**) casa o **projeto**, o **repositório** e o **diretório das sessões**,
    sem acento nem caixa, com todos os termos digitados; sem nenhum trecho que case, tolera erro de
    digitação (fuse.js). A ordem da lista é preservada (regra pura em
    `src/features/agentic/central-filters.ts`, `filterCentrals`).
  - O texto aparece na hora e vai para a **URL** (`?buscaCentrais=…`, preservando `?aba=…` e os
    demais parâmetros) com o atraso padrão das buscas do projeto (500 ms) — `useCentralSearch`
    (`src/features/agentic/hooks/useCentralSearch.ts`). Limpar (X do campo ou a ação do vazio)
    remove o parâmetro.
  - Sem resultados, o card mostra o vazio **Nenhuma central encontrada** com **Limpar busca**
    (distinto de "Nenhuma central ainda", quando não há centrais). A busca filtra só a lista:
    **Nova central** continua oferecendo todos os projetos disponíveis.
- O campo **Projeto (repositório)** do diálogo *Nova central* é um `SearchPicker` com o item de
  repositório do GitHub (`GithubRepoLabel`: avatar, `owner/repo`, descrição e cadeado de privado),
  buscável por repositório, nome do projeto e sigla (fuse.js) — as opções continuam sendo os
  **projetos vinculados** (`GET /api/tasks/options`), e o índice do GitHub (`useGithubRepoIndex`, o
  mesmo do `ClienteDialog`) só enriquece a exibição. Sem os metadados do GitHub (token ausente ou
  falha), o item cai no `owner/repo` do projeto e segue selecionável. Projeto que já tem central fica
  bloqueado com o motivo; a lista vazia, o carregamento, o "não encontrado" e a falha da consulta
  (com **Tentar novamente**) têm estado próprio.

### Nova central com repositório novo (OPE-215)

No diálogo **Nova central**, digitar um nome que não está na lista de repositórios vinculados oferece **Criar
repositório «nome» e provisionar o ambiente**; o botão vira **Continuar no bootstrap** e leva ao assistente
`/integracoes/ia/bootstraps/novo`, que cria o repositório, provisiona com o Agente de Bootstrap e cria no fim o vínculo, a
central (branch base e destino do PR = a branch do push; backup do banco só com MongoDB) e o ambiente. Acima das centrais,
o card **Bootstraps em andamento** aparece só com algum bootstrap executando, aguardando ou com falha. Ver
`modules/project-bootstrap.md`.

### Central (`/integracoes/ia/centrais/[id]`, `agentic_centrals`)

Configuração validada por `centralConfigSchema` (mesmo schema na tela e na API; campos ausentes
caem nos padrões em `parseCentralConfig`). Abas (`?aba=`, "Descartar alterações?"):

| Aba | Campos |
|---|---|
| Geral | ativa, diretório das sessões, pasta dos worktrees (padrão `<diretório das sessões>/worktrees`), mesas abertas ao mesmo tempo (1–10, padrão 2), **Cor do projeto** (`color`, `CentralColorField` com o seletor de cores único `ColorPaletteField` — favoritas, paleta 10×5 e hex, ver `modules/settings.md` — ou **Sem cor (neutra)** — padrão `null`, inclusive para centrais antigas; hex `#RRGGBB`, e os nomes antigos da paleta (`violet`…) viram hex na API, nas ferramentas do Agente Opex e na leitura (`parseCentralConfig` com `normalizeColor`); cor inválida vira `null`; pinta o repositório nos cards da Central de desenvolvimento e em `/tarefas` por `style` (`productColorProps`), com prévia no campo; OPE-100/OPE-136), **Chat durante a execução** (`liveChat`: **Padrão global** — padrão, inclusive para centrais antigas, com o estado global no rótulo — / Ligado / Desligado; ver "Chat durante a execução"), repositório (do vínculo em Integrações › GitHub) |
| Agentes | cada etapa herda o padrão da aba ou é personalizada (override campo a campo: agente vazio herda; modelo próprio leva a variante própria — `resolveAgent`); etapa personalizada escolhe os **modelos de fallback**: Usar os do padrão / Personalizar / Sem fallback (ver "Modelos de fallback") |
| Git e PR | branch base, branch de destino do PR, padrões da branch/commit/título (`{code}`, `{title}`, `{slug}`), PR rascunho, **merge automático** (o agente mergeia o PR e apaga a branch remota — ver “Merge automático”), card **Corrigir CI falho** (`git.inheritCi`: **Padrão global** — padrão das centrais novas e das antigas sem valor próprio — ou **Personalizar** com `git.fixCi`, padrão ligado, e `git.ciFixLimit`, 1–20, vazio = sem limite; efetivo em `resolveCentralCi` — ver “CI falho”), revisores, labels, comandos de preparo do worktree e de validação antes do PR |
| Ambiente | fluxo padrão da mesa (**Publicar prévia**, ligado por padrão; desligado = PR automático direto — OPE-79), arquivo do compose (vazio = padrão do projeto), variável da porta (padrão `PORT`), **faixa de portas da prévia** (`PreviewPortsField`): switch **Personalizar portas** (`environment.inheritPorts` invertido; padrão **desligado**). Desligado, a porta inicial/final aparecem **desabilitadas** com a faixa de Configurações Padrão (o switch espera a configuração geral carregar); ligado, os campos ficam editáveis começando com essa faixa padrão (os números não mudam ao ligar) e a faixa própria prevalece sobre o padrão. A faixa própria só é validada (inicial ≤ final) quando personalizada; desligar troca uma porta própria inválida pela salva ou pelo padrão (`keepValidPort`) para não travar o Salvar. Central nova herda; centrais salvas antes do padrão global continuam **personalizadas** com a faixa que já tinham, e as salvas sem faixa ficam com a antiga 4001–4098. A faixa efetiva vem de `resolveCentralPorts` (texto do card, exemplo do comando e reserva da porta no build Local e no GitHub Action — `effectivePorts` no `workflow.ts`, que só lê a configuração geral quando a central herda), endereço da prévia (host, padrão `localhost`), caminho do teste de saúde, tempo máximo do build, **serviços do compose** (`environment.composeServices`, `ChipInput`; só no método Local — ver “Build rodado pelo app”), **backup do banco de dados** (padrão **ligado**; desligue em projetos sem banco — ver “Backup do MongoDB da prévia”, OPE-72). Com **Publicar prévia desligado** os demais campos do ambiente são ocultados (os valores salvos são preservados) |
| Colunas e conclusão | **Fila** e **Movimentação** das colunas, cada uma herdando o padrão global da aba ou **personalizada** nesta central (OPE-79); limpeza após o merge (derrubar a prévia, remover o worktree, apagar a branch local) — tudo padrão **sim**; o backup da prévia é sempre removido na conclusão; o que vai para o planejador (comentários, histórico) |
| Instruções | texto extra anexado às mensagens de cada etapa |
| Memórias | (OPE-97, fora do formulário: salva sozinha) card **Memórias da central** e, abaixo, **Memórias globais do agente desenvolvedor** (`DeveloperMemoriesSection` com `centralId`); ver "Memórias do agente desenvolvedor" |
| Logs | terminal (`IntegrationDebugConsole` da integração `ai` com `scope=agentic:<id>`), sempre gravado (`integrationDebug(..., { always: true })`, 48 h) |
| Mesas | mesas da central com etapa e atalho |

- **Testar central** (`POST /api/agentic/centrals/[id]/test`): pelo `shell` do OpenCode no
  diretório da central confere `git rev-parse --show-toplevel`, `git ls-remote` das branches base e
  de destino, `gh auth status`, `docker compose version`, o arquivo do compose e a pasta dos
  worktrees; mais feature/OpenCode e o vínculo do repositório (aviso). Grava `lastTest`.
- Excluir a central só sem mesas em andamento (apaga as concluídas e a saída delas e **arquiva o canal
  das memórias da central** no Engramind — `archiveCentralMemories`, recuperável, melhor esforço que
  nunca bloqueia a exclusão; a auditoria da central traz `canalMemoriasArquivado`).

### Memórias do agente desenvolvedor (OPE-97 · Engramind OPE-104)

- Instruções permanentes que o agente desenvolvedor (o agente do OpenCode nas mesas e forks das
  centrais) segue, no mesmo módulo das memórias do Agente Opex e do Adversário (no **Engramind**:
  canais `agentes/desenvolvedor/global` e `agentes/desenvolvedor/central/<centralId>`, mais as Memórias
  do Opex `opex`; auditoria `MemoriaAgente`, evento `ai-memories-updated`; ver `modules/ai.md`,
  "Memórias dos agentes"). Duas listas:
  - `developer-global` — **Memórias globais do agente desenvolvedor**, valem em todas as centrais
    (aba Agente Desenvolvedor › Memórias e, abaixo do card da central, na página da central);
  - `developer-central` — **Memórias da central**, uma lista por central (`centralId` no documento;
    aba Memórias da página da central).
- **Onde valem**: em **todo turno da mesa** (planejamento, revisões do plano, implementação, build,
  correção de CI, PR, conclusão/limpeza etc.) e em **todo turno dos forks** (Plan e Build). A cada
  turno (exceto a reconexão, que só reata a execução) o servidor relê as globais e as da central, nessa
  ordem (`developerMemoryContext`: o bloco do Engramind, com cache de reserva e aviso na mesa quando ele
  está fora do ar), e grava a seção "Memórias e instruções permanentes"
  (`memoriesSection`) como entrada durável de instrução da sessão do OpenCode, chave
  `opex-developer-memories` (`syncDeveloperMemories`, `server/developer-memories.ts`). Por isso
  criar, editar ou excluir vale **a partir do próximo turno**, inclusive numa sessão já existente ou
  recriada. Sem memórias, a entrada é removida da sessão.
- **Fallback**: se o OpenCode recusar a instrução, a seção vai à frente do prompt do turno
  (`withDeveloperMemories`, separada por `---`) — também na etapa de build, no primeiro prompt do
agente no turno (preparo da prévia ou correção do build; as correções seguintes do mesmo turno já
as têm no histórico). Falha ao ler as memórias não derruba o
  turno (a sessão segue com a última versão gravada).
- **Aprendizado autônomo** (OPE-104): com ele ligado, a mesa e o fork registram o MCP `opex_memorias` no
  diretório da sessão (`ensureAgentMemoryMcp`) e a instrução "Memória própria" entra junto das memórias:
  o agente grava, edita e consolida sozinho nas listas globais e na da central (inativar/excluir pedem a
  confirmação do dono e, sem chat, são recusadas). O registro é por diretório (central, diretório da
  sessão e worktree): diretório que **ainda não existe** — o worktree no turno de **Implementar**, antes de
  o agente criá-lo — é **pulado sem aviso** (log `info`) e um diretório com erro não derruba os outros;
  quando a sessão muda para o worktree no meio do turno (hook `onMoved`), o MCP é registrado lá
  (`registerDeveloperMemoryMcpAt`, sem aviso nem bloqueio; falha, inclusive ao obter o cliente do
  OpenCode, vai para o log `warn`) e as ferramentas seguem no mesmo turno
  (OPE-115). Só falha real (sem URL pública do Opex, sem `INTEGRATIONS_ENCRYPTION_KEY` ou nenhum
  diretório registrado, por erro ou por nenhum existir) gera o aviso "Aprendizado autônomo indisponível neste turno"; o turno
  segue sempre. Excluir a central arquiva o canal dela no Engramind.
- **Somente leitura com o Mentor (OPE-165)**: quando o Agente Mentor aprende na central (ativo, "Aprender ao
  concluir a mesa" ligado e a central no escopo), o desenvolvedor da mesa e dos forks **não grava memória**:
  a instrução sai sem o checklist de fim de turno (só leitura, com o motivo) e o MCP recusa as ferramentas
  de gravação. Quem grava é o Mentor, ao concluir a mesa, a partir da transcrição inteira. Fora disso,
  vale a **dupla camada** (OPE-117): o desenvolvedor grava o que percebe e o Mentor, na conclusão, grava
  só o que passou batido, fundindo com o que já existe. O contexto da mesa
  leva o **foco** do turno (código, título, etapa e projeto; a descrição da tarefa no restante) e o MCP
  de memórias é registrado sempre (leitura da faixa de títulos com `get_hints`/`get_memory`/
  `search_memories`; gravação só com o aprendizado ligado), inclusive ao mover a sessão para o worktree.
- O **Agente Mentor** grava nestas listas ao concluir a mesa (OPE-165), lendo a transcrição inteira: o
  digestor extrai os casos e, para cada um, o **Triador** escolhe UMA lista entre o Agente Adversário, as
  globais do desenvolvedor e as da central da mesa — a mesma execução pode criar, atualizar, fundir ou
  arquivar em várias listas (ver
  `modules/adversarial-agent.md`, "Agente Mentor"). Os agentes de refinamento e de revisão de PR não
  recebem estas memórias.
- O Agente Opex gerencia as duas listas pelas ferramentas de memórias (`centralId` de
  `list_centrals` na lista da central; ver `modules/opex-agent.md`).

## Fila da central de desenvolvimento

Cada central pode apontar uma **coluna da fila** (`columns.queue`, `null` = desligada; aba "Colunas e
conclusão"). A coluna pode ser **personalizada** na central ou **herdada** do padrão global da aba
"Agente Desenvolvedor" (`columns.inheritQueue`, OPE-79) — o que vale é sempre a **coluna
efetiva**. Ao mover um card para essa coluna, a tarefa do projeto entra na fila para abrir a mesa:

- **Vaga livre** (mesas abertas `< maxConcurrent`) → a mesa é criada **na hora** e o planejamento
  começa (o mesmo fluxo de "Abrir mesa e gerar o plano").
- **Sem vaga** → a tarefa **aguarda na fila** e a mesa é criada quando uma mesa conclui (ou é
  excluída). A ordem é a **dos cards no kanban** (`order`); a posição (1-based) aparece na lista de
  tarefas e na mesa como "Na fila · #N".
- O **limite** (`maxConcurrent`, 1–10) conta o trabalho ativo: **Plano pronto**, **Revisão bloqueou**
  (Agente Adversário), **Prévia pronta**, **PR aberto** e **Concluída** não ocupam vaga (a **Revisão
  adversária** ocupa). Uma mesa já ocupando vaga pode encadear os turnos.
  Retomar uma etapa isenta com a central cheia grava `pendingTurn` (FIFO), mostra posição e oferece
  **Cancelar espera**. Retomadas têm prioridade sobre novas tarefas, inclusive sem coluna de fila.
  Feedback de PR, resolução de conflito, merge e limpeza pós-merge respeitam a espera. Reabrir só
  move a tarefa e arquiva o PR quando a vaga chega. A fila global de build permanece independente.
- A fila é **derivada** (`DevTask` do projeto na coluna, não arquivadas e sem mesa) — não há coleção
  própria. `GET /api/agentic/centrals/[id]/queue` devolve a fila para a tela.
- **Épicos** (OPE-272): a tarefa principal nunca entra na fila. A filha com pré-requisito pendente aparece com o motivo e
  **sem posição**; a fila a pula, sem segurar as demais, até o merge ser comprovado. Abrir a mesa ou o refinamento na mão e
  reabrir uma mesa concluída passam pelo mesmo portão (`assertTaskStartable`, 409 `TASK_BLOCKED`), e a tela inicial desabilita os botões com o motivo. O
  merge do PR grava a branch de destino (`pr.baseRef`) e a entrega (`recordWorkbenchMerge`). Ver `modules/epics.md`.
- **Execução de épicos** (OPE-274): o card que o épico pôs na fila pode ficar **retido** (`QueueItemDto.hold`: épico pausado, limite
  do épico ou nova tentativa), sem posição e sem segurar os demais. O card que o dono arrastou e a mesa aberta à mão não passam por
  isso. As retomadas, a ordem dos cards e o limite da central não mudam. O fluxo da mesa nova segue tarefa → épico → central.
- **Gatilhos**: mudança de coluna da tarefa (criar/atualizar/mover/lote) avisa a central; concluir
  ou excluir uma mesa libera a vaga; mudar a config da central reavalia a fila. A rotina interna
  **`agentic-queue-pump`** (1 min, Crons) cobre reinícios e vagas liberadas fora do processo.
- Sem OpenCode conectado, ou com a feature/central desativada, a tarefa **permanece na fila** e é
  iniciada quando ficar disponível. Mover o card para fora da coluna remove a tarefa da fila.
- Excluir a coluna da fila é bloqueado (`COLUMN_QUEUE_IN_USE`): vale para a coluna de uma central
  (personalizada ou herdada) **e** para a fila padrão global da aba. Troque a coluna da fila antes.

## Fila do build (um build por vez)

Builds de fora das mesas (deploy de **Ambientes**, `modules/environments.md`) entram na mesma vez por
`runExclusiveBuild` (`build-queue.ts`): um externo por vez, só depois de nenhum build de mesa vivo; enquanto
ele roda a fila das mesas não inicia, e ao terminar a fila é acionada.

### Método da prévia: Local ou GitHub Action

**Endereço da prévia (`environment.previewHost`, OPE-1).** O link da mesa ("Prévia: http://<endereço>:<porta>",
"Abrir prévia"), o teste de saúde e o `OPEX_PREVIEW_URL` saem desse campo da central (Ambiente). Num servidor
remoto `localhost` só abre no próprio servidor, então o campo **recusa loopback** (`localhost`, `*.localhost`,
`127.x.x.x`, `0.0.0.0`, `::1`; `isLoopbackHost`, `src/features/agentic/preview-host.ts`) com "Use o IP ou o domínio
do servidor…", e só aceita vazio com a prévia desligada. O padrão da central nova é o host público do próprio
Opex (`NEXT_PUBLIC_APP_URL`, depois `APP_URL`; `defaultPreviewHost`), sem IP fixo no código. Na leitura
(`parseCentralConfig`), um `localhost` salvo antes vira esse padrão (ou vazio) sem perder o resto da configuração.
Ao subir a prévia, endereço vazio ou loopback para a mesa com o erro "Configure o Endereço da prévia da central
com o IP do servidor (Central › Ambiente)", antes de reservar a porta. Mesas antigas guardam o `previewUrl`
anterior até o próximo build.

**Marcação de prévia (OPE-147).** Os dois métodos injetam no `docker compose` da publicação
`OPEX_PREVIEW=1` e `OPEX_PREVIEW_URL=http://<previewHost>:<porta>` — o mesmo endereço que a mesa usa
para a prévia, inclusive na Builder Machine (`previewMarkerEnv`, `src/lib/preview-marker.ts`; Local: no
`run` de `previewBuildCommands`; GitHub Action: o `env` do `compose up` em `scripts/preview-github.ts`).
"Recriar" uma prévia do PC (`previewRecreateCommand`) mantém a marcação, com o host da prévia da central.
O `docker-compose.yml` do Opex repassa as duas ao container (vazias = Opex original). Com a marcação, a
prévia do Opex não liga o agendador automático (banco compartilhado com o original; ver
`modules/integrations.md`, "Crons e agendador interno") e o MCP da execução de um rotineiro aponta para
ela. Em projetos que não leem essas variáveis a marcação não tem efeito. Prévias de branches antigas,
sem este `docker-compose.yml`, continuam com o agendador ligado até receberem a `main`.

Na central → Ambiente, `environment.previewMethod` seleciona **Local** (padrão, inclusive
registros antigos) ou **GitHub Action**. O seletor segmentado mostra workflow (`githubWorkflow`,
padrão `preview.yml`) e serviço Compose (`previewService`, padrão `app`) no modo remoto.

- **Local:** implementação → `build_queued` → `building`. Mantém fila global e build no servidor.
- **GitHub Action:** implementação → `building`, diretamente, sem fila. Builds remotos podem
  rodar em paralelo e não bloqueiam builds locais. PR automático continua pulando os dois métodos.
- O método é salvo por tentativa em `previewBuild`; trocar configuração não altera o build em
  andamento. Retentativa remota também pula fila, mesmo se a configuração mudou depois.
- Quem roda o script é o **app** (ver "Build rodado pelo app"): um turno curto do agente Build
  commita tudo na branch da mesa (e cria/reutiliza o dump, quando ligado na aba Ambiente) e o Opex
  executa `npx tsx scripts/preview-github.ts <estado> <tentativa>` no worktree, desacoplado no host
  (tempo limite = `buildTimeoutMinutes`, nunca menos de 25 min), com a saída na aba **Build (N)**.
  O workflow e o runner devem estar instalados no projeto com a skill global
  `~/.agents/skills/setup-preview-workflow/`. O Opex inclui os dois como referência funcional.
- O runner autoriza **push da branch antes da aprovação**, sem abrir PR. Exige worktree limpo,
  branch da mesa e SHA imutável. Dispara `workflow_dispatch` na branch padrão; nenhum push/PR
  dispara publicação de prévia. Workflow: suíte completa (4 shards) em paralelo com o build → artefato
  com checksum/manifest, baixado só quando o run inteiro termina com `success` (`modules/deployment.md`).
- A porta permanece reservada no banco, dentro da faixa efetiva da central (`resolveCentralPorts`, também
  gravada em `min`/`max` do estado da tentativa). O GitHub não escolhe portas.
  Estado `remote-preview-<tentativa>.json` fora do worktree, na pasta do backup, guarda tentativa, SHA, runId
  e confirmação de publicação. A URL do run aparece no log da aba Build e o selo **GitHub Action** do
  resumo do build vira o link do run (nova aba) quando o log traz a URL (OPE-214); reconexão retoma o mesmo job do script, que por sua vez retoma o run registrado. O agendador existente e a reconciliação de turnos continuam cobrindo reinícios.
- O runner baixa o artefato daquela execução, valida SHA/tentativa/checksum, confere backup (só
  quando ligado na central) e worktree, revalida porta e importa a imagem. Publica com override
  Compose por tentativa, `--no-build --pull never`, mesma variável de porta/projeto/serviço. Porta
  ocupada por outra aplicação falha; container da própria mesa pode ser recriado. Não há fallback
  para build local.
- Cancelamento, exclusão, correção e nova tentativa invalidam o estado antigo; o runner verifica
  a reserva lógica durante a espera e imediatamente antes da publicação. Timeout/falha também
  invalidam a tentativa — **só a da própria rodada**: a falha de um turno pode chegar depois de a mesa
  já ter reservado outra tentativa, e apagar o estado da nova derrubava o script dela no meio da
  espera (`ENOENT`); o turno registra a tentativa com que trabalha e a invalidação recebe essa
  tentativa (`invalidateRemotePreview(..., { attempt })`), saindo sem apagar quando ela já mudou. Se o
  estado sumir durante a execução, o script falha com "Tentativa cancelada ou substituída" em vez de
  `ENOENT` cru. O app exige confirmação remota, backup e saúde antes de liberar a prévia.
  A reserva/invalidação e o Compose compartilham `flock` por mesa, evitando corrida entre uma
  execução antiga e uma nova publicação. Host Linux precisa de `flock` (util-linux).
- Credenciais de GitHub vêm do `gh` autenticado no host do OpenCode (mesmo requisito dos PRs).
  Token precisa permitir Actions e push. Nenhum secret SSH/produção, .env ou dump vai ao GitHub.
  Variables públicas do build são de repositório; configurar plataforma e URLs apropriadas à prévia.
- A limpeza remove a pasta do backup (estado, artefatos e override) e derruba Compose/libera porta
  conforme as opções atuais. CI obrigatório do PR e testes da main permanecem independentes;
  reaproveitamento de resultados por SHA não foi introduzido.

**Builder Machine** (`modules/builder-machine.md`): com a integração ativa, o túnel do PC aberto e a
central usando o PC (card na aba Ambiente, oculto no método GitHub Action), o build **Local** vai para
o Docker do PC: `prepareBuildTurn` chama `resolveBuildTarget` (import dinâmico memorizado, só com a
integração ativa), a porta pula as ocupadas no PC e no servidor, o servidor repassa a porta pelo túnel,
o aviso ganha "(prévia na máquina local)" e o comando do build (`previewBuildCommands`) recebe `docker: { prefix }`
(`DOCKER_CONTEXT=opex-local BUILDX_BUILDER=…` em todo comando docker; o builder da central é ignorado;
não combina com a seção do GitHub Action). Trocar para o GitHub Action derruba a prévia anterior que
estava no PC. Na limpeza (merge, exclusão, tentar a limpeza de novo), a prévia que estava no PC é
derrubada pela Builder Machine e o agente pula o `docker compose down`. Forks não usam a Builder Machine.

A subida da prévia **Local** usa o Docker da máquina e roda **uma por vez em todo o Opex** (global, acima das
centrais). Ao concluir a implementação, a mesa entra na fila em vez de subir direto:

- A mesa vai para a etapa **`build_queued`** ("Na fila do build") e aguarda; a posição (1-based)
  aparece na lista de tarefas e na mesa como "Na fila do build · #N".
- Um **motor** (`build-queue.ts`, `pumpBuildQueue`) inicia o próximo build quando **não há nenhum
  build vivo no processo** (mesa em `building` e executando). A ordem é **FIFO** pela hora de entrada
  (`buildQueuedAt`); a porta da prévia só é reservada quando a vez chega (`startBuildTurn`).
- **Gatilhos**: fim da implementação, fim de cada build (sucesso ou falha/interrupção) e a rotina
  interna **`agentic-queue-pump`** (1 min, Crons), que cobre reinícios e vagas liberadas fora do
  processo.
- **Tentar novamente** num build que falhou **volta para a fila** (`build_queued`) em vez de subir
  direto. Enquanto aguarda, a mesa fica `idle` (o apontamento de horas não corre) e **não** oferece
  ações além de excluir a mesa.
- Build que caiu com o reinício do Opex: a fila espera a varredura do início (até 30 s) e conta o build
  **local** como em andamento enquanto ele aguarda a retomada automática, para não subir um segundo build por
  cima. Retomado, ele segue como turno vivo; se a retomada desiste, a fila anda. Build do GitHub Action não a
  segura. Ver "Retomada automática depois de um reinício do Opex".

### Build rodado pelo app e aba "Build (N)" (OPE-88)

Na etapa **Subindo a prévia** quem roda o comando do build é o **app**, não o agente
(`buildTurn` em `workflow.ts`, `server/preview-build.ts`): o comando roda **desacoplado** no host do
OpenCode (executor da Builder Machine: segundo plano + consultas curtas, resistente ao OpenCode
descartar o shell) e cada trecho da saída vai ao vivo para a aba **Build (N)** da mesa.

- **Local:** `cd <worktree> && BUILDKIT_PROGRESS=plain <prefixo> <VAR>=<porta> docker compose -p … up -d --build [serviços]`
  (`previewBuildCommands`; prefixo = builder da central ou o Docker do PC da Builder Machine, com os
  arquivos `-f` do override das CAs). Vale para o build da mesa, **Gerar nova prévia**, o fork e a
  Builder Machine (todos montam o comando por `previewBuildCommands`). Com o **backup ligado**, antes do comando um **turno curto do
  agente faz só o dump** (`previewPreparePrompt`) e o servidor confere o arquivo (`test -s`); sem
  backup não há turno de preparo. O prompt de preparo (Local e GitHub Action) informa a porta reservada e o
  endereço da prévia (`http://<Endereço da prévia>:<porta>`) e avisa que o Opex injeta a porta, `OPEX_PREVIEW=1`
  e `OPEX_PREVIEW_URL` no container: o agente não altera o `.env` do worktree (que pode apontar para a produção)
  nem pede esses dados.
- **Serviços do compose** (aba Ambiente, `environment.composeServices`): até 20 nomes
  (`^[A-Za-z0-9][A-Za-z0-9._-]*$`, 1–100 caracteres; vão para o shell). Vazio (padrão, inclusive nas
  centrais antigas — `parseCentralConfig`) = o build sobe o compose inteiro; com serviços,
  `up -d --build <serviços>` sobe só eles e as dependências deles (`depends_on`). Útil quando o compose
  tem serviços que não fazem parte da prévia. O card mostra o campo (placeholder "nome do serviço e
  Enter (ex.: app)"), os serviços no fim do exemplo do comando e a frase "Sem serviços do compose, o
  build sobe todos; com serviços, sobe só eles e as dependências deles.". O turno de correção do build
  (`buildFixPrompt`) avisa o agente de que serviços fora da lista não entram no build. Serviço que não
  existe no compose faz o build falhar e segue o fluxo normal de correção. No **GitHub Action** o
  campo fica oculto e o valor salvo é preservado: esse método publica só o **Serviço da prévia**
  (`previewService`), e o turno de correção não cita a lista.
- **GitHub Action:** um turno curto do agente **commita** tudo (e faz o dump, se ligado); o app roda
  `scripts/preview-github.ts` da tentativa reservada (`remotePreviewCommands`).
- **Saída do GitHub Actions na aba (OPE-214):** o script só espera o run em silêncio, então o
  **servidor** acompanha o run pela **integração GitHub** (Integrações › GitHub; o token precisa de leitura
  em Actions) e escreve no mesmo log do build (`createRunFollower`/`followGithubRun` em
  `server/github-run-follow.ts`, formatação pura em `github-run-log.ts`):
  - liga quando a saída do script traz a URL do run (`Prévia GitHub: …/actions/runs/<id>`) **do repositório
    da central** (URL de outro repositório é ignorada); só no método GitHub Action — servidor e PC não mudam;
  - consulta o run e os jobs a cada 5 s (com ETag) e escreve "aguardando um runner", o cabeçalho de cada job,
    o início de cada etapa e, assim que ela termina, o **log da etapa** (`/actions/jobs/{id}/steps/{n}/logs`: o
    log do job inteiro só existe com o job concluído, e o `preview.yml` tem um job só) seguido da linha de fim
    (duração, falha, pulada) — sem o carimbo de hora e com `##[group]`/`##[error]`/`##[warning]` em cores; nada é
    escrito duas vezes e a ordem do job é mantida (uma etapa cujo log ainda não saiu segura as seguintes). Se o
    log por etapa não vier (6 consultas), uma linha cinza avisa, as etapas seguintes do job saem sem log e, quando
    nenhuma etapa trouxe log, o log do job inteiro entra quando o job termina;
  - só encerra depois de ver os jobs: run concluído com a lista de jobs ainda vazia (atraso da API) continua
    consultando por até 6 consultas e, se nada aparecer, encerra com a linha "o GitHub não listou nenhum job";
  - no fim: "GitHub Actions concluído" ou o bloco **"GitHub Actions falhou"** com o job e a etapa que falharam,
    as linhas `##[error]` e o final do log do job (`failureExcerpt`). Esse trecho também vai à frente do final
    da saída no prompt de correção (`buildFixPrompt`);
  - **ordem do log:** a saída do script depois da URL (download, publicação) fica retida até o acompanhamento
    acabar, e o `exit` só é escrito depois dele (teto de 60 s após o fim do script, com aviso). Fica
    comando → push/URL → GitHub Actions → publicação → exit; na retomada a seção recomeça e o
    acompanhamento também;
  - **melhor esforço:** token sem acesso, 404, limite de uso ou falhas de rede seguidas viram uma linha amarela no
    próprio log ("Não foi possível acompanhar o GitHub Actions…") e o build segue pelo código de saída do
    script. Não há mais a linha "Abrir a execução no GitHub" entre a busca e o terminal;
  - **link do run (OPE-221):** o selo **GitHub Action** do resumo do build (acima da busca) é o link, em nova aba,
    para `https://github.com/<dono>/<repo>/actions/runs/<id>` do run que o **servidor** reconheceu na saída do
    script (o mesmo do acompanhamento: só o repositório da central). O run fica gravado no build
    (`agentic_builds.githubRun`, `setBuildRun` em `server/build-logs.ts`) e chega ao navegador pelo `runUrl` da lista
    e pelo stream do log (`runUrl` no `snapshot` e a linha `{ type: "run", url }`); a URL é montada por
    `githubRunUrl` (`github-run-log.ts`, sempre `https://`, repo `dono/repo` e id inteiro positivo). O navegador
    **não** procura URLs no texto do log: as que aparecem no log das etapas (ex.: fixtures `github.com/org/app/…`
    impressas pela suíte de testes do workflow) não viram link. Uma nova execução do script no mesmo build
    (correção) limpa o link até o novo run ser reconhecido; a retomada depois de reiniciar o app mantém o run
    gravado. Sem run (build anterior à OPE-221, central sem repositório ou URL de outro repositório), o selo é só
    texto. O build Local não tem selo nem link.
- **Falha** (exit ≠ 0 que não seja terminal): o agente recebe o fim da saída num turno de correção
  (`buildFixPrompt`, que proíbe subir o build/rodar o script) e, com `{"ok": true}`, o app roda de novo
  numa nova seção do **mesmo** build — sem limite de correções. No GitHub Action a correção é
  **commitada** e o app **invalida a tentativa antiga e reserva uma nova** (SHA novo) antes de rodar
  de novo. `{"ok": false}` falha a etapa com o motivo.
- **Falha terminal** (`terminalBuildFailure`): exit 124 (tempo limite), 137/143 (processo morto pelo
  sistema) ou comando que não terminou no host falham a etapa sem chamar o agente (no GitHub Action a
  tentativa é invalidada).
- exit 0 → `afterBuild`: no GitHub Action confere a publicação (`assertRemotePreview`), espera a
  prévia responder e segue para `preview` (ou para o PR automático, se a geração de prévia foi
  desligada durante o build).
- **Retomada:** o job em execução fica em `previewBuild.job`; **Reconectar** com job retoma a leitura
  do mesmo job (o mesmo `jobId` reencontra o comando no host) e recomeça o log desde o início da seção
  atual (`sectionStart`); sem job, acompanha o turno do agente (preparo ou correção, conforme
  `previewBuild.prepared`). O build que passou (exit 0) grava `previewBuild.passed` na mesma atualização que
  remove o job: se a conexão cair antes do teste de saúde, a retomada segue direto para ele, sem outro build.
  O resultado fica na pasta do job no host até essa gravação (`keep`; depois, `releasePreviewBuild` a apaga e
  deixa no host a marca de job encerrado, para um envio atrasado não rodar o build de novo).
  - **Limpeza do job** (`server/build-job-cleanup.ts`): antes de a mesa deixar de apontar para o job, ele entra em
    `agentic_build_jobs` (um registro por job, com a próxima tentativa) e só sai dali quando o host confirma que apagou a
    pasta. Se o app reiniciar ou o host não responder, a rotina `agentic-queue-pump` conclui a limpeza (folga de 1 min), em
    qualquer etapa da mesa, sem refazer o build nem chamar o agente. O registro não depende da mesa: outro build, a exclusão da
    mesa e a da central não apagam a pendência. São até 5 por passada, da mais antiga para a mais nova; cada tentativa adia a
    seguinte em 10 min, então um job que sempre falha não segura os outros.
  - **Job confirmado:** o job é reservado com `previewBuild.jobConfirmed: false`, que vira `true` quando o host responde que
    ele começou (`onFollowing`). Com `true`, ou sem o campo (mesas antigas), a retomada **só acompanha** (`follow`) e nunca
    inicia o comando. Com `false`, ela **repete o início com o mesmo `jobId`**: o host inicia o comando que nunca chegou e
    ignora o pedido se o job já rodou ou está rodando.
  - **Fim desconhecido** (`outcomeUnknown`: início sem resposta do host, prazo vencido ou pasta do job sumida): não é falha do
    build, não aciona a correção do agente, e o job e a pasta dele são preservados. Sem confirmação do início, o app o repete
    até 3 vezes; depois, a retomada automática volta à espera e as demais execuções param com o motivo, e **Reconectar**
    confere o mesmo build. Depois de um envio incerto (nesta tentativa ou antes da queda, `maybeStarted`), uma recusa do reenvio
    também conta como fim desconhecido: ela não prova que o primeiro envio não rodou.
  - **Parar:** antes de cada envio (inclusive a repetição por shell ou conexão perdida), `beforeStart` confere no banco se surgiu um Parar desde o começo do turno (gravado antes de
    o turno ser abortado), e o executor confere o cancelamento de novo com o canal pronto. Cancelado, nada é enviado, e o
    job do mesmo id é encerrado no host, ou fechado antes de começar se o envio ainda não chegou.
- **Registro** (`agentic_builds`, `server/build-logs.ts`): um documento por build com número, status
  (`running`/`succeeded`/`unhealthy`/`failed`/`interrupted`), método, porta, máquina local, comandos
  executados e o log (teto de 2 MB guardando o final). O log é gravado em lote (1 s) e é **melhor
  esforço** (falha no registro nunca derruba o build). Build "em andamento" sem turno vivo no processo
  aparece como **Interrompido**. Excluir a mesa apaga os builds.
- **Aba "Build (N)"** (`BuildLogView`/`BuildLogPanel`): aparece depois do primeiro build, entre Plano e
  Adversário; linha de resumo (status, porta, "GitHub Action"/"Máquina local", fim, mensagem), seletor
  dos builds no padrão das abas Plano/Adversário (mais recente por padrão), terminal xterm
  (`IntegrationConsole`, com busca) e aviso quando a conexão do log cai. APIs:
  `GET /api/agentic/workbenches/[id]/builds` e `GET …/builds/[buildId]/log` (NDJSON: `snapshot`,
  `append` com `offset`, `status` e `ping` a cada 15 s).

## Backup do MongoDB da prévia (OPE-54 · opcional pela OPE-72)

Antes de publicar a prévia, o agente cria um **dump do banco MongoDB do próprio projeto** (não o do
Opex) e a mesa só conclui depois de removê-lo. Pipeline: `preview-backup.ts` (caminhos puros),
`server/preview-backup.ts` (reserva e conferência) e os prompts de build/limpeza.

- **Execução opcional por central** (`environment.backupDatabase`, aba **Ambiente**, padrão **ligado**):
  desligada, a prévia sobe **sem dump** — para projetos que não têm banco de dados, em que a etapa
  falhava por não haver o que copiar. O valor vive no schema da central (`centralConfigSchema`), é
  salvo como o resto da configuração (auditoria + Pusher) e `parseCentralConfig` mantém centrais
  antigas com o backup **ligado** (compatibilidade).
- A opção é **efetiva por tentativa** (`previewBuild.dumpRequired`): desligá-la não altera o turno que
  já está rodando; **Tentar novamente** depois de desligar reaproveita a configuração salva e sobe a
  prévia sem o dump (destrava a retentativa que falhava por falta de banco).
- **Desligada no modo remoto**: a pasta do ciclo continua sendo reservada porque é nela que ficam o
  estado da tentativa (`remote-preview-<tentativa>.json`), os artefatos e o `flock`; o que sai é a
  **exigência** do arquivo — `scripts/preview-github.ts` só rejeita o dump ausente/vazio quando
  `dumpRequired` não é `false` (estado gravado por versão anterior, sem o campo, continua exigindo).
  Projetos já instalados precisam reaplicar a skill `setup-preview-workflow` para receber o script
  atualizado — sem ele, a prévia remota com o backup desligado continua falhando por dump ausente.
- **Limpeza independente da opção**: um backup já registrado (ligado em um ciclo anterior) continua
  sendo removido na conclusão/exclusão, e a reserva anterior é preservada nas retentativas mesmo com a
  opção desligada.
- **Caminho reservado antes do build**: ao iniciar o turno de build (`startBuildTurn`), a mesa
  reserva uma pasta exclusiva do ciclo em `<pasta dos worktrees>/.opex-backups/<código>/<ciclo>/`
  (`previewBackup` na mesa: `dir`, `path`, `createdAt`) e o turno de preparo do build manda criar o dump ali
  como arquivo único (`mongodump --archive ... --gzip`), limitado ao banco do projeto (o da configuração do repositório; quando é o
  mesmo banco do Opex, como na central do próprio Opex, o dump é desse banco, sem pedir confirmação) e **sem
  imprimir credenciais**. A pasta fica **fora do worktree**, então nunca entra em commit nem é
  derrubada pelo `git worktree remove`. Com o backup desligado no modo **local** a reserva é
  dispensada (a mesa fica sem `previewBackup` e conclui sem etapa de limpeza).
- **Primeiro dump preservado**: retentativas do build e correções da prévia **reutilizam** o arquivo
  já criado (o prompt manda reutilizar quando existir; só cria quando não há nenhum). Reabrir a mesa
  zera a reserva, então o próximo build começa um **ciclo novo** (pasta nova).
- **Conferência no servidor**: ao fim do turno de preparo (antes de o app rodar o build), o Opex confere na máquina do OpenCode
  (`runOpencodeShell`, `test -s`) que o dump existe e não está vazio; sem ele o build **falha** — a
  prévia não vale sem backup. O bloco JSON do agente não basta.
- **Remoção na conclusão**: a etapa `finishing` sempre inclui a remoção do backup (mesmo com a
  limpeza de ambiente desligada na central) e a mesa **só conclui** (`done`) depois de confirmar
  (`test ! -e`) que o arquivo não existe mais. Enquanto o arquivo existir, a etapa falha e a mesa
  oferece **Tentar novamente**; se a limpeza não puder nem começar, a mesa com backup fica em
  `finishing` (não conclui).
- Mesas abertas antes desta funcionalidade (sem `previewBackup`) seguem concluindo sem backup.
- A **exclusão da mesa** (OPE-68) roda a mesma limpeza e remove o dump antes de apagar o registro
  (ver "Excluir mesa"); abandonar a mesa (deixá-la parada) não remove o dump.

## Central de desenvolvimento (`/desenvolvimento/[tarefa]`)

- Item próprio no menu. A **central selecionada vive no `localStorage`**
  (`opex:dev-center-central:v1`) e a **tarefa na URL** (`/desenvolvimento` sem tarefa,
  `/desenvolvimento/[tarefa]` com a mesa aberta). A central efetiva é a do projeto da tarefa
  aberta, senão a salva, senão a primeira; trocar de central limpa a tarefa da URL. A **escolha feita
  no seletor tem prioridade** sobre a central do projeto da tarefa até a tarefa sair da URL: a central
  escolhida fica salva e a tarefa é limpa (o guarda evita que a central da tarefa regrave por cima a
  escolha no render intermediário entre a troca e a navegação). Duas colunas:
  **Tarefas do projeto** | **Mesa de trabalho**. No **celular** (`< lg`) só um painel aparece por
  vez: a lista quando não há tarefa aberta; a mesa quando há, com o **Voltar para tarefas** como
  botão de ícone na linha do cabeçalho da mesa (ou numa linha própria antes de abrir a mesa e no erro).
  A altura da central é sempre delimitada pela área visível (`useScrollViewportHeight`), inclusive
  no celular, para a saída da IA rolar por dentro e o botão **Ir para o final** aparecer; no celular,
  com o teclado virtual aberto (no campo da mesa ou na busca da lista), a altura desconta o que o
  teclado cobre (`useKeyboardInset`). Como a mesa e a coluna Tarefas se organizam no celular está em
  "Mesa no celular (OPE-166)" e "Coluna Tarefas no celular (OPE-166)".
- No **desktop** (`>= lg`), o topo da coluna de tarefas traz, de cima para baixo: o **título "Tarefas"** com a contagem e a
  **área de filtros recolhível** (`CollapsibleTaskFilters`, mesmas peças do `ListFilters` de /tarefas
  em `src/components/list/CollapsibleFilters.tsx`, sem botão de limpar). Ela **começa recolhida** a
  cada carregamento (o estado não é salvo; trocar de tarefa ou central o mantém) em no máximo duas
  linhas: "FILTROS" com o chevron e, abaixo, numa linha só, os chips dos filtros fora do padrão
  (`activeDevCenterFilterChips`, `dev-center-filter-chips.ts`; no máximo 2 + "+N" com o restante na
  dica) ou "Nenhum filtro ativo · clique para filtrar". Chips: **Projeto** (só com uma central
  escolhida; o × volta para "Todos os projetos"), **Só mesas ativas**, **Colunas** (só quando restringe;
  nenhuma marcada = "Colunas: nenhuma"; o × volta para todas), **Estado** e **Busca**; o × remove só
  aquele filtro sem expandir. Clicar em qualquer ponto da linha do título (título ou resumo) ou no
  chevron expande e recolhe (altura animada com Framer Motion; mesmo `toggle` de `useFiltersCollapse`). A coluna não tem o painel **Quota do OpenCode**: desde a OPE-228
  ele fica só no item "Servidor e quota" da barra lateral (ver `modules/opencode-quota.md`). Expandida, a área mostra os filtros: a
  chave **"Só mesas ativas"** (`Switch`, `ActiveWorkbenchSwitch`, linha inteira — o primeiro filtro); o
  **seletor da central** (`SearchPicker`/`CentralPicker`) ocupando a **linha inteira** — o gatilho
  mostra o **repositório do GitHub** (`GithubRepoLabel` — avatar + `owner/repo` + cadeado) e a lista
  é buscada por nome/projeto; a **busca por código/título**; e o **filtro de colunas**
  (`CadastroMultiSelect`) também em linha inteira; por fim a lista. A engrenagem à direita de
  **Tarefas** abre a configuração da central selecionada; em **Todos os projetos**, abre diretamente
  a subaba **Centrais de desenvolvimento** de `/integracoes/ia`. O avatar real vem do índice de
  repositórios do GitHub (`RepoIndexProvider`, montado no layout de `/desenvolvimento`); sem token,
  cai na inicial.
- Navegar entre tarefas ou centrais **não** anima nem remonta a página inteira (`/desenvolvimento`
  está em `PERSISTENT_PAGE_HREFS` da casca e a central é renderizada pelo layout de
  `/desenvolvimento` — `DevCenterRoute` lê a tarefa por `useParams`; as páginas retornam `null`):
  as colunas ficam paradas (rolagem e filtros mantidos)
  e só o que mudou faz um fade curto — a mesa ao trocar de tarefa, a lista de tarefas ao trocar de
  central (Framer Motion, sem deslocamento com movimento reduzido).
- **Troca de mesa instantânea (OPE-188)**: o painel da mesa remonta só pela **tarefa** (a central
  resolvida depois, em "Todos os projetos", não remonta) e **não espera** a saída da mesa anterior: a
  nova entra na hora com fade de 0,15 s. No `WorkbenchPane`, o skeleton sai sem espera (as demais
  trocas de visão animam a saída). A mesa vem do cache da query (`by-task`) e a saída do cache da
  timeline (ver "Saída ao vivo"), então voltar a uma mesa já vista mostra tudo na hora e atualiza por
  trás. **Pré-busca:** parar o mouse (120 ms) ou focar uma tarefa com mesa na coluna Tarefas busca a
  mesa (`usePrefetchWorkbench`, respeita o `staleTime`; o stream não é pré-buscado).
  **Consultas secundárias da mesa não foram adiadas (decisão registrada):** forks, builds, agendamento do
  PR, detalhe da tarefa e arquivos disparam juntos na montagem, em paralelo com o stream, e nenhum
  deles bloqueia o primeiro conteúdo (o skeleton espera só o `by-task`; a Saída espera só o stream ou
  o cache). Adiá-las atrasaria os rótulos das abas (`Forks (N)`, `Build (N)`) sem ganho medido. Medição
  (26/11/2026, mesa de 5,4 MB / 4.603 eventos / 1.347 itens, localhost): `by-task` 16 ms; `reset` 15 ms;
  histórico inteiro 266 ms em 153 pedaços. O gargalo era o navegador: desenhar os 1.347 itens custa
  ~200–250 ms (`renderToStaticMarkup`) e o código antigo redesenhava a lista inteira a cada pedaço;
  a janela virtual custa ~3 ms. O stream sai sem compressão (5,4 MB; ~1,36 MB com gzip) — pendência
  fora desta tarefa (o gzip precisaria de flush por linha para não segurar o ao vivo).
- **Tempo real (OPE-124)**: a Central se atualiza sozinha, sem recarregar e sem polling. `DevCenterPage`
  monta `useAgenticRealtime` (`agentic-updated` → consultas `["agentic"]`: mesas, fila e mesa aberta;
  `tasks-updated` → fila) e `useTasksRealtime` (`tasks-updated` → lista de tarefas e detalhe das
  tarefas afetadas; `task-columns-updated` → quadro e lista), todos em `private-app`. Assim, uma
  tarefa criada ou movida para a fila do Opencode (rotina, Agente Opex, API, outra aba) aparece na
  lista, e abrir, avançar ou excluir uma mesa reflete na hora. Ao voltar de uma queda de conexão,
  `useRealtimeConnection` (aviso `RealtimeStatusBanner`) refaz as consultas ativas. **Por que Pusher e
  não SSE:** os eventos já são publicados pelo servidor em todos esses gatilhos, o canal privado tem
  autenticação e contagem de referências e a reconexão com nova busca já existe; SSE exigiria um
  endpoint e um barramento novos só para avisar "algo mudou" (o NDJSON fica para a saída ao vivo do
  agente).
- A coluna **Tarefas** tem **largura fixa de 340 px** a partir de `lg` (a mesa fica ao lado, no
  espaço restante); abaixo de `lg` as colunas ficam empilhadas e a coluna ocupa a linha inteira.
- Tarefas: do quadro local filtradas pelo projeto da central (sem arquivadas), ordenadas pela
  ordem do quadro; filtros de **nome** (código/título, sem acento) e **coluna**, persistidos em
  `localStorage` (`opex:dev-center-filters:v1`), sem botão de restaurar na própria coluna (limpar
  pelos filtros persistidos, pelo `localStorage` ou pelo "Limpar filtros" do estado vazio). Lista
  virtualizada, com a altura de cada linha
  medida dinamicamente; cada item (`TaskRow`, OPE-100, port do MT-31) tem na **primeira linha** o
  bullet da coluna do quadro (dica do Radix com o nome da coluna; o nome **não** é repetido em
  texto), o código e os selos da mesa; abaixo, a **linha do projeto** em negrito: o repositório
  (`org/repo`) da central ou da tarefa e, sem repositório, o nome do projeto (`taskProductLabel`,
  `dev-center-product.ts`), na **cor da central** (`config.color`, `productColorClass`; sem cor =
  neutra); depois o título e, **abaixo dele, o resumo (`summary`) da tarefa**
  quando houver (texto discreto, com o texto completo na dica e limitado a 2 linhas). O carregamento
  usa `TaskRowSkeleton`, com as mesmas classes do item. Cada tarefa
  mostra a etapa da mesa ou, sem mesa, a posição na fila ("Na fila · #N"). Quando a mesa está
  **parada aguardando o
  usuário**, o item mostra um **warning** (ícone de alerta, com o motivo na dica): revisão do plano,
  aprovação da prévia, revisão/merge do PR, "mudanças pedidas no PR", permissão ou pergunta
  pendente do agente, falha/interrupção (regra `workbenchUserWaitReason`; o chip de etapa deixa de
  pulsar quando o agente não está executando). Mesa **na fila do build** mostra a fila e mesa
  **concluída** não gera warning.
- Tarefa sem mesa: o estado inicial mostra o **código e o título** da tarefa e as abas **Descrição** e
  **Especificação** (`StartTaskBlock`; a especificação técnica salva ou o estado vazio), as chaves
  **Gerar prévia** (ligada = Publicar prévia; desligada = PR automático, ver "Fluxo da mesa") e **Gerar
  plano após refinar** (OPE-137) — as duas com a herança da central (`InheritedToggleCard`: "Seguindo o
  padrão da central: …" ou "Escolhido só para esta tarefa …" e **Usar padrão da central**) — e um campo
  opcional de **Informações adicionais** (enviadas no primeiro prompt, junto da tarefa, e exibidas como
  mensagem do usuário na saída). Na mesma linha, à esquerda do **Abrir mesa e gerar o plano**
  (Ctrl+Enter), fica **Refinar tarefa** (ver "Refinamento na mesa"). Os dois botões ficam bloqueados com
  o motivo na dica (`ReasonButton`; regras puras `openPlanBlockReason`/`startRefineBlockReason`) quando
  indisponíveis, com a central desativada, com a tarefa de outro projeto ou com anexos enviando; o
  **Abrir mesa** também com um refinamento não concluído, e o **Refinar** com o Agente Refinador
  indisponível. Em fila, mostra a posição e abre ao liberar a vaga.
- Página da tarefa: botão de ícone **Mesa de trabalho** leva à mesa; com mesa, assume a cor da
  etapa e a dica mostra o chip da etapa.

## Aviso ao dono (OPE-286)

Quando a mesa passa a esperar o dono, os dispositivos com as notificações ativas recebem um aviso, uma vez por pedido. A
observação lê o estado salvo a partir de `publishAgentic` e da rotina `agentic-queue-pump`, sem alterar a mesa. Etapa nova que
espera o dono precisa de texto em `workbenchWaitingReason`. Ver `push-notifications.md`.

## Mesa no celular (OPE-166)

Decisão do dono na OPE-166 (plano v1, opção B): **barra de ações fixa no pé da mesa + folha "Mais ações"**,
valendo para **tudo abaixo de `lg`** (celular e tablet, o mesmo divisor da central; sem leiaute
intermediário). Em `>= lg` a mesa continua igual. A escolha do leiaute é feita em JS por
`useCompactWorkbench` (`(max-width: 1023px)`; sem `matchMedia` — SSR e testes — vale o desktop).

- **Descritor único dos botões** (`src/features/agentic/workbench-action-items.ts`, puro):
  `workbenchActionItems` monta a lista (Abrir fork primeiro, depois as ações da etapa, sem
  `open-preview`/`rebuild-preview` e sem as decisões do adversário) com rótulo completo e compacto,
  dica, variante, **motivo do bloqueio** e `title`. A linha do desktop (`WorkbenchActionButton`) e o
  dock do celular renderizam da mesma lista. Os avisos de estado (erro, reconexão, vaga, PR
  acompanhado, conflitos, CI, merge, fila do build) saem de `workbenchNotices`
  (`workbench-notices.ts`).
- **Dock** (`mobile/MobileActionDock`): **Mais ações** (ícone, 44 px) e o **botão principal** ocupando
  o resto da linha, sempre no mesmo lugar. A escolha (`dockLayout`): pedido do agente esperando →
  **Responder pedido** (ou **Responder pedidos (N)**); bloqueio do adversário → **Decidir revisão**;
  senão a primeira de `DOCK_PRIMARY_PRIORITY` (Implementar, Aprovar, Tentar novamente, Reconectar,
  Descrever as mudanças, Reabrir, Cancelar espera, Parar, Solicitar correção, Solicitar correção do
  plano). Sem nenhuma (ex.: PR aberto parado), o **Mais ações** ocupa a linha. Com o botão principal
  bloqueado (ex.: anexo subindo no Implementar, outra ação em andamento), o motivo aparece em texto
  logo acima do dock. Com o campo de
  correção ou de fork aberto o dock some (o campo tem Cancelar/Enviar), como a linha do desktop.
- **Folha "Mais ações"** (`mobile/ActionSheet`, `Sheet` do shadcn vindo de baixo, até 85% da altura):
  **Ações da etapa** (as demais do descritor, com o motivo do bloqueio **em texto** — no toque não há
  dica — e **Revisão adversária** na revisão que falhou), **Prévia e PR** (Abrir prévia, Abrir PR,
  chave **Gerar prévia** com a explicação e **Gerar nova prévia** com o motivo do bloqueio),
  **Modelo** (o mesmo controle "Modelos por etapa") e **Mesa** (**Concluir mesa…**, **Definir
  etapa…** e **Excluir mesa**, com as mesmas confirmações; `WorkbenchManage`). Escolher um item
  sempre fecha a folha, inclusive os links.
- **Pedidos do agente** (permissões e perguntas): no celular saem de baixo da saída e vão para a folha
  **Pedidos do agente**, que **abre sozinha** quando chega um pedido novo e fecha quando não há mais.
  Os botões da permissão dividem a linha em três (alvo de 40 px, `PermissionCard`).
- **Bloqueio do adversário**: os achados, a orientação e Corrigir / Revisar de novo / Seguir mesmo
  assim (`AdversarialActions`) ficam na folha **Revisão adversária**.
- **Avisos**: uma linha só acima do dock com o mais importante (erro em destaque) e "+N"; o toque
  expande o texto completo e os demais (`StatusNoticeLine`). A explicação do **Reconectar** entra no fim
  dessa lista.
- **Campos**: **Informações adicionais** (Plano pronto e Especificação pronta) começa recolhido num
  botão; o campo continua montado (oculto), então a **citação de linha** cai nele e ele abre sozinho
  ao ganhar texto ou anexo. O **chat durante a execução** é uma linha com **Enviar** ao lado, que
  cresce ao focar. O campo de correção usa 3 linhas. Esses campos continuam na mesa no celular (OPE-245, D2:
  sem hover, os popovers dos botões são só do desktop), com o mesmo rascunho no navegador (`useWorkbenchDraft`).
- **Cabeçalho**: duas linhas — **Voltar para tarefas** (ícone), código, etapa, "ao vivo" e o título;
  **Abrir prévia** e **Abrir PR** viram ícones e branch, worktree, porta e custo ficam atrás de
  **Detalhes da mesa**. O menu **Mais ações** do cabeçalho e o **Excluir mesa** saem do cabeçalho
  (estão na folha); "Excluindo…" continua visível.
- **Etapas**: no lugar da trilha, uma linha "Etapa N de M · Nome" com barra de progresso
  (`compactStepPosition`; mesa concluída conta como o último passo).
- **Card**: sem borda, fundo e cantos, ocupando a largura toda (anula o `px-4 md:px-6` do `<main>`;
  `WORKBENCH_CARD_CLASS`). O skeleton de carregamento da mesa segue a mesma estrutura (cabeçalho,
  etapas, abas, saída e o dock no celular / a linha de botões no desktop).
- **Refinamento** (`RefinementActionBar` → `mobile/RefinementMobileBar`): o dock tem **Encerrar
  refinamento**, **Gerar plano** ou **Cancelar espera**; Parar/Continuar, Reconectar, Recomeçar,
  Continuar refinamento, **Gerar plano após refinar**, o modelo e os itens da mesa vão para a folha.
  As perguntas do Agente Refinador continuam abaixo da saída: são a própria conversa do refinamento.
- **Fork** (`ForkActionBar` → `mobile/ForkMobileBar`): o dock tem o primeiro botão de destaque
  (**Enviar**, **Tentar novamente** ou **Integrar fork**); Abrir fork, Pausar, Parar, Retomar,
  Descartar, o **Modo** e os **Modelos** vão para a folha do fork. O seletor de forks ocupa a largura
  toda.
- A aba **Aprendizado (N)** (Agente Mentor, OPE-165) aparece no celular e no desktop como as demais: só
  quando a mesa tem ao menos uma execução do Mentor (depois da conclusão). No celular o painel e o card de
  cada execução usam espaçamento menor e os chips (tipo de conclusão, tentativa, duração) descem para uma
  linha própria abaixo da data.
- Pendente de conferência no aparelho: teclado virtual (iOS) e a altura real da saída.

## Coluna Tarefas no celular (OPE-166)

Segunda rodada da OPE-166 (plano v2, aprovado pelo dono): a coluna **Tarefas** de `/desenvolvimento` segue
o mesmo modelo da mesa — **tudo abaixo de `lg`**, escolhido em JS por `useCompactWorkbench`, com folhas que
sobem de baixo (`ActionSheet`). Em `>= lg` a coluna continua igual (seção acima). Nenhuma consulta ou evento
muda: só a apresentação.

- **Casca**: sem borda, fundo e cantos, na largura toda, como a mesa (`DEV_CENTER_PANE_BLEED_CLASS` em
  `components/dev-center/pane-classes.ts`, que também compõe `WORKBENCH_CARD_CLASS`; o `max-lg:w-auto` dela
  anula o `w-full` da coluna, senão a margem negativa só deslocaria o painel). O skeleton do celular usa a
  mesma classe e as classes do topo (`mobile/header-classes.ts`).
- **Topo** (`mobile/TasksMobileHeader`): "Tarefas N" com dois botões de 40 px — **Filtros** (selo com o
  número de filtros fora do padrão) e **Configurar central** (sem botão nem folha da quota desde a OPE-228:
  a quota fica no "Servidor e quota" do cabeçalho do app); abaixo, a **busca sempre à vista**; e, só quando há filtro fora
  do padrão, os **chips** removíveis numa linha que rola na horizontal. A busca não vira chip nem conta no
  selo (tem campo próprio; `mobileFilterChips` em `dev-center-mobile.ts`).
- **Folha "Filtros"**: os mesmos componentes do desktop (**Só mesas ativas**, **Central**, **Colunas**,
  **Estado da mesa**) e, no pé, **Ver N tarefas**, que fecha a folha. Sem "Limpar filtros" (igual ao
  desktop; o estado vazio da lista tem o seu).
- **Linha da tarefa** (`TaskRow` com `compact`): no toque não há dica, então o **motivo da espera** aparece
  em texto abaixo do código e o **nome da coluna** entra na linha do projeto ("Opex · Em andamento").
- **Voltar da mesa**: a coluna fica escondida enquanto a mesa está aberta e perde a rolagem; ao reaparecer,
  a lista rola até a tarefa que estava aberta, centralizada (`activeTaskIndex` +
  `virtualizer.scrollToIndex`).
- **Skeletons**: o carregamento das centrais mostra no celular o formato do topo novo
  (`mobile/TasksPaneMobileSkeleton`); a linha de carregamento ganha a linha do motivo.

## Refinamento na mesa (OPE-137)

A mesa ganha a etapa **Refinamento** antes do **Plano**, com dois status: **Refinando** (`refining`,
ocupa vaga como Planejando — `RUNNING_STAGES`) e **Especificação pronta** (`spec_ready`, não ocupa
vaga como Plano pronto — `SLOT_EXEMPT_STAGES`). O passo "Refinamento" só aparece na trilha das mesas
que passaram por ele (`refinementPhase`). A conversa é a do **Agente Refinador** da tarefa — **um único
refinamento por tarefa**, o mesmo da aba "Especificação técnica" (`modules/refinement.md`): a mesa não
copia nada, mostra e coordena o mesmo `task_refinements` (vínculo pelo `taskId`; `refinementId` e as
contagens `refinementPending` são só espelhos para a lista e o apontamento).

```
(sem mesa) ─ Refinar tarefa ─┬─ refinamento concluído → spec_ready (sem precisar de vaga)
                             ├─ sem vaga → fila da central (coluna da fila) → refining ao liberar
                             └─ com vaga → refining
refining ─┬─ concluído + "Gerar plano após refinar" desligado → spec_ready (visão troca para Especificação)
          ├─ concluído + ligado (lido nesse momento) → planning (como "Gerar plano" sem informações)
          ├─ Encerrar refinamento → spec_ready (mesmo sem especificação)
          └─ terminou sem especificação (após as consolidações) → continua em refining com o aviso
spec_ready ─┬─ Gerar plano (informações adicionais + anexos) → planning
            ├─ Continuar refinamento → refining (mesma conversa)
            └─ Recomeçar → refining (conversa nova)
```

- **Refinar tarefa** (`POST /api/agentic/workbenches/refine`, `refineWorkbench` → `openRefinementInCentral`,
  serializado por central): sem refinamento, começa um com o texto e os anexos no primeiro prompt
  (`buildRefinementPrompt` + seção "Informações adicionais do dono"); com um não concluído, continua a
  **mesma conversa** (parado → turno de retomada com o texto; rodando → o texto vai pelo chat ao vivo e,
  com o chat desligado, o botão fica bloqueado com o motivo). O campo é limpo. Com o refinamento já
  concluído, abre em "Especificação pronta" e o texto passa para o campo do "Gerar plano" (rascunho só
  da aba, `start-draft.ts`; os anexos seguem pela mesma fila `start:<tarefa>`). As escolhas de "Gerar
  prévia", "Gerar plano após refinar" e dos modelos valem para a mesa inteira. Se o refinamento não
  puder começar, a abertura é desfeita.
- **Sem vaga** (decisão D1 do plano): a tarefa vai para a **coluna da fila** da central e o pedido
  (texto, anexos e modelos) fica em `task_refinements.queuedStart` — nenhum turno começa. Os anexos
  ficam com o dono provisório `refinement:<id>` (fora da limpeza dos pendentes) e passam para a mesa ao
  abrir (`transferAgenticFiles`). Sem coluna de fila configurada, recusa com `CENTRAL_BUSY`.
- **Abrir mesa e gerar o plano** com refinamento não concluído (inclusive o que aguarda vaga) é
  recusado com `REFINEMENT_IN_PROGRESS` ("Há um refinamento em andamento. Continue-o pelo Refinar
  tarefa ou encerre-o."), na tela, na rota e na ferramenta `start_workbench` do Agente Opex. Concluído
  ou inexistente, segue o fluxo de sempre.
- **Fila da central / coluna Opencode** (`startWorkbenchFromQueue`): tarefa com refinamento não
  concluído abre em "Refinando" (consumindo `queuedStart`); sem ele, no planejamento.
  `REFINEMENT_UNAVAILABLE` não trava a fila (a tarefa é pulada).
- **Estado da mesa** (`applyRefinementState`, chamado por `refinement-stage.ts` em série por central a
  cada mudança do refinamento — nunca aguardado, porque pode vir de dentro de um `runInCentral`): o
  status espelha o do refinamento e a decisão olha o **estado final** (um turno recuperado pela
  reconexão também avança). "Gerar plano após refinar" só dispara com a especificação salva
  (`resolved`); encerrado vai sempre para "Especificação pronta".
- **Barra em "Refinando"** (`RefinementActionBar`): Parar/Continuar, Reconectar (mesmo ciclo
  automático), Recomeçar (confirmação), **Encerrar refinamento** (confirmação "Encerrar o refinamento?
  O agente para e a especificação já salva é mantida. Você pode refinar de novo depois."), o switch
  **Gerar plano após refinar** (`PUT /api/agentic/workbenches/[id]/refinement-plan`, só em Refinando) e
  o seletor de modelos com o papel **Modelo do Refinamento**. Essas ações vão às rotas do refinamento
  (a vaga já está ocupada). As perguntas e permissões ficam abaixo da saída; o chat ao vivo segue a
  opção de hoje.
- **Barra em "Especificação pronta"**: **Gerar plano** (`generate-plan`, com informações adicionais),
  **Continuar refinamento** (`continue-refinement`) e **Recomeçar** (`restart-refinement`) — ações da
  mesa que respeitam a vaga (`launchOrQueue`/`pendingTurn`, rótulos "Gerar o plano", "Continuar o
  refinamento", "Recomeçar o refinamento"). Com o Agente Refinador indisponível, Continuar e Recomeçar
  ficam bloqueados com o motivo; Gerar plano continua.
- **Sessão do OpenCode**: enquanto a mesa está no refinamento, a sessão do refinamento **não** é
  excluída ao concluir (o "Continuar refinamento" retoma a mesma conversa). Ela é excluída
  (`releaseRefinementSession`, mesma regra de exclusão pendente/`agentic-queue-pump`) quando a mesa vai
  para o planejamento, é concluída ou é excluída. Refinamento concluído só na página da tarefa, sem
  mesa, mantém o comportamento de antes.
- **Modelo do Refinamento**: papel `refinement` em `WORKBENCH_MODEL_ROLES` (`WORKBENCH_MODEL_ROLE_INFO`),
  com base no modelo da aba **Agente Refinador** (origem `refiner`, "do Agente Refinador"); a troca vale
  só para a mesa (`modelOverrides.refinement`, aplicada a cada turno do refinamento). Instruções, skill e
  agente continuam os do Agente Refinador. O DTO só traz o papel enquanto a mesa está no refinamento.
- **Central**: `environment.planAfterRefinement` (switch "Gerar plano após refinar" ao lado de
  "Publicar prévia"), **desligado** nas centrais novas e existentes; a tarefa pode escolher
  (`DevTask.planAfterRefinement`, `null` = herda; auditoria `planoAposRefinar`).
- Apontamento de horas (decisão D2): "Refinando" com o agente rodando conta como o Planejando (o turno
  vivo é o do refinamento — `activeRunId`). "Definir etapa" fica bloqueado em "Refinando". Filtro
  **Refinamento** na lista da Central (`refining` + `spec_ready`).

## Mesa de trabalho (`agentic_workbenches`, uma por tarefa)

Uma **única sessão do OpenCode** do início ao fim (criada no diretório da central); cada etapa é
um **turno** em que o app troca agente/modelo (`switchAgent`/`switchModel`) e envia a mensagem da
etapa (`prompts.ts`). Os turnos rodam **em segundo plano no servidor** (`workflow.ts` +
`runner.ts`): fechar a tela não para a IA.

```
planning ─► (plan_triage ─►)? plan_review ─┬─ Solicitar correção do plano → planning
                                           ├─ Implementar (prévia Local) → implementing → (sentinel_review ─►)? build_queued → building → preview
                                           ├─ Implementar (prévia GitHub Action) → implementing → (sentinel_review ─►)? building → preview
                                           └─ Implementar (fluxo PR automático) → implementing → (sentinel_review ─►)? opening_pr → pr_open
plan_review ─► Aplicar decisões e revisar o plano → planning (texto vai ao planejador)
sentinel_blocked ─┬─ Aprovar e seguir → (adversarial_review) | build/PR
                  └─ Enviar decisões ao planejador → planning → plan_triage → …
preview ─┬─ Solicitar correção → planning (texto vai ao planejador)
         ├─ Gerar nova prévia → build_queued/building → preview (código atual, sem replanejar)
         └─ Aprovar e abrir PR → opening_pr → pr_open
pr_open ─┬─ comentário novo (conversa/linha) ou revisão com "@opex" → planning (automático)
         ├─ revisão "pediu mudanças" com texto → planning (automático)
         ├─ revisão sem texto → changes_requested (usuário descreve) → planning
         ├─ merge bloqueado por conflito → resolving_conflicts (automático) → pr_open
         ├─ CI falho (todas as verificações terminadas) → fixing_ci (automático) → pr_open
         ├─ merge automático (se ligado na central) → merging_pr → deleting_pr_branch → finishing (limpeza) → done
         │    └─ merge recusado por conflito → resolving_conflicts (automático, OPE-266) → pr_open
         ├─ merge → finishing (limpeza) → done
         └─ fechado sem merge → aviso (uma vez)
done → Reabrir mesa (texto ao planejador) → planning
qualquer etapa (exceto done) → Definir etapa (manual, com motivo) → plan_review | preview | pr_open | changes_requested | done (Concluir sem PR)
```

`(…)?` = só com o Agente Sentinela aplicado (OPE-232, `modules/sentinel-agent.md`): a triagem entra
depois do planejamento e a conferência de desvios depois da implementação, antes do Adversário.

- `runState`: `idle` | `running` | `failed` | `interrupted`. Ações por etapa em
  `workbenchActions` (mesma regra na tela e nas rotas): executando só **Parar**; falha/interrupção →
  **Reconectar** (acompanha a sessão existente **sem** reenviar mensagem — ver "Reconectar", com o
  ciclo automático 1 s→16 s quando a interrupção **não** veio de um Parar),
  **Tentar novamente** (reenvia a mensagem da etapa pedindo para retomar) e, depois do plano,
  **Voltar ao planejamento**.
- **Planejamento**: só leitura; o texto do turno vira uma nova **versão do plano** (com o pedido que
  a originou). A tarefa vai em Markdown (`buildTaskContextPrompt`, **sem cortes** — opção
  `fullText`) + link. As **Informações
  adicionais** informadas ao abrir a mesa são anexadas ao **primeiro prompt** (seção própria, sem
  virar o "pedido" da versão 1) e aparecem como mensagem do usuário na saída.
- **Implementação**: a branch (`branchNameFor`) e o caminho do worktree (`worktreePathFor`) são
  definidos pelo app; **a IA** cria o worktree a partir de `origin/<base>` (ou reutiliza), **move a
  sessão** com a ferramenta `session_move` do OpenCode, roda o preparo e implementa (commits locais,
  sem push nesta etapa; no modo remoto o turno Build publica a branch). Ao fim o app confere o diretório da sessão; se não moveu, move pelo cliente (aviso).
  Ao aprovar o plano (ação **Implementar**), o usuário pode anexar **Informações adicionais**
  opcionais (no desktop, no popover do botão Implementar — OPE-245; no celular, campo recolhível na mesa): elas são enviadas no prompt de
  implementação (seção própria do prompt) e aparecem como mensagem do usuário na saída — mesmo
  comportamento das informações informadas na abertura da mesa.
- **Revisão adversária (OPE-87)**: com o **Agente Adversário** ativo e a central no escopo, ao fim de
  toda implementação (`afterImplementation`) a mesa passa pela etapa `adversarial_review` (sessão nova
  do OpenCode, só leitura, contexto limpo) antes da prévia ou do PR; bloqueios voltam ao implementador
  (correção automática) ou param em `adversarial_blocked` (**Revisão bloqueou**: Corrigir, Revisar de
  novo, Seguir mesmo assim, saindo por `launchOrQueue` com as ações pendentes `adversarial-*`). Sem
  chat durante a revisão e sem Reconectar na revisão que falhou. Trilha com o passo "Revisão
  adversária" (`WorkbenchDto.adversarial`) e aba **Adversário (N)**. Ver `modules/adversarial-agent.md`.
  Com o **Agente Sentinela** aplicado, a implementação passa antes por `sentinel_review` e a desvio
  pendente para em `sentinel_blocked`: o Adversário só roda depois que o Sentinela aprova (ou no modo
  **Só sinalizar**). As correções do Adversário gravam `sentinel.nextScope = "fix"`, e a conferência
  seguinte do Sentinela avalia só o diff da correção. Ver `modules/sentinel-agent.md`.
- **Agente Sentinela (OPE-232)**: etapa `plan_triage` ("Triagem do Sentinela") entre o fim do
  planejamento e Plano pronto — divide o plano em itens, dá a nota de "quanto precisa do dono" e vira
  **cards de decisão** (aba **Sentinela (N)**, fim do plano na Saída da IA e na aba do plano);
  **Implementar** só com todas respondidas e iguais ao plano (D7 — 409 `SENTINEL_DECISIONS_PENDING` /
  `SENTINEL_DECISIONS_CHANGED`, com "Aplicar decisões e revisar o plano" para respostas diferentes);
  ao fim de cada implementação, `sentinel_review` confere o diff contra o plano aprovado e para em
  `sentinel_blocked` quando há desvio (D10 — "Aprovar e seguir" ou "Enviar decisões ao planejador").
  Falha do Sentinela nunca trava a mesa. Campo `WorkbenchDto.sentinel` (`applies`, `triage`, `review`)
  e eventos `sentinel-triage`/`sentinel-deviations` na Saída da IA (desde a OPE-249, os desvios são só um card curto
  de altura fixa com "Ver no Sentinela"; a lista fica na aba Sentinela). Ver `modules/sentinel-agent.md`.
- **Plano sem duplicata (D11, dono em 01/12/2026, revisão da prévia da OPE-232)**: no fim do planejamento
  (`afterTurn`), o plano só é gravado se a mesa ainda tem a quantidade de planos lida no **início** do turno
  (`updateOne({ _id, "plans.<n>": { $exists: false } }, { $push })`). Um segundo fechamento do mesmo turno — outra
  instância no mesmo banco, como produção e prévia — não grava a versão de novo, não muda a etapa e não dispara
  triagem nem arquiteto (log `warn`). Antes disso, a OPE-234 ficou com dois planos "v1" iguais.
- **Agente Arquiteto (OPE-105)**: o fim do turno de planejamento (plano pronto, mesa em
  `plan_review`) chama `onPlanReady` do arquiteto (`runAfterResponse`), que desenha a arquitetura da
  funcionalidade consolidando todos os planos da mesa, para a análise do plano. O **Implementar** grava
  `approvedPlanVersion` (histórico) e chama `onPlanApproved`, só a reserva: gera apenas se o plano ainda
  não tem diagrama gerando ou pronto. **Não é etapa**: não entra na trilha, não ocupa vaga, não
  publica na Saída da IA e nunca muda a etapa da mesa; a exclusão da mesa aborta a geração
  (`cleanupWorkbenchDiagrams`). Aba **Arquitetura (N)** depois de "Adversário (N)" e campo
  `WorkbenchDto.architect` (`applies`, `planVersion`: o plano mais recente). Ver `modules/architect-agent.md`.
- **Guia da entrega (OPE-282, OPE-285)**: `startDeliveryGuide` roda em segundo plano no início de `building` e de
  `opening_pr` e na versão publicada do plugin, e chama o agente **uma única vez por mesa** (`guideAutoRun`); nas vezes
  seguintes só confere a versão. No fim do build, com o PR aberto, o conflito resolvido ou o CI corrigido,
  `refreshDeliveryGuide` só confere se o guia ainda é o da versão, sem chamar o agente; outra geração é pedida pelo dono.
  Depois de o build passar, `trackPreviewVersion` grava em segundo plano a versão do código que ele comprovadamente usou (`previewFingerprint`; no
  plugin, a árvore das fontes publicadas, `plugin.previewTree`), fora do job, sem mudar o resultado nem segurar a mesa: o guia só oferece "Abrir na
  prévia" quando ela é a dele.
  Um agente só de leitura escreve o que mudou, onde encontrar e como conferir (aba
  **Entregue (N)**, depois de "Arquitetura (N)"). **Não é etapa** e nunca segura a mesa; a exclusão chama
  `cleanupDeliveryGuides`. Ver `modules/delivery-guide.md`.
- **Agente Mentor (OPE-165)**: chamado **só na conclusão** — `completeWorkbench` grava `done` e
  `completedAt` e, depois de concluir (sessão, forks e fila), chama `notifyMentorDone` → `mentorOnDone` em
  segundo plano, com o `completedAt` como chave de idempotência (uma execução por conclusão; reabrir e
  concluir de novo gera outra) e `completionKind` (`merge` ou `manual`). Turnos, chat ao vivo, revisões do
  adversário e feedback de PR não chamam mais o Mentor; exclusão, cancelamento e "Definir etapa" para
  outra etapa também não. A mesa nunca espera e uma falha dele não muda a etapa. Aba **Aprendizado (N)**
  depois de "Arquitetura (N)", com as execuções da mesa. Comportamento em `modules/adversarial-agent.md`,
  "Agente Mentor".
- **Fluxo da mesa (OPE-53 · padrão da central na OPE-79)**: o estado inicial da mesa traz a chave
  **Gerar prévia** (`ToggleCard`, situação "Ligada"/"Desligada") — **ligada = Publicar prévia**,
  **desligada = PR automático**. A escolha salva na hora na tarefa
  (`DevTask.agenticFlow`, ajustável por `PATCH /api/tasks/[id]`) e é copiada para a mesa ao abrir
  (`agenticFlow`; registros antigos caem em `preview`). **Sem escolha** na tarefa (`agenticFlow`
  `null`) vale o **padrão da central** (`environment.publishPreview`, aba Ambiente; ligado =
  `preview`, desligado = `auto_pr`), tanto na abertura manual quanto na automática pela fila — a
  linha abaixo da switch mostra se a tarefa está seguindo o padrão e o botão **Usar padrão da
  central** volta a herdar. Em **PR automático** a implementação vai **direto** ao PR (etapa
  `opening_pr`, turno encadeado na mesma sessão), pulando a fila do build, a prévia e a aprovação:
  nenhuma porta é reservada e a limpeza não derruba ambiente. A revisão do plano continua obrigatória
  nos dois fluxos e a trilha da mesa esconde o passo "Prévia" no PR automático.
- **Definir etapa / Concluir sem PR**: menu "Mais ações" do cabeçalho da mesa
  (`WorkbenchStageMenu`, oculto em Concluída e em exclusão) com **Concluir mesa…** e **Definir etapa…**,
  que abrem o `SetStageDialog` (etapa por `OptionTabs` + **motivo** obrigatório, 3–2000 caracteres,
  schema `setWorkbenchStageSchema`). Rota `POST /workbenches/[id]/actions/set-stage` `{stage, reason}` e
  ferramentas do Agente Opex `complete_workbench`/`set_workbench_stage` chamam a mesma
  `setWorkbenchStage` (`workflow.ts`): tela e agente produzem o mesmo resultado.
  - Etapas definíveis (`MANUAL_STAGES`) e regras (`manualStageBlock`, `logic.ts`; 409
    `WORKBENCH_INVALID_STAGE` com a mensagem): **Concluída** de qualquer etapa; **Plano pronto** exige
    plano; **Prévia pronta** exige `previewUrl`; **Mudanças pedidas** exige PR aberto. **PR aberto** exige
    PR aberto **ou** branch na mesa: sem PR registrado, o servidor procura no GitHub o PR aberto da branch
    (`discoverOpenPr`, `GET /repos/{repo}/pulls?state=open&head=owner:branch`), vincula-o (`pr`), avisa
    na saída, move a tarefa para a coluna do PR e registra `pr` na auditoria; sem PR aberto da branch →
    409 "Nenhum Pull Request aberto da branch … no GitHub" (sem mexer na mesa). Cobre o PR aberto pelo
    agente fora da etapa de abertura. A
    mesma etapa é recusada; mesa concluída só sai por **Reabrir**; mesa em exclusão → 409
    `WORKBENCH_DELETING`. Etapas de execução nunca são aceitas (400 no schema).
  - Mesa executando ou aguardando vaga: o turno é interrompido (`stopRequestedAt`, sem reconexão
    automática; espera até 30 s; build no GitHub Action tem a tentativa invalidada), o `pendingTurn` e a
    fila do build são descartados.
  - Auditoria `ATUALIZAR` com `etapaAnterior`, `etapaDefinida`, `motivo`, `manual: true` (e
    `turnoInterrompido`), aviso na saída com o motivo e log da central.
  - **Concluir** (`done`): grava `manualCompletion {reason, fromStage, at}` e aplica os **mesmos efeitos
    do merge** na tarefa (`applyDoneEffects`, compartilhado com `afterMerge`: coluna "Ao concluir" da
    central; falha só avisa). A limpeza remove **só o que a mesa registrou** (`cleanupTargets`, como na
    exclusão; prompt `cleanupPrompt` com `reason: "manual"`) — **inclusive o backup do MongoDB da
    prévia**, cuja remoção é conferida (`test ! -e`) antes de concluir; sem nada a limpar (ex.: Plano
    pronto) conclui na hora, sem turno. Com backup registrado e a limpeza impossível de iniciar (ex.:
    OpenCode fora do ar), a mesa fica em **Finalizando** com falha e **Tentar novamente** (não conclui
    com o dump no disco). Depois, a conclusão normal (`completeWorkbench`: sessão excluída, forks,
    fila). PR ainda aberto fica aberto no GitHub (aviso; o acompanhamento para). **Tentar novamente**
    numa limpeza manual refaz só os alvos registrados; **Reabrir** zera `manualCompletion`. A mesa, os
    planos, a saída e a auditoria ficam.
  - Etapa de espera: `stage` + `runState: idle`, sem efeitos na tarefa.
  - Tela: resposta otimista (`useSetWorkbenchStage`, "Concluindo" enquanto a conclusão roda) com
    reversão e toast em falha.
- **Gerar prévia (chave da mesa)**: com a mesa aberta, a chave **Gerar prévia** (`PreviewSwitch`, no
  canto esquerdo da barra inferior, depois do modelo em uso (texto + botão de configuração) e de um divisor vertical; rótulo à
  esquerda da chave, com a explicação na dica do rótulo) troca o fluxo **só desta mesa**
  (`agenticFlow` da mesa; a tarefa mantém o fluxo salvo) — útil, por exemplo, enquanto o PR é
  corrigido. Oculta em Finalizando e Concluída (409 na rota) e enquanto um campo de texto está aberto
  (ex.: Mudanças pedidas); disponível com o agente trabalhando. O fluxo é relido no fim de cada
  implementação e de cada build (`setWorkbenchPreview`, `workflow.ts`):
  À direita da chave fica o botão de ícone **Gerar nova prévia** (`rebuild-preview`): sempre visível,
  bloqueado com o motivo na dica (`rebuildBlockedReason`) com a chave desligada ou salvando, fora de
  **Prévia pronta** ou com outra ação em andamento. Em Prévia pronta (com ou sem endereço da prévia)
  reconstrói a prévia com o código atual do worktree pelo fluxo da mesa (`rebuildPreview`) — fila
  global do build no Local ou tentativa nova no GitHub Action, porta reservada, máquina da prévia e
  teste de saúde —, **sem replanejar e sem nova rodada do Agente Adversário** (o código não mudou);
  com a central no limite aguarda vaga como "Gerar a prévia". Resposta otimista (a mesa vai para a
  fila do build), auditoria (`novaPrevia`, `pedidoPor`) e aviso na saída.

  | Ao desligar com a mesa em | Efeito |
  |---|---|
  | Fila do build | sai da fila e já publica no PR (`opening_pr`: abre, ou atualiza e comenta o PR existente) |
  | Subindo a prévia (local ou GitHub; rodando, interrompida ou com falha) | o build é **cancelado na hora** (`skipBuildToPr`: turno abortado sem reconexão, tentativa remota invalidada) e a mesa publica no PR sem subir a prévia |
  | Prévia pronta | fica como está (aprovar/corrigir normalmente); vale na próxima implementação |
  | Outras etapas | vale no próximo fim de implementação |

  Com a chave desligada, a mesa nunca volta a subir a prévia sozinha: a vez dela na fila do build
  (`startBuildTurn`) e o **Tentar novamente** em "Subindo a prévia" publicam no PR (`opening_pr`).

  Ao **religar** com a mesa **parada em PR aberto**, gera a prévia do código atual na hora: no modo
  Local entra na fila do build → build → **Prévia pronta**; no modo GitHub o build remoto começa direto
  (aprovar atualiza o PR e volta a PR aberto). O build ocupa vaga: com a central no limite a mesa
  **aguarda vaga** com a ação **"Gerar a prévia"** (`pendingTurn.action = "generate-preview"`,
  cancelável; com a vaga, `startPendingTurn` a coloca no build em vez de lançar um turno). Nas outras
  etapas, religar vale na próxima implementação. Enquanto a mesa estiver na fila do build, no build ou
  em Prévia pronta, o **acompanhamento do PR fica pausado** (ele só olha mesas em PR aberto). Cada
  troca registra auditoria (`gerarPrevia`), publica no Pusher e avisa na saída; resposta otimista com
  reversão (`useSetWorkbenchPreview`).
- **Build Local**: ao fim da implementação a mesa entra na **fila global do build** (`build_queued`, ver
  acima) e só sobe quando não há outro build. A porta é reservada no banco (índice único) na faixa
  efetiva da central (a padrão global de Configurações Padrão, **5002–5998** por padrão, ou a própria,
  quando personalizada — `resolveCentralPorts`), pulando portas ocupadas no host
  (`allocatePreviewPort`); a IA roda
  `<VAR>=<porta> docker compose -p <projeto-código> [-f arquivo] up -d --build` no worktree e
  termina com um bloco JSON `{"ok": true|false, "error"?}`. O app espera a prévia responder
  (`http://<host>:<porta><saúde>`, até 90 s). Prévia pronta: **Solicitar correção** e **Aprovar e abrir
  PR** (com PR aberto — `pr.state === "open"` — o rótulo é só **Aprovar**: o PR existente é
  atualizado). A prévia e o PR abrem pelos links do cabeçalho da mesa, em nova guia (a barra não tem
  atalhos para eles). **Abrir fork** (sempre o primeiro da linha; bloqueado com a dica "A mesa está
  sendo excluída" durante a exclusão), **Solicitar correção** (e a variante **Voltar ao
  planejamento** da mesa com falha) e **Solicitar correção do plano** são botões de ícone com o nome
  completo no `aria-label`; bloqueados ("Aguarde a ação em andamento" durante outra ação) mostram o motivo
  na dica (`TooltipIconButton`); disponíveis, abrem o popover de formulário (abaixo) no lugar da dica. Abaixo
  de `lg` a linha de botões vira o dock do celular: ver "Mesa no celular (OPE-166)".
- **Popovers da barra (OPE-245, desktop `>= lg`)**: **Implementar** ("Informações adicionais (opcional)") e os
  quatro feedbacks ao planejador (**Solicitar correção do plano**, **Solicitar correção**, **Descrever as
  mudanças**, **Reabrir mesa**) abrem um popover ancorado no próprio botão, com o mesmo componente
  (`ActionFormPopover` = `StickyHoverPopover` de `src/components/ui` + `FeedbackComposer` com `inline={false}`;
  `WorkbenchActionPopover` liga cada item):
  - **abre** no hover do mouse, na hora (sem atraso), no foco por Tab e no clique/Enter (o clique leva o foco ao
    campo; hover e Tab não roubam o foco); um popover aberto por vez (o hover em outro botão troca);
  - **fecha** só com clique fora, Esc ou **Cancelar** — tirar o mouse ou perder o foco não fecha; o clique no
    próprio botão não conta como "fora"; não é modal (o clique fora segue para o alvo) e anima entrada e saída
    com Framer Motion;
  - **rascunho**: o texto fica no navegador por mesa e por campo (`useWorkbenchDraft`, chave
    `workbench-draft:v1:<mesa>:<campo>`, `usePersistentState`), como o rascunho do chat do Agente Opex: fechar,
    trocar de aba ou recarregar não perde o texto; some no envio com sucesso. O celular usa o mesmo rascunho;
  - **Implementar**: o clique do mouse no botão continua implementando com o texto do rascunho e os anexos; o
    popover tem o próprio "Implementar" (pode ir vazio, Ctrl+Enter no campo). Sem hover, o primeiro toque no
    botão abre o popover em vez de executar. Com ação em andamento ou decisões do Agente Sentinela pendentes (e
    sem anexos na fila) o hover não abre. Anexo subindo ou com erro bloqueia o botão (`aria-disabled`, o clique
    não implementa) mas **não** a abertura: o popover é o único lugar do desktop para remover ou reenviar o
    arquivo. Aberto, o envio do popover fica bloqueado com o motivo no `title`;
  - um popover cuja ação sai da etapa (tempo real, outra aba) ou de outra mesa é esquecido: não volta aberto
    sozinho quando a etapa reaparece;
  - "Citar no campo de resposta" (linha ou trecho) não fecha o popover aberto: a citação entra no campo dele
    (`keepsPopoversOpen` da ação → `data-keep-popover-open`, respeitado pelo `StickyHoverPopover`);
  - **feedbacks**: mínimo de 3 caracteres, envio ao planejador pelo mesmo caminho (`run(ação, texto, anexos)`);
    a linha de botões e o card do Sentinela não somem mais com o campo aberto (só o fork esconde a linha). Em
    "Mudanças no PR" sem comentário o popover de "Descrever as mudanças" já abre.
  - Respostas do dono (02/12/2026): D1 os quatro feedbacks também; D2 celular sem mudança (campos na mesa),
    exceto o card do Sentinela; D3 rascunho no `localStorage`; D4 citação sem campo aberto abre o Implementar;
    D5 abrir sem atraso; D6/D7 card do Sentinela (ver `sentinel-agent.md`). Esc fechar, o primeiro toque abrir
    o popover do Implementar e o PR abrir sozinho estão no plano aprovado como pontos para confirmação.
  - **Pendência de conferência visual**: o popover não foi conferido em navegador real nesta entrega — falta
    conferir em ≥ 1024 px (temas claro e escuro) que ele fica ancorado acima do botão sem cortar, que o seletor
    de modelo e a chave "Gerar prévia" continuam clicáveis com ele aberto, e o card do Sentinela (ícone no canto)
    em 360, 390 e ≥ 1024 px.
- **PR**: a IA valida, faz commit (padrão da central) e push e abre o PR com o `gh`
  (`--base`, título, `--draft`, revisores, labels); PR já aberto só é atualizado (push + comentário).
  Resposta `{"url", "number"}` (ou a última URL de PR do texto).
- **Acompanhamento**: rotina `agentic-pr-watch` dos Crons (a cada 2 min, `pr-watch.ts`) consulta o
  PR no GitHub (repositório tirado da URL do PR). Volta ao planejamento quando há:
  - **comentário novo** que mencione `@opex` (`mentionsOpex`; `id` > `lastCommentId`) — na conversa
    (`issues/{n}/comments`), na linha (`pulls/{n}/comments`) ou no corpo de uma revisão;
  - **revisão nova** com `CHANGES_REQUESTED` (`id` > `lastReviewId`), mantida como antes.
  As revisões relevantes viram texto (corpo + comentários de linha); os comentários soltos com `@opex`
  entram como seção própria. Os cursores `lastReviewId`/`lastCommentId` são gravados a cada varredura;
  mesas abertas antes desta rotina (sem `lastCommentId`) fazem uma 1ª varredura só de linha de base,
  sem replanejar por comentários antigos.
- **Acompanhamento do PR ao vivo** (`pr-watch-report.ts`): cada varredura de uma mesa com PR aparece
  na **Saída da IA** como um bloco **"Verificação do PR #N"** com os passos e o horário de cada um
  (consulta ao GitHub, estado de merge, revisões/comentários novos e se pedem mudança, estado da
  revisão automática do commit atual — só o estado, via `gate.reviewStatus` —, conflito, CI
  (`describeCiState` quando as verificações são consultadas: nenhuma, em andamento, sem falha ou quais
  falharam; limite atingido, falhas já tratadas ou correção desligada; sem consulta, `describeChecks`
  só relata `mergeable_state: unstable`), merge automático e o motivo da espera, mesa aguardando vaga)
  e o desfecho: `idle` ("Nada a fazer", "Aguardando vaga", PR que continua fechado), `action` (pedido
  de mudança, conflito, correção de CI, merge automático,
  merge, fechamento, reabertura) ou `error`.
  - Eventos: `pr-watch-step` (transitório, só ao vivo no hub) e `pr-watch` (a verificação inteira,
    gravada no log da mesa). O relato é fechado **antes** de acionar a ação (o turno aparece depois
    do bloco). Falhas do relato nunca interrompem a varredura; falha depois do fechamento vira aviso.
  - Gravação: uma verificação `idle` apaga as `idle` anteriores (`dropIdlePrWatchEvents`) — fica só
    a última, também na tela (`applyTimelineLine`); as que encontraram algo ficam no histórico.
  - Tela: a verificação em andamento e a mais recente ficam abertas; as anteriores, recolhidas
    (`PrWatchItem`). No fim da saída, com a mesa em PR aberto e parada, a contagem
    **"Próxima verificação em m:ss"** (`PrWatchCountdown`; "Verificação em instantes…" ao zerar,
    "Verificando o PR agora…" durante a rodada, ou "Acompanhamento automático do PR desligado" com a
    rotina/agendador desligados). O horário vem de `GET /api/agentic/pr-watch` (`usePrWatchSchedule`,
    refeito a cada 30 s; `loadPrWatchSchedule`: `CronJobState.nextRunAt` da rotina `agentic-pr-watch`
    + agendador e rotina ligados; `running` = lease vigente) e do `nextCheckAt` da última verificação
    (o mais recente dos dois, `nextPrWatchAt`).
- **Conflito de merge (OPE-49)**: quando o PR aberto responde `mergeable: false` no GitHub, a rotina
  aciona o agente para resolver o conflito **sozinho** (etapa `resolving_conflicts`, agente da etapa
  **Pull Request**), **sem nova aprovação** do usuário. O prompt manda confirmar a branch do PR, fazer
  `git fetch`, integrar a branch de **destino real do PR** por merge (preservando os dois lados),
  rodar a validação, commitar e `git push` (nunca force-push) e comentar o resumo no PR (sem `@opex`);
  é proibido abrir outro PR ou mergear. Ao concluir, a mesa volta a `pr_open` (a prévia aprovada deixa
  de valer para o código novo). Para não repetir a cada varredura, os SHAs de base/head tratados ficam
  em `pr.conflictBaseSha`/`pr.conflictHeadSha` (um push novo ou uma base nova libera outra tentativa);
  `mergeable: null` (GitHub calculando) não dispara nada e o bloqueio por CI/regras/PR rascunho não é
  confundido com conflito. Conflito é `mergeable: false` **ou** `mergeable_state: dirty` (`pullHasConflict`, regra
  pura em `logic.ts`, junto de `conflictUntried`; a mesma da recusa do merge automático, OPE-266). `feedback` tem prioridade: na mesma varredura, um pedido de mudança vai ao
  planejamento e o conflito fica para a próxima. Se a resolução não puder começar (OpenCode
  indisponível, limite de mesas…), a mesa permanece elegível e o motivo vira aviso; falha/interrupção
  do turno deixam **Tentar novamente** e **Voltar ao planejamento** na barra de ações.
- **CI falho (OPE-81)**: com a correção ligada (efetiva da central: herdada do padrão global ou
  personalizada), a rotina consulta as verificações do commit atual do PR
  (`commits/{sha}/check-runs` + `commits/{sha}/status`, `fetchCiState`) só quando o GitHub indica
  bloqueio (`mergeable: true` e `mergeable_state` `unstable`/`blocked`) — ou, havendo tentativas
  contadas, para zerar a contagem. Regras puras em `src/features/agentic/ci.ts`: `ciFailureState`
  **espera todas** as verificações terminarem, considera a **última execução** de cada check (por nome)
  e conta como falha `failure`, `timed_out`, `startup_failure`, `action_required` e os status
  `failure`/`error` (`cancelled`/`skipped`/`neutral` não contam). `ciFixDecision` decide:
  - **corrigir**: etapa **`fixing_ci`** (agente da etapa **Pull Request**, papel de modelo `pr`,
    sem aprovação; ocupa vaga como trabalho ativo e respeita a espera por vaga — ação
    `pr-ci-fix`). O prompt (`ciFixPrompt`) lista as verificações (run/job do Actions, link e resumo)
    e manda alinhar a branch com `origin/<branch>` (`git pull --ff-only`), ler os logs
    (`gh run view <run> --log-failed`), reproduzir só o que falhou, corrigir o **mínimo** (nunca
    desativar/pular testes), rodar a validação, commitar e `git push` (nunca force-push/rebase) e
    comentar no PR com o marcador `<!-- opex:ci-fix -->` (sem `@opex`). Falha de **infraestrutura**
    pode só ser reexecutada (`gh run rerun <run> --failed`, resposta `{"ok": true, "rerun": true}`),
    **apenas na 1ª tentativa daquele commit** (`pr.ciFixHeadSha`).
  - **não repetir**: o conjunto tratado fica em `pr.ciFixKey` (`sha:ids` das verificações); uma
    reexecução gera ids novos e libera outra tentativa (já sem reexecução).
  - **limite** (`ciFixLimit`): `pr.ciFixAttempts` conta as correções seguidas e **zera quando o CI
    passa**; atingido o limite, a mesa avisa **uma vez** (`pr.ciFixLimitNotified`) e para de tentar.
  Concluído, volta a `pr_open`: com push a prévia aprovada deixa de valer (`previewHealthy: false`);
  só reexecução não a invalida. Falha/interrupção deixam **Tentar novamente**/**Voltar ao
  planejamento**. Prioridade na varredura: **feedback → conflito → CI → merge automático**. Auditoria
  ao iniciar e ao concluir; log da central; a barra mostra o aviso da etapa com **Parar**.
- **Merge automático (OPE-50)**: opção **"Merge automático"** nas configurações da central (aba Git e PR, `git.autoMerge`, padrão **desligada**; campos antigos caem nela pelo `parseCentralConfig`). Não combina com **PR rascunho** (o schema recusa as duas ligadas — `centralConfigSchema`, mesma regra na tela e na API). Com a opção ligada, a rotina `agentic-pr-watch` mergeia o **PR do próprio agente** assim que ele fica pronto no GitHub (`prMergeReady`: `mergeable: true`, `mergeable_state` `clean`/`behind`/`has_hooks` e fora do rascunho), na etapa **`merging_pr`** (agente da etapa **Pull Request**), sem nova aprovação. O prompt exige **merge commit** (`gh pr merge --merge`), proíbe `--admin`/`--auto`/squash/rebase/force-push e manda parar se o repositório recusar por verificações/revisões/regras (as proteções nunca são contornadas). O **bloco JSON do agente não basta**: o merge é confirmado no GitHub (`merged` + `merge_commit_sha`) antes de concluir. Confirmado o merge, o agente apaga a **branch remota de origem** na etapa **`deleting_pr_branch`** (`git push origin --delete <branch>`; branch já ausente conta como sucesso) — só quando a branch do PR é a esperada pela mesa; se divergir, a exclusão é cancelada com aviso. A exclusão remota é um passo próprio, independente de **"apagar a branch local"** da limpeza (`cleanup.deleteBranch`). Depois vem a **mesma conclusão** do merge manual: tarefa para a coluna "Ao concluir" (fecha a issue pelo vínculo), auditoria, limpeza e exclusão da sessão. Ligar a opção vale também para os **PRs já abertos** pelas mesas da central (verificados a cada varredura). Falha/interrupção em `merging_pr`/`deleting_pr_branch` deixa a mesa em **Tentar novamente**/**Reconectar** (sem "Voltar ao planejamento") e a mesa **não** fica em `pr_open`, então a varredura não repete a operação sozinha.
  - **Recusa por conflito (OPE-266)**: o prompt manda o agente, em qualquer recusa, **não** resolver, não atualizar a branch e não repetir o comando — só responder `{"ok": false, "error": "<mensagem do GitHub>"}`. Ao fim de todo turno de `merging_pr`, o GitHub é consultado **antes** da resposta do agente, sempre pelo **PR gravado na mesa** (repositório da `pr.url`, `repoFromPrUrl` — a mesma identidade da varredura; o vínculo atual do projeto só vale na falta dela) (`readPullMergeState`, `server/pull-merge-state.ts`: relê até 4 vezes, a cada 2 s, enquanto `mergeable` é `null`). Mergeado conclui normalmente (mesmo com `ok:false` do agente). Não mergeado e **com conflito** (`pullHasConflict`) — inclusive o surgido entre a checagem da varredura e o `gh pr merge`, e mesmo quando o agente só relata a recusa em texto —: grava `pr.conflictBaseSha`/`pr.conflictHeadSha`, avisa "O GitHub recusou o merge do PR #N por conflito com `<base>`: resolvendo automaticamente.", conta a métrica `conflict` e encadeia `resolving_conflicts` (mesmo `conflictPrompt` da varredura, no mesmo turno, ocupando a vaga). Concluída a resolução, a mesa volta a `pr_open` e a varredura reaplica feedback → CI → revisão automática → merge automático sobre o **novo head** (nunca repete o merge sobre a revisão em conflito). Mesmo estado já tratado (SHAs iguais, `conflictUntried` falso) não encadeia outra resolução: falha visível em `merging_pr` ("continua em conflito… resolva manualmente"), sem ciclo. Falha na resolução fica em `resolving_conflicts`/`failed` com o erro. Recusa **sem** conflito (verificações, revisões, regras, base `behind`) mantém o tratamento acima (erro do agente ou "não confirmou o merge").
  - **Estado inconclusivo** (o GitHub segue calculando depois das releituras, ou a consulta falhou): a etapa falha em `merging_pr` e a mesa fica marcada em `pr.mergeRecheckAt`. Se a consulta falhou, o motivo da recusa do agente continua à frente do erro, com a falha da confirmação entre parênteses. A varredura `agentic-pr-watch` reconfere essas mesas (`merging_pr` + `failed` + marcadas, sem espera por vaga) a cada execução, por `handleMergeRecheck`, **sem nunca reenviar o merge**: PR mergeado conclui (como o merge manual) e só desmarca depois da conclusão — uma falha no meio mantém a mesa elegível à próxima varredura; PR fechado sem merge dá o mesmo aviso da varredura (uma vez), não resolve nada e continua marcado — reaberto, volta a `open` e a reconferência segue; conflito novo (só em PR aberto) inicia `resolving_conflicts` e desmarca; mesmo estado já tratado ou bloqueio sem conflito desmarca e avisa (a falha fica para o dono); ainda calculando espera a próxima varredura. Qualquer resultado conclusivo do merge também desmarca.
  - **Tentar novamente em `merging_pr`** consulta o GitHub antes: com conflito confirmado inicia `resolving_conflicts` (grava os SHAs; vale mesmo para um estado já tentado, pois é um clique do dono) em vez de repetir `gh pr merge`; sem conflito ou sem como consultar (aviso), repete o merge. O Tentar novamente e a reconferência disputam a **mesma reserva atômica** do turno (`claim` do `launchTurn`): uma reserva identificada em `turnClaim` (`{ id, at }`), gravada só se a mesa ainda está em `merging_pr`, no estado e na tentativa — `turnStartedAt` — que foram consultados e sem outra reserva válida. A reserva não muda o `runState`, então abrir a mesa nesse intervalo não a trata como turno órfão; o turno só é registrado como ativo no processo se não houver outro (nunca sobrescreve o de quem tomou a reserva); o registro no processo e a gravação do início são serializados por mesa, então uma chamada com reserva vencida que chegue antes nunca faz a dona atual desistir (ela entra depois que a vencida perde a condição); e a transição inteira (etapa, `running`, SHAs do conflito e o consumo da reserva) é uma única gravação condicionada ao id da reserva. A reserva expira sozinha em 1 min (menos que o intervalo da varredura) se o processo cair ou o banco falhar antes. Quem perde recebe 409 `WORKBENCH_BUSY` (na varredura, a mesa é ignorada) e nunca há dois turnos na mesma mesa. Se a gravação do início falhar, nada muda: a mesa continua em `merging_pr` + `failed`, marcada, e a varredura seguinte tenta de novo.
- **Conclusão (merge)**: a tarefa vai para a coluna configurada em "Ao concluir" (se houver) — que
  é a coluna de conclusão do vínculo, então a issue é **fechada** pela sincronização do serviço de
  tarefas —, a limpeza é feita pela IA (volta a sessão ao diretório da central, remove o **backup do
  MongoDB da prévia**, `docker compose down`, `git worktree remove`, `git branch -D`, conforme a
  central) e a porta é liberada.
  - Todo turno de limpeza (`finishing`: merge, conclusão manual, exclusão e Tentar novamente) começa
    com o **app** movendo a sessão de volta ao diretório da central (`moveSessionHome` em
    `server/workflow.ts`), antes das memórias do desenvolvedor e da seleção de agente/modelo: com o
    worktree já removido (limpeza anterior parcial ou manual), a sessão parada nele fazia o OpenCode
    recusar o turno ("Location not found") e a mesa nunca concluía (OPE-100, port do GO-DEV-805).
    Sessão já no diretório da central não é movida; falha ao mover segue o tratamento do turno
    (mesa em `finishing` com Tentar novamente).
- **Exclusão da sessão (OPE-46)**: ao concluir a mesa (depois da limpeza), a sessão do OpenCode é
  **desvinculada** (`sessionId`/`sessionDirectory` = `null`, preservando todo o histórico da mesa no
  Opex — planos, saída, PR, uso) e **excluída** no OpenCode (`session.remove`). Se a exclusão falhar
  (OpenCode fora do ar etc.), o id fica em `pendingSessionDeletions` e a rotina **`agentic-queue-pump`**
  (Crons) retoma a exclusão; sessão já inexistente conta como excluída (idempotente). Mesas sem sessão
  concluem sem chamar o OpenCode, e ao excluir uma mesa as pendências são tentadas antes de apagar o
  registro. A **mesma rotina** também retoma as exclusões pendentes dos **refinamentos de tarefa**
  (`features/refinement/server/session-cleanup.ts`; ver `modules/refinement.md`). Lógica em
  `server/session-cleanup.ts`. A remoção idempotente (`removeOpencodeSessionSafe`, `src/lib/ai/opencode-sessions.ts`)
  é compartilhada pelas mesas, refinamentos, revisões de PR e Agente Adversário.
- **Limpeza das sessões do OpenCode sem interação** (OPE-106, rotina `opencode-sessions-cleanup`,
  `features/opencode-service/server/session-retention.ts`): lê **todas** as sessões do servidor
  OpenCode (listagem paginada por `cursor`, das mais antigas primeiro — `order: "asc"` —, mais a de cada
  projeto de `project.list`, deduplicadas; teto de 5.000 lidas, avisado no log e no resumo da rotina) e
  exclui as paradas há X dias (`max(time.updated, time.created)`), no máximo 200 por execução. Cada
  leitura no OpenCode tem prazo de 30 s (`signal`) e a rotina tem orçamento de 10 min (abaixo do lease
  de 15 min): passado o prazo, as exclusões param e o restante fica para a próxima. Com a leitura no
  teto, as subsessões diretas da raiz (`parentID`) são conferidas antes de excluí-la. **Nunca** exclui as protegidas: vinculadas a mesa (`sessionId`), fork, refinamento (e a skill
  ativa), revisão de PR, rodada do Agente Adversário, sessão do Agente Maddox (arquivada ou não) ou em
  execução (`session.active()`). A decisão é por **árvore** (raiz + subsessões `parentID`): sai só a
  árvore inteira parada e sem nenhuma sessão protegida, pela raiz. OpenCode indisponível vira erro da
  rotina; falha numa exclusão só conta como falha.
- **Reabrir mesa** (`done` → planejamento): a tarefa é movida para a coluna de desenvolvimento (a
  mesma "Ao abrir a mesa (implementação)"; sem ela, a coluna de entrada do vínculo) e a issue é
  **reaberta** (mesma sincronização). Como a sessão anterior foi excluída, a mesa ganha uma **sessão
  nova** no diretório da central e o prompt de reabertura avisa que é uma sessão nova e inclui o
  último plano como contexto.
- **Controle de horas agêntico**: a mesa abre/pausa/retoma/fecha o apontamento da tarefa conforme o
  agente trabalha ou espera o usuário (`timer-sync.ts`; ver `modules/time.md`). Não há controles
  manuais de timer e a central não tem mais as opções de timer.
- **Trabalhos em andamento** (`server/in-progress.ts`): lista as mesas **não concluídas** para o
  popover do indicador de tempo — executando (agente com período ativo) ou paradas com o **motivo da
  espera** (`workbenchWaitingReason`): revisão do plano, aprovação da prévia, revisão/merge do PR,
  permissão/pergunta pendente, falha ou interrupção. Somente leitura; cada item navega para a mesa.
- Abrir a mesa pode mover a tarefa para a coluna configurada em "Ao abrir a mesa"; falhas ao mover
  viram aviso na mesa, sem interromper.
- **Permissões e perguntas** do agente aparecem na mesa (`pendingPermissions`/`pendingForms`):
  Aprovar uma vez / Aprovar sempre / Recusar; formulários desenhados pelos campos do OpenCode
  (texto, número, sim/não, opções, múltipla escolha) com Responder ou Dispensar. As **opções** de uma
  pergunta viram uma lista de **linhas selecionáveis** (`AgentQuestionOptions`): cada opção com o
  texto e, abaixo, a **descrição** mais discreta; a linha inteira é o botão (rádio na escolha única,
  caixa na múltipla). O card é compartilhado com o refinamento (`components/agent-questions/`).
  **Pendências são chaveadas por id** (o servidor faz `$pull` + `$push` e a timeline atualiza o item
  existente): uma releitura do estado nunca vira card duplicado.
- **Reconectar** (`POST /workbenches/[id]/actions/reconnect`): quando a mesa aparece em falha/
  interrupção mas o agente **continua rodando** no OpenCode (queda de conexão ou reinício do app),
  religa o acompanhamento da **mesma sessão** — **sem** enviar prompt nem trocar agente/modelo. O app
  confere a sessão no OpenCode (mesmo `probeAttachSession` na tela e no acompanhamento) e a resposta
  (HTTP 200) traz um **desfecho estável** em `reconnect.outcome` do estado: **`attached`** (ainda
  executa — volta a assinar o SSE e segue até o fim), **`recovered`** (terminou durante a queda —
  recupera o resultado do histórico e aplica a transição da etapa **uma única vez**), **`nothing`**
  (sessão inexistente ou nada rodando — mantém o estado e explica) ou **`transient`** (OpenCode
  indisponível no momento — nada muda, é só tentar de novo). Sem sessão, fora de uma etapa de
  execução, com a feature/central indisponível ou com um turno vivo no processo, responde 409/no-op.
  A releitura também **restaura perguntas e permissões** que ficaram pendentes (o SSE é só ao vivo).
- **Reconexão no buraco do SSE**: se o SSE com o OpenCode cair **durante** um turno e reatar, o runner
  relê o estado da sessão (`form.list`/`permission.list`) e republica só as pendências **ainda não
  emitidas** neste acompanhamento; o que saiu da lista (respondido/demitido em outro lugar) é fechado.
  Assim uma pergunta que nasceu durante a queda aparece na mesa sem abrir o OpenCode. Falha da
  releitura é transitória (mantém o que já foi emitido) e o aviso de que "parte da saída pode não ter
  sido exibida" continua valendo para o texto/raciocínio perdidos.
- **Ciclo automático de reconexão** (mesa e refinamento, `useAutoReconnect` + `ReconnectButton`):
  quando a ação **Reconectar** passa a ser oferecida — inclusive ao abrir a tela já em falha/
  interrupção — o cliente tenta sozinho em **1 s → 2 s → 4 s → 8 s → 16 s** (no máximo 5, sem toast
  por tentativa) e o botão mostra **“Reconectando…”** (sem contador) durante o ciclo. Para no sucesso
  (`running`/resultado recuperado), na resposta definitiva (`nothing`, com aviso) e ao esgotar (aviso
  discreto; o botão continua clicável e uma nova tentativa recomeça a contagem). Uma oscilação
  `running → falha` da recuperação **não** reinicia a contagem (um ciclo por episódio, chaveado pelo
  `turnStartedAt`) e **nunca** há ciclo automático depois de um **Parar** do usuário
  (`stopRequestedAt` marca a intenção; só uma tentativa manual reconecta).
- Mesa "executando" sem turno vivo no processo (o app reiniciou) vira `interrupted` ao ser lida e é
  retomada pelo servidor (ver "Retomada automática depois de um reinício do Opex").
- **Um acompanhamento por turno**: a retomada do servidor, o ciclo do navegador e o clique em Reconectar dividem a
  mesma tentativa (`shareReconnect`), e todo início de turno usa `tryMarkWorkbenchActive`, que nunca substitui um
  turno vivo. Se o usuário usar **Tentar novamente** ou **Parar** no meio da consulta ao OpenCode, a ação dele vence.
- **Excluir mesa (OPE-68)**: marca a exclusão na mesa (`deletionRequestedAt`), interrompe o turno
  vivo, invalida a prévia remota e roda a **mesma limpeza de ambiente da conclusão** (etapa
  `finishing`, agente de Build) antes de apagar o registro: containers (`docker compose down`, quando
  houve build), backup do MongoDB (sempre), worktree e branch local — conforme as opções da central —
  e a sessão do OpenCode. O app **confere** na máquina do OpenCode que os recursos sumiram (o bloco
  JSON do agente não basta) e só então remove a mesa, a saída e libera a porta. A tarefa, o PR e a
  branch remota **não** são tocados. Enquanto a limpeza não termina, a mesa permanece na etapa
  `finishing` (rótulo "Excluindo…") com **Tentar novamente**/**Reconectar**; OpenCode indisponível ou
  falha na limpeza **não** apaga a mesa nem perde a referência da sessão. Mesa que nunca criou
  recursos (só planejamento) e não tem sessão é removida na hora. O `DELETE` responde
  `{ deleted: true }` quando a mesa já saiu e `{ deleted: false }` quando a limpeza ficou em
  andamento.
- Custo e tokens acumulados por mesa (`session.step.ended`). Cada passo também é registrado em
  `ai_consumption_logs` (origem `agentic`) para o painel de consumo do OpenCode — ver
  `modules/ai.md`, "Medição de consumo".

## Mesa Plugin (OPE-172)

Uma tarefa do **tipo Plugin** (`taskType: "plugin"`, com `pluginTarget { scope, clientId, pluginId }`)
abre uma mesa com `kind: "plugin"` e o estado `plugin` (`IWorkbenchPlugin`). O tipo é congelado na
abertura por `workbenchKindFor` (`server/plugin-workflow.ts`).

A mesa usa as mesmas etapas, mas **sem worktree do repositório, prévia em container, porta, PR,
build de imagem nem deploy**. O plugin e as versões estão em `modules/plugins.md`.

```
planning → (plan_triage →)? plan_review → Implementar → implementing → (sentinel_review →)? (adversarial_review) → preview (prévia ao vivo)
preview ─┬─ Solicitar correção → planning (desfaz a aprovação)
         └─ Aprovar e consolidar → fixing_ci ("Testes do plugin") ─┬─ passou → finishing ("Consolidando") → done
                                                                    └─ falhou → implementing (correção) → preview publicada de novo → fixing_ci
```

`(…)?` = só com o Agente Sentinela aplicado (OPE-232, `modules/sentinel-agent.md`); a conferência de
desvios da mesa Plugin usa as branches `PLUGIN_WORK_BRANCH`/`PLUGIN_BASE_BRANCH`.

**Etapas:**

- **Planejamento:** o prompt ganha o bloco "Tarefa do tipo Plugin" (`pluginPlanningNotes`): escopo
  (cliente = só interface), plugin a alterar com os arquivos da estável, e o aviso de que não há
  repositório, PR nem deploy.
- **Implementação:** `preparePluginImplementation`
  - cadastra o plugin, se for novo (id pelo título, `pluginIdFromTitle`/`uniquePluginId`);
  - fixa a versão base (a `stable` do início);
  - na primeira rodada, exporta para a pasta de trabalho `{worktreeRoot}/plugins/{código}`, **no
    host do OpenCode**, pela API dele (`file.write`/`shell`), porque o servidor do Opex não
    compartilha disco com o host. A pasta recebe as fontes da base ou o esqueleto do SDK, o SDK em
    `.opex-sdk/` e os arquivos de ambiente;
  - inicia o git da pasta, com o commit base em `refs/remotes/origin/opex-base` e a branch `plugin`.
  - Rodada nova (`plugin.workDir` vazio: primeira implementação, reabertura ou base desatualizada): a
    pasta determinística da tarefa é **apagada antes** de exportar, para uma sobra de rodada antiga (com
    as fontes de outra base) nunca ser reaproveitada; se o `rm -rf` falhar, a implementação não segue.
    Concluir sem consolidar, excluir e reabrir removem a pasta direto (`releasePluginPreview` /
    `removePluginWorkDir`), sem depender da limpeza de worktree da central.

  O prompt (`pluginImplementPrompt`) manda mover a sessão para a pasta (`session_move`) e ler
  `.opex-sdk/GUIA.md`, e proíbe push e PR. A mesa grava `worktreePath` = pasta, com `branch: null`.
- **Versão:** ao fim do turno, `buildPluginDraft` lê a pasta (`git ls-files -co --exclude-standard`
  + `file.read`), valida o manifesto e compila a versão `draft`. Com problemas, volta ao agente
  (`pluginCompileFixPrompt`), no máximo 3 correções (`PLUGIN_COMPILE_ATTEMPTS_MAX`); depois disso a
  mesa falha.
- **Compilador indisponível** (`PLUGIN_COMPILER_UNAVAILABLE`, ver `modules/plugins.md`): a mesa grava
  `plugin.compilePending: true` antes de compilar e limpa ao terminar (versão gerada ou problemas
  mandados ao agente). Se o compilador do servidor não carregar, a marca fica e a etapa falha com a
  mensagem em pt-BR, sem turno de correção. O **Tentar novamente** dessa mesa refaz **só a compilação**
  (turno sem o agente, `compileOnly`) e segue para a revisão adversária ou a prévia. Outras falhas da
  implementação continuam com a retentativa pelo agente. Um novo turno de implementação (aprovar o
  plano de novo) e o recomeço pela base (`reopen`) zeram a marca e o descritivo da rodada anterior,
  para o Tentar novamente de uma falha desse turno rodar o agente, e não só recompilar a pasta antiga.
- **Revisão adversária:** quando ativa, revisa o diff da pasta contra `origin/opex-base`.
- **Parar nos testes do plugin:** os testes rodam desacoplados no host com o sinal da mesa
  (`runPluginTests(workDir, signal)`); o "Parar" encerra o comando e, mesmo que os testes terminem
  verdes, a versão **não** é consolidada — a mesa fica em "Testes do plugin" com `runState: "interrupted"`.
- **Prévia ao vivo:** `publishPluginPreview`
  - publica a `draft` como `preview` do plugin, carregada ao vivo **só para quem liga a prévia**
    (cookie);
  - grava `previewUrl`: a primeira página do plugin ou a tela do slot principal (`pluginPreviewPath`:
    Dashboard, `/tarefas`, `/desenvolvimento`, `/financeiro` ou a tela do portal), com o subcaminho
    público;
  - se o código de servidor não ativou, avisa e marca `previewHealthy: false`.

  Na barra da mesa, a chave "Gerar prévia" vira **"Ligar prévia"** (`PluginPreviewToggle`, o único
  switch de prévia do app) e não há "Gerar nova prévia".
- **Descritivo da mudança**: os prompts de implementação e de correção pedem o bloco
  `{"changeSummary": "…"}`; `pluginCompileTurn` guarda o texto em `plugin.changeSummary` (vale também
  no Tentar novamente que só recompila) e a versão compilada o grava com origem `agent`.
- **Aprovar e consolidar** (`approve`): grava `plugin.approved` e enfileira `fixing_ci`. A mesma
  ação vem da página do plugin ("Aprovar prévia" na linha da versão em prévia), no dono
  (`POST /api/plugins/[id]/approve`) e no portal pelo admin do cliente (`approvePluginPreview`).
- **Testes do plugin** (`fixing_ci`, sem turno do agente): o Opex roda `npx vitest run` na pasta pelo
  shell do OpenCode (instala as dependências na primeira vez; teto de 15 min). Plugin sem testes
  falha como teste que não passou (o agente precisa escrevê-los).
  - Falhou: turno de correção (`pluginTestsFixPrompt`) com o mesmo limite de correções do CI da
    central (`ciFixLimit`, sem limite = até passar). Com a aprovação mantida, a versão corrigida é
    publicada na prévia e testada de novo, sem pedir nova aprovação.
  - Passou: `consolidatePluginWorkbench` consolida (transacional no kernel; falha mantém a estável)
    e remove a pasta; só então a mesa vai a "Consolidando" (`finishing`), com a auditoria `APROVAR` e a
    conclusão. Se a consolidação falhar, a mesa fica em "Testes do plugin" com falha, e o **Tentar
    novamente** refaz os testes e a consolidação (nunca só a limpeza).
  - Outra mesa consolidou o plugin depois que esta começou (`PLUGIN_BASE_OUTDATED`, na prévia ou na
    consolidação): a mesa descarta a prévia dela, remove a pasta, desfaz a aprovação e zera base e
    versão; o erro orienta "Voltar ao planejamento", e a próxima implementação parte da estável atual.
    Prévia de outra mesa (`PLUGIN_PREVIEW_BUSY`) só falha a etapa, sem mexer na mesa.
- **Concluir à mão ou excluir a mesa:** descarta a prévia que era dela (`releasePluginPreview`). A
  limpeza só remove a pasta (`cleanupPrompt` com `plugin: true`).
- **Reabrir:** a nova rodada parte da estável atual, numa pasta nova.

**Na tela:**

- a trilha (`StageSteps kind="plugin"`) mostra Prévia ao vivo → Testes do plugin → Consolidada;
- os rótulos das etapas vêm de `workbenchStageLabel(stage, kind)`;
- "Definir etapa" não oferece as etapas do PR ("Mesa de plugin não tem Pull Request").

## Contexto da mesa para o agente (OPE-178)

O agente da mesa (qualquer etapa, fork ou fork de fork, depois de falha, reconexão ou sessão recriada)
**não depende do histórico da sessão do OpenCode** para saber a tarefa, o plano e os anexos.

- **Sessão do OpenCode** (`ensureSession`, `lookupOpencodeSession` em `src/lib/ai/opencode-sessions.ts`):
  só cria outra sessão quando o OpenCode responde **"sessão não encontrada"** (`SessionNotFoundError`).
  Erro de rede/DNS/transporte é repetido (3 tentativas, espera de 1 s e 3 s) e, persistindo, a etapa
  **falha** com "OpenCode inacessível… A sessão foi mantida" (Tentar novamente), sem trocar a sessão
  gravada (Interromper durante as tentativas deixa a mesa **interrompida**, não com essa falha) — ela pode estar viva, com o histórico. Caso real: na ZC-17 (22/11/2026) uma falha de DNS do
  host fez a mesa trocar a sessão viva (com o plano v2) por uma vazia. Com sessão nova de verdade, o aviso
  na Saída da IA diz que o histórico recomeça, mas que tarefa, plano, forks e anexos continuam disponíveis.
- **Cabeçalho "Mesa do Opex" em todo turno** (`workbenchContextHeader`, módulo puro
  `src/features/agentic/workbench-context.ts`), anexado **ao final** do prompt da etapa (antes da seção
  dos anexos da mensagem; o pedido continua sendo a primeira coisa que o agente lê): tarefa, etapa,
  branch/worktree, **versão do plano que rege a etapa** (`governingPlan`: a mais recente no
  refinamento/planejamento/Plano pronto; a **aprovada** nas demais, ou a mais recente sem aprovação
  gravada), forks integrados, contagem dos anexos (mesa e tarefa), PR e prévia, e a lista das ferramentas
  do MCP com "quando usar". Na implementação e em sessão nova, manda **ler o plano com
  `opex_mesa_get_plan` antes de agir** e o **texto da versão que rege a etapa vai sempre no prompt**
  (seção "Plano da mesa", `workbenchPlanSection`), mesmo com o MCP conectado; nas demais, a leitura pelo
  MCP vale se o plano não estiver no histórico. Vale para os
  turnos da mesa (inclusive build/preparo e correção, retentativa e turnos encadeados) e para todo turno
  de fork; fica fora da limpeza (`finishing`) e da reconexão (não há prompt novo). O turno de fork recebe
  `· Fork N` no cabeçalho.
- **MCP "Mesa do Opex"** (`opex_mesa`, `POST /api/agentic/mcp`, rota pública exata em `PUBLIC_ROUTES`):
  somente leitura, autenticado pelo segredo derivado `deriveSubkey("agentic-workbench-mcp:v1")` e com o
  escopo pela sessão do OpenCode que chamou (`_meta["ai.opencode/sessionID"]`, subindo até 3 sessões-mãe
  para subagentes). Atende **só a sessão atual de uma mesa ou de um fork** e serve a mesa dona; outra
  sessão (inclusive uma antiga já desvinculada da mesa) é recusada. As ferramentas não recebem id de mesa.
  Ferramentas (`server/workbench-mcp/tools.ts`): `get_workbench`, `get_task` (descrição, especificação e
  comentários, como o planejador recebe), `get_plan` (`version`: número, `approved` ou `latest`; padrão: a
  que rege a etapa), `list_plan_versions` (com o pedido de cada versão), `list_forks` (com os resumos
  integrados), `list_attachments` e `get_attachment`. Sem escrita, sem segredos e sem ferramentas do
  catálogo do Maddox. Não é endpoint por token de sistema (fora da OpenAPI e de `PUBLIC_TOKEN_ROUTES`).
- **Registro** (`server/workbench-mcp/register.ts` sobre `ensureRemoteMcp` de
  `src/features/ai/server/opencode-mcp.ts`, compartilhado com o MCP de memórias): por diretório, no
  início de cada turno (central, diretório da sessão, worktree e pasta do plugin; no fork, o diretório
  do fork) e no `onMoved` (worktree recém-criado). Usa a mesma URL pública do Opex do MCP de memórias.
  Só conta como registrado o diretório em que o OpenCode informa o servidor **`connected`**
  (`requireConnected`, até 5 leituras do status a cada 200 ms): URL pública inalcançável a partir do host
  ou segredo divergente deixam o servidor `failed`, e o turno cai na degradação abaixo.
  Lido em paralelo com as memórias do turno e com prazo de 8 s por consulta (nunca prende o turno).
- **Degradação segura**: sem o MCP (sem URL pública, sem chave, banco desconectado ou falha), o turno
  **segue** com o pacote completo no prompt (`workbenchContextFallback`: plano que rege a etapa, histórico
  das versões com os pedidos, resumos dos forks, a tarefa e os anexos com link gerado na hora) e um aviso
  `warn` na Saída da IA. Falha inesperada ao montar o contexto também não derruba a etapa.
- **Anexos durante toda a vida da mesa**: `list_attachments` junta os enviados na mesa e nos forks
  (origem "Mesa"/"Fork N") e os **anexos da página da tarefa** (`task_attachments` prontos, origem
  "Tarefa"). `get_attachment` gera um **link assinado novo (24 h) a cada consulta** — vale em turnos sem
  mensagem (build, retentativa, reconexão), depois de 24 h e para anexos de turnos antigos — e entrega o
  conteúdo direto na resposta quando dá: texto até 200 KB e imagem até 5 MB (conteúdo `image` do MCP).
  Sem Storage acessível (ou para o fork somente leitura, sem `curl`), a resposta diz que o arquivo existe
  (nome, tipo, tamanho) e por que não foi entregue. **Pendente de conferência no host:** se o OpenCode
  2.2.1 repassa o conteúdo `image` do MCP ao modelo; se não repassar, a imagem chega só pelo link.

## Retomada automática depois de um reinício do Opex

OPE-281. O acompanhamento de cada turno vive na memória do processo; o agente roda no OpenCode e sobrevive ao deploy.
Ao iniciar, o servidor volta a acompanhar sozinho as mesas, os refinamentos e os forks que estavam em execução, sem
tela aberta e **sem reenviar a mensagem**. Regras puras em `restart-recovery.ts`, varredura e tentativas em
`server/restart-recovery.ts`, estado compartilhado em `server/restart-state.ts`.

**Quem caiu com o reinício.** Todo início de turno grava `runOwner` (`{ id, preview }`, o processo que o acompanha;
`src/lib/process-id.ts`) e o batimento `heartbeatAt`. Ao achar um `running` sem turno vivo, `reconcile` grava
`interrupted` e, **na mesma atualização**, `restart: { status: "pending", stage, at }`. Tanto faz quem lê primeiro
(tela, rotina ou varredura): a marca não depende do texto do erro. Registro sem `runOwner` (anterior à OPE-281)
conta como reinício.

| Situação | O que acontece |
|---|---|
| Turno de outro processo de produção | marcado e retomado |
| Parado pelo usuário, em exclusão ou aguardando vaga | só `interrupted`, sem retomada |
| Já estava em falha ou interrompido antes do reinício | não muda |
| Parado, reconectado à mão e depois perdido no reinício | retomado (Reconectar desfaz o Parar) |
| Turno de uma prévia do Opex com batimento recente (< 90 s) | não é tocado |

**Varredura.** `startRestartRecovery()` roda uma vez no `register()` de `src/instrumentation.ts`, antes do agendador
e sem segurar o boot. Só em produção: nunca em desenvolvimento nem na prévia (`OPEX_PREVIEW=1`, mesmo banco). Também
pega marcas `pending` de reinícios anteriores. No máximo 3 execuções por vez, builds primeiro; a falha de uma não
impede as demais. Enquanto tenta, a mesa mostra "O Opex reiniciou; reconectando automaticamente…".

| Resultado da consulta ao OpenCode | Mesa |
|---|---|
| Agente trabalhando (`attached`) | volta a `running` e acompanha até o fim |
| Agente terminou na queda (`recovered`) | aplica o resultado uma única vez e segue o fluxo |
| OpenCode fora do ar (`transient`) | nova tentativa em 5, 10, 20, 40 s e depois 60 s, até 10 (≈ 6 min) |
| Nada rodando, sem sessão ou central desativada | parada, com o motivo e as ações manuais |
| Tentativas esgotadas | parada (`restart.status: "exhausted"`), com o motivo; **Reconectar** continua valendo |

**Quando a retomada conta como feita.** Só depois de a execução ser acompanhada (eventos do OpenCode chegando, ou o
host respondendo pelo job do build) ou de o resultado dela ser lido (`server/attach.ts`, usado por mesa, refinamento e
fork). Se o OpenCode sumir entre a consulta e o acompanhamento, o registro volta à espera (`restart: pending`) e a
tentativa conta como `transient`, em vez de virar falha. Um Parar nesse intervalo vence.

**Reserva deixada pelo processo anterior.** `turnClaim` vale por 60 s. Se a mesa segue à espera e sem turno, perder a
reserva é `transient`: a retomada tenta de novo até ela vencer. Só desiste quando outro início assumiu a mesa.

**Resultado aplicado uma vez.** `stepStartedAt` marca o início de cada etapa, inclusive das encadeadas (ex.:
implementação → abrir PR), e é a partir dele que a sessão é consultada: o resultado da etapa anterior não é aplicado à
seguinte. Plano já gravado antes da queda não vira outra versão.

**Rodadas do Sentinela e do Adversário.** Não têm sessão para reconectar. Se a rodada já tinha terminado, inclusive a
refeita, o resultado gravado é aplicado; senão a órfã é encerrada e a rodada é refeita **uma única vez** por etapa
(`restartRedo`, limpo ao mudar de etapa). Se a refeita também cair, a mesa fica parada com **Tentar novamente**.

**Forks.** O fork volta a acompanhar a própria sessão. Não há botão Reconectar no fork: quando a retomada desiste,
resta **Tentar novamente**.

**Prévia do Opex.** Usa o banco da produção: a leitura de uma mesa alheia parada só a **mostra** como interrompida, sem
gravar. O Parar pela prévia continua gravando.

**Horas e vagas.** O período de horas é fechado na varredura e reaberto quando a mesa volta. A retomada não disputa
vaga: a mesa já ocupava a dela.

**Logs** (`module: "agentic-restart"`): uma linha por execução (`kind`, `id`, `code`, `stage`, `outcome`, `attempts`,
`durationMs`, `reason`) e o resumo no fim.

**Limites.** Queda antes de a mensagem chegar ao OpenCode deixa a mesa parada (reenviar poderia duplicar o pedido).
Testes e compilação do plugin, que o app roda sem agente, continuam em **Tentar novamente**.

## Forks da conversa

- Agente **Fork** configurável globalmente e por central, com instruções próprias. Conversas
  paralelas não ocupam vaga nem alteram a tarefa/descrição. Sessão copiada da mesa;
  sem sessão principal, nova sessão com o contexto preservado (o plano que rege a etapa da mesa — o
  **aprovado** nas etapas de execução —, o PR e o repositório no primeiro prompt). Todo turno de fork
  recebe o cabeçalho "Mesa do Opex" e o MCP `opex_mesa` no diretório do fork, inclusive o fork copiado de
  uma sessão que já não tinha o plano no histórico (ver "Contexto da mesa para o agente"). Consumo
  separado (`agentic-fork`).
- **Fork de fork** copia a sessão do pai, sem limite de profundidade; seletor em árvore e atalho para
  o pai. Pai descartado é identificado sem perder os filhos. Filhos também integram no pai, além
  dos demais destinos disponíveis na mesa.
- **Modo Plan/Build** (`mode` no fork): **Plan** = somente leitura (permissões `FORK_READONLY_PERMISSIONS`
  na sessão, protocolo de leitura e agente `plan` no turno); **Build** = pode alterar arquivos na pasta
  da mesa (sessão sem restrição própria, valem as permissões do agente; turno com o agente do papel
  Fork ou `build` quando ele for o `plan`; protocolo proíbe commit/push/merge/troca de branch sem
  pedido). Em Build o protocolo também proíbe subir, reconstruir ou derrubar a prévia com
  docker/docker compose: para uma nova prévia o agente termina a resposta com a linha exata
  `[opex:gerar-previa]` (`FORK_PREVIEW_MARKER`); ao fim do turno (não no de integração) o fork detecta
  o marcador (`wantsPreviewRebuild`) e chama **Gerar nova prévia** da mesa (`pedidoPor: "Fork N"`),
  avisando o sucesso ou o motivo da recusa (ex.: mesa fora de Prévia pronta). Forks em Plan ignoram o
  marcador. O modo inicial vem do agente do papel Fork configurado na central (`plan` → Plan; demais →
  Build). Forks antigos sem o campo são tratados como Plan (eram somente leitura) e sem trava.
- **`ForkModeSelect`** (barra inferior, só com o fork em aberto): alterna Plan/Build (`OptionTabs`)
  apenas com o agente parado (`forkModeBlockReason`: travado, fora de aberto ou respondendo). A troca
  refaz permissões e protocolo da sessão, grava `pendingModeNote` (vai no início da próxima mensagem,
  uma vez), registra aviso na saída, audita e publica `agentic-updated`. Resposta otimista com
  reversão e toast (`useForkAction`).
- **Trava de somente leitura** (`readOnly`): caixa **Somente leitura** no `ForkComposer` ou botão
  **Travar** com confirmação (AlertDialog). Sem volta: o modo fica Plan e o seletor vira o selo
  "Somente leitura (travado)". **Fork de fork não herda** a trava nem o modo do pai (a cópia da sessão
  recebe as permissões do próprio modo). O cabeçalho do fork mostra o modo (`forkModeText`).
- Ciclo: conversar, parar, tentar novamente, **pausar a conversa**, retomar, descartar ou integrar.
  Integração consolida resumo ajustável; usuário escolhe **Contexto**, **Planejador**, **Reabertura**
  ou **Pai** conforme estado/sessão. Resumo é adicional, nunca substitui o conteúdo original.
- **Pausar conversa** (status `closed`, rótulo **"Pausado"** no selo e no seletor) é instantâneo e
  reversível: só libera **Retomar conversa**, **Integrar fork** e **Descartar fork**. A barra do fork
  avisa "Conversa pausada: retome a conversa, integre o que foi levantado à mesa ou descarte o fork.";
  a saída registra "Conversa pausada: retome, integre ou descarte o fork." e, ao retomar, "Conversa
  retomada." O fim real do fork é Integrado, Concluído ou Descartado.
- **Uma única área rolável** usa toda a altura do fork: a saída da conversa e, no fim dela (prop
  `footer` da `Timeline`, com transição Framer Motion), o bloco do estado — **Integrar a conversa ·
  Fork N** (resumo com quebra de conteúdo longo, "Integrar em" com destinos responsivos e motivos de
  bloqueio visíveis, e o campo "O que mudar no resumo?"), o **resumo integrado** (`ForkIntegrated`:
  data, destino e resumo aplicado) ou o aviso de **fork concluído**. Nada disso tem caixa ou rolagem
  própria; a área acompanha o fim quando o bloco muda.
- Os botões da integração (**Cancelar integração** · **Modificar resumo** · **Integrar**, ou
  **Voltar** · **Enviar ajuste**) ficam na **barra inferior fixa** do fork, ao lado do Abrir fork
  (`useForkIntegration` compartilha o estado entre o corpo e os botões; Ctrl+Enter no ajuste aciona
  Enviar ajuste). Reabertura exige confirmação. Cancelar volta o fork a Pausado.
- Na conclusão, política `forks.onWorkbenchDone`: perguntar (padrão), concluir ou manter. Exclusão da
  mesa remove forks e sessões sem dispensar a limpeza do ambiente do Opex. Sessões pendentes são
  retomadas pelos Crons. Excluir uma central também preserva os registros se a limpeza das sessões
  dos forks falhar, oferecendo nova tentativa. Auditoria `ForkDaMesa` (abertura com `modo`/`somenteLeitura`, trocas de modo e trava) e eventos `agentic-updated`
  em `private-app`.
- APIs autenticadas em `/api/agentic/workbenches/[id]/forks`: listar/criar (`parentForkId?`,
  `readOnly?`, `mode?`), detalhe, excluir, mensagens, ações, permissões, formulários, eventos NDJSON e
  decisão `done-prompt`. O `ForkDto` expõe `mode`, `readOnly` e `liveChat`. A mensagem no fork
  ativo parado abre turno novo; executando, com o chat durante a execução ligado, entra no turno
  atual (ver "Chat durante a execução").

| Ação (`POST …/forks/[forkId]/actions/[action]`) | Corpo | Efeito |
|---|---|---|
| `close` · `resume` · `interrupt` · `retry` · `integrate` · `cancel-integration` | — | Ciclo de vida do fork |
| `revise-summary` | `{ text }` | Ajusta o resumo da integração |
| `apply` | `{ target }` | Integra no destino (`context`, `planner`, `reopen`, `parent`) |
| `set-mode` | `{ mode: "plan" \| "build" }` | Troca o modo (agente parado; 409 se travado) |
| `lock` | — | Trava como somente leitura (Plan), sem volta |

## Modelos de fallback

- **Configuração**: cada papel (Planejamento, Implementação, Build e ambiente, Pull Request, Fork da
  conversa) tem a lista **Modelos de fallback** (`FallbackModelsField`, abaixo de agente/modelo/variante):
  até **5** itens (`MAX_MODEL_FALLBACKS`), cada um com **modelo + variante** (mesma busca do
  `ModelSearchPicker`); o agente continua o do papel. **Adicionar fallback**, remover e **ordem por
  arrastar** (dnd-kit) — a ordem é a ordem de tentativa. Item repetido ou igual ao modelo principal é
  apontado no campo e recusado pelo schema (`agentConfigSchema.fallbacks`, `superRefine`).
- **Peças compartilhadas (OPE-181)**: a lista, o limite e a validação ficam no módulo puro
  `@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks` (`modelChoiceSchema`, `fallbackListSchema`, `fallbackConflict`,
  `addFallbackIssues`, `normalizeFallbacks`; `agentic/schemas.ts` reexporta `MAX_MODEL_FALLBACKS`,
  `modelChoiceSchema` e `ModelChoice`) e o campo em `@nandobfer/integracoes/modules/integrations/ia/features/ai/components/model-picker/FallbackModelsField`.
  As mesmas peças servem ao Agente Adversário, ao Arquiteto (OpenCode), ao Revisor de PR, ao Refinador,
  aos agentes rotineiros (motor OpenCode) e ao Maddox; o `ProviderModelCard` mostra a lista com a prop
  `fallbacksName` (só com o OpenCode). Ao salvar, o `assertCatalog` também confere cada fallback no
  catálogo do OpenCode ("Fallback 1: modelo … não está disponível no OpenCode").
- **Na central** (aba Agentes, etapa personalizada): `OptionTabs` **Usar os do padrão** (padrão; resumo
  "Fallback do padrão: A → B"), **Personalizar** (a lista da central **substitui** a padrão, não soma;
  começa com a cópia da padrão) e **Sem fallback**. Etapa que herda o padrão inteiro herda também os
  fallbacks. Gravado em `agents.<papel>.fallbacks`: ausente/`null` = herda, `[]` = sem fallback, lista
  = substitui (`resolveAgent`). Nos agentes padrão, ausente = sem fallback (configurações antigas
  continuam válidas, sem migração).
- **Quando troca**: só quando o **modelo/provedor falha** — o OpenCode encerra a execução com erro
  (limite de uso, cota, autenticação, modelo indisponível, sobrecarga), não consegue selecionar o modelo
  ou recusa a mensagem (`TurnResult.failure = "model"`, `lib/ai/opencode-run.ts`).
- **Cota/limite de uso do provedor** (OPE-127): a cota esgotada da Anthropic chega como HTTP 429
  `provider.rate-limit`, que o OpenCode **não** encerra — agenda novas tentativas
  (`session.retry.scheduled`) respeitando o `retry-after`, às vezes de horas. **Todo turno do OpenCode
  do app** leva a política `DEFAULT_PROVIDER_LIMIT_POLICY` (`TurnRequest.providerLimit`,
  `lib/ai/opencode-events.ts`): desde a OPE-181 ela é o padrão do próprio `runAgentTurn` quando o pedido
  não traz outra, e os pontos com corrente de fallback (mesa, fork, Adversário, Arquiteto, Revisor de PR,
  Refinador, rotineiros e Maddox) também a passam explícita. O turno **desiste** das novas tentativas quando o erro é de limite/cota (`isProviderLimitError`: tipos
  `provider.rate-limit`/`quota`/`free-limit`/`budget-limit`/`model-budget-limit`, status 429 ou mensagem de
  limite/cota) **e** a próxima tentativa fica para daqui a **mais de 60 s** ou já é a **3ª** por limite
  (`shouldAbandonRetry`). A cota que **encerra** a execução (`session.execution.failed` com erro de
  limite/cota, ex.: `provider.quota`) também sai com `limited`, e a parada sem fallback ganha o mesmo
  motivo claro. Limite passageiro de poucos segundos continua com o OpenCode tentando;
  sobrecarga, erro interno, transporte e tempo limite nunca desistem. Ao desistir, interrompe a execução
  no OpenCode, espera ela parar e termina o turno como falha do modelo (`limited: true`), com o motivo
  "Limite de uso do provedor em anthropic/… (provider.rate-limit: …); o OpenCode só tentaria de novo em
  03/11, 18:40" (horário de Brasília): o fallback assume com o aviso de sempre na saída (gravado no
  histórico da mesa). **Sem fallback** (ou com a corrente esgotada), a mesa/o fork falha na hora com o
  motivo + "Nenhum modelo de fallback configurado para esta etapa." (ou "Todos os modelos de fallback
  também falharam."), em vez de ficar parada até o tempo limite de 3 h. O mesmo vale para cada agente
  com corrente própria: a falha mostra o motivo real do limite, nunca "Interrompido" pelo tempo limite.
  Reconexão (`attach`) não desiste. O **Parar** do usuário durante a janela da desistência (até os 15 s
  de espera do fim da execução) manda mais que o limite: o turno termina **interrompido** e não troca
  de modelo. **Não** troca ao
  Parar, com a conexão com o OpenCode perdida, na reconexão (que não envia mensagem) nem em erros da
  etapa (build falhou, plano vazio, PR sem URL).
- **Como continua** (`runWithFallback`, `server/model-fallback.ts`): reenvia o turno **na mesma
  sessão** com o próximo modelo da corrente (`modelChain`: principal + fallbacks, sem repetidos),
  pedindo para retomar ("A execução anterior desta etapa não terminou (motivo). Retome de onde parou…";
  no fork, "A resposta anterior não terminou…"). A saída avisa: "anthropic/opus falhou (limite de uso):
  continuando com openai/gpt-5 (high) — fallback 1 de 2." (e o log da central). Se o último também
  falhar, a mesa (ou o fork) falha como hoje, com o erro do último modelo. O custo das tentativas soma
  no turno.
- **Só naquele turno**: cada turno novo (inclusive os encadeados) começa pelo modelo principal.
- **Com a troca de modelo na mesa/fork**: o modelo trocado vira o principal e a lista do papel continua
  valendo atrás dele (pulando o que for igual). No fork vale para as mensagens e para a consolidação
  do resumo (lista do papel Fork da conversa; agente do Mode).
- **Regra geral (OPE-181)**: todo turno do OpenCode do app passa `providerLimit` (padrão da lib) e roda
  pela corrente `runWithFallback`, com o aviso da troca no canal da feature (barramento da mesa, da
  revisão ou do refinamento; avisos da versão do Arquiteto; passo da execução do rotineiro; linha no chat
  do Maddox) e no log (`from`, `to`, posição N de M, motivo). Cada feature guarda a própria lista (ver o
  módulo dela). Fora da corrente, com o motivo: as features one-shot pelo `streamAi` (ver
  `modules/ai.md`), o Arquiteto com provedor direto, o subagente de título do Maddox e o provisionamento
  dos rotineiros.

## Trocar o modelo na mesa e no fork

- **Na barra inferior da mesa** (`WorkbenchModelSettings`, à esquerda, antes do divisor e da chave
  **Gerar prévia**): o **texto do modelo em uso** (`ModelInUse`: ícone + nome do modelo e, com variante,
  ícone de cérebro + variante; cor primária quando definido nesta mesa; a dica/rótulo acessível traz
  "Modelo do Plano: X (high), da central | do padrão global | definido nesta mesa") e **um único botão de
  configuração** (ícone `Settings2`, "Configurar modelos por etapa"). Não há mais o seletor de modelo nem
  o botão de variante separados (OPE-126).
  - O texto mostra o papel da **etapa atual** (`STAGE_MODEL_ROLE`, tabela abaixo). Na **Revisão adversária**
    mostra o modelo efetivo do **Agente Adversário** nesta mesa, com a origem ("Modelo do Agente Adversário:
    X, do Agente Adversário | definido nesta mesa"; `models.adversarial`) — desde a OPE-187 não é mais só
    leitura. Em **Concluindo** e **Concluída**, e quando a central não pôde ser lida (`models: null`), texto e
    botão ficam ocultos.
- **Popover "Modelos por etapa"** (`ModelSettingsPopover`, abre acima do botão): cabeçalho "Vale a partir do
  próximo turno. Precedência: mesa > central > padrão global." e uma seção por etapa — **Refinamento** (só
  durante o refinamento, OPE-137), **Planejamento**, **Implementação**, **Agente Adversário** (OPE-187, só quando a
  revisão adversária se aplica à mesa: Agente Adversário ativo e a central no escopo), **Build e ambiente**, **Pull
  Request** e **Fork da conversa** — no padrão da aba Agentes da central (mesmos `AgentRoleSection` e
  `ModelVariantFields` compartilhados com `AgentRolesCard`/`AgentConfigFields`):
  - `OptionTabs` **Padrão da central** / **Personalizar nesta mesa**. No padrão, um resumo do valor herdado com
    a origem ("Claude Opus (high) · da central" ou "· do padrão global"). Personalizado: campos **Modelo**
    (busca do OpenCode) e **Variante (raciocínio)** (só quando o modelo tem variantes). Agente e fallbacks não
    mudam aqui (são os da central).
  - **Agente Adversário** (OPE-187, decisão do dono): o herdado vem da aba **Agente Adversário** (Integrações ›
    IA), não da central — `OptionTabs` **Padrão do Agente Adversário** / **Personalizar nesta mesa**, origem
    "· do Agente Adversário" (`source: "adversary"`), como o Refinamento faz com o Agente Refinador. Precedência
    real: mesa > aba do Agente Adversário. A troca vale para as próximas rodadas da revisão adversária desta mesa
    (`adversarialTurn` passa `modelOverrides.adversarial` a `runAdversaryRound`, que aplica `applyModelOverride`
    sobre o agente da aba); agente, fallbacks, instruções, nível e o momento da revisão continuam os da aba. A
    seção **não aparece no popover do fork** (o fork nunca roda a revisão — `hiddenRoles` em `ForkModelSettings`).
  - **Grava na hora, por etapa**: escolher modelo ou variante chama `PUT .../model` com o **papel daquela
    seção**; "Personalizar" sozinho só abre os campos (preenchidos com o herdado) e não grava; "Padrão da
    central" numa etapa trocada envia `model: null`. Escolher um modelo **qualquer**, inclusive o mesmo que já
    está no campo, grava e zera a variante — é assim que se fixa na mesa o modelo que hoje é herdado (e que,
    na central, se volta à variante padrão).
  - **Qual etapa é afetada**: badge **Etapa atual** na seção do papel da etapa em que a mesa está; a seção em
    gravação ganha borda/fundo primário e "Alterando" (texto ao vivo "Alterando: <etapa>" para leitores de
    tela); o toast nomeia o papel ("Modelo da Implementação trocado: vale a partir do próximo turno"; no Agente
  Adversário, "Modelo do Agente Adversário trocado: …" e, ao voltar, "…de volta ao padrão do Agente Adversário").
- **Na etapa inicial da mesa** (`StartWorkbench`, antes de **"Abrir mesa e gerar o plano"** — OPE-134): o
  mesmo controle (`StartWorkbenchModelSettings` sobre `ModelSettingsControl` + `WorkbenchModelSections`), com o
  texto do modelo do **Plano** e o popover das etapas (com o Refinamento e, quando a revisão adversária se
  aplica à central, o **Agente Adversário** — OPE-187), **"Etapa atual"** no Planejamento. A tela lê a aba do
  Agente Adversário (`useAdversarialSettings`) e decide pela mesma regra pura do servidor (`adversaryAppliesTo`,
  `adversarial-agent/scope.ts`); enquanto ela carrega, a seção fica oculta. O controle fica
  no início da linha (`mr-auto`) e o botão de abrir à direita (`ml-auto`), na mesma posição relativa da barra
  da mesa.
  - **A escolha é só da tela** (estado local, sem gravar na tarefa): vai como `modelOverrides` no
    `POST /api/agentic/workbenches` e a mesa nasce com ela, então o **primeiro turno** (planejamento) já usa o
    modelo escolhido. Abrir pela fila da central (`startWorkbenchInCentral` chamado pelo motor, sem o
    parâmetro) ou recarregar a página volta aos padrões da central/global — decisão do dono na OPE-134.
  - O servidor confere **todos** os modelos no OpenCode numa única chamada (`assertAgentConfigs` via
    `validatedStartOverrides`, `server/models.ts`) **antes** de criar a mesa: modelo/variante inexistente →
    400 sem mesa aberta. A criação grava `modelOverrides`, audita os modelos escolhidos (`depois.modelos`) e
    avisa na mesa ("Modelos escolhidos na abertura: …").
  - Os modelos da tela saem de `draftWorkbenchModels` (`logic.ts`), a mesma regra de `toModelChoice` usada pelo
    servidor: a cada troca local o texto em uso, o herdado e a origem são recalculados.
  - Payload (`startWorkbenchSchema`): `modelOverrides?: { refinement?|planning?|implementation?|adversarial?|build?|pr?|fork?:
    { model, variant } }` — só modelo próprio (`model` não nulo); papel fora da lista é recusado (400).
- **Precedência por etapa**: troca da mesa > central (só quando a central personaliza o **modelo** do papel)
  > Configurações Padrão (`resolveAgent` + `applyModelOverride`; origem em `modelSource`, `logic.ts`).
- **Troca modelo e variante; o agente não muda** (o da etapa na mesa; no fork, o do modo Plan/Build).
  Conferida no OpenCode como nas configurações (`assertAgentConfigs`; modelo ou variante inexistente →
  400; OpenCode desconectado não bloqueia).
- **Alcance na mesa: só o papel escolhido, só nesta mesa** (`modelOverrides` por papel no
  `agentic_workbenches`). A troca fica gravada (inclusive ao reabrir a mesa) e vale para todos os turnos do
  papel — inclusive os automáticos (conflito, merge automático e apagar a branch, no papel Pull Request) — e
  para o apontamento de horas (`timer-sync`). A revisão automática do PR (`pr-review`) tem configuração
  própria e não usa a troca.

  | Etapa da mesa | Texto mostra / "Etapa atual" no popover |
  |---|---|
  | Planejando, Triagem do Sentinela, Plano pronto, Mudanças pedidas no PR | Plano (papel Planejamento) |
  | Implementando, Conferência de desvios, Desvios para decidir, Revisão bloqueou | Implementação |
  | Revisão adversária | Agente Adversário (troca desta mesa ou o da aba do agente — OPE-187) |
  | Na fila do build, Subindo a prévia, Prévia pronta | Prévia (papel Build e ambiente) |
  | Abrindo o PR, PR aberto, Resolvendo conflitos, Corrigindo o CI, Mergeando o PR, Excluindo a branch remota | Pull Request |
  | Concluindo, Concluída | texto e botão ocultos |

  Com falha, vale a etapa em que a mesa parou. "Mudanças pedidas" é do Plano (o turno seguinte é o
  replanejamento). `STAGE_MODEL_ROLE` é um `Record` exaustivo: etapa nova precisa entrar nele.
- **Papel Fork da mesa** (`modelOverrides.fork`, OPE-126): o modelo da seção **Fork da conversa** vale para os
  forks desta mesa, a partir da próxima mensagem (relido a cada mensagem e na consolidação do resumo),
  exceto os forks com troca própria. Não afeta os turnos da conversa principal (`workbenchTurnAgent`).
- **No fork** (`ForkModelSettings`, ao lado do Modo, só com o fork em aberto): mesmo padrão — texto do modelo
  do fork + um único botão que abre o mesmo popover, começando por **Este fork** ("Padrão da mesa" /
  "Personalizar neste fork", grava `PUT .../forks/[forkId]/model`, badge "Etapa atual" só nele) e seguido das
  etapas da mesa (gravam na mesa). **Precedência no fork**: troca do fork > Fork da mesa > central > global
  (`forkBaseAgent`/`forkModelChoice` em `server/models.ts`). Fork novo — inclusive fork de fork — começa no
  Fork da mesa (não herda a troca da origem). Fork integrado ou concluído → 409.
- **Com o agente respondendo**: o botão continua habilitado; o turno em andamento termina com o modelo antigo e
  a troca vale **a partir do próximo turno** (a mesa relê a troca a cada turno em `executeTurns`). A saída avisa
  ("Modelo do Plano trocado para X (high): vale a partir do próximo turno."; Fork da mesa: "…vale a partir da
  próxima mensagem dos forks desta mesa (exceto os que têm modelo próprio)"; no fork, "…da próxima mensagem").
- Resposta otimista com reversão e toast (`useSetWorkbenchModel`, `useSetForkModel`, regra pura
  `optimisticModelChoice`: voltar ao padrão mostra o herdado na hora); auditoria (`MesaDeTrabalho`/`ForkDaMesa`:
  etapa, modelo antes/depois, `trocado`) e `agentic-updated` no Pusher (atualiza mesa e forks).
- DTO: `WorkbenchDto.models` (papéis `planning`, `implementation`, `build`, `pr`, `fork`, mais `refinement` só no
  refinamento e `adversarial` só quando o Agente Adversário se aplica à mesa) e `ForkDto.model`, cada um
  `{ model, variant, overridden, inherited, source, inheritedSource }` já resolvido (`source`: `fork` | `workbench` |
  `central` | `global` | `refiner` | `adversary`); `null` quando a central não pôde ser lida. O antigo
  `WorkbenchDto.adversarialModel` (só leitura) saiu na OPE-187: o modelo do Agente Adversário é `models.adversarial`.
  Regras: `applyModelOverride`/`asModelOverride`/`modelSource`/`roleBaseAgent`/`roleModelSource`/
  `toModelChoice`/`draftWorkbenchModels` (`logic.ts`) e `server/models.ts`.
- Rotas: `PUT /api/agentic/workbenches/[id]/model` `{ role, model, variant }` (papéis `refinement`, `planning`,
  `implementation`, `adversarial`, `build`, `pr`, `fork`; mesma regra na ferramenta `set_workbench_model` do Agente
  Opex). A troca do `adversarial` é gravada mesmo quando o Agente Adversário não se aplica à mesa (decisão do dono,
  OPE-187): fica oculta na tela e passa a valer se ele for ligado depois para a central. Fork:
  `PUT /api/agentic/workbenches/[id]/forks/[forkId]/model` `{ model, variant }`; `model: null` volta ao padrão.
  `POST /api/agentic/workbenches` aceita `modelOverrides` (etapa inicial, OPE-134).

## Filtros avançados e builder Docker

- **Todos os projetos** agrega tarefas dos projetos com central. A seleção continua no navegador;
  a mesa usa a central do projeto da tarefa aberta, sem sobrescrever a seleção Todos.
- Ordem: **Só mesas ativas** → seletor de central → colunas com **Todos** → estado da mesa → busca
  (inclui resumo).
- **Só mesas ativas** (`activeOnly`, padrão desligada; regra `isActiveWorkbench`): mostra só as
  tarefas com **mesa aberta e não concluída** — qualquer etapa de Planejando a Finalizando, inclusive
  PR aberto, falha/interrompida e aguardando vaga. Tarefa sem mesa, só na fila da central e mesa
  Concluída ficam de fora. **Restringe (E)** os demais filtros: colunas, estado da mesa e busca
  continuam valendo (com "Sem mesa" marcado a lista fica vazia). Filtros salvos antes da chave
  continuam válidos, com ela desligada (`z.boolean().default(false)`, sem trocar a chave `v1`).
  Estados combinam por OU: interação, falha/interrupção, agente trabalhando, sem mesa, fila e etapas.
  "Implementando" inclui Revisão adversária, Revisão bloqueou (esta também em "Requer interação"),
  Conferência de desvios e Desvios para decidir (o `plan_triage` entra em "Planejando").
  Filtros combinam entre si por E. Persistência aditiva compatível com `opex:dev-center-filters:v1`;
  registros antigos sem estados continuam válidos. `allColumns` distingue ausência de seleção
  explícita (nenhuma coluna) do filtro legado vazio (todas).
- `environment.dockerBuilder` (vazio = padrão do host) lista builders reais via OpenCode em
  `GET /api/agentic/centrals/[id]/docker-builders`; nome validado e disponibilidade no teste da
  central. Prévia **Local** usa `BUILDX_BUILDER` sem `docker buildx use`; no **GitHub Action**, vale
  o builder do runner, preservando backup opcional, portas e publicação remota.

## Saída ao vivo

- `hub.ts` (em memória, `globalThis`): cada evento ganha `seq` por execução, vai na hora para quem
  assiste e é gravado em lote em `agentic_events` (textos seguidos viram um documento; saída de
  ferramenta cortada em 20 mil caracteres guardando o fim). Raciocínio e progresso de ferramenta são
  só ao vivo. O **refinamento de tarefas** reusa este barramento/coleção (chave = id do refinamento).
- **Histórico em páginas JSON, ao vivo assinado antes (OPE-188)**: inspeções de rede corporativa (FortiGate, VPN)
  seguram uma resposta que não termina (o stream NDJSON) e só a entregam segundos depois, de uma vez — o
  dono media 2 a 4,5 s até o cabeçalho do stream, com o servidor e o Cloudflare respondendo em ~35 ms. Uma
  resposta comum passa assim que termina. Por isso a rota de eventos tem modos (`stream-query.ts`, puro;
  `streamQueryOf`/`wantsSnapshot` em `server/stream-mode.ts`, leve; parâmetro inválido ou modos misturados =
  400 `INVALID_STREAM_QUERY`):
  - `?history=1&after=N&limit=L`: uma **página** em JSON `{ events, lastSeq, more }` (`historyResponse`: grava o
    pendente e lê até `limit` eventos de `seq > N`; `after` padrão 0, `limit` padrão 300 e no máximo 1000;
    `lastSeq` é o maior `seq` da página ou o próprio `after`; mesmo 404 de sempre);
  - `?live=1`: o NDJSON **só ao vivo**, sem ler o banco: assina, manda `live-from` (o maior `seq` já publicado,
    lido depois de assinar) e repassa tudo o que for publicado depois, inclusive os eventos transitórios
    (`reasoning`, `tool-progress`, `pr-watch-step`), que nunca vão para o banco;
  - `?after=N`: o NDJSON sem `reset`, só com os eventos gravados de `seq > N` (cursor com `seq: { $gt: N }`), o
    que chegou ao vivo nesse meio-tempo, `ready` e o ao vivo (disponível; a tela usa `?live=1`);
  - sem parâmetro: o NDJSON completo de sempre (abaixo).
  O cliente (`useEventStream`) abre a cada conexão, **em paralelo**, o stream `?live=1` e a primeira página do
  histórico. A primeira página aplica `reset` e já pinta a tela (sem esperar a mesa inteira); as seguintes
  continuam de `lastSeq`, cada uma com o próprio prazo de 20 s. Tudo o que o ao vivo entrega enquanto isso fica
  numa fila. Com o histórico pronto e o `live-from` já conhecido: se o histórico ficou antes do `live-from`, as
  páginas que faltam são lidas **antes** do `ready`, e o `ready` sai junto com a fila (descartando os eventos
  gravados de `seq` até o último do histórico) — a saída guardada só é trocada pelo histórico completo, sem
  retroceder. Sem o `live-from` ainda (o stream preso na inspeção de rede), o `ready` sai assim que o histórico
  acaba; quando o `live-from` chegar, o buraco (se houver) e a fila entram por cima. Depois o ao vivo segue direto. Assim nada se perde entre o histórico e
  o ao vivo, nem os transitórios publicados durante a carga. Caiu o stream ou falhou uma página: refaz tudo em
  3 s mantendo a saída exibida. Vale para mesa, forks, refinamento, revisão de PR e bootstrap de projeto
  (`eventStreamResponse`). Atrás desse intermediário o **ao vivo** continua chegando em rajadas atrasadas; a
  saída gravada não espera mais por ele. Medição (Chromium atrás de um proxy que segura o NDJSON por 3 s, como
  o FortiGate, com o histórico ainda numa resposta só): "Carregando a saída…" ia de ~3,0 s a ~1,2–1,4 s na
  primeira visita, no `next dev` (sem segurar nada o mesmo `next dev` dá ~1,1–1,2 s; o resto é custo do modo
  dev); o histórico inteiro da maior mesa (5,4 MB, ~1,36 MB com gzip) saía em ~0,2 s — em páginas de 300 eventos
  a primeira pinta antes.
- **Outros streams com retrato (OPE-188)**: chat do Agente Opex/Maddox (dono, portal e rotineiros), log do
  build, diagrama do Arquiteto e log do deploy (Ambientes) começam por um retrato. Cada um aceita
  `?snapshot=1` (JSON `{ lines }` com as mesmas primeiras linhas do stream: `sessionStreamResponse`,
  `buildLogSnapshot`, `diagramStreamSnapshot`, `deploySnapshot` — este só lê e não retoma o deploy; o log do
  deploy é `POST`). O cliente pede o retrato em paralelo ao stream (`fetchStreamJson`, `src/lib/stream-json.ts`)
  e o aplica só se o stream ainda não entregou nada na conexão; quando a primeira linha do stream chega, ela
  manda (o retrato dela substitui o do JSON). Fora do escopo: as gerações pontuais por NDJSON (resumo,
  estimativa, prévia de orçamento) — não têm retrato e chegam no fim atrás desse intermediário.
- `GET /api/agentic/workbenches/[id]/events` (NDJSON completo): `reset` + tudo o que foi gravado + `ready` + ao
  vivo, `ping` a cada 15 s. Sem buracos: assina, grava o pendente, manda o `reset`, escreve o histórico
  **conforme o cursor lê** (`streamWorkbenchEvents`, lotes de 200, sem esperar a mesa inteira), repassa o
  que chegou ao vivo nesse meio-tempo, manda `ready` (fim do histórico) e só então segue ao vivo,
  descartando `seq` repetido. Fechar a conexão no meio do histórico para a leitura e fecha o cursor.
  A rota da mesa só **confere a existência** (`assertWorkbenchExists`, 404 igual ao de sempre): o DTO
  completo (e o `reconcile`) vem do `by-task`, que a tela sempre busca antes. Forks, refinamento e
  revisão de PR usam o mesmo `openEventStream` (com `ready`) (OPE-188).
  O cliente (`useWorkbenchStream`/`useEventStream`) reconecta sozinho (3 s; 45 s sem nada = reconectar) e
  reconstrói com `applyTimelineLine` (`timeline.ts`, puro), aplicando as linhas uma vez por quadro.
- **Saída já vista aparece na hora (OPE-188)**: a saída carregada fica em memória na aba
  (`timeline-cache.ts`, LRU de 12 por URL do stream, sem persistir; exclusão da mesa/descartar o fork
  esquece). Ao voltar a uma mesa, a Saída mostra a guardada (sem "Carregando a saída…"); o histórico é
  relido por trás (em JSON) e a tela **troca de uma vez** quando ele chega (`stream-view.ts`, puro: com saída
  exibida, o `reset` abre uma carga em preparo que vira a exibida no `ready`). A reconexão segue a mesma
  regra, então não pisca mais o vazio. A tela nunca é remendada a partir do último `seq` visto ao vivo
  (decisão do dono): textos agrupados no banco e `seq` reaproveitado após reinício duplicariam a saída; o
  `after` do stream sempre vem do histórico relido.
- **Saída longa virtualizada (OPE-188)**: `Timeline` desenha a lista por `TimelineList` (`VirtualStack`
  de `src/components/list`): inteira até 50 itens e virtualizada acima (TanStack Virtual, altura medida
  por item), em todas as saídas (mesa, forks, refinamento e revisão de PR). `TimelineItemView` é
  memorizado (só o item alterado redesenha). "Acompanhar o fim" continua: além da mudança da `timeline`,
  o `useStickToBottom` observa a altura do conteúdo (`contentRef`, `ResizeObserver`) e prende ao fim
  quando a medição dos itens muda a altura. Só os itens que chegam depois de a lista montar animam a
  entrada; a saída que já estava pronta aparece parada. Itens que saem da janela voltam com o estado
  inicial (ferramenta recolhida). Na reconexão do SSE o runner relê as pendências da
  sessão (ver "Reconectar") e a timeline **atualiza o item pelo id** (pergunta/permissão reenviadas
  não duplicam). A queda da conexão do navegador/Pusher é coberta pelo `RealtimeStatusBanner`,
  que invalida as consultas ativas ao reconectar — a pendência persistida reaparece sem clique.
- Mudanças de etapa/pedidos chegam pelo Pusher (`agentic-updated` em `private-app`, payload
  `{centralId, workbenchId, taskId}`) → `useAgenticRealtime` invalida as consultas `["agentic"]` com
  `cancelRefetch: false` (um evento não cancela e reinicia a busca em andamento, como a da mesa que está
  abrindo). Com `workbenchId` no payload, as consultas de **outra** mesa (`["agentic","workbench",outraTarefa]`,
  `["agentic","forks"|"builds",outraMesa]`, regra pura em `realtime-invalidation.ts`) só ficam
  desatualizadas (`refetchType: "none"`) e são buscadas na próxima visita; o resto recarrega (OPE-188). Na Central de desenvolvimento, `useTasksRealtime` também
  mantém a lista de tarefas atualizada (ver "Central de desenvolvimento", "Tempo real").
- Tela: cabeçalho (código → página da tarefa, etapa, "ao vivo", custo, branch, worktree, porta,
  prévia, PR), passos (Plano → Implementação → Prévia → Pull Request → Concluída), abas
  **Descrição** e **Spec.** (as primeiras da barra: descrição e especificação técnica da tarefa em
  Markdown, só leitura, lidas por `useTaskDetail`; vazias mostram "Sem descrição."/"Sem
  especificação técnica." com o atalho **Abrir a tarefa**, onde o texto é editado; falha ao
  carregar com "Tentar novamente"; componente `TaskTextView`), **Saída da IA** (aba aberta ao
  entrar na mesa; turnos, texto em Markdown, ferramentas recolhíveis — abertas enquanto executam,
  avisos), **Plano vN** (versões) e **Forks (N)** (quando houver), pedidos pendentes e barra de
  ações com o campo de correção. A barra de abas rola na horizontal quando não cabe; a aba ativa entra
  na área visível sozinha e, abaixo de `lg`, um esmaecido na borda (no lugar da barra de rolagem)
  avisa que há mais abas (`WorkbenchTabs`, `scrollEdges`).
- **Citar uma linha da saída** (`ReplyTargetProvider` no `WorkbenchView`): cada linha do texto da
  IA, do **Plano** e das abas **Descrição** e **Spec.** tem, no hover, **Citar no campo de resposta**, que insere `> linha` no cursor do
  campo focado por último (resposta de pergunta pendente, correção/feedback da etapa, **Informações
  adicionais**, mensagem do Abrir fork). Sem campo aberto: no desktop (OPE-245, D4) abre o popover do
  **Implementar** ("Informações adicionais") com a citação no fim do rascunho e, sem Implementar na etapa, o
  popover do primeiro feedback; no celular abre o primeiro feedback da etapa na mesa (`revise-plan` →
  `request-correction` → `submit-pr-feedback` → `reopen`) já com a citação; sem nenhum, copia a linha (toast). Selecionando texto, **Citar o trecho no campo de resposta** (botão
  no fim da seleção) cita só o trecho, pelo mesmo destino. Cada fork tem provider próprio: a linha do fork vai para a mensagem
  do fork ou o pedido de ajuste do resumo da integração.
- **Copiar bloco de código**: todo bloco de código da saída (e do Plano, Descrição e Spec.) tem o botão
  de copiar sempre visível no canto superior direito, numa faixa fora da área que rola, à direita do
  citar de cada linha (posição decidida pelo dono no plano da OPE-189, no lugar de "à esquerda do
  citar"; componente compartilhado do `Markdown`; ver `aicontext/use-para-atualizar-tema-e-componentes-ui.md`).
- **Rolagem da saída** (`useStickToBottom`, `src/hooks/`, compartilhado com o chat do Agente Opex): a aba
  "Saída da IA" **abre no fim** (primeira visita e volta à mesa) e acompanha o fim do stream sozinha
  sempre que o conteúdo cresce — inclusive quando um item do **meio** da lista muda (ex.: o fim de
  um turno) — enquanto o usuário estiver no fim. Só uma rolagem **do usuário** (roda, toque, tecla ou
  arrastar a barra, até 1 s antes) solta o acompanhamento: o **para** (não volta sozinho) e aparece um
  botão flutuante **Ir para o final**; ao voltar ao fim ou clicar no botão, o acompanhamento **retoma**.
  As rolagens que o próprio app faz não soltam e voltam ao fim (OPE-188: o virtualizador do TanStack rola
  até o `initialOffset`, 0, ao montar, e isso deixava a saída no topo ao voltar à mesa e a ~22 mil px do fim
  na primeira carga). O `VirtualStack` também parte da rolagem atual do contêiner quando a lista passa de 50
  itens. O botão rola suave, desligando o movimento com `prefers-reduced-motion`.
- **Avisos de memória com detalhe** (OPE-139): os avisos de gravação de memória na Saída da IA (mesa e
  forks) — "Memória gravada/editada/fixada/desafixada/reativada/inativada/excluída pelo agente…" (agente
  desenvolvedor e Agente Adversário) e "O Agente Mentor aprendeu com esta mesa…" (OPE-165; os antigos
  "registrou/atualizou/sugeriu uma memória…" continuam no histórico) — têm
  o texto como gatilho de um painel (`NoticeMemoryDetail` → `MemoryDetailPopover`): **passar o mouse**
  abre a prévia e o **clique fixa** o painel (fecha por Esc, clique fora, botão de fechar ou outro
  clique no texto; `useHoverPopover` com `pinOnClick`). O painel mostra **título** (com "Resumo sendo
  gerado…" enquanto o Engramind não responde), **canal** (título da lista + slug), **categoria**
  (rótulo da lista de categorias), **conteúdo completo** e a ação no rodapé.
  - O evento `notice` leva só a **referência** (`memories?: WorkbenchNoticeMemoryRef[]`):
    `{ kind: "memory", agentId, memoryId, centralId?, clientId?, action }` ou, na sugestão do Mentor,
    `{ kind: "suggestion", mentorRunId, part: "main" | "extra" }`. Título, categoria e texto **não** são
    copiados para o evento: o painel lê a memória **ao abrir**, pelas rotas do dono da lista
    (`memoryDetailPath` de `src/features/ai/memory-notice.ts`), que consultam o Engramind com o token do
    app. A sugestão lê a execução (`GET /api/adversarial/mentor/runs/[id]`): aguardando, mostra a
    proposta como "Sugestão, ainda não gravada" (categoria "Definida ao gravar"); aprovada, mostra a
    memória gravada.
  - Aviso com várias memórias (o aprendizado do Mentor, ou a lição dividida antiga): uma aba por memória
    (**Memória 1**, **Memória 2**…).
  - Memória excluída (aviso de exclusão ou 404 depois) mostra "não está mais no Engramind"; falha de
    leitura mostra "Tentar novamente". Avisos antigos, sem a referência, continuam como texto.

## Subagentes e trabalho em segundo plano (OPE-216)

Desde a v2.3 do OpenCode **todo subagente roda em segundo plano**: a chamada volta na hora, a execução
principal termina (`session.execution.succeeded`) e, quando o subagente acaba, o OpenCode entrega o
resultado na caixa de entrada da sessão e a **acorda numa execução nova**. Desde a v2.3.1 um comando de
terminal que estoura o tempo também vai para segundo plano. O Opex não impede os agentes de lançar
subagentes: o turno **espera**.

- **O turno só termina com a sessão quieta** (`runAgentTurn`, `lib/ai/opencode-run.ts`; pendências em
  `lib/ai/opencode-background.ts`): no fim de execução com sucesso, o runner lê os jobs rodando da sessão
  (`experimental.job.list` com `descendants: true` — o neto de um subagente ocioso conta —, por tipo: subagente,
  comando, outros), a caixa de entrada
  (`session.inbox.list`) e se a própria sessão voltou a rodar (`session.active`). Com algo pendente, a mesa
  continua **rodando**, publica o evento `background` (`{ subagents, shells, other }`, gravado em
  `agentic_events`) e acompanha a execução seguinte da mesma sessão (`session.execution.started`).
  Sem nada pendente, termina como antes. Várias esperas no mesmo turno são aceitas.
- **Resultado = texto da execução final**, a que roda depois de os subagentes reportarem (ex.: o plano), e
  não o anúncio "fecho quando os resultados chegarem". Houve espera e nada foi escrito depois dela: o
  resultado fica **vazio** (o texto anterior nunca é reaproveitado; no planejamento, a mesa falha com "O
  planejador não devolveu um plano" e "Tentar de novo"). A Saída da IA continua mostrando tudo. Quem acumula
  o `onText` (Refinador, Revisor de PR, rotineiros) zera o acumulado no gancho `onSegment`, chamado quando a
  espera começa.
- **Na tela**: com `background`, a linha "Trabalhando…" vira **"Aguardando 2 subagentes e 1 comando em
  segundo plano…"** (`backgroundLabel`, `features/agentic/background-label.ts`), com ampulheta animada
  (Framer Motion, desligada com movimento reduzido). Zerado ou fim do turno, a linha volta ao normal.
- **Tempo limite, batimento e Parar valem durante a espera.** O Parar (e o tempo limite) cancelam também os
  jobs da sessão (`experimental.job.cancel`; sem a API de jobs, interrompem as subsessões ativas) e, na
  espera, o turno fecha na hora como interrompido — antes das chamadas ao OpenCode, para um host travado não
  prender o Parar. Toda leitura e cancelamento novos têm prazo de 10 s (`BACKGROUND_REQUEST_TIMEOUT_MS`).
- **Rede de segurança**: na espera o runner relê as pendências a cada 5 s (`BACKGROUND_POLL_MS`), uma leitura
  por vez. Só as leituras do relógio contam para fechar: duas seguidas sem nada (e sem a sessão rodando)
  fecham o turno; o evento `experimental.job.updated` só atualiza a contagem (dois subagentes que terminam
  juntos não fecham a espera antes da entrega). O texto final vem do histórico (`recoverTurnText` com
  `lastExecution`: as mensagens do assistente depois da última entrega sintética; sem entrega, vazio).
  Sem conseguir ler as pendências, o turno termina como antes, com aviso.
- **Reconectar**: sessão parada, mas com jobs rodando ou entrega pendente, conta como **em andamento**
  (`probeAttachSession` → `running` com `background`); o acompanhamento começa na espera. O texto
  recuperado do histórico é o da execução final. Se a leitura dos jobs ou da caixa de entrada ficar **sem resposta** e
  nada pendente tiver sido visto, o estado é indisponível (nova tentativa), nunca "parada" nem "terminou"
  (`BackgroundWork.complete`; OPE-281). Um host antigo que responde não ter a rota não conta como falta de resposta.
- **Host antigo** (sem `experimental.job`): os subagentes são as subsessões em toda a árvore de `parentID`
  (até 4 níveis, descendo também pelos filhos ociosos) que estão em `session.active`; comandos em segundo
  plano não são vistos.
- **Trava do planejamento** (`afterTurn`, caso `planning`; `isPlanText` em `features/agentic/plan-text.ts`). É
  heurística; o sinal principal é o resultado vazio do runner quando a execução final não escreveu nada.
  Texto vazio é recusado. Texto com estrutura de plano (título Markdown ou lista numerada com 3+ itens) é
  aceito. Sem estrutura, texto de **qualquer tamanho** que **anuncia** trabalho ainda por fazer ("assim que",
  "quando os resultados chegarem", "fecho o plano", "disparei", "aguardo", "vou investigar"…) **não** vira
  versão do plano: a mesa fica em erro ("O planejador não devolveu um plano: a resposta só anuncia o que
  ainda vai fazer. Use Tentar de novo.") com **Tentar de novo**. Limites conhecidos: um plano sem estrutura
  que use essas expressões é recusado; um anúncio sem nenhuma delas passa (o resultado vazio cobre o caso
  da espera).
- Vale para todos os turnos do OpenCode: mesa, forks, Refinador, Revisor de PR, Agente Adversário,
  Arquiteto (faixa ao vivo do diagrama mostra a espera), Maddox (a resposta ao vivo mostra a espera, linha
  NDJSON `background`) e rotineiros com motor OpenCode (um passo "Aguardando trabalho em segundo plano" por
  espera).

## Chat durante a execução

- Com o agente **executando**, a mesa (abas **Saída da IA** e **Plano**), o **fork ativo** e o
  **refinamento** mostram o campo **Enviar ao agente** (`LiveMessageComposer`, entra/sai animado). A
  mensagem entra na execução em andamento com `delivery: "steer"` do OpenCode 2.x: **não interrompe**
  nem abre turno novo (o avanço das etapas não muda); o agente considera e segue. Parada, a mesa
  continua só com as ações da etapa.
- Opção efetiva = `resolveLiveChat(settings, central)` (`logic.ts`): a central com **Ligado**/**Desligado**
  prevalece; **Padrão global** segue `settings.liveChat`. **Divergência intencional** do padrão
  `inherit*` booleano das outras opções da central no Opex (`inheritQueue`, `inheritMovement`,
  `git.inheritCi`): aqui o campo é o enum `liveChat: "inherit" | "on" | "off"`
  (`LIVE_CHAT_POLICIES`, `OptionTabs` de 3 abas), como no my-tasks de origem — a opção é um
  liga/desliga simples, sem valores próprios a personalizar. Vai pronta na tela como `liveChat` em
  `WorkbenchDto`, `ForkDto` e no refinamento (`liveChatEnabled`, `server/live-chat.ts`).
- Entrega (`deliverLiveMessage`): confere a opção (409 `LIVE_CHAT_DISABLED`), envia pelo runner
  (`steerAgentTurn` de `lib/ai/opencode-run.ts`, que só envia a um turno **vivo e não terminado**
  com aquele id — registro em memória por execução), mostra a mensagem na saída como mensagem do
  usuário e audita (`MesaDeTrabalho`/`ForkDaMesa`/`RefinamentoTarefa`, campo
  `mensagemDuranteExecucao`). Sem turno vivo (terminou ou trocando entre etapas encadeadas, ex.:
  implementação → build): 409 `TURN_NOT_RUNNING`; recusa do OpenCode: 502 `LIVE_MESSAGE_FAILED`.
- Recusas específicas: mesa parada (`WORKBENCH_NOT_RUNNING`) ou em exclusão (`WORKBENCH_DELETING`);
  fork consolidando o resumo da integração (`FORK_INVALID_STATE`); refinamento parado
  (`REFINEMENT_NOT_RUNNING`) ou consolidando a especificação (`REFINEMENT_FINALIZING`). Nesses casos
  o campo nem aparece.
- Fork: a mesma rota `/messages` — parado, abre turno novo (como antes); executando, entra no turno.
- Citar linha da saída com a mesa executando (sem campo de correção aberto) preenche o campo.
- Fora do escopo: revisão automática de PR (sem tela de conversa) e o Agente Opex (outro motor).

## Anexos nos campos da mesa

- **Onde**: todos os campos de texto que mandam instruções ao agente da mesa aceitam arquivos, como
  no chat do Agente Opex: **Informações adicionais** (abrir a mesa e Implementar), os campos de
  feedback (**Solicitar correção** do plano/da prévia, **Descrever as mudanças** do PR, **Reabrir
  mesa**), o **chat durante a execução** e os **forks** (abrir fork/fork de fork, mensagem e chat ao
  vivo do fork). A orientação do Agente Adversário continua só texto.
- **Na tela** (`AttachableTextarea`): clipe no canto do campo, colar (Ctrl+V de print; capturado no
  contêiner, vale no modo Vim) ou arrastar (área de soltar animada). Os chips (kit compartilhado
  `src/components/chat-attachments`) mostram miniatura/ícone, progresso, erro com "Tentar novamente"
  e X (apaga a reserva). O botão de envio fica desabilitado com envio em andamento ou com erro
  (dica no `title`). O texto continua obrigatório onde já era (correções, reabrir, fork); nas
  Informações adicionais dá para mandar só arquivos. Cancelar o campo (ou fechar o popover) mantém os anexos
  na fila e o texto no rascunho (`useWorkbenchDraft`).
- **Fila**: `WorkbenchUploadsProvider` (`hooks/useWorkbenchFiles.ts`, sobre a fila genérica
  `src/hooks/useChatUploads.tsx`) fica no `WorkbenchPane`, separada por campo (`scope`: `start:<tarefa>`,
  `implement:/feedback:/live:<mesa>`, `fork-new:<mesa|fork pai>`, `fork:<fork>`); trocar de aba, fork
  ou etapa não perde envios. Os enviados saem da fila no sucesso da ação.
- **Limites** (`features/agentic/files.ts`, iguais aos padrões do Opex): 10 arquivos por mensagem e
  100 MB por arquivo.
- **Envio** (duas fases, `src/lib/storage/staged-upload.ts`, compartilhado com o Opex):
  `POST /api/agentic/files` reserva (`agentic_files`, sem dono) e assina o PUT para
  `agentic/tmp/{id}/{nome}`; o navegador envia direto ao Storage S3; `POST /api/agentic/files/[id]/complete`
  confere (HeadObject), promove para `agentic/files/{id}/{nome}` e marca pronto.
- **Ações**: os corpos aceitam `fileIds` (até 10). O servidor confere (`loadClaimableFiles`: prontos,
  sem dono ou já desta mesa) **antes** do turno e vincula (`claimAgenticFiles`: `workbenchId`, `forkId`)
  quando a ação é aceita. Os ids vão no `TurnPlan`, em `pendingTurn.fileIds` (espera por vaga) e em
  `lastPrompt.fileIds` (o **Tentar novamente** reenvia). Turnos encadeados (build) e a reconexão não
  reenviam.
- **Agente** (`promptFilesFor`, a cada turno que recebe a mensagem): imagens, PDFs e textos até
  20 MB (soma até 50 MB) vão como anexo do prompt do OpenCode (`data:` URI em `files`, inclusive no
  `delivery: "steer"` do chat ao vivo); **todos** entram numa seção "Arquivos anexados pelo
  usuário" ao fim do prompt com link assinado do S3 (24 h, gerado a cada turno) e a instrução de
  baixar com `curl` **fora do worktree** (`/tmp/opex-anexos/<tarefa>[/fork-N]`) e nunca commitar.
  Melhor esforço: o que não baixa fica só com o link. O link exige o S3 acessível pela máquina do
  OpenCode. Depois do turno da mensagem, o agente relê qualquer anexo (inclusive os da página da tarefa)
  pelo MCP da mesa, com link novo ou conteúdo direto (OPE-178, "Contexto da mesa para o agente").
- **Saída**: o evento `user` leva `files` (metadados + rota `/api/agentic/files/[id]`, nunca a URL
  assinada); a mensagem mostra as miniaturas (ampliam) e os demais para baixar. A auditoria do chat
  ao vivo registra `anexos` (nomes).
- **Limpeza**: excluir a mesa (ou a central) apaga os anexos dela; descartar o fork apaga os do fork;
  sem uso, a limpeza oportunista (`cleanupPendingAgenticFilesThrottled`, no máximo 1×/hora, disparada
  pelas reservas) remove os sem dono há mais de 24 h (objeto primeiro, depois o registro).

## APIs (`src/app/api/agentic/`)

| Rota | Uso |
|---|---|
| `GET/PUT /settings` | configuração geral |
| `GET/POST /centrals`, `GET/PUT/DELETE /centrals/[id]`, `POST /centrals/[id]/test`, `GET /centrals/[id]/workbenches`, `GET /centrals/[id]/queue` | centrais |
| `GET/POST /centrals/[id]/memories`, `GET/PATCH/DELETE /centrals/[id]/memories/[memoryId]` `{texto}` | memórias do agente desenvolvedor da central (lista `developer-central`; 404 `CENTRAL_NOT_FOUND`). As globais usam `/api/ai/agents/developer-global/memories` |
| `POST /workbenches` `{centralId, taskId, text?, fileIds?}` | abre a mesa e inicia o plano; `text`/`fileIds` são as informações adicionais do primeiro prompt (409 se já existir) |
| `POST /workbenches/refine` `{centralId, taskId, text?, fileIds?, modelOverrides?}` | "Refinar tarefa" (OPE-137): abre a mesa em Refinando (ou Especificação pronta) ou, sem vaga, põe a tarefa na fila e devolve `{ workbench: null, queue: { position } }` |
| `PUT /workbenches/[id]/refinement-plan` `{enabled}` | switch "Gerar plano após refinar" da mesa em Refinando (409 fora dela) |
| `POST /files` `{name, size, mediaType?}`, `POST /files/[id]/complete`, `GET/DELETE /files/[id]` | anexos dos campos da mesa: reserva + URL do PUT no S3, confirmação, conteúdo (`?download=1`) e remoção de um anexo ainda não enviado (409 se já foi) |
| `GET /pr-watch` | agendamento do acompanhamento do PR (`{enabled, nextCheckAt, running}`) para a contagem |
| `GET /workbenches/in-progress` | mesas em andamento (executando ou aguardando ação humana) |
| `GET /workbenches/by-task/[taskId]`, `GET/DELETE /workbenches/[id]` | mesa (o `DELETE` limpa o ambiente e devolve `{ deleted }`) |
| `POST /workbenches/[id]/actions/[action]` | `revise-plan`, `request-correction`, `submit-pr-feedback`, `reopen` (`{text, fileIds?}`); `implement` (`{text?, fileIds?}` — informações adicionais ao prompt de implementação); `approve`, `retry`, `interrupt`, `reconnect`, `cancel-wait`, `rebuild-preview` (Gerar nova prévia); em Especificação pronta, `generate-plan` (`{text?, fileIds?}`), `continue-refinement` e `restart-refinement`; `set-stage` (`{stage, reason}` — definir etapa de espera ou concluir sem PR) |
| `POST /workbenches/[id]/messages` `{text, fileIds?}` | chat durante a execução: a mensagem entra no turno em andamento (409 com a opção desligada ou sem o agente trabalhando) |
| `POST /workbenches/[id]/permissions/[requestId]` `{decision, message?}` | resposta à permissão |
| `POST /workbenches/[id]/forms/[formId]` `{answer}` ou `{cancel: true}` | resposta à pergunta |
| `GET /workbenches/[id]/events` | saída: `?history=1&after=N&limit=L` uma página JSON `{ events, lastSeq, more }`, `?live=1` NDJSON só ao vivo (começa por `live-from`), `?after=N` NDJSON com o gravado depois do `seq` N e o ao vivo, sem parâmetro o NDJSON completo (OPE-188) |
| `GET /workbenches/[id]/builds`, `GET /workbenches/[id]/builds/[buildId]/log` | builds da prévia (aba "Build (N)", sem o log) e o log de um build em NDJSON (`snapshot`/`append`/`status`/`ping`; `?snapshot=1`: só o retrato em JSON) |
| `GET/POST /workbenches/[id]/delivery-guide` | guia da entrega da versão atual (aba "Entregue (N)"); o `POST` gera o que falta ou tenta novamente (OPE-282) |
| `PUT /workbenches/[id]/preview` `{enabled}` | chave "Gerar prévia" da mesa (desligada = PR automático só nesta mesa; religada em PR aberto gera a prévia na hora) |
| `PUT /workbenches/[id]/model` `{role, model, variant}` | troca o modelo de um papel da mesa (`refinement` — Agente Refinador, OPE-137 —, `planning`, `implementation`, `build`, `pr`, `fork` — base dos forks da mesa); `model: null` volta ao padrão |
| `PUT /workbenches/[id]/forks/[forkId]/model` `{model, variant}` | troca o modelo do fork; `model: null` volta ao padrão |

Auditoria: `CentralDesenvolvimento` (criar/editar/excluir) e `MesaDeTrabalho` (abrir, PR,
merge, reabrir, definir etapa/concluir manualmente, excluir).

## Testes

Subagentes em segundo plano (OPE-216): `opencode-run-background.test.ts` (espera e texto final, sem pendência,
caixa de entrada, comando de terminal, Parar e tempo limite na espera, rede de segurança, host sem API de jobs,
leitura falha), `opencode-background.test.ts` (contagem, cancelamento, `probeAttachSession`),
`opencode-events.test.ts`, `timeline.test.ts`, `Timeline.test.tsx`, `background-label.test.ts`,
`plan-text.test.ts`, `workflow-plan-guard.test.ts`, `opex-agent/pure.test.ts` e `opex-ui.test.tsx` (Maddox) e
`routine-agents/opencode-engine.test.ts`.

Refinamento na mesa (OPE-137): `workflow-refinement.test.ts` (abertura em Refinando/Especificação pronta,
mesma conversa, chat ao vivo, fila sem vaga, bloqueio do "Abrir mesa", abertura pela fila, estado final do
refinamento → Especificação pronta/planejamento, Gerar plano/Continuar refinamento com e sem vaga e o
switch), `refinement-stage-logic.test.ts` (etapas, vagas, ações, bloqueios da tela inicial, modelo do
Refinamento, trilha), `RefinementActionBar.test.tsx`, `StartWorkbench.test.tsx` ("Refinar tarefa"),
`refine-workbench-route.test.ts`, `environment-section.test.tsx` (padrão da central) e
`refinement-workbench-controls.test.ts` (sem controles nativos).

Contexto da mesa para o agente (OPE-178): `workbench-context.test.ts` (versão que rege a etapa, cabeçalho,
pacote de degradação), `workbench-mcp.test.ts` (segredo, escopo pela sessão — mesa, fork, subagente e recusa de
outra mesa/sessão antiga —, plano/versões/tarefa/forks, anexos da mesa e da tarefa com link novo a cada consulta,
conteúdo direto, Storage fora do ar e catálogo só de leitura), `workflow-workbench-context.test.ts` (regressão da
ZC-17: erro de rede não cria sessão; sessão inexistente → turno com a leitura obrigatória do plano; MCP fora →
plano no prompt; sessão viva sem plano inline; Tentar novamente; `onMoved`), os casos OPE-178 de `forks.test.ts`
(fork sem sessão principal com o plano aprovado, fork copiado e fork de fork com o contexto) e `prompts.test.ts`.

Mesa no celular (OPE-166): `workbench-mobile-logic.test.ts` (descritor dos botões, `dockLayout`, avisos,
`keyboardInset`, `scrollEdges`), `workbench-mobile-bar.test.tsx` (dock, motivo do bloqueio, folhas,
pedidos, adversário, campos recolhidos, cabeçalho), `workbench-view-mobile.test.tsx` (mesa montada inteira:
sem faixa de pedidos, folha de pedidos e "Excluir mesa" com a central), `dev-center-keyboard.test.tsx`
(altura descontando o teclado), `stage-steps.test.tsx` (forma compacta) e os casos de celular em
`RefinementActionBar.test.tsx` e `ForkPanel.test.tsx` (com `matchMedia` simulado; sem ele vale o desktop).
Coluna Tarefas no celular: `dev-center-mobile.test.ts` (funções puras) e `tasks-pane-mobile.test.tsx` (busca à
vista, folhas de filtros e quota, motivo e coluna em texto, rolagem ao voltar da mesa e o desktop intacto).

Troca de mesa e Saída (OPE-188): `timeline-cache.test.ts` (LRU e esquecer), `stream-view.test.ts` (progressivo na
primeira visita, troca no `ready`), `stream-query.test.ts` (modos e URLs), `use-event-stream.test.tsx` (regressão: o
stream preso não segura a saída; a primeira página pinta antes do resto; o ao vivo e os transitórios publicados
durante a carga chegam sem repetir o gravado; buraco até o `live-from` lido antes de soltar a fila; saída guardada na
hora; reconexão sem piscar; falha de página), `__tests__/lib/stream-json.test.ts` (prazo e cancelamento), `event-stream-server.test.ts` (`reset` → histórico → `ready` → ao
vivo, abortar, só existência da mesa; páginas do `history`, `live` com transitórios, `after`, 400 e 404), `hub.test.ts`
(cursor, `after` e página),
`realtime-invalidation.test.ts` e `dev-center-realtime.test.tsx` (invalidação sem cancelar e outra mesa só
desatualizada), `timeline-virtual.test.tsx` (virtualização acima de 50), `dev-center-switch.test.tsx` (voltar a mesas
já vistas sem skeleton nem "Carregando a saída…"), `Timeline.test.tsx` (rolagem que não veio do usuário não solta o
fim) e `__tests__/components/virtual-stack.test.tsx` (lista que vira virtualizada não volta ao topo). Retratos em JSON:
`build-logs.test.ts` e `build-log-stream-url.test.tsx` (build), `architect-agent/live-stream.test.ts` e
`live-diagram-hook.test.tsx` (diagrama), `environments/resume.test.ts` e `environments-ui.test.tsx` (deploy),
`opex-agent/session-stream-snapshot.test.ts`, `use-opex-stream-snapshot.test.tsx` e `opex-message-list-scroll.test.tsx`
(chat: retrato e abrir no fim).

`__tests__/features/agentic/` (prompts, regras, linha do tempo (dedupe por id), filtros, fila (`queue`),
criação da central com o seletor de repositório (`create-central-dialog`), mesas em
andamento (`in-progress`), hub, runner com cliente falso — incluindo **reconexão** (`attach`) e a
releitura das pendências no buraco do SSE —, o ciclo automático de reconexão (`reconnect`,
`auto-reconnect`), acompanhamento do PR (inclusive o relato ao vivo: `pr-watch`, `pr-watch-report`,
`pr-watch-schedule`, `timeline-pr-watch`, `PrWatchItem`, `hub`; e `__tests__/features/pr-review/gate.test.ts`), rota de ações, barra de ações, troca de modelo na mesa e no fork (`model-override`, `workflow-model`,
`forks-model`, `model-routes`, `ModelOverridePicker`, `ModelSettingsPopover`), modelos de fallback
(`model-fallback`, `logic` › modelos de fallback, `workflow-model`, `forks`, `fallback-models-field`, `opencode-run-provider-limit`, `opencode-events` › limite do provedor; OPE-181:
`ai/model-fallbacks-schema`, `ai/provider-model-card-fallbacks` e os casos "OPE-181" de `adversarial-agent/review`,
`architect-agent/generate`, `pr-review/service`, `pr-review/settings`, `refinement/refinement-service`,
`routine-agents/opencode-engine` e `maddox-agent/runner`), exclusão de sessão (`session-cleanup`),
conclusão da mesa com exclusão da sessão (`workflow-session-cleanup`), conflito de merge do PR
(`workflow-pr-conflicts`), CI falho do PR (`ci`, `workflow-pr-ci`, prioridades e limite em
`pr-watch`, `ciFixPrompt` em `prompts`, padrão global/central em `logic`, `git-section` e
`agentic-settings-tabs`), merge automático do PR e recusa por conflito → resolução (`pr-automation`, `pull-merge-state`), backup da prévia
(`preview-backup` e `workflow-preview-backup`, com o backup **ligado e desligado** — OPE-72),
aba Ambiente do formulário da central (`environment-section`, com o toggle do backup e o switch de
**Publicar prévia** e ocultar os campos do ambiente — OPE-79), fila e movimentação globais/por central
(`columns-section`), fluxo da mesa — Publicar prévia vs PR automático, incluindo o **padrão herdado da
central** (`workflow-flow-mode`) e a chave Gerar prévia da mesa (`workflow-preview-switch`), a migração que preserva o fluxo das tarefas antigas
(`task-flow-backfill`) e **exclusão da mesa com limpeza do ambiente**
(`workflow-deletion`) e a decisão da limpeza (`environment-cleanup`)), definir etapa/concluir sem PR
(`workflow-manual-stage`, `SetStageDialog`, `logic` › manualStageBlock, `actions-route`), os **anexos dos campos**
(`files`, `files-server`, `workflow-attachments`, `workbench-attachments-ui`),
build rodado pelo app e aba "Build (N)" — Local e GitHub Action, correções, falhas terminais e
retomada (`workflow-build-logs`), registro do log (`build-log`, `build-logs`), execução no host
(`preview-build`) e a tela (`BuildLogView`, `WorkbenchView`),
retomada depois de um reinício (`restart-recovery`, `workflow-restart` e os casos "OPE-281" de `build-queue`, `forks`,
`refinement/refinement-service`, `adversarial-agent/review` e `sentinel-agent/engine`),
`__tests__/deployment/preview-github.test.ts` (prévia remota, com e sem o dump obrigatório),
`__tests__/components/agent-questions.test.tsx` (perguntas com descrição
das opções) e `__tests__/lib/ai/opencode-events.test.ts`. O OpenCode e o GitHub são sempre mockados.
## Verificações antes da aprovação (OPE-287)

Quando o job da imagem falha junto com o CI, o build encerra sem iniciar correção genérica. A mesa vincula a falha da imagem à verificação; mesmo sem prévia publicada, o agendador pode reservar uma única correção de CI com os logs e o limite da central. A etapa de validação é identificada pelo comando declarado no workflow e pelo nome da etapa no job. Falhas de instalação sem evidência de código ficam para conferência. Evidência de indisponibilidade do runner tem prioridade.

O disparo independente registra reserva, envio, confirmação ou recusa. A retomada pode publicar o mesmo SHA e concluir uma reserva. Após iniciar o envio, procura a execução antes de repetir. Uma resposta ambígua sem execução após três minutos permite recuperação manual. Na reexecução, cada run tem sua própria tentativa de origem e hora de envio. A rotina recupera intenções sem envio e, se a tentativa não avançar em três minutos, libera nova tentativa manual.

Na prévia local, a reserva de CI e a entrada em `build_queued` são uma única gravação condicional, antes da publicação da branch. Sem `image_only`, com os checks aprovados no mesmo SHA, a nova reserva local usa o run original: reexecuta só o job da imagem se falhou ou se o artefato da tentativa original está ausente ou expirado. Uma falha de download com artefato disponível preserva o job. Se o GitHub recusar a reexecução, a mesa orienta conferir as permissões e o prazo. Sem confirmação da origem, não dispara outra suíte.

Uma versão superada orienta a gerar nova prévia e não oferece aprovação excepcional. A aprovação excepcional grava a autorização e o evento de auditoria juntos em `pendingTurn`, mesmo havendo vaga. A abertura do PR exige entrega da auditoria estrita; após reinício a fila reapresenta o mesmo identificador de evento, sem duplicar o registro.

O script de prévia grava a intenção de disparar antes da chamada. Se a resposta se perder, busca o título exato da tentativa até o prazo da prévia. Duas execuções com o mesmo título impedem a publicação.

Se a prévia executa somente a suíte, o workflow independente configurado pode fornecer exclusivamente o TypeScript. O Opex associa os dois runs ao mesmo SHA e reexecuta só os que contêm falhas. A reconstrução exclusiva da imagem depende do input `image_only` no workflow de prévia. Em caso de resposta ambígua do disparo, o agendador procura uma execução única antes de associar qualquer resultado.

A central herda o padrão global ligado, independentemente da herança da correção de CI. Personalize em Git e PR. A branch fica pública antes da aprovação em repositórios públicos. Testar central consulta os YAMLs e os jobs sem publicar. Mesas antigas em prévia sem verificação registrada continuam aprováveis. Plugins seguem o fluxo próprio. PR automático usa o CI do PR.

Depois das revisões, a prévia local usa `workflow_dispatch` da branch quando o contrato é compatível. O servidor confere árvore limpa, origin, destino, SHA e ausência de diferenças nos workflows. A prévia GitHub usa o identificador da tentativa do script e o SHA do manifesto. CI e imagem têm resultados independentes. A espera remota não consome vaga. O agendador consulta execuções pendentes, inclusive após reinício, e o evento privado `agentic-updated` atualiza a aba Verificações. A mesa guarda a tentativa atual; `agentic_verifications` guarda as anteriores.

Somente o sucesso de cada job esperado no commit da prévia libera a aprovação normal. Workflow incompatível gera aviso e preserva o fluxo antigo. Aprovar mesmo assim exige confirmação do dono, vinculada ao SHA e auditada. A ferramenta de aprovação do agente segue a regra normal. O CI do PR permanece obrigatório. Infraestrutura admite uma repetição automática por commit; erro inconclusivo pede intervenção. Falha de código usa a fila de retomadas e o limite de CI, contado à parte do PR. A correção precisa de novo commit e renova a prévia sem repetir a revisão adversária.
