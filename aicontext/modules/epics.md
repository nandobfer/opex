# Módulo: Épicos, dependências, grafo e execução (OPE-272, OPE-273, OPE-274, OPE-278, OPE-279)

Um **épico** é uma tarefa principal que organiza outras. Ele tem coluna própria no quadro, progresso calculado pelas
tarefas filhas e dependências que **travam o início** até a entrega anterior ser comprovada. O Opex é a fonte de verdade;
o GitHub recebe a filiação (sub-issues) e os bloqueios (`blocked by`). Código em `src/features/epics/`.

## Regras

- **Tarefa principal (raiz)**: `DevTask.kind = "epic"`. Não é um tipo de tarefa (`TASK_TYPES` não muda). Ela **nunca** abre
  mesa, refinamento nem entra na fila (409 `EPIC_ROOT_NOT_EXECUTABLE`). A coluna e o arquivamento dela só mudam pelo próprio
  épico (409 `EPIC_ROOT_COLUMN`) e ela só é excluída sem filhas (409 `EPIC_HAS_CHILDREN`).
- **Filha**: `DevTask.epicId` (id da raiz) e `epicOrder`. Pertence a **um** épico, no máximo 100 por épico, e épico não fica
  dentro de épico. O vínculo **não depende da coluna**: mover a filha não a tira do épico, e estar na coluna não a vincula.
  Entrar vindo de outro épico é uma **transferência**, sempre confirmada: o pedido informa o épico de origem que a tela
  mostrou (`transferFrom`) e o servidor recusa se ele não for o atual (409 `EPIC_CHILD_OTHER_EPIC`).
- **Dependências** (`task_dependencies`, no máximo 50 por tarefa): a bloqueadora é uma tarefa (`task:<id>`) ou uma issue
  externa (`issue:<repo>#<n>`). Ciclos são recusados com o caminho; o vínculo filha → épico entra na conta. Excluir a
  bloqueadora não libera ninguém: a dependência passa a apontar para a issue dela ou fica como `deleted:<id>`.
- **O início só é travado em filha de épico.** Em tarefa avulsa as dependências são informativas.
- **Épico ativo sempre tem coluna.** A coluna e o épico têm a mesma identidade (nome, cor e ícone): editar um lado atualiza o
  outro. A coluna de um épico não pode ser excluída pelo quadro (409 `COLUMN_OF_EPIC`).
  O diálogo de edição (`EpicEditDialog`) cabe na altura da janela: os campos rolam e o título e as ações ficam sempre visíveis.
- As gravações que conferem ciclo e filiação passam pela trava `epic_locks`, no banco e com prazo, porque a prévia e a
  produção usam a mesma base (409 `EPIC_LOCKED`). Na troca de bloqueadoras, as novas entram antes de as antigas saírem: a
  tarefa nunca aparece livre no meio. Mudança de vínculo não altera o `updatedAt` da tarefa: ela não pode
  vencer uma edição real feita na issue (last-write-wins).

### Prova de entrega (`delivery-proof.ts`, puro)

Só um PR **mergeado na branch de destino** libera quem depende: a da central do projeto da bloqueadora
(`git.prTargetBranch`) ou, sem central, a branch padrão do repositório. Issue fechada e tarefa em Concluído são conclusões
administrativas e **não** liberam.

- O PR precisa ser o da mesa, fechar a issue (ligação do GitHub ou `Closes #N` no corpo) ou ter o código da tarefa no
  título. Semelhança de título não vale.
- `task_deliveries` guarda **fatos** (os PRs lidos); a prova é calculada na leitura, então trocar a branch de destino
  reavalia tudo. Merge já comprovado não se perde numa leitura parcial ou com erro.
- Bloqueadora que é **épico** libera quando ele está concluído e **todas** as filhas têm merge comprovado. A filha cancelada
  ou arquivada sem merge sai do progresso, mas aqui continua pendente até uma decisão auditada (exceção ou desvincular a filha).
- Pré-requisito cancelado, excluído ou sem PR possível (tarefa de plugin) só libera com **exceção**: por dependência, com
  motivo, auditada e **só pela interface do dono**. Agentes não criam exceções. A auditoria
  recebe a decisão **pedida** antes (se falhar, nada é aplicado: 503 `EPIC_AUDIT_FAILED`) e, depois, **aplicada** ou o motivo de
  não ter sido (dependência alterada no meio: 409). O registro "aplicada" é gravado junto com a exceção (`exceptionAudit`) e, se
  a entrega falhar, a rotina `epics-sync` o entrega sem repetir. Excluir tarefa espera a decisão em andamento.
- Editar as bloqueadoras entrega **antes** os registros pendentes das que saem: se a auditoria falhar, nada da edição é gravado.
- Os motivos exibidos estão em `DEPENDENCY_REASONS` (`constants.ts`). Dado ausente, antigo ou com erro mantém o bloqueio.

### Portão de início (`server/gate.ts`)

