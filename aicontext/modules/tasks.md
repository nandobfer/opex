# Módulo: Tarefas (`/tarefas`)

A página inicial do app é **Dashboards** (`/dashboard`); `/` redireciona para
`HOME_HREF = "/dashboard"` (ver `modules/dashboard.md`). O Opex é a **fonte de
verdade** das tarefas: cria, edita, exclui, organiza em **kanban** ou **tabela** e aponta horas. Não
há plataforma externa — nada aqui espelha outro sistema.

As colunas do quadro são **100% configuráveis** (criar, editar, reordenar, excluir); cada tarefa
pertence a **uma** coluna. Não existem regras automáticas de transição — exceto a **coluna da fila**
de uma central de desenvolvimento: o card que entra nela pode abrir a mesa da tarefa automaticamente
(ver `modules/agentic-dev.md`).

## Modelo (`src/lib/db/models/`)

- `DevTask` (`dev_tasks`): `{ code, projectId, columnId, order, title, description, technicalSpec,
  taskType, priority, archived, clientId, summary, summarySourceHash, summaryUpdatedAt, tags,
  tagsSourceHash, tagsUpdatedAt, estimate, agenticFlow }`.
  `description` e `technicalSpec` são Markdown **sem limite artificial de caracteres** (o schema não
  corta nem recusa por tamanho; a mesa/refinamento enviam a tarefa inteira ao agente).
  `code` = `{SIGLA}-{n}` (sequencial por projeto, via `taskSeq` do projeto com `$inc`). `summary` é o
  resumo de 1 linha gerado por IA e `summarySourceHash` é o hash de título+descrição usado nele
  (detecta desatualização) — ver `modules/ai.md`. `tags` são os **ids** da taxonomia fechada da
  feature "Tags de tarefas" e `tagsSourceHash` é o hash equivalente das tags (ver `modules/ai.md`).
  `clientId` é o cliente de orçamento **da tarefa** — o que a **solicitou** pelo portal ou o que o
  dono **atribuiu/atualizou na página da tarefa** (`null` = sem cliente) — e é o que define a lista
  do portal (o cliente só vê as dele). `estimate` é a estimativa da tarefa (snapshot: horas reais,
  horas do cliente, fator, custo/hora e faturamento) e **não depende do cliente**: sem cliente ela
  guarda só as **horas reais** (fator 1, custo 0, sem inflação); com cliente, o prazo e o faturamento
  são inflados. `estimate: null` significa **ainda não estimada** (a edição manual ou a IA cria).
  Ver `modules/orcamentos.md`. `agenticFlow` é o fluxo da mesa escolhido na tela de
  `/desenvolvimento`: `"preview"` ou `"auto_pr"`; **`null`** (padrão das tarefas novas) significa que
  a tarefa **não escolhe** e a mesa usa o padrão da central (`environment.publishPreview` — OPE-79).
  A migração `backfill-task-agentic-flow` grava `"preview"` nas tarefas anteriores que não tinham o
  campo, preservando o fluxo que já valia. Ver `modules/agentic-dev.md`.
- `DevTask` também guarda o épico (OPE-272): `kind` (`"epic"` = tarefa principal), `epicId` e `epicOrder`. As dependências ficam
  em `task_dependencies`. Regras, telas e rotas em `modules/epics.md`.
- `TaskComment` (`task_comments`): `{ taskId, content, authorType, authorName, createdAt }`. A origem
  do comentário (`authorType: "owner" | "client"`) e o nome exibido (`authorName`: o dono vindo de
  `APP_OWNER_NAME`/`getLocalUser()`, ou o nome do cliente no portal) permitem marcar quem comentou;
  comentários antigos (sem autor) caem no dono. Ver `modules/orcamentos.md`.
- `TaskBoardColumn` (`task_board_columns`) e `TaskBoardLayout` (`task_board_layout`, documento
  `board` com a ordem).
- `TaskAttachment` (`task_attachments`): os **anexos** da tarefa — metadados; o binário fica no
  Storage S3 (ver "Anexos da tarefa").
- `Project` (`projects`): um repositório GitHub vinculado (ver `modules/github.md`).
- Histórico = derivado do `AuditLog` (entidade `Tarefa`), não é coleção própria.

**Migração** `drop-legacy-collections` (boot, idempotente): remove as coleções da era Go! Sipal
(`go_sipal_task_snapshots`, `task_local_states`, `github_people`, `task_drafts`). O quadro padrão é
semeado na primeira leitura (`ensureBoard`).

## Vocabulário (`src/features/tasks/constants.ts`, puro)

- Tipos: Análise e Especificação, Nova Funcionalidade, Correção, Automação, Testes, DevOps.
- Prioridades: Urgente, Alta, Média, Baixa.
- Ordenação dos cards (`ordering.ts`): Prioridade (padrão), Manual (arrastar), Mais recentes, Mais
  antigas. `order` novo = ponto médio entre vizinhos (`computeDropOrderInList`).
- **Tags** (`src/features/tasks/tags.ts`, puro): taxonomia **fechada** (`{ id, label }`) gerenciada
  em "Tags de tarefas" (Integrações › Agentes); a tarefa guarda só os ids. `slugifyTag`,
  `normalizeTaxonomy`, `filterKnownTags`, `tagLabel`. Ver `modules/ai.md`.


### Tipo Plugin (OPE-172)

- `TASK_TYPES` tem `plugin` ("Plugin"), e `isPluginTaskType` identifica o tipo.
- O alvo fica em `DevTask.pluginTarget` `{ scope: "owner" | "client", clientId, pluginId }`. Sem
  `pluginId`, a mesa cria um plugin novo.
- O mesmo schema (`taskPluginTargetSchema` + `pluginTargetIssue`) vale no formulário e na API:
  - tipo Plugin sem alvo: "Informe o escopo do plugin";
  - escopo cliente sem cliente: "Escolha o cliente do plugin".
- No formulário, escolher o tipo Plugin mostra o bloco `TaskPluginTargetFields`, com:
  - escopo em `OptionTabs`;
  - cliente, no escopo cliente;
  - plugin existente ou "Plugin novo".

  Trocar para outro tipo zera o alvo.
- O alvo é conferido (`resolvePluginTarget`, `src/features/tasks/plugin-target.ts`) também em
  `createTaskWithIssue` **antes** de criar a issue no GitHub: um alvo inválido não deixa issue órfã.
- Rascunho de prévia do dono classificado como Plugin (`approveOwnerDraft`): com cliente, o alvo é o
  portal dele (`{ scope: "client", clientId }`, mesmo sem horas estimadas); sem cliente, plugin do dono.