`assertTaskStartable(taskId)` recusa a raiz e a filha com dependência pendente (409 `TASK_BLOCKED`, com `blocks`). Lê
**somente o banco local**, porque roda dentro da trava de vagas da central. É chamado antes de a mesa existir, nos dois únicos
pontos que a criam (`startWorkbenchInCentral` e `openRefinementInCentral`), e na **reabertura** de mesa concluída (também
quando a que esperou vaga é liberada). A conferência e a gravação ocorrem sob a trava dos vínculos (`withStartableTask`);
na reabertura, essa gravação única já tira a mesa de "Concluída" e a põe em planejamento, e os efeitos na tarefa vêm depois.
`launchTurn` e retomada recusam só a raiz: a filha com mesa em andamento segue, e uma dependência nova apenas avisa. A filha
bloqueada ainda pode ser refinada pela página da tarefa.

### Progresso (`progress.ts`, puro)

Conta as filhas na coluna de conclusão do projeto **delas**; a raiz nunca entra. Canceladas (issue "não planejada") sem merge
e arquivadas sem concluir saem do total e aparecem à parte. "Entregues" é o número com merge comprovado. Épico vazio não tem
percentual nem pode ser concluído.

### Ciclo de vida (`server/service.ts`)

- **Concluir**: exige todas as filhas que contam concluídas; fecha a issue da raiz e a leva à coluna de conclusão do projeto.
- **Arquivar**: a raiz sai das listas; as filhas mantêm vínculo e coluna. Desativa o acompanhamento contínuo e cancela a análise que a
  rotina dele tenha em curso.
- **Acompanhamento ao concluir** (OPE-279): se está ativo, o diálogo oferece mantê-lo, já marcado. Reabrir não reativa o que foi desativado.
- **Estado de desenvolvimento** (`development-state.ts`, puro): calculado na leitura, sem mudar `Epic.status`. Arquivado; Entregue (concluído
  ou com todas as entregas comprovadas); Em evolução (retomado, ou com tarefa nascida de análise); Em desenvolvimento (alguma entrega
  iniciada); Planejado. É independente do acompanhamento, mostrado ao lado.
- Nos dois, remover a coluna é opcional e pede o destino dos cards que restarem. O quadro muda primeiro e a situação do épico
  por último: se um card chegar à coluna no meio, ela e a raiz ficam como estavam, o épico segue ativo e a ação pode ser
  repetida. A auditoria registra se a coluna saiu de fato.
- Ao concluir, as filhas são conferidas de novo na trava dos vínculos, junto com a mudança da situação. Se uma tarefa pendente
  entrou no épico no meio, ele segue ativo e volta para a coluna dele (recriada, se já tinha saído).
- **Reabrir** (na tela, "Retomar desenvolvimento"): volta a ativo, recria a coluna, se ela foi removida, e abre um ciclo novo com a
  execução desligada (ver "Execução").
- Concluído ou arquivado, o épico não aceita mudanças nas filhas (409 `EPIC_NOT_ACTIVE`).

## Criação e conversão (`server/operations.ts`)

As duas são **retomáveis**: o pedido revisado fica em `epic_operations` com uma chave de idempotência gerada pelo assistente
e o resultado por item. Repetir o envio ou usar "Tentar novamente" continua de onde parou, sem duplicar tarefa nem issue. Cada
item reserva o id da tarefa, e a issue criada leva esse id numa marca invisível (`<!-- opex-tarefa:<id> -->`): se a resposta do
GitHub se perder, a issue é reconhecida pela marca, nunca pelo título. A marca não aparece na descrição da tarefa.

Se alguém editar a descrição e a marca sumir, ela é lida da versão original no histórico de edições do GitHub
(`github/server/issue-marks.ts`), e o texto da pessoa vale para a tarefa. Com a versão original apagada não dá para saber,
seja quem for o autor (a conta da integração pode ter mudado): a operação para (409 `GITHUB_ISSUE_UNCERTAIN`) sem criar outra
issue, e a mensagem diz qual marca acrescentar à descrição para confirmar que a issue é ou não é daquele item.

Enquanto houver operação em aberto, a rotina do GitHub deixa para depois a issue que pode ser de um item dela
(`server/open-operations.ts`): a marcada com o id de um item ou, sem marca, a do **mesmo repositório** criada depois do início do
item e cuja origem não dá para excluir. Ela é relida a cada ciclo (`modules/github.md`).

A aprovação de propostas (`proposals`, OPE-278) usa a mesma operação: a raiz é a reserva das propostas e cada filha é uma tarefa nova.

Importar uma issue (épico ou rotina do GitHub) passa pela mesma reserva por repositório e número (`modules/github.md`).

- **Criar** (`/tarefas/epicos/novo`): identidade, tarefas (novas, existentes ou issues), dependências e revisão. O rascunho
  fica no navegador. Em Tarefas dá para informar uma issue e **trazer as sub-issues** dela (`server/sub-issues.ts`, só
  leitura): lista com busca, escolha, impedimentos, bloqueios entre elas e, na revisão, as que mudam de pai no GitHub.
- **Converter** (`/tarefas/epicos/converter/[id]`): a prévia (`server/conversion-preview.ts`) é só leitura e mostra a
  **origem** de cada candidata. Sub-issue, índice da tarefa principal e texto que declara o épico comprovam a filiação e vêm
  marcadas; só bloqueio, só citação ou só a mesma coluna não bastam. `index-parser.ts` lê tabelas com apelidos (`P05`) e
  "Depende de:"; o que não vira tarefa aparece para ligação manual.
- A conversão não move as filhas. É recusada com mesa não concluída, tarefa arquivada ou já filha de outro épico. A coluna
  escolhida não pode ser de entrada, de conclusão, de fila nem de outro épico. Épico só nasce concluído sem filha aberta.

## GitHub (`server/relation-sync.ts`, `server/sync.ts`)

- Cada mutação grava o **estado desejado** em `task_relation_sync` e o envio roda após a resposta, aplicando só a diferença
  lida antes. A falha não desfaz a mudança no Opex: é repetida com espera crescente (1 a 60 min).
- Rotina **`epics-sync`** (5 min, Integrações › Crons): reenvia falhas, compara os dois lados, consulta as entregas que faltam
  comprovar e entrega à auditoria os registros de exceção pendentes. Não roda sozinha na prévia.
- **Divergências** (relação que só existe no GitHub, que foi apagada lá, ou issue da raiz fechada/reaberta por lá) esperam
  decisão na página do épico: aplicar o Opex ou trazer do GitHub (`divergences.ts`). O Opex não apaga nem recria sozinho.
- Fechar a issue da raiz no GitHub **não** conclui o épico, e `pushTaskToIssue` só envia o estado da raiz quando informado.
- **Leitura incompleta**: issue sem acesso ou resposta parcial não conta como conferida. A última conferência válida é
  mantida, o épico mostra quais issues não foram lidas, e nenhuma divergência é criada nem resolvida a partir do que faltou.
- Situações: sincronizado, envio pendente, desatualizado (30 min sem comparar), divergente, erro e sem issue.

## Interface

- **Quadro**: coluna do épico com a raiz fixa no topo, progresso, criação rápida e opção de recolher
  (`opex:epic-columns-collapsed:v1`). Soltar na coluna uma tarefa de fora pergunta se é para vincular (ou transferir) ou só mover.
- **Tabela e filtros**: coluna Épico e filtro Épico (raiz e filhas em qualquer coluna, com "Sem épico").
- **Formulário e página da tarefa**: Épico e Dependências; a raiz mostra o painel com filhas, divergências e ações.
- **Central de desenvolvimento**: a filha bloqueada traz o selo "Bloqueada" na lista, e a tela inicial da mesa desabilita
  **Abrir mesa** e **Refinar tarefa** com o motivo. O mesmo vale para a raiz.
- `EpicsProvider` (layouts de `/tarefas` e `/desenvolvimento`) compartilha épicos e bloqueios. Fora dele, cards e formulário
  funcionam sem épicos.
- **Visualização Épicos e grafo**: ver "Grafo interativo".
- **Observabilidade**: o painel da raiz tem um botão que abre a observabilidade do projeto com o épico já filtrado (ver
  `modules/observability.md`).
- **Prognóstico**: o botão **Analisar** do painel da raiz abre a nova análise do Agente Prognóstico já com o épico escolhido (ver
  `modules/prognostic-agent.md`).
- **Portal do cliente**: nada de épico é exposto (ver `modules/orcamentos.md`).

## Grafo interativo (OPE-273)

Terceira visualização de `/tarefas`, só do dono: a galeria em `/tarefas?visao=epicos` e o grafo de cada épico em
`/tarefas/epicos/ope-271?tarefa=ope-273&aba=dependencias` (`epicGraphPath`). O nó selecionado e a aba ficam na URL, então
voltar de uma mesa devolve o mesmo foco. O portal continua com Kanban | Tabela: `TaskViewSwitch` só mostra Épicos quando a tela
pede. O grafo **não tem regra própria de prontidão**: usa os vínculos, as provas de entrega e as mesas reais.

### Regras puras (`graph/`)

- **Tipos de nó** (`node-kinds.ts`): `epic` (raiz, nunca executável), `delivery` e `external` (pré-requisito de fora do épico,
  aparece uma vez e não conta no progresso). O registro declara tamanho, abas e capacidades (`executable`, `countsInProgress`,
  `canBlock`). Tipo novo entra ali e no mapa de componentes do canvas.
- **Relações** (`relations.ts`): `membership` (filiação, não editável), `code_dependency` (a única editável e a única que muda
  a prontidão) e as da evolução (`analysis_scope`, `analysis_proposal` e `analysis_origin`; ver "Saúde, análises e propostas"). Ligação redundante (A → C quando já há A → B → C) fica mais
  discreta, nunca escondida.
- **Estado** (`delivery-state.ts`): o fim da entrega vence a mesa, que vence a fila, o bloqueio e o disponível. Etapa nova de
  mesa sem entrada em `STAGE_STATES` é erro de tipo. Cada estado define a ação principal do cartão.
- **Cor do disponível**: azul (`info`) no grafo, selos, contadores e galeria. O verde (`success`) indica o que foi concluído
  ou entregue.