- Tarefa vinculada a um cliente (`clientId`, vinda do portal) é do escopo Cliente **desse** cliente:
  sem alvo, ele é deduzido; um alvo com escopo do dono ou outro cliente é recusado com 400
  `TASK_PLUGIN_SCOPE_CONFLICT` ("Esta tarefa é de um cliente: o plugin dela é do escopo Cliente, do
  mesmo cliente da tarefa. Escolha o escopo Cliente."), nunca trocado em silêncio.
- Sincronização com a issue do GitHub (`applyIssueToTask`): sem regra de tipo que case, a tarefa
  mantém o tipo atual (não apaga o tipo Plugin nem o alvo). O tipo Plugin tem a label `plugin` nas
  regras padrão, e `getMapping` a acrescenta a um mapeamento já gravado sem regra para o tipo
  (`withPluginTypeRule`), para a label ir e voltar. A issue **nunca promove** uma tarefa a Plugin
  (`issueTaskType`): o tipo exige um alvo que só existe no Opex. Issue nova com a label `plugin` vira
  tarefa sem tipo, e a label numa tarefa de outro tipo mantém o tipo dela; o tipo só vai no
  `updateTask` quando muda, então a sincronização nunca falha por falta de alvo.
- O `pluginTarget` não vai para o portal (`ClienteTaskDto`).
- Alvo num plugin **arquivado** é recusado com 400 `TASK_PLUGIN_ARCHIVED` ("O plugin X está arquivado.
  Desarquive-o ou escolha outro"), ao criar (inclusive antes da issue no GitHub) e ao trocar o alvo
  (`assertPluginTargetNotArchived`); o seletor do formulário não oferece os arquivados.
- As ferramentas `create_task`/`update_task` dos agentes aceitam `pluginTarget`.
- O fluxo da mesa está em `agentic-dev.md`, "Mesa Plugin".

## Servidor (`src/features/tasks/server/`)

- `service.ts` (`TASK_AUDIT_ENTITY = "Tarefa"`): `listTasks(includeArchived)` (junta projeto e issue),
  `getTask` (detalhe com comentários, histórico e horas), `getTaskOptions` (projetos), `createTask`
  (gera o código, vai para o fim da coluna; aceita `clientId` do portal e `tags`), `updateTask` (campos; mudar
  de coluna leva ao fim dela), `moveTask` (coluna + ordem), `setTaskArchived`, `deleteTask` (apaga
  comentários e apontamentos), `setTaskClient` (define/troca/remove o cliente da tarefa — a regra do cliente fica em `assertAssignableClient`/`findActiveClient` e a estimativa em `clientEstimateSnapshot`, reaproveitadas pelo `create_task`/`update_task`/`set_task_client` do Agente Opex, OPE-177 — e recalcula a
  estimativa), `addComment` (grava a origem e o nome do autor via
  `{ id, type, name }`), `runBulkTasks` (cada item com a própria ação, 4 em paralelo, um
  `tasks-updated`), `listTasksForClient(clientId, includeArchived)` (tarefas que um cliente do portal
  solicitou). `updateTask` aceita `origin`: `"opex"` (padrão), `"github"` (vindo da sincronização —
  não ecoa de volta) ou `"client"` (edição do cliente no portal, ex.: a prioridade — ver
  `modules/orcamentos.md`); a origem entra na auditoria. Toda mutação grava auditoria e publica
  `tasks-updated { ids }` no canal `private-app`.
  Mudanças de coluna também avisam o desenvolvimento agêntico (a tarefa pode entrar na fila de uma
  central). Criar a tarefa e editar título/descrição disparam, em segundo plano, a geração do resumo
  e das tags de IA. `concludedColumnKeys` devolve as colunas de conclusão dos vínculos (usado pelos
  resumos e pelas tags de IA).
- **Cor da coluna** (OPE-136): hex `#RRGGBB` (`TaskColumnDto.color`; `columnInputSchema.color` é o
  `colorValueSchema`, que ainda aceita os nomes antigos `violet`…`zinc` na API e vira o hex do tom 400).
  Colunas salvas com o nome antigo são convertidas **na leitura** (`toDto` com `normalizeColor`; sem
  migração no banco — ao salvar de novo, grava hex); cor inválida cai na padrão (Violeta,
  `DEFAULT_COLUMN_COLOR`). `BoardColumnView.accent` traz o hex e a borda/bullet vão por `style`
  (`columnBorderStyle`/`columnDotStyle`): cabeçalho e borda das colunas no Opex e no portal, bullet
  da coluna nos badges, na Central de desenvolvimento e no vínculo GitHub.
- `columns.ts` (`COLUMN_AUDIT_ENTITY = "ColunaTarefas"`): `ensureBoard` (semeia o quadro padrão —
  A Fazer / Em Andamento / Concluído — na primeira execução, já em hex), `getBoard`, `createColumn`,
  `updateColumn`, `deleteColumn` (só vazia, que não seja coluna de entrada de um projeto —
  `COLUMN_IN_USE` —, da fila de uma central — `COLUMN_QUEUE_IN_USE` — nem de um épico — `COLUMN_OF_EPIC`), `reorderColumns`
  (409 `COLUMNS_CHANGED` se a ordem não bate). Publica `task-columns-updated`.

### APIs do app

| Rota | Descrição |
|---|---|
| `GET /api/tasks[?includeArchived=true]` | `TaskListDto { tasks, fetchedAt }` |
| `POST /api/tasks` | `createTaskSchema` |
| `GET /api/tasks/[id]` | `TaskDetailDto` |
| `PATCH /api/tasks/[id]` | `updateTaskSchema` (parcial; inclui `agenticFlow` — fluxo da mesa, ajustável só pela tela de desenvolvimento; `null` volta a **seguir o padrão da central** — OPE-79) |
| `PATCH /api/tasks/[id]/estimate` | `updateTaskEstimateSchema` (`hours`, **decimal**) — grava as horas reais (cria a estimativa se não existir) e recalcula prazo/faturamento com o cliente da tarefa; a página da tarefa edita em `hh:mm` e converte antes de enviar |
| `POST /api/tasks/[id]/estimate/generate` | Estima as horas com IA (NDJSON; reusa "Estimar prazos") e grava o snapshot |
| `PATCH /api/tasks/[id]/client` | `setTaskClientSchema` (`clientId: string \| null`) — define/troca/remove o cliente; recalcula a estimativa (`null` remove o cliente e a inflação, **preservando as horas reais**) |
| `POST /api/tasks/[id]/tags` | Gera (ou regenera) as tags da tarefa (JSON `{ tags }`) |
| `DELETE /api/tasks/[id]` | Exclui a tarefa |
| `POST /api/tasks/[id]/move` | `moveTaskSchema` (`targetColumn`, `order?`) |
| `POST /api/tasks/[id]/comments` | `{ content, lineRef? }`; `lineRef {field, commentId?, line, text}` comenta uma linha (só o dono) |
| `GET`/`POST` `/api/attachments` | Anexos da tarefa (`?taskId=`; o rascunho usa `?draftId=`) · reserva o envio (URL assinada de PUT) |
| `POST /api/attachments/uploads/[id]/complete` · `DELETE /api/attachments/uploads/[id]` | Confirma o envio (confere e promove o arquivo) · cancela um envio não confirmado |
| `DELETE /api/attachments/[id]` · `GET /api/attachments/[id]/content` | Exclui o anexo (dono) · conteúdo autenticado (imagem/áudio/vídeo inline; o restante baixa) |
| `POST /api/tasks/bulk` | `bulkTasksSchema`: ações `move` / `priority` / `archive` |
| `GET /api/tasks/options` | Projetos |
| `GET/POST /api/tasks/columns` · `PATCH/DELETE /api/tasks/columns/[key]` · `PUT /api/tasks/columns/order` | Colunas |
| `POST /api/tasks/drafts` | Abre a prévia do dono (`clientId: null`); `clienteDraftSchema` |
| `GET /api/tasks/drafts/[id]` | Rascunho da prévia (prévia + estimativa) |
| `POST /api/tasks/drafts/[id]/correction` | Registra o ajuste pedido |
| `POST /api/tasks/drafts/[id]/preview` | Gera a prévia com IA (NDJSON — 1ª fase) |
| `POST /api/tasks/drafts/[id]/estimate` | Estima as horas com IA e calcula o custo (NDJSON); `{ clientId? }` recalcula **só o custo** |
| `POST /api/tasks/drafts/[id]/approve` | Cria a tarefa conforme a prévia (corpo opcional `{ priority }`) |

## Tela `/tarefas` (`components/TasksPage.tsx`)

- **Medição** (OPE-275): abrir a lista e aplicar um filtro são medidos por `useTaskListTelemetry`, e a consulta em
  `GET /api/tasks`, sem os valores filtrados. Ver `modules/telemetry.md`.
- Cabeçalho: título com total animado, "atualizado às HH:mm:ss", o indicador **Trabalhos em
  andamento** (`TimerIndicator`), **Nova prévia**, **Nova tarefa**, **Kanban |
  Tabela | Épicos** (`TaskViewSwitch`; Épicos só no app do dono, ver `modules/epics.md`, "Grafo interativo") e **Atualizar**. O antigo atalho **Horas agênticas** saiu do cabeçalho
  (a tela continua no menu). No **celular** (`< md`) as ações empilham em **linhas inteiras**: o
  indicador sozinho (o **botão** ocupa a linha inteira, não só o contêiner), os dois botões de criação
  lado a lado, o seletor de visualização e **Atualizar** cada um na sua linha; no desktop seguem numa
  linha.
- **Nova prévia** e **Nova tarefa** são os `TaskCreationActions`
  (`components/TaskCreationActions.tsx`), **compartilhados com o Dashboard**
  (`modules/dashboard.md`): mesmos botões e destinos, com `enabled` amarrado à disponibilidade dos
  dados na tela hospedeira.
- **Nova tarefa**: navega para a página própria `/tarefas/nova` (sem repositório vinculado, o botão
  fica desabilitado — "Vincule um repositório em Integrações › GitHub").
- **Nova prévia**: botão `variant="outline"` à esquerda de **Nova tarefa** (ícone `Sparkles`) que
  abre `/tarefas/previa` — o fluxo de prévia por IA do portal do cliente, agora para o dono (ver
  "Prévia de tarefa (dono)"). Sem repositório vinculado, fica desabilitado como **Nova tarefa**.
- **Filtros** (`TaskFiltersBar`, sobre `ListFilters`): busca (código exato, senão título tolerante a
  erro com fuse.js), **Repositório**, **Coluna**, **Tags**, **Épico**, Prioridade, Tipo, Ordenar cards e, no fim, o
  switch **Arquivadas** (`FilterSwitch` de `src/components/list/FilterSwitch.tsx`, compartilhado com a rede do Engramind: ícone + "Mostrar" + `Switch` do projeto, `h-10` com o fundo do
  card; **desligado por padrão**; ligado faz uma nova busca com `includeArchived` e mostra o chip
  "Arquivadas: mostrando"; OPE-100, port do MT-30 sem o switch de issues fechadas, que no Opex não
  se aplica por não haver rascunhos). O
  filtro **Repositório** usa o **mesmo item da integração** (`GithubRepoLabel`: avatar real do GitHub
  + `owner/repo` + descrição + cadeado quando privado), restrito aos repositórios **vinculados**, e
  guarda o `projectId` — o sistema infere o projeto a partir do repositório escolhido. Sem o GitHub
  (integração ausente ou repositório fora do token), o avatar cai na inicial. "Limpar" zera os
  filtros, mantendo visão e ordenações. Os repositórios aparecem **por uso recente** (ver
  `modules/repository-recency.md`); adicionar um ao filtro registra o uso.
- Filtros salvos no navegador (`usePersistentState`, chave `opex:tasks-filters:v1`,
  `taskFiltersSchema`); chips resumem os ativos (`activeTaskFilterChips`).
- **Carregando** (`TasksSkeleton`, OPE-100, port do MT-32): o skeleton tem as dimensões e a
  estrutura do resultado final, com as mesmas constantes de classe dos componentes reais
  (`components/board-layout.ts`: quadro, coluna, cabeçalho, faixa da coluna, área dos cards, card do
  kanban e card compacto).
  - Kanban: uma coluna de skeleton por coluna visível, com a borda colorida dela (enquanto o quadro
    não chega, 4 colunas neutras), cabeçalho de duas linhas e cards no formato do `TaskCard` (código,
    título em 2 linhas, repositório com avatar em parte deles e rodapé com badges e issue), na altura
    e sangria do quadro.
  - Tabela: cabeçalho com as colunas, larguras e ocultação responsiva do `TaskTable`
    (`TABLE_COLUMN_*`, `TASK_TABLE_RESPONSIVE`) e linhas de `TASK_TABLE_ROW_HEIGHT` (64 px); no
    celular, os cards do `TaskCompactList`.
- **Kanban** (`TaskBoard`/`TaskColumn`/`TaskCard`, dnd-kit + Framer Motion): todas as colunas são
  editáveis (alça para arrastar, ícone, descrição em tooltip, contador `n/limite` com aviso de WIP,
  menu Editar / Mover para a esquerda/direita / Excluir). **"+"** entre colunas e **"Nova coluna"** no
  fim abrem `ColumnFormDialog` (nome, limite, **cor pelo seletor de cores único** — `ColorPaletteField`,
  com as favoritas de Configurações › Aparência, ver `modules/settings.md` —, ícone e descrição). Arrastar coluna reordena (otimista); arrastar card move entre colunas
  (o card entra durante o arraste) e, na ordenação Manual, reordena. Colunas virtualizadas acima de
  50 cards; o card mostra no cabeçalho o código e, no rodapé, o ícone de prioridade (só o ícone
  colorido, sem rótulo), a **estimativa real** de horas e, **com cliente**, o **faturamento estimado**
  (`EstimateBadge` — ver `modules/orcamentos.md`), o chip de tipo, as **tags** e "Arquivada"; o
  título, o resumo de IA e o repositório (`GithubRepoLabel`) ficam no corpo.
  - **Repositório na cor da central** (OPE-100, port do MT-33): no card do kanban, na coluna
    Repositório da tabela e no card compacto do celular, o `org/repo` do `GithubRepoLabel` sai na
    **cor configurada na central de desenvolvimento** daquele projeto (`config.color`, a mesma da
    linha do projeto na Central — ver `modules/agentic-dev.md`). Componente `TaskProjectRepoLabel`
    (`GithubRepoLabel` com `nameStyle` = `{ color: <hex da central> }`; a cor é dado do usuário e vai por
    `style`); as
    cores vêm do `CentralColorsProvider` (layout de `/tarefas`, `useCentrals` +
    `useProjectColor(projectId)`) e atualizam em tempo real (`useCentralsRealtime`:
    `AGENTIC_UPDATED_EVENT` em `private-app` recarrega só as centrais, e só nos eventos de configuração da central — payload `{ centralId }`, `isCentralConfigEvent`; os avanços de mesa, com `workbenchId`, e as configurações globais, com `scope`, não refazem a consulta). Sem central, sem cor, consulta
    com erro ou fora do provider, o rótulo fica no padrão. A lateral da página da tarefa não muda.
  O **resumo de IA** aparece como uma linha sob o título quando existir, **sem substituir** a
  descrição (ver `modules/ai.md`). Quando uma **mesa de trabalho** da tarefa aguarda o usuário
  (revisão do plano, prévia, PR, permissão/pergunta) ou falhou, o card mostra o **motivo**
  (`workbenchProgressTone`) como **link direto para a mesa** (`/desenvolvimento/[central]/[tarefa]`):
  clicar nele navega para a mesa que aguarda a interação e **não** abre a tarefa (ver
  `modules/agentic-dev.md`, "Trabalhos em andamento"). No **celular** cada coluna do kanban tem
  **altura fixa de `80vh`** (`max-md:h-[80vh]`) — sem medição em JS: o cabeçalho da coluna fica com
  altura natural e os cards rolam por dentro dela, e a **seção** (cabeçalho e filtros) fica com
  altura natural, com a página rolando quando não couber —, o mínimo interno da lista de cards deixa
  de valer no celular (`max-md:min-h-0`) para não estourar os `80vh`, e cada coluna usa a
  **largura da tela** (`85vw`, máx. 300px) em vez dos 290px do desktop.
- **Épicos no quadro** (OPE-272): coluna do épico com a tarefa principal fixa no topo, progresso, criação rápida e opção de
  recolher; os cards mostram o épico e o selo "Bloqueada" (ver `modules/epics.md`, "Interface").
- **Tabela** (`TaskTable`): Código, Issue, Título (com a prévia do **resumo de IA**, as **tags** e a
  **estimativa real** de horas e, com cliente, o faturamento sob o título), Épico (a primeira coluna a sumir quando falta largura), Coluna ("Mover para…"), Prioridade,
  Tipo, Repositório, Atualizada; ordenação por coluna (salva); virtualizada acima de 50; rola com
  a página (`usePageVirtualizer`). Na célula do código, o **motivo de espera** de uma mesa é o
  mesmo **link para a mesa** do card do kanban. A tabela é a apresentação de **desktop**.
- **Cards compactos do celular** (`TaskCompactList`/`TaskCompactCard`): abaixo de `md` a visão
  **Tabela** troca a tabela por **cards empilhados** (escolhido em JS por `useIsMobile` — só a
  apresentação ativa monta). Cada card traz seleção e código na 1ª linha, o **menu de coluna** e a
  **prioridade** editáveis, título e resumo (com limite de linhas, sem sobreposição), os selos
  (estimativa, tipo, tags, arquivada), o motivo de espera da mesa, o repositório, a issue e a data.
  Um controle **"Ordenar: …"** (mesma `nextTableSort`/`sortTaskRows` da tabela) e a seleção
  (individual, **Shift** e "selecionar todas") ficam acima da lista; a barra de ações em lote é a
  mesma. Acima de 50 cards virtualiza com **medição real** de cada card (`measureElement`), sem a
  altura fixa de linha da tabela.
- **Edição na linha** (tabela): prioridade (`TaskPriorityMenu`) aplica na hora (`useUpdateTask`,
  otimista, reverte com toast).
- Mudança de coluna (`useTaskMoveFlow` + `useMoveTask`): **otimista** em todas as listas e no
  detalhe; falha reverte e mostra toast.
- **Seleção e ações em lote** (`useTaskSelection` + `TaskBulkBar` + `useTaskBulkActions`): **Mover**,
  **Prioridade** e **Arquivar/Desarquivar**, com execução em pedaços de 4, progresso, reversão só
  das que falharam e "Desfazer por 8 s" (`useBulkTasks`, itens em `bulk-items.ts`).
- Tempo real: `useTasksRealtime` assina `tasks-updated` e `task-columns-updated` em `private-app`.

## Criar tarefa (`/tarefas/nova`, `components/TaskCreatePage.tsx` + `TaskForm.tsx`)

Formulário no estilo "nova issue do GitHub", em **página própria** (não é mais modal): título,
descrição em **campo Markdown** (`MarkdownField`: abas **Escrever / Visualizar** + barra com
**negrito**, itálico, cabeçalho, link, imagem, lista, citação e código) e os metadados em
**autocomplete com chips**
  (`SearchPicker` + `FieldTrigger`): **Repositório** (`GithubRepoLabel`, só os vinculados), **Coluna**,
  **Tipo** e **Prioridade**. O formulário traz ainda **Épico** e **Dependências**
  (OPE-272, ver `modules/epics.md`). A **especificação técnica saiu do formulário** (será gerada de forma agêntica; o
  campo continua no modelo e na API). Schema do formulário: `taskFormSchema` (= `taskInputSchema` sem
  `technicalSpec`). O mesmo `MarkdownField` é reusado no portal do cliente (`modules/orcamentos.md`).
  O seletor de **Repositório** lista as opções **por uso recente** (`modules/repository-recency.md`),
  sem alterar o repositório inicial do formulário.

O **Repositório** substitui o antigo campo "Projeto": o Projeto É o repositório vinculado, então a
escolha do repositório define o `projectId`. Ao salvar, a tarefa **cria a issue no repositório** e o
vínculo (`createTaskWithIssue`, `features/github/server/task-issue.ts`); **falha do GitHub bloqueia**
a criação (nenhuma tarefa é criada). O `TaskForm` também é usado na **edição inline** da página da
tarefa.

## Prévia de tarefa (dono) `/tarefas/previa`

O dono usa o **mesmo fluxo de prévia por IA do portal do cliente** (ver `modules/orcamentos.md`),
mas pelos endpoints internos (sessão, sem token de cliente):

- `/tarefas/previa` — formulário (`OwnerPreviewFormPage`): **Repositório** (só os vinculados, no
  `SearchPicker` com o `GithubRepoLabel` real, listados **por uso recente**) + **descrição** em
  Markdown (`MarkdownField`). Ao avançar, abre o rascunho e segue para a revisão. Escolher o
  repositório (clique ou teclado) **leva o foco para a descrição** — o campo já fica pronto para
  digitar. Só a escolha transfere o foco: fechar o seletor sem escolher (Esc, clique fora) mantém o
  comportamento padrão e devolve o foco ao gatilho.
- `/tarefas/previa/[draftId]` — revisão (`OwnerPreviewReviewPage`), espelhando a revisão do portal:
  prévia (título/resumo/descrição e especificação técnica), repositório, tipo + **prioridade
  editável**, tags, **clareza** e os cards de correção/aprovar. A diferença é o card de estimativa.
- **Estimativa com cliente opcional** (`PreviewEstimateCard`): a IA estima sempre as **horas reais
  (H)**; o **cliente** só define o custo. Sem cliente, o card mostra só as **horas estimadas**; com
  cliente, acrescenta o **prazo** (`H × fator`) e o **faturamento** (`prazo × custo/hora`). O seletor
  lista só clientes **ativos** cujo `projectIds` inclui o repositório do rascunho. Selecionar, trocar
  ou limpar o cliente **reestima apenas o custo** — reusa as horas e o modelo já gravados, sem nova
  chamada de IA.
- **Aprovar**: cria a tarefa real com issue no GitHub (como no app). **Sem cliente**, a tarefa nasce
  sem `clientId`, mas **preserva as horas reais** estimadas (snapshot neutro); **com cliente**, grava
  o cliente e o snapshot inflado. A prioridade escolhida na revisão sobrepõe a sugerida pela IA.
- Correção, clareza (bloqueia aprovar em "faltam informações") e prioridade funcionam igual ao
  portal; a correção regenera a prévia e **zera a estimativa**. O rascunho aprovado responde 409 a
  correção, estimativa e nova aprovação.
- O rascunho do dono tem `clientId: null` (não aparece no portal nem na lista de clientes) e pode
  guardar um `estimateClientId` — ver `modules/orcamentos.md`.

Servidor: `src/features/orcamentos/server/owner.ts` (criar/aprovar/reestimar) sobre os rascunhos
compartilhados de `server/drafts.ts`. No cliente: `src/features/tasks/preview/` (páginas, hooks e
`PreviewEstimateCard`) reusa a revisão compartilhada (`src/features/orcamentos/review.ts` +
`hooks/useDraftReview.ts`) e os cards de `src/features/orcamentos/components/preview/`.

## Página da tarefa `/tarefas/[código]` (`components/detail/`)

### Endereço da página (OPE-146)

- A URL canônica usa o **código da tarefa em minúsculas**: `/tarefas/ope-145` (e, no portal,
  `/cliente/tarefa/ope-145`). Todo link interno sai de `taskPath({ code })` (`constants.ts`) ou
  `clienteTarefaPath({ code })` (`orcamentos/constants.ts`); quando o código pode faltar (apontamentos e
  execuções antigas, mesa), `taskPathOrId(code, id)` cai no id.
- A rota (Server Component) resolve o segmento com `resolveTaskRoute` (`server/resolve-route.ts`; classificação
  pura em `route-ref.ts`):
  - **id do MongoDB** existente → redireciona (307) para o código (fallback da URL antiga);
  - **código** fora da forma canônica (ex.: `OPE-145`) → redireciona para a forma em minúsculas;
  - **código** canônico existente → renderiza a página com o **id** resolvido (consulta, anexos, tempo real
    e mutações seguem por id; a API `/api/tasks/[id]` não muda);
  - inexistente, valor inválido ou falha do banco (log `warn`) → renderiza com o próprio valor e a tela
    mostra o "Tarefa não encontrada" (ou o erro) de sempre.
  - O redirecionamento preserva a query string.
- No portal, `resolveClienteTaskRoute` (`orcamentos/server/task-route.ts`) aplica a mesma regra no escopo do
  cliente da sessão (ou da pré-visualização do dono): tarefa de outro cliente segue como "não encontrada",
  sem revelar o código.

### Conteúdo

- Voltar, Atualizar, código, tipo, "Arquivada", título, **coluna com "Mover para…"** (`TaskColumnMenu`),
  **Refinar tarefa**, **Mesa de trabalho**, **Abrir issue**, **Editar** e
  **Excluir**. **Editar** abre o `TaskForm` **inline** no lugar das abas (não é mais modal);
  salvar/cancelar voltam à visão.
- Logo abaixo do título, **em linha inteira** (abaixo também da linha de botões, ocupando a largura da
página e não só a coluna de conteúdo), o **Resumo (IA)** aparece em um **card próprio**
(`TaskSummaryCard`, ícone de sparkles + uma linha, fonte discreta, **sem rótulo**) — é **adicional** e
**não substitui** a descrição — e, em seguida, as **tags** (até 6, `TaskTagsBadge`; a lista completa
continua na lateral).
- **Observabilidade** (OPE-276): aba só da página do dono, passada por `extraTabs`; o portal usa as mesmas abas sem ela. Tarefa
  aberta pelo painel mostra "Voltar à observabilidade" ao lado de "Tarefas". Ver `modules/observability.md`.
- **Saúde em produção** (OPE-278): card na lateral da filha de épico, só na página do dono, com a situação, o motivo e o link para a aba
  Saúde no grafo. Ver `modules/prognostic-agent.md`.
- **Largura no celular** (OPE-284): a grade da página (conteúdo + lateral) é `TASK_DETAIL_GRID` (`detail/task-detail-layout.ts`), a
  mesma no skeleton e no portal, com colunas `minmax(0, 1fr)`; a lateral leva `min-w-0`. Nunca deixe a coluna do celular implícita
  (`auto`): um texto de uma linha da lateral alargava a página e o `overflow-x-hidden` do `AppShell` cortava o painel das abas.
  Texto livre (título, resumo, citação, histórico, nomes na Observabilidade) quebra linha; a descrição das horas só
  fica em uma linha no desktop com mouse (`lg:pointer-fine:`), porque um celular deitado pode passar de `lg`; tabela e código largos rolam no próprio bloco.
- Quando as abas não cabem, a faixa (`TaskDetailTabStrip`, também do portal) rola **só dentro dela**: a aba ativa é trazida à vista
  ao ser escolhida, ao ser tocada de novo e ao mudar a largura (girar o celular), sem rolar a página, e abaixo de `lg` um esmaecido na borda avisa que há
  mais abas. A lógica é a de `useTabStripScroll` (`src/hooks`), a mesma das abas da mesa.
- Abas em uma linha rolável horizontalmente **sem barra de scroll vertical** (`TaskDetailTabs`),
animadas com `AnimatePresence`: **Descrição** (só a descrição em Markdown, **sem título próprio**),
  **Especificação técnica** (aba própria: a especificação atual em Markdown e, **abaixo**, o painel do
  refinamento com IA — ver `modules/refinement.md`), Comentários (lista + formulário em **campo
  Markdown** com abas Escrever/Visualizar, barra de formatação e **colagem de mídia** — o arquivo
  colado/arrastado vira anexo da tarefa e a referência entra no comentário; cada comentário mostra o
  **nome do autor** — dono ou cliente, ver `modules/orcamentos.md`), Histórico
(auditoria, mais recente primeiro) e Horas (apontamentos; "Em andamento"). Cada seção é um
componente próprio e a aba ativa é renderizada como **elemento** (não chamada como função), para
preservar o escopo de hooks de cada aba.
- **Comentários de linha** (`line-comments/` + `components/detail/line-comments/`, só na página do
  dono — `TaskLineCommentsProvider` em volta das abas; o portal não tem a ação): na Descrição, na
  Especificação técnica (leitura) e no corpo de cada comentário, cada linha renderizada (parágrafo com
  quebras simples conta como uma) tem **Comentar a linha** no fim (hover); a referência guarda a
  primeira linha do fonte e o hash do texto citado. O popover mostra a conversa da linha (mais antigos
  primeiro, aviso quando reancorado) e um `MarkdownField` (Ctrl+Enter, colar mídia); o envio é
  otimista (`useAddComment`, reverte com toast). A linha com comentários fica com badge numérico e
  fundo destacado.
  - **Formato** (gravado como comentário comum em `task_comments`, máx. 5000 caracteres, sem edição):
    `> 💬 Linha N da **Campo**:` + `> citação` (até 300 caracteres) + corpo + comentário HTML oculto
    `<!-- opex:line {"v":1,"f","c","l","h"} -->` (`formatLineComment`/`parseLineComment`, marcador
    fixo `LINE_COMMENT_MARKER`). Passou do limite → 400 `COMMENT_TOO_LONG`. A auditoria registra
    campo, comentário e linha.
  - **Leitura** (`getTask`): cada comentário traz `content` (sem o marcador; é o que os prompts de IA,
    o Agente Opex e o portal leem), `body` (só o que foi escrito) e `lineRef {field, commentId, line,
    hash, quote}`.
  - **Reancoragem** (`resolveLineAnchors`): hash exato do texto normalizado (entre linhas repetidas,
    a mais próxima da original); senão a linha mais parecida com a citação (fuse.js, limiar 0,4,
    "reancorado"); senão **órfão** ("Linha não encontrada").
  - Na aba Comentários, o comentário de linha mostra a citação com **Ir para a linha**: troca de aba,
    rola até `data-md-anchor` e destaca a linha com flash (desabilitado quando órfão); no comentário
    de trecho, o flash também marca o trecho.
- **Comentários de trecho**: selecionar texto nesses mesmos lugares mostra **Comentar o trecho** no
  fim da seleção; o popover (o mesmo da linha) mostra o trecho, a conversa da linha âncora (a
  **última** linha selecionada, onde fica o badge) e o campo. Os cards de trecho mostram o trecho
  citado; os trechos comentados ficam **sublinhados** no texto (clicar abre a conversa).
  - `lineRef.selection { text (≤ 1.000, como aparece na tela), lines, occurrence, startLine }` no
    `POST /api/tasks/[id]/comments`. Gravado como `> 💬 Trecho da linha N da **Campo**:` (ou
    "das linhas S–N") + o trecho citado + corpo + marcador v2 `{"v":2,…,"s":trecho,"u":linhas,"o":ocorrência}`
    (`<`/`>` escapados no JSON). v1 (linha inteira) continua sendo lido. A auditoria guarda o trecho.
  - Reancoragem: hash da linha âncora; senão a linha que contém o começo do trecho (texto sem
    ênfase/links, a âncora `lines - 1` linhas depois); senão fuse.js. Linha achada sem o trecho →
    `selectionMissing`: fica só na linha, sem sublinhado, com o aviso "O trecho não está mais no texto".
- Lateral: prioridade editável, tipo, **tags**, repositório (`GithubRepoLabel`), **cliente** (ver
  abaixo), **estimativa** (ver abaixo), horas apontadas, criada e atualizada.
- **Cliente** (`TaskClientCard`, coluna lateral): **adiciona**, **troca** ou **remove** o cliente da
  tarefa. O seletor lista só clientes **ativos** cujo `projectIds` inclui o repositório da tarefa;
  remover pede confirmação. Adicionar/trocar grava o `clientId` e **habilita o campo de estimativa**
  (`useSetTaskClient` → `PATCH /api/tasks/[id]/client`): o servidor recalcula o orçamento com o fator
  de lucro e o custo/hora do cliente escolhido, **preservando as horas** já estimadas (começando em
  **0** quando ainda não havia estimativa). Remover zera `clientId` e a inflação, **preservando as
  horas reais** na estimativa. Clientes são cadastrados **apenas** em Integrações › Orçamentos (o
  card traz o link no estado vazio).
- **Estimativa** (`TaskEstimateCard`, coluna lateral; **sempre visível**, com ou sem cliente): as
  **horas reais** (H) são **editáveis** em **horas e minutos** (`hh:mm`, ex.: `01:30`); o campo
  mostra a duração e converte para **horas decimais** no envio (`estimate-duration.ts`:
  `formatEstimateDuration`/`parseEstimateDuration`), sem mudar o contrato da API. O **Salvar** só
  habilita com duração válida e **diferente em minutos** do valor gravado (vazio e `00:00` são coisas
  distintas) e salvar **cria** a estimativa quando a tarefa ainda não tinha. Formatos fora de
  `hh:mm` mostram erro pt-BR (`aria-invalid`) e a digitação em andamento (só as horas, ou as horas e
  os `:`) não acusa erro; `10000:00` é o limite do contrato. As horas também podem ser **geradas por
  IA** pelo botão **Estimar com IA** / **Regerar com IA**
  (`useGenerateTaskEstimate` → `POST /api/tasks/[id]/estimate/generate`,
  que reusa "Estimar prazos" — ver `modules/ai.md`; o progresso e o erro aparecem no próprio card).
  **Com cliente**, o **prazo** (`H × fator`) e o **faturamento estimado** (`prazo × custo/hora`) são
  recalculados com o fator e o custo/hora **atuais** do cliente **da tarefa** (`resolveTaskClient`:
  o `clientId` gravado; `null` = sem cliente, **sem** inflação; só registros legados sem o campo caem
  no `OrcamentoClient` ativo do repositório) e animados com `AnimatedNumber`; mostra também o
  **cliente** (`estimateClientName`). **Sem cliente**, exibe só as horas reais. Salvar/gerar grava
  auditoria (`horasEstimadas`/`faturamentoEstimado`) e publica `tasks-updated`.
- Estados: esqueleto, **Tarefa não encontrada**, erro com tentar novamente.
- **Refinar tarefa** (cabeçalho): abre a aba **Especificação técnica** e **inicia** o refinamento,
em que um agente do OpenCode faz perguntas (mesmo sistema da mesa) e **reescreve a especificação
técnica** da tarefa a cada rodada até ela ficar clara; o painel fica **abaixo da especificação**, com
as perguntas logo abaixo da saída do agente. O agente roda em segundo plano e o refinamento é
retomável. Bloqueado quando o projeto não tem uma central de desenvolvimento ativa
(ver `modules/refinement.md`).
- **Gerar resumo** (cabeçalho): modal com IA em streaming que grava o resumo de 1 linha da tarefa
  (ver `modules/ai.md`).
- **Mesa de trabalho** (cabeçalho): leva à mesa da tarefa na Central de desenvolvimento
  (`/desenvolvimento/[tarefa]`); bloqueado quando o projeto não tem central
  (ver `modules/agentic-dev.md`).

## Anexos da tarefa

A tarefa tem **anexos** guardados na integração **Storage S3**: os metadados ficam em
`task_attachments` (modelo `TaskAttachment`) e o binário **nunca passa pelo servidor do app** — o
navegador recebe uma URL assinada de `PUT` e envia direto ao bucket.

- **Modelo** (`src/lib/db/models/TaskAttachment.ts`): `{ taskId, draftId, serviceId, uploaderKind,
  uploaderId, uploaderName, clientId, name, size, mimeType, key, uploadKey, status }`. `key` é a chave
  definitiva e `uploadKey` a temporária (removida na confirmação). `status`: `pending` (reservado),
  `ready` (confirmado) e `removing` (exclusão pedida, aguardando o storage). O vínculo é `taskId`,
  `draftId` (rascunho de prévia) **ou** `serviceId` (serviço do Financeiro) — ao aprovar o rascunho os
  anexos passam para a tarefa. `clientId` é quem **pode ver** o anexo (o cliente que o enviou ou o
  cliente da tarefa/serviço em que foi vinculado); `null` = só o dono. Trocar/remover o cliente da
  tarefa reajusta a visibilidade; no **serviço**, a leitura revalida o cliente/arquivamento atual
  (ver `modules/services.md`).
- **Envio em duas fases** (`src/features/tasks/attachments/server/service.ts`): `POST /api/attachments`
  cria o registro pendente e devolve a URL assinada (`PUT`, `Content-Type` obrigatório) para uma
  chave **temporária**; `POST /api/attachments/uploads/[id]/complete` confere o objeto
  (`headFile`: tamanho e tipo **reais**, HEAD com fallback GET autenticado em 403), **promove** o arquivo para a chave definitiva (cópia
  server-side) e marca `ready`. Confirmar de novo é idempotente; arquivo acima de **100 MB**, vazio
  ou ausente é descartado (objeto e registro). A promoção impede que uma URL de upload ainda válida
  sobrescreva um anexo já confirmado.
- **Falha de storage não destrói o envio** (`storageErrorInfo` de `src/lib/storage/s3.ts`): só
  **404/`NoSuchKey`** provam que o objeto não chegou (descarta a reserva e responde 400 "envie de
  novo"). **403 não comprova ausência**: o proxy Cloudflare pode converter HEAD em GET para PNG e
  outras extensões cacheáveis, invalidando a assinatura S3. `headFile` tenta então GET autenticado,
  lê apenas os metadados e fecha o stream sem consumir o corpo. Se o GET também falhar, 403,
  rede, tempo esgotado e 5xx
  respondem **502** (`ATTACHMENT_STORAGE_UNAVAILABLE`) **preservando a reserva e o objeto temporário**,
  e a nova tentativa refaz **só a confirmação** (sem reenviar o arquivo). O mesmo vale para a leitura
  do conteúdo (403/5xx → 502; 404 → "anexo não encontrado"). Cada operação (`head`, `copy`, `get`,
  `delete`) é logada separadamente com status HTTP, código e `attachmentId`, sem segredos.
- **Limites**: qualquer tipo de arquivo, **100 MB por arquivo** (`ATTACHMENT_MAX_BYTES`), sem limite
  de quantidade. O tamanho é validado no navegador e **de novo** na confirmação — a URL assinada de
  `PUT` não impõe limite durante a transferência.
- **Conteúdo** (`GET /api/attachments/[id]/content`): rota **autenticada** que serve o objeto do
  bucket. Só **imagem sem SVG**, áudio e vídeo saem inline; o restante sempre baixa (`?download=1`
  força o download). Responde a `Range` (a reprodução de mídia precisa disso) e envia
  `X-Content-Type-Options: nosniff` e `Cache-Control: private`.
- **Referência estável** (`src/lib/attachments.ts`): a descrição guarda
  `/api/attachments/{id}/content` — nunca a URL assinada, que expira. A renderização aplica o
  subcaminho público e o `Markdown` resolve imagem/áudio/vídeo
  (`src/components/ui/markdown-media.tsx`), com `#audio`/`#video` distinguindo a mídia. **Não** há
  espelhamento no GitHub: a issue recebe a referência do Opex.
- **Aba Anexos** (`attachments/components/`): contador em `attachmentsCount`; arrastar e soltar ou
  escolher vários arquivos, fila com **progresso real**, cancelar, tentar de novo, baixar e excluir.
  `AttachmentDropzone` (o `FileDropzone` compartilhado de `src/components/ui`) realça a área ao arrastar (contagem por profundidade, sem piscar) e
  `AttachmentList` avisa quando o anexo está **referenciado na descrição** antes da exclusão.
- **Formulário**: na criação os arquivos são enviados **antes** de o registro existir e ficam
  pendentes; os ids vão em `attachmentIds` no `POST /api/tasks` (`createTaskWithIssue` valida os
  anexos **antes** de criar a issue no GitHub e vincula depois). O `TaskForm` recebe o bloco de
  anexos (`attachments`); em edição, o mesmo bloco da aba (upload já vinculado à tarefa) **e** o
  envio pela descrição (`uploads`, ligado na página da tarefa com `target` da tarefa, então a mídia
  colada já nasce vinculada). Enquanto há envio em andamento o formulário **não salva**
  (`uploading`/`active`: botão desabilitado e aviso "Enviando anexos…").
- **Mídia colada ou arrastada no campo Markdown** (`MarkdownField.uploads`): o arquivo entra na
  **mesma fila** da aba Anexos (progresso real, cancelar, tentar de novo) e a referência vai para a
  posição do cursor **só quando a confirmação conclui** — nada é inserido na falha. O campo mostra o
  envio inline ("Enviando"/"Confirmando", progresso) e, ao falhar, a mensagem pt-BR com **tentar de
  novo** (que reaproveita o arquivo já enviado) e **descartar**; a fila da página não repete o item. O
  texto digitado durante o envio é preservado e arquivo sem nome (colado) ganha nome padrão por tipo
  (`fallbackAttachmentName`, ex.: `imagem-colada.png`). Sem `uploads`, colar arquivo não interfere no
  campo. Vale também no **modo Vim** (colar no modo inserção ou arrastar no editor), capturado no
  contêiner do campo, como na mesa (`captureFiles`; ver `modules/editor-mode.md`); arrastar insere na
  posição do cursor. O mesmo campo é usado no **formulário de comentários** da página da tarefa: enquanto há
  envio em andamento — ou uma mídia com falha/cancelada aguardando **tentar de novo**/**descartar** —
  o botão **Comentar** fica desabilitado, para a referência não entrar depois de o comentário ser
  publicado.
- **Exclusão**: o dono exclui qualquer anexo (com confirmação); o usuário do portal só o que ele
  mesmo enviou e ainda **não vinculado**. Excluir a tarefa remove os objetos e os registros fora da
  resposta (`runAfterResponse`). A rotina **`task-attachments-cleanup`** (30 min) remove uploads
  abandonados (pendentes há mais de 24 h) e **conclui** as remoções físicas que falharam na hora — os
  metadados só somem depois de o objeto sair do storage (ver `modules/integrations.md`).
- **Cópia de objeto do storage** (`importAttachmentFromStorage`): cria o anexo já `ready` copiando
  server-side um objeto existente (sem novo envio pelo navegador), na tarefa ou num rascunho de prévia,
  com auditoria e `tasks-updated`. Usado pelo Agente Opex para anexar arquivos do chat
  (`modules/opex-agent.md`).
- **Autenticação**: as rotas de anexos atendem **dono e portal** (`resolveAttachmentActor`); o
  middleware libera `/api/attachments` para a sessão de cliente e cada rota autoriza o escopo (ver
  `modules/auth.md` e `modules/orcamentos.md`). Toda mutação relevante grava auditoria — vinculada à
  tarefa, aparece no **Histórico** como "anexos" — e publica `tasks-updated` (o portal recebe pelo
  canal do cliente).

## Issue ↔ tarefa (GitHub)

Issues dos repositórios vinculados viram tarefas e vice-versa (ver `modules/github.md`). A tarefa
mostra o botão da issue (`#N`) no card, na coluna Issue da tabela e na página. O vínculo é
**bidirecional com last-write-wins**: editar título/descrição/tipo/prioridade/coluna empurra para a
issue na hora e a rotina puxa mudanças mais recentes da issue (a coluna ↔ aberta/fechada segue a
coluna de conclusão do vínculo). Mudanças vindas do GitHub entram no Histórico com origem GitHub.

## Testes

`__tests__/features/tasks/` (`tasks-logic`, `tasks-service`, `task-move-flow`, `tasks-bulk`,
`task-columns`, `task-filter-chips`, `TasksPage` — inclusive o botão **Nova prévia** —,
`task-creation-actions` (os atalhos compartilhados com o Dashboard), `task-form`,
`task-card`, `task-column-header`,
`task-board-layout`, `task-table-scroll`, `task-detail-sections`, `task-detail-tabs`,
`line-comments` e `task-line-comments-ui` (comentários de linha: formato, reancoragem e a tela),
`task-summary-card`, `task-estimate-card`, `estimate-duration`, `task-estimate-generate`,
`task-client-card` — a
estimativa (sempre visível, edição manual em `hh:mm` e geração por IA na tarefa), o cliente da
tarefa (adicionar/trocar/remover e as validações) e o autor
dos comentários são cobertos em `tasks-service`; as **tags** têm testes próprios em
`__tests__/features/tasks/tags.test.ts`) e `__tests__/hooks/usePersistentState.test.tsx`. Os
**anexos** têm testes próprios em `__tests__/features/tasks/attachments-service.test.ts` (reserva,
confirmação/promoção, limite, idempotência, vínculo, visibilidade e limpeza),
`__tests__/features/tasks/attachments-ui.test.tsx` (área de envio, lista/exclusão, mídia no Markdown
  e colar mídia — inclusive a falha visível com nova tentativa) e
  `__tests__/features/tasks/task-comments-upload.test.tsx` (colar mídia nos comentários: referência
  publicada, comentário só com imagem, bloqueio durante o envio e mídia com falha) e
  `__tests__/lib/attachments.test.ts`
  (contrato puro). A **fila** (recuperação sem novo envio, erro definitivo, arquivo recusado) tem
  testes próprios em `__tests__/features/tasks/attachments-upload-queue.test.tsx`; a classificação
  das falhas do storage, em `__tests__/lib/storage/s3.test.ts`. As **falhas do storage** na
  confirmação (403 preserva, 404 descarta, cópia recuperável, leitura 502/404) estão em
  `attachments-service.test.ts`. A **prévia
do dono** (formulário, revisão e o card de estimativa com cliente opcional) em
`__tests__/features/tasks/owner-preview.test.tsx`. O botão
**Refinar tarefa** é coberto em `__tests__/features/refinement/` (ver `modules/refinement.md`).
Os **repositórios usados recentemente** (ordem no seletor, busca e registro da escolha) em
`__tests__/features/repository-recency/` (ver `modules/repository-recency.md`).