- **Ações** (`actions.ts`): uma lista só alimenta cartão, menu, painel e lista do celular, com apenas o que vale para o nó. A raiz
  abre a página do épico, edita, cria e vincula tarefas, sincroniza, conclui (só com tudo terminado) e reabre.
- **Layout** (`layout.ts`): Dagre da esquerda para a direita. Só é refeito quando nós, ligações ou o recolhimento mudam.
- **Recolher entregues** troca por um nó só as que não bloqueiam mais ninguém. Concluída sem merge comprovado continua visível
  enquanto bloquear.

### Tela (`components/graph/`)

- Nós e ligações sem mudança mantêm o **mesmo objeto**. Hover, seleção e nível de zoom ficam no `graph-store`, lidos dentro do
  cartão: levá-los para `data` faz o React Flow medir tudo de novo e o canvas pisca.
- **Cartão por zoom**: longe, código e estado; no meio, título e progresso; perto, resumo, pré-requisitos resolvidos/total
  (`linkCounts`, sobre o grafo inteiro), desbloqueios, etapa e tempo da mesa e a ação. O tamanho não muda.
- **Ligações** se desenham na entrada; quando um pré-requisito é entregue, um pulso corre até quem dependia dele.
- **Câmera guardada** por épico em `opex:epicos:camera:<id>:v1`: ao voltar, vale se ainda mostrar algum cartão (ou o da URL).
- **Link direto** para uma entrega recolhida expande as entregues antes de posicionar a câmera.
- **Trocar de épico** no cabeçalho (`EpicSwitcher`), inclusive para os concluídos.
- **A câmera só se move por ação da pessoa** ou na primeira abertura (na frente de trabalho, se o épico inteiro ficar ilegível).
  Evento de tempo real nunca muda câmera, seleção nem posição.
- **Cartões não são arrastáveis**: a posição é sempre a do layout automático. Arrastar sobre um cartão move a câmera. Posições
  guardadas por versões antigas são ignoradas, inclusive no rascunho.
- **Recolhimento, foco, minimapa, visão por ondas e caminho crítico** ficam no navegador, por épico (`opex:epicos:grafo:<id>:v1`).
- **Teclado**: setas andam pelas dependências, Enter abre, Shift+F10 abre o menu, Esc fecha. "Adicionar pré-requisito" é a
  alternativa a puxar a ligação de um cartão a outro.
- **Celular**: Grafo | Lista (agrupada por camada) e painel em folha de baixo com duas alturas.
- **Maximizar** e **Tela cheia** são botões separados. Na tela cheia, menus e diálogos abrem dentro do quadro
  (`PortalContainerProvider`) e as falhas aparecem nele, porque o toast fica fora.
- **Iniciar mesa** confirma central, fluxo e modelo. Sem vaga (`CENTRAL_BUSY`), oferece a coluna de fila da central.
- **Amostra** em `/tarefas/epicos/amostra`: 24 tarefas com 58 dependências, 50 e 100. Só no desenvolvimento e na prévia (404 em
  produção), sem ler nem gravar nada.

### Saúde, análises e propostas (OPE-278)

Regras puras em `graph/evolution.ts` e `graph/evolution-layout.ts`; leitura em `prognostic-agent/server/evolution.ts`, na mesma resposta
do grafo (`evolution`). A análise e as propostas são do Agente Prognóstico (`prognostic-agent.md`).

- **Desenvolvimento | Saúde**: troca só o conteúdo dos cartões. Posições, seleção, câmera, foco e recolhimento não mudam, e a escolha
  fica no navegador, por épico. A saúde só é lida com o modo ligado. Carregando ou com erro, o cartão diz isso: nunca "Estável".
- **Análises e propostas têm tipo próprio** (`DiagnosticNode`), fora de `GraphNodeDto`: não têm mesa, issue nem dependência e não
  entram em progresso, ondas, caminho crítico ou prontidão. São vistas nos dois modos.
- **O que aparece**: a análise em curso, a última encerrada e todas as que têm proposta à espera ou tarefa no épico. As demais
  ficam no histórico do agente.
- **Ligações**: entrega → análise (ou a raiz, se nada dela está no épico), análise → proposta e análise → tarefa aprovada, no lugar da
  linha da raiz. Nenhuma tem efeito na execução. Só a entrega que a coleta já conferiu (`taskIds`) conta como examinada e ganha linha;
  as escolhidas que faltam (`uncheckedIds`) aparecem à parte no painel da análise.
- **Painel da análise**: motor, modelo, variante e o consumo do relatório, com custo efetivo, estimado ou "Desconhecido".
- **Criação pela metade**: se a tarefa já existe e a operação parou depois (falta a issue, por exemplo), o cartão dela avisa e o painel
  traz "Acompanhar a criação", que retoma a mesma operação.
- **Lugar**: um bloco à direita das entregas, com as análises em ordem de tempo. Análise nova, proposta ou aprovação não move o que já
  estava na tela, e a tarefa aprovada ocupa o lugar exato da proposta. Em Ondas, análises e propostas ficam numa coluna final, sem linhas.
- **Seleção**: entrega em `?tarefa=`, análise e proposta em `?no=analysis:<id>` ou `?no=proposal:<id>`. Aba Saúde: `aba=saude`.
- **Ações**: Analisar (o épico, uma entrega ou o mesmo recorte de novo) abre a nova análise do agente; as propostas podem ser
  escolhidas em conjunto e aprovadas. No celular, tudo está também na Lista.

### Ciclos encerrados (OPE-279)

Regras puras em `graph/cycles.ts`; o que é um ciclo está em `prognostic-agent.md`, "Ciclos".

- **Recolhe** só o ciclo cujas correções outra análise já mediu depois de publicadas (ou sem correção, com uma análise seguinte), sem
  proposta à espera, sem criação pela metade e com todas as tarefas terminadas.
  O cartão fica no lugar da análise, mostra o resultado das correções e herda as ligações externas; as demais posições não mudam.
- Se agrupar fechasse um laço nas ligações, o ciclo continua aberto.
- Clicar no cartão (ou Enter) abre o ciclo sem mexer na câmera. A busca e os links diretos (`?tarefa=`, `?no=`) abrem o ciclo do item.
- O botão da barra mostra ou recolhe todos; a escolha fica no navegador, por épico. No celular, o ciclo é uma linha da Lista.

### Editar estrutura

- O **rascunho** (`graph/draft.ts`, `opex:epicos:rascunho:<id>:v1`) é uma lista de operações com desfazer/refazer, reaplicada
  sobre cada leitura nova. A tarefa nova só nasce, no Opex e no GitHub, ao salvar.
- `PUT /api/epics/[id]/structure` recebe a **diferença** por tarefa, a `revision` lida e a chave de idempotência. Se a estrutura
  mudou, responde 409 `EPIC_STRUCTURE_CHANGED`: o rascunho continua, sobre a versão atual, e pede conferência.
- As ligações e as tarefas que já existem entram numa só passagem pela trava, conferidas contra o resultado final, com as
  inclusões antes das remoções. As auditorias de exceção pendentes das que saem são entregues antes: se falharem, nada é gravado.
- Cada **remoção** leva a versão da dependência que a pessoa viu (`version` da aresta, `linkVersion`: id e decisão de exceção),
  conferida na trava, inclusive nas tarefas que entram no épico, que a `revision` não cobre. Recriada ou com outra exceção, nada
  da edição é gravado; no rascunho, a remoção fica sem efeito e a pessoa é avisada.
- O **plano** (`structure` em `epic_operations`) é guardado antes da primeira gravação. Cada gravação deixa a prova no próprio
  documento, de forma atômica: `parked` em `task_dependencies` (a dependência que ainda vai entrar ou já saiu, fora de uso) e
  `structurePlans` em `dev_tasks` (vínculo). As provas somem quando a edição termina. Leitura de todas as dependências filtra
  `parked: null`.
- A **retomada** só continua se as tarefas do plano estiverem como a própria operação as deixou; se alguém mexeu, entrega os
  efeitos (GitHub, auditoria, eventos) só do que ela comprovadamente gravou e responde `EPIC_STRUCTURE_CHANGED`. Uma dependência
  que sumiu por outra edição nunca é atribuída a ela. A recusa e o motivo dela (`refusal`) ficam guardados no plano (`stage: "conflict"`)
  até as provas serem apagadas; se parar no meio, tentar novamente repete só a limpeza e devolve o mesmo motivo.
- A **tarefa nova** nasce antes das ligações, já bloqueada. Se ela só couber depois de uma remoção da mesma edição
  (`afterLinks`), nasce depois; outra tarefa não pode esperar por ela nessa edição, e o pedido é recusado antes de gravar.
- **Transferência**: cada tarefa vinculada leva a origem confirmada (`fromEpicId`, `null` = avulsa; em `/children`, `origins`).
  Se ela mudou de épico depois, o vínculo é recusado.
- Só ligações que **chegam** a uma entrega do épico são editáveis (`isEditableLink`, a mesma regra no canvas, no painel e no
  envio). A de uma tarefa de fora é alterada no épico dela.
- Ao salvar, a tarefa nova aberta no painel continua aberta: a URL troca a referência provisória pela definitiva.
- É uma operação retomável (`epic_operations`): uma falha no meio aparece na barra de edição com "Tentar novamente", e reenviar
  com a mesma chave não duplica. Falha no GitHub não desfaz o Opex.

### Tempo real e medição

- A tela relê em `epic-updated`, `task-dependencies-updated`, `tasks-updated`, `task-columns-updated`, `agentic-updated` e
  `epic-execution-updated`, no máximo uma vez a cada 600 ms. O evento da mesa também relê os detalhes dela (o modelo em uso no painel).
- `epic_graph.load` (até ficar interativo, ou erro) e `epic_graph.relayout` vão em lotes de até 20 para `epic_graph_metrics`:
  contadores por hora, 90 dias, com ambiente, versão, resultado e faixas de nós, ligações e duração. O schema recusa qualquer
  outro campo. A reorganização é amostrada em 25%.
- **Versão**: a da publicação em execução (`releaseLabel`: versão e commit curto, ex.: `1.2.3+a1b2c3d`; sem commit, o build). Sem
  nada que a identifique fica `null`. O ambiente é o mesmo de `telemetry.md`; a coleta do grafo continua própria.

## Execução (OPE-274)

O épico conduz as entregas pela **fila que já existe** na central: ele leva o card à coluna da fila e a fila abre a mesa. Não há
outro motor nem outro agendador. Regras puras em `execution/`, servidor em `server/execution/`.

### Configuração (`epics.execution`)

- **Modo**: `manual` (o dono abre cada mesa), `assisted` (padrão: sugere, avisa o que foi liberado e o dono escolhe) e
  `automatic` (abre sozinho, mas só depois de **Iniciar épico**). Criar, converter, mudar o modo ou incluir uma filha nunca abre mesa.
- **Limite em paralelo** (`maxParallel`, 1 a 10; `null` = só o da central): vale **só para a execução automática**, e vence o mais
  restritivo entre ele e as vagas da central. Contam as mesas do épico que executam ou esperam vaga para retomar, inclusive as
  abertas à mão. Não contam as que esperam o dono (plano, prévia, PR) nem as que falharam (`countsTowardLimit`). O limite só segura
  novos inícios: aprovar, reabrir ou retomar uma mesa nunca é travado por ele.
- **Fluxo das filhas** (`flow`): a escolha da tarefa vence, depois a do épico, depois o padrão da central (`resolveCentralFlow`). A
  tela mostra a origem.
- **Critério de entrega** fixo: merge na branch de destino, a mesma prova do portão.
- Épico anterior à OPE-274 não tem o campo: `executionOf` aplica os padrões na leitura, sem migração.

### Estado e encaminhamentos

- `execution.state`: `idle`, `running` ou `paused`, com quem decidiu, quando e o motivo.
- `epic_dispatches` guarda um registro por card que o épico pôs na fila (`automatic` ou `selection`). É o que o distingue do card
  que o dono arrastou, que **não tem registro e segue como sempre**. Um índice único parcial impede dois pendentes da mesma tarefa.
- `reconcileEpicExecution` é a única função que decide, e pode rodar a qualquer hora sem duplicar: acerta os registros com o que
  aconteceu, encaminha só até completar o limite e move os cards. Ela roda quando a coluna, o vínculo ou a entrega de uma filha
  muda, quando a mesa avança, falha ou termina e na rotina `agentic-queue-pump` (1 min), que cobre reinício e evento perdido.
  Gatilho novo entra com um teste que falha sem ele.
- **Ordem** (`graph/planning.ts`): prioridade, entregas que destrava, tamanho da cadeia restante e ordem no épico.
- **Aviso de entrega liberada** (modo Assistido): `releaseNotice` é gravado junto com `suggestedTaskIds` e só sai depois de
  publicado (`publishAppEventStrict`). Os épicos assistidos ativos passam pela rotina, que repete o aviso pendente com a mesma `key`
  se o Opex caiu ou o Pusher falhou; a tela ignora a chave repetida. Entrega que deixou de estar disponível sai do aviso.
- **Retidos na fila** (`holdsFor`): "Épico pausado", "Limite do épico", nova tentativa, tentativas esgotadas, entrega já terminada
  ou registro de um ciclo anterior. O card fica sem posição e não segura os demais. Tudo é conferido de novo na trava que cria a
  mesa (409 `EPIC_EXECUTION_HELD`).
- **Card sem mais o que abrir** (entrega comprovada por fora, tarefa que saiu do épico, épico ou ciclo encerrado): volta à coluna de
  origem ou, se ela não existe mais, à de entrada do projeto. Sem nenhuma das duas, continua na fila, retido. A volta da entrega já
  terminada não mexe na issue (`moveTask` com `syncIssue: false`), para não reabrir a que o merge fechou. A devolução só vale se o
  card ainda estiver na coluna da fila (`fromColumn`, conferido na própria gravação): se o dono o moveu antes, fica onde ele deixou.
- **Pausar** usa a mesma trava: depois da resposta, nenhuma mesa automática nasce. As mesas em andamento continuam. Tirar do
  Automático com a execução em curso também pausa.
- **Iniciar disponíveis** (`selection`) é uma escolha do dono: não obedece à pausa nem ao limite do épico, só às vagas da central.
- **Abrir a mesa à mão** não passa por nenhuma dessas regras e encerra o registro como aberta pelo dono.
- Card **retirado da fila pelo dono** fica como "Retirada por você" e só volta com "Devolver à automação".
- Falha ao abrir: 3 tentativas (espera de 1 e 5 min) e depois "Precisa de mim", com "Tentar novamente". Mesa que falha segura só as
  sucessoras dela.
- Projeto sem central, com a central desativada ou sem coluna de fila: a entrega não é encaminhada e a tela diz o motivo. A que já
  estava na fila continua lá, mas não reserva posição no limite do épico.
- Com todas as entregas terminadas, a execução volta a `idle` sozinha e sugere concluir. Filha nova exige outro "Iniciar épico".

### Tarefa aprovada numa análise (OPE-278)

Nasce com a situação "Aprovada na análise: aguarda sua liberação" (`awaiting_release`): fica fora do automático e das sugestões, mesmo com
o épico em execução. **Iniciar ou retomar o épico não a libera**, e o diálogo diz quantas estão retidas. Ela sai da retenção por:

- **Liberar para o automático** (ação `release`): passa a valer como qualquer outra entrega;
- **Iniciar disponíveis**: escolher a entrega já é liberá-la;
- mesa aberta à mão.

A retenção é gravada na proposta antes de a tarefa existir (`createdTaskId` com `releasedAt` vazio), então não há momento em que o
automático a encontre livre.

Ela vale também na **fila da central**, na escolha e na conferência final antes de abrir a mesa (`holdsFor`): o card que chega à coluna da
fila por qualquer caminho fica lá com "Aguarda liberação". Fora de um épico a retenção não vale, porque não haveria onde liberar.

### Ciclos (`epics.cycles`)

Concluir ou arquivar desliga a execução, cancela o que estava na fila (o card volta à coluna de origem) e fecha o ciclo com as
entregas que têm merge comprovado. **Retomar desenvolvimento** mostra o impacto, aceita um motivo e abre um ciclo novo com a
execução desligada. "Adicionar trabalho" num épico encerrado passa por essa mesma confirmação.

### Tela

- **Assistente e edição**: etapa "Execução" antes da revisão, com os mesmos campos da edição do épico.
- **Barra de execução** (`components/execution/`), no alto do grafo: modo, estado, "2 de 3 em execução", por que está esperando
  (`waitingReasons`) e as ações. Iniciar, retomar e pausar pedem confirmação. Pausar e configurar aparecem na hora e voltam atrás se
  o servidor recusar; iniciar e retomar esperam a resposta.
- **Iniciar disponíveis**: escolha no grafo ou na lista, com teclado e toque, e previsão de quantas abrem agora em cada repositório.
- **Próximas entregas**: ordem recomendada com o motivo, caminho crítico, gargalos e ondas. O caminho crítico é em horas só quando
  todas as pendentes têm estimativa; senão mostra a maior sequência e oferece "Estimar com IA" nas que faltam.
- **Dependências | Ondas**: a onda é o caminho mais longo até a entrega. As tarefas de fora do épico entram só como condição.
- **Precisa de mim** (`execution/attention.ts`): planos, perguntas, prévias, revisões bloqueadas, PRs, falhas, entregas sem prova e
  divergências, com navegação entre elas. O item abre o nó na aba em que a pendência se resolve (`ATTENTION_TABS`).
- **Métricas** (aba da raiz, `execution/metrics.ts`): cada valor traz a cobertura e, sem dado, mostra "—", nunca zero. Tokens,
  custos e revisões vêm só de `agent_runs`; as horas, de `time_logs`. O mesmo PR conta uma vez.
- **Fila e lista de tarefas** mostram "Épico pausado" e "Limite do épico". Quando algo é liberado, falha ou termina, um aviso
  aparece em qualquer tela (`useEpicExecutionToasts`, no `AppLayoutShell`).

### Auditoria e contadores

Cada decisão é auditada na entidade `Epico`, com autor, motivo e `origem` (`tela` ou `agente`). `epic_execution_metrics` soma por hora
(90 dias) ambiente, build (versão e horário, sem o commit), modo, evento e categoria do motivo, com quantidade e duração. Cada espera
(pré-requisito, central, falta de vaga na central, pausa, limite do épico, nova tentativa) conta uma vez: `held` quando começa e `unheld`, com a duração, quando termina.
Medir nunca faz parte da reconciliação: não regrava o épico, não segura a trava dos vínculos nem atrasa filas e retomadas.

- **Observação** (`server/execution/observe.ts`): o que segura cada entrega num instante. Roda em segundo plano depois de cada decisão
  e, na rotina de 1 minuto, **depois** das filas e retomadas, com 5 s para observar e 5 s para gravar (`OBSERVE_BUDGET_MS`). O épico
  que ficar de fora vai primeiro na passada seguinte. Cada observação é um registro próprio em `epic_hold_observations`, com horário e
  id: a de um processo nunca descarta a de outro.
- **Conta** (`drainHoldCounts`, `server/execution/holds.ts`): depois da observação, com prazo de 5 s (`DRAIN_BUDGET_MS`). Lê as observações
  na ordem dos horários, tira delas as mudanças e as guarda em `epic_hold_ledgers` (um documento por épico) até entrarem nos
  contadores. O mesmo motivo visto duas vezes, até por processos diferentes, é a mesma espera. Uma observação só entra na conta 15 min
  depois (`HOLD_SETTLE_MS`), para dar tempo às que demoram a gravar.
- **Observação atrasada:** as já contadas ficam guardadas por 7 dias (`HOLD_KEEP_MS`). Quando chega uma de um período já contado, a
  conta é refeita com ela e só a diferença entra nos contadores, que podem diminuir. Depois dos 7 dias, ela conta apenas como `missed`.
- **Repetição e falha:** cada contador guarda o recibo da contagem (`receipts`, id aleatório): repetir depois de uma queda não duplica. A
  contagem que falha ou demora cede a vez e vai por último na passada seguinte.
- **Contadores fora do ar:** mudanças iguais da mesma hora se juntam numa contagem só, e a hora fica exata enquanto a conta ainda puder
  ser refeita. Com mais de 200 pendentes (`HOLD_COUNTS_MAX`), as de antes desses 7 dias se juntam às de outra hora com o mesmo
  ambiente, build, modo, evento e motivo (`compactHoldCounts`): quantidade e duração continuam exatas, a hora fica aproximada. Um
  desconto pendente nunca muda de hora.
- **Observação recusada pelo banco:** fica na memória até ser gravada, com o horário original. Perde-se se o Opex reiniciar antes ou
  se passarem de 10.000 pendentes (as mais antigas saem, com aviso no log).

Nos contadores, nunca ids de tarefa ou épico nem textos.

## APIs

| Rota | Descrição |
|---|---|
| `GET/POST /api/epics` | Lista (épicos, bloqueios e disponíveis) · cria (operação retomável) |
| `GET /api/epics/gallery` · `GET /api/epics/[id]/graph` | Galeria · nós, relações e mesas (só banco local, em lote) |
| `PUT /api/epics/[id]/structure` | Grava a edição do grafo (operação retomável) |
| `POST /api/epics/graph-metrics` | Lote de medições do grafo |
| `GET/PATCH /api/epics/[id]` | Detalhe · edita título, descrição, prioridade e identidade |
| `POST/PUT/DELETE /api/epics/[id]/children` | Vincula (`transfer` confirma) · reordena · desvincula |
| `POST /api/epics/[id]/import` | Traz issues para o épico |
| `POST /api/epics/[id]/{conclude,reopen,archive}` | Ciclo de vida |
| `GET/PATCH /api/epics/[id]/execution` | Situação da execução · modo, limite e fluxo |
| `POST /api/epics/[id]/execution/{start,pause,resume}` | Inicia · pausa (motivo opcional) · retoma a execução automática |
| `POST /api/epics/[id]/execution/selection` | Inicia as entregas escolhidas (`taskIds`) |
| `POST /api/epics/[id]/execution/tasks/[taskId]` | `return` devolve à automação · `retry` tenta abrir de novo · `release` libera a tarefa aprovada numa análise |
| `GET /api/epics/[id]/metrics` | Indicadores do épico, com cobertura |
| `POST /api/epics/[id]/sync` · `/reconcile` | Sincroniza agora · decide uma divergência |
| `POST /api/epics/sub-issues` | Sub-issues de uma issue, para o assistente (só leitura) |
| `POST /api/epics/conversion/preview` · `/api/epics/conversion` | Prévia (só leitura) · conversão |
| `GET/POST /api/epics/operations/[key]` | Andamento · retomada |
| `GET/PUT /api/tasks/[id]/dependencies` | Dependências · grava a lista completa |
| `POST /api/tasks/[id]/dependencies/sync` | Verifica de novo |
| `PUT/DELETE /api/tasks/[id]/dependencies/[dependencyId]/exception` | Libera com motivo · remove a exceção |

`POST /api/tasks` e `PATCH /api/tasks/[id]` aceitam `epicId` e `blockers` (na edição, `transferFrom` confirma a
troca de épico). São rotas do dono, fora da API pública por token.

**Tempo real** (`private-app`): `epic-updated` (`{ epicId, change }`), `task-dependencies-updated` (`{ taskIds }`) e
`epic-execution-updated` (`{ epicId, kind, key? }`; `key` só em `released`). Uma
entrega comprovada também acorda as filas das centrais.

**Auditoria**: entidade `Epico` (ciclo de vida e identidade) e `Tarefa` (épico, dependências e exceções, no Histórico).

## Agentes

Grupo `epics` do Agente Opex (`src/features/opex-agent/server/tools/epics.ts`), também no Maddox do dono e fora do portal.
Ver `modules/opex-agent.md`. As ferramentas de execução usam os mesmos comandos e proteções da tela; iniciar, retomar e reabrir pedem
confirmação, e `list_epic_available_tasks` usa a mesma elegibilidade da automação. `needsOwner` traz a mesma lista "Precisa de mim" da
tela, com o tipo da pendência, a ação e o link.

## Testes

`__tests__/features/epics/`: `epic-rules` (ciclos, prova e progresso), `index-parser`, `epic-services` (portão, vínculos,
envio e entregas), `epic-lifecycle` (criação, retomada, conversão, reconciliação, ciclo de vida e aprovação de propostas), `epic-tools`,
`wizard-draft` e `epic-wizard`. Do grafo: `graph-rules`, `graph-view` (leituras), `graph-draft`, `epic-gallery`,
`epic-graph-screen`, `graph-metrics`, `epic-evolution` (análises, propostas e lugar no desenho), `epic-health-screen`, `epic-cycles` (regras
e estado de desenvolvimento) e `epic-cycles-screen`. Da execução: `epic-planning`, `epic-execution` (fila real, com só a abertura da mesa
simulada, e um caso por gatilho), `epic-metrics` e `epic-execution-screen`; os conjuntos de 25, 50 e 100 tarefas vêm de `graph/sample.ts`. O GitHub é simulado com estado em `__tests__/helpers/fake-github.ts`.
