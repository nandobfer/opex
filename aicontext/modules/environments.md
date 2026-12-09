# Ambientes (`environments`)

## O que é

Página **Ambientes** (`/ambientes`, no grupo **Configurações** do menu, junto de Integrações) para gerenciar ambientes **Docker Compose** no **servidor** e no **PC** (pela conexão
do Builder Machine, nativo), com build e execução em máquinas diferentes por um **registry local**.

Os comandos determinísticos dos ambientes (ler o Docker, deploy, ações, logs, registry, builder, repasses do PC) rodam
por **SSH direto** (`ssh2`) no **Servidor do Opex**, cadastrado em **Ambientes › Servidores** (OPE-241, ver "Servidores");
as operações complexas (publicar, restaurar, versão do banco) continuam com os agentes do OpenCode.

O bootstrap de projeto (OPE-215, `modules/project-bootstrap.md`) cria o ambiente de uma central nova pelas mesmas funções
(`createEnvironment` + `startDeploy`): origem Central, ref da branch do push, build e execução no servidor, a porta do
projeto, URL de saúde e sem limites, com as variáveis lidas do `.env` do projeto no host (o conteúdo não vai para log,
evento nem auditoria). Deploy com falha devolve o erro e o fim do log ao Agente de Bootstrap.

### Tela

- **Builder do servidor** (OPE-186): card fixo **acima** dos grupos Servidor/PC (`components/builder/`), para o
  builder do buildx do Docker do servidor (o `buildx_buildkit_<nome>0` do `docker stats`). Ver "Builder do
  servidor" abaixo.
- **Lista em cards** (OPE-211, `EnvironmentCard`; peças compartilhadas com o portal em `components/card/`), agrupada em
  **Servidor** e **PC** (máquina de execução, com a contagem). Um card largo por ambiente, um embaixo do outro
  (`ENV_CARD_LIST_CLASS`), consultada a cada 10 s e em tempo real:
  - **Cabeçalho**: ponto de estado (`EnvironmentStateDot`: verde pulsando No ar, amarelo Parcial, cinza Parado, vazado
    Nunca implantado, primário Implantando; pulso parado com movimento reduzido), o nome (`ItemNameLink` para o Editar) e o
    slug, e os selos de origem (Central / Gerenciado vN / Adotado / Adotado (sem git)), onde está (`placementLabel`) e a
    versão. À direita, **Deploy/Redeploy** (`DeployMenu`), **Logs** (botão com rótulo) e o menu **⋯**
    (`EnvironmentActionsMenu`): Levantar, Derrubar, Reiniciar | Compose (só gerenciado), Histórico de deploys, Editar,
    Mover | Apagar (vermelho, depois de um separador). Item desligado mostra o motivo abaixo do rótulo (PC indisponível,
    ainda não implantado, ação em andamento, adotado do PC no Mover, deploy em andamento no Editar).
  - **Faixa de aviso** (`PendingDeployNotice`, `pendingDeployItems`), só com algo salvo e não implantado: uma linha
    "Mudanças salvas ainda não implantadas: limites, ajustes dos serviços e compose v4 (implantado: v3)." com **Fazer
    deploy** (a mesma ação do Deploy, a ref salva); o detalhe do que está salvo fica no `title`.
  - **Containers** (`ContainerList`), um por linha, em colunas no `md` (Serviço · Situação · Portas · Recursos) e
    empilhados com rótulos abaixo: ponto e nome do serviço (o container no `title`), o `status` do Docker, as **portas**
    (ver "Portas de cada container") e, na coluna **Recursos** (16rem; também no portal desde a OPE-265), as quatro barras de uso CPU, RAM,
    Swap e Disco **lado a lado numa linha, compactas** (OPE-218, `UsageBars compact`): cada uma só com o rótulo e o %;
    o detalhe usado/total (e "lido às" do disco) fica no `title` da célula e no `aria-label` da barra, e o texto sem
    valor ("Sem swap", "lendo…", "não lido", "parado") ocupa o lugar da trilha, na mesma altura. Abaixo de `sm`, as
    quatro quebram em 2×2 (`CONTAINER_USAGE_CLASS`). Ver "Uso dos containers". Sem containers: "Nunca implantado: faça o deploy…" ou "Nenhum container
    encontrado…".
  - **Uso do ambiente** (`EnvironmentUsageSummary`, no dono e no portal, só com containers): faixa acima dos containers com as
    mesmas quatro barras, somando os containers (`environmentUsage`).
  - **Barra "Implantando"** (OPE-247, `EnvironmentDeployProgress`, slot `progress` do `EnvironmentCardFrame`, logo abaixo
    do cabeçalho): só enquanto o último deploy está em andamento, a mesma barra do modal do deploy (`DeployProgress`
    com o rótulo "Implantando") e o botão **Ver log**, que abre o modal. A fonte é a mesma do `meta` do stream: a lista
    (`listEnvironments` → `withDeployProgress`) leva `EnvironmentDto.deployProgress` (`deployId`, `startedAt`, `estimateMs`,
    `sampleSize`, `initial`, pela `loadDeployEstimate`) só nos ambientes com deploy `running` (`null` nos outros; o
    portal não recebe). A diferença de relógio usa o par da resposta real do servidor: o `checkedAt` da lista contra o
    instante em que ela chegou (`receivedAt`, gravado pelo `useEnvironments`; `listSkewMs`). As escritas otimistas copiam
    os dois carimbos, então reiniciar outro ambiente não faz a barra voltar. Deploy recém-iniciado (Deploy/Redeploy,
    Fazer deploy, Mover): o POST da ação devolve o id e o estado do deploy (`loadStartedDeploy`, `server/deploy-page.ts`):
    em andamento, o `progress` (o mesmo início e a mesma estimativa do `meta` do stream); já encerrado (ex.: falhou na
    hora), o `finished` com o resumo final, e o card mostra o resultado no rodapé, nunca "Implantando" — inclusive
    quando a lista já tinha lido esse mesmo deploy em andamento; um resultado final já conhecido ou um deploy mais novo
    na lista ficam como estão) e o `useEnvironmentAction` grava na hora no item o `lastDeploy` em andamento e
    essa barra com o Ver log desse deploy (`withStartedDeploy`, `started-deploy.ts`; sem `progress`, início pelo relógio
    do servidor e sem estimativa), cancelando uma leitura em voo; a leitura seguinte do servidor reconcilia. A falha de
    Levantar/Derrubar/Reiniciar volta só os serviços daquele ambiente (um deploy iniciado noutro card fica). Ao
    terminar, o evento `environments` (`change: "deploy"`) relê a lista, a barra sai com fade e recolhe a altura e o
    rodapé mostra o novo último deploy. O skeleton não muda (a barra nunca existe no carregamento).
  - **Rodapé**: o último deploy (ícone por status, "há 2 horas", ref @ commit; botão que abre o modal do deploy), "2/3 no ar"
    e, executando no PC, "Portas liberadas: 4100" (as repassadas ao servidor).
  - Skeleton `EnvironmentCardSkeleton` com as mesmas classes (`environment-card-layout.ts`), inclusive a faixa de uso e as
    4 barras compactas por container (dono e portal) (mesma grade `CONTAINER_USAGE_CLASS` e classes de `usage-bar-layout.ts`).
- **Filtros da lista** (OPE-211, `EnvironmentsFiltersBar` sobre o `ListFilters`; regra pura `filterEnvironmentList` em
  `filters.ts`; estado na URL com `useUrlFilters`, `ENVIRONMENT_FILTER_SCHEMA`): valem para os ambientes **e** os não
  gerenciados, com o total ("N REGISTROS") das duas listas. O cartão aparece também enquanto a lista carrega.
  - **Busca** (sem diferenciar maiúsculas nem acentos): nome, slug, projeto, serviços, containers, a pasta (adotado e não
    gerenciado), o arquivo e a ref da central. Termo só numérico (`3000`, `:4100`) casa por **igualdade** com uma porta
    interna ou publicada (`listen`) ou liberada (`env.ports`); `3000` não acha `30001`. Os não gerenciados levam
    `services` e `ports` no DTO para isso.
  - **Máquina** (Servidor/PC), **Situação** (No ar, Parcial, Parado, Nunca implantado; `healthOf`, e nos não gerenciados
    pelo `running/containers`) e **Origem** (Central, Gerenciado, Adotado, Não gerenciado), em `CadastroSearchPicker`
    múltiplos: E entre os filtros, OU dentro de cada um. "Não gerenciado" só vale para a lista dos não gerenciados.
  - Grupos e card dos não gerenciados só com o que passou (contagem filtrada; grupo vazio some). Nada encontrado: "Nenhum
    ambiente com estes filtros" com **Limpar filtros**.
- **Uso dos containers** (OPE-211, `resource-usage.ts`, puro; `ServiceStatusDto.usage`, no dono e, desde a OPE-265, no
  portal do cliente): o % é sobre o **limite aplicado** no container; sem limite, sobre a **capacidade da máquina** onde ele roda
  (`HostCapacityDto`). O detalhe da barra diz a base: "300 MiB de 1 GiB (limite)", "1,2 de 8 CPUs (servidor)" (visível na faixa "Uso do
  ambiente"; nos containers, no `title` da barra compacta).
  - **CPU**: `CPUPerc` do `docker stats` (até N×100%) sobre as CPUs do limite ou da máquina, limitado a 100%.
  - **RAM**: os bytes usados do `MemUsage` sobre o limite ou a RAM da máquina.
  - **Swap**: lido sem `docker exec`, na própria máquina: o `docker inspect` dá o pid e o comando lê
    `/proc/<pid>/cgroup` (linha `0::`) e `/sys/fs/cgroup<caminho>/memory.swap.current` (cgroup v2; vale no rootless).
    No PC vai pela conexão mestra do túnel (`muxCommand`). Base: o swap além da RAM do limite ou o swap total da
    máquina (`/proc/meminfo`). Sem swap (limite 0 ou máquina sem swap): "Sem swap". Não lido: "não lido".
  - **Disco**: camada gravável (`docker ps --size`) + volumes nomeados que o container monta (`docker system df -v` e
    os `Mounts` do `inspect`; bind mount não entra), sobre o disco onde o Docker guarda os dados (`df` do
    `DockerRootDir`). Lento: `server/disk-usage.ts` guarda a leitura **por máquina no processo por 5 min**; a lista nunca
    espera (vencido, lê em segundo plano, uma por vez, e devolve a anterior; a primeira vez mostra "lendo…"). Ao
    terminar publica `environments` com `change: "usage"` e a tela relê (o portal também, OPE-265). Falha só registra no log e espera a validade.
    O `title` da barra mostra a hora da leitura.
  - Parado: CPU, RAM e swap "parado"; o disco continua em barra.
  - **Total do ambiente**: a soma; a base é a soma dos limites quando todos os containers (no ar) têm limite naquela
    métrica, senão a máquina. Um volume montado por dois containers conta uma vez só no total (na linha de cada
    container ele aparece).
  - O `get_environment` do Agente Opex mostra o swap e o disco de cada serviço em texto.
- **Portas de cada container** (OPE-211, `container-ports.ts`, puro): o snapshot junta o `{{.Ports}}` do `docker ps`
  (só no ar) com `{{json .Config.ExposedPorts}}` e `{{json .HostConfig.PortBindings}}` do `docker inspect` que já lia os
  limites (vale também parado; nenhum comando novo). `parseContainerPorts` tira as repetições (`0.0.0.0` e `::` da mesma
  porta; a exposta some quando a mesma porta está publicada), expande faixas (até 64) e ordena pela porta do container.
  Cada porta vai no DTO (`ServiceStatusDto.listen`) com o alcance (`portReach`): `link` (publicada; no PC, só se estiver
  em Portas, repassada ao servidor), `pc` (publicada só no PC), `local` (só em `127.0.0.1`), `udp` e `internal` (sem
  publicação). O chip (`PortChip`) mostra "3000/tcp → :4100"; com `link`, o publicado é link para
  `http://<host>:<porta>` em aba nova, com o botão de copiar o link (`CopyButton`, toast "Link copiado."); os outros
  alcances ficam em texto com a dica no `title`. App que escuta numa porta fora do `EXPOSE` e do `ports` do compose
  aparece como "sem porta declarada" (o Docker não sabe dela).
- **Host dos links** (`usePortLinkHost`): o **Endereço dos links das portas** das Configurações (`portLinkHost`, vai na
  lista como `EnvironmentsListDto.portLinkHost`) ou, vazio, o endereço com que a tela foi aberta (`window.location.hostname`).
  Abrindo o Opex por um domínio (atrás da Cloudflare), configure o IP ou host do servidor.
- **Versão do app** em cada ambiente: lida do `package.json` do `WORKDIR` de cada container no ar
  (`docker exec <id> head -c 200000 package.json`, `containerVersionsCommand`/`parseContainerVersions`),
  com cache em memória **pelo id do container** (`{{.ID}}` no snapshot) — só roda de novo quando o
  compose recria o container. Uma versão só → `v1.44.0`; serviços com versões diferentes → por serviço
  (`app v1.44.0 · worker v1.40.0`); sem versão ao vivo (parado, imagem sem `package.json`), a do
  código do último deploy com sucesso, marcada "(implantada)" (`versionLabel`). Cada deploy também
  lê o `package.json` da pasta do ambiente depois de atualizar o código (`packageVersionCommand`;
  falha só deixa sem versão) e grava em `environment_deploys.version` e `environments.deployedVersion`.
- **Histórico de deploys** (botão **Histórico** em cada item, sempre disponível, inclusive durante um
  deploy): diálogo com os 30 últimos (`GET /api/environments/[id]/deploys`, guardados 90 dias), cada
  um com data/hora e "há X", duração (`formatDuration`; "em andamento" sem fim), tipo (Deploy/Mover),
  build → execução (PC ou servidor), resultado, ref @ commit, versão implantada, as marcas **Build
  reaproveitado** e **Recuperado após reinício** e o erro resumido. Cada linha é um botão que fecha o Histórico e abre o
  modal do deploy (ver "Modal do deploy").
  Skeleton, vazio e erro com "Tentar novamente"; atualiza pelo tempo real e a cada 10 s.
- **Não gerenciados**: projetos do compose descobertos pelos labels
  (`com.docker.compose.project`, `…project.working_dir`, `…project.config_files`) nos dois Dockers,
  com **Adotar** (vale para pastas sem git: o redeploy só refaz o build). O diálogo Adotar pede nome, slug e o
  **Repositório do cliente** (OPE-264, `ProjectLinkField`: `SearchPicker` dos repositórios do Opex, com "Nenhum"); nas
  pastas com git, a descoberta lê o `origin` (`git remote get-url origin`, no mesmo laço do `gitDirsCommand`),
  normaliza para o `owner/repo` do GitHub (`githubRepoOfRemote`: SSH, `ssh://` e HTTPS, descartando usuário e token;
  outro host = nenhum) e o diálogo já abre com o repositório do Opex de mesmo `repo` ("Sugerido pelo git remote da
  pasta"; `UnmanagedProjectDto.gitRepo`/`suggestedProjectId`). O comando tira o `usuário[:token]@` do `origin` ainda no
  host (`sed`) e roda com `quiet` (a saída não vai ao debug do SSH); a URL do remote nunca sai do servidor. Ficam de fora: projetos
  dos ambientes, prévias das mesas (`AgenticWorkbench.composeProject`, `local_docker_previews`) e o
  registry. Apelidos e o builder não são projetos do compose.
- Ações: **Deploy/Redeploy** (central: "Última de <ref>" ou outra ref), **Levantar**, **Derrubar**,
  **Reiniciar** (otimistas, com reversão e toast), **Logs** (últimas 200 linhas no xterm),
  **Editar**, **Mover** (troca build/execução; aviso de volumes e de tempo fora do ar), **Apagar**
  (confirmação, opção de apagar os volumes; otimista).
- **Novo/Editar** (OPE-211: páginas próprias, o modal saiu): `/ambientes/novo` e `/ambientes/[id]/editar`
  (`EnvironmentEditorPage` → `EnvironmentEditorForm`, `components/editor/`). Na lista, **Novo ambiente** e o estado vazio
  levam ao Novo; o **nome** do ambiente (`ItemNameLink`) e **Editar** levam ao Editar (Editar desligado durante um deploy).
  O ambiente, as máquinas e a capacidade vêm da lista (`useEnvironments` + tempo real); ambiente inexistente mostra
  "Ambiente não encontrado" com "Voltar para Ambientes"; erro, `ErrorState`; carregando, `EnvironmentEditorSkeleton`
  (mesmo leiaute, constantes de `environment-editor-layout.ts`).
  - **Leiaute**: cabeçalho `FormPageHeader` (voltar para Ambientes, título, status e as ações Cancelar e Salvar/Criar
    ambiente, repetidas no `FormFooter` do fim; nada fixo na tela) e, no `lg`, o índice das seções preso à lateral
    (`FormSectionNav`: seção visível marcada, ponto nas alteradas, alerta nas com erro; abaixo do `lg`, faixa no topo).
  - **Seções** (cards `FormSection`, âncoras `ambiente-<seção>`, `editor-sections.ts`): **Identificação** (nome e slug;
    no Novo o slug e o nome do projeto do compose acompanham o nome até serem editados), **Origem** (tipo em `OptionTabs`,
    travado no Editar com "A origem não muda depois de criada" e o servidor recusa a troca, 422
    `ENVIRONMENT_SOURCE_LOCKED`; Projeto adotado desabilitado no Novo, vem de **Adotar**. Central: central pelo
    `SearchPicker` (busca por nome e repositório), ref, arquivo do compose, nome do projeto e os **serviços do ambiente**
    em `ChipInput` com os do compose lido como atalho "Do compose: + app" — vazio = todos. Gerenciado: projeto, serviços
    e, no Novo, o editor do `docker-compose.yml`; no Editar, "Compose vN" com **Abrir revisões** (o `ComposeDialog` na
    própria página). Adotado: o resumo e "git pull no redeploy" quando há git. Adotado e gerenciado têm o campo
    **Repositório do cliente** (OPE-264; ver "Portal do cliente"); na central só o texto "Os clientes do repositório da
    central veem este ambiente no portal"), **Execução** (Build em / Executar em em
    `OptionTabs`, PC desligado com o motivo; **Portas** em `ChipInput`: digitar ou colar "4100, 4101", só 1–65535 sem
    repetir; URL de saúde), **Variáveis extras** (ver "Variáveis extras no formulário"), **Recursos** (ver "Limites de
    recursos") e **Serviços do compose** (ver "Serviços do compose").
  - **Status** ao lado do Salvar (`editorStatus`): "Tudo salvo", "Alterações não salvas em Origem e Serviços do
    compose" ou "Erro em …"/"N seções com erro" (clicável: leva à seção). Salvar com erro rola até a primeira seção com
    erro e põe o foco no campo.
  - **Salvar**: Novo volta para `/ambientes` (toast "Ambiente criado"). Editar fica na página ("Tudo salvo") com o aviso
    "Salvo. As mudanças valem no próximo deploy" e o botão **Fazer deploy** (a mesma ação da linha; abre o modal do deploy na própria
    página do Editar, e fechar o aviso não fecha o modal).
  - **Sair com alterações** (`useUnsavedChangesGuard`): Cancelar, o voltar e qualquer link interno do app pedem
    "Descartar alterações?"; fechar/recarregar a aba usa o `beforeunload`. O **voltar do navegador** também pergunta:
    com alterações, o guarda empilha uma entrada sentinela de mesma URL; o voltar a consome, o guarda a empilha de novo e
    pergunta ("Descartar e sair" volta duas entradas). Sem alterações (depois de salvar), esse voltar segue direto.
    Sair por Cancelar ou por link interno consome a sentinela antes de navegar: o editor não fica duplicado no histórico
    (do destino, um voltar chega ao editor e o seguinte à página anterior a ele).
  - **Tempo real**: o formulário é montado uma vez por ambiente (um evento não reseta o que está sendo editado). Versão
    **mais nova** do ambiente no servidor (`updatedAt`) mostra "Este ambiente foi alterado em outro lugar" com
    **Recarregar** (descarta e relê) e **Manter o que estou editando**.
- O card mostra os limites **aplicados** em cada container ("limite: RAM 4 GiB · swap padrão · 2 CPUs") e, com limites
  salvos diferentes dos aplicados, "limites" na faixa de aviso (ver "Limites de recursos").
- **Variáveis extras no formulário** (OPE-175):
  - Em **Editar**, os valores salvos são lidos à parte (`GET /api/environments/[id]/env`, só o dono,
    `readEnvValues`: decifra um a um; o que falhar volta `null`) e aparecem legíveis no campo **Valor**
    (`useEnvironmentEnvValues`: lidos a cada abertura e tirados do cache ao fechar, fora do prefixo
    que o tempo real invalida). Enquanto carrega, skeleton no lugar das linhas; com erro, aviso com
    "Tentar novamente" e **Salvar** bloqueado (nunca grava vazio por cima do salvo). Variável cujo valor
    não pôde ser lido vai com `keep: true` (mantém o salvo) até o dono digitar outro valor.
  - Pela tela (`PUT`, `emptyKeepsSaved: false`), apagar o valor e salvar grava **vazio**; remover a
    linha remove a variável. Em **Novo ambiente** os campos começam vazios.
  - **Importar** (ao lado de **+ Variável**): menu com **Importar .env** (seletor de arquivos, sem filtro
    de extensão, até 1 MB, lido como texto; o campo é zerado para o mesmo arquivo poder ser importado de
    novo) e **Importar texto** (diálogo com campo grande, sem `<form>` próprio). Mesma leitura nos dois
    (`parseEnvText`, `env-import.ts`): um `CHAVE=VALOR` por linha; linhas em branco e as que começam
    com `#` (com ou sem espaços antes) são ignoradas sem contar; `#` no meio do valor é conteúdo; o
    valor é tudo depois do primeiro `=`, sem os espaços das pontas, e um par de aspas (`"` ou `'`) que
    envolve o valor inteiro sai (o miolo fica literal, sem escapes nem `${}`); linha sem `=` ou com
    nome fora do formato do campo **Nome** conta como ignorada.
  - O resultado é *upsert* na lista do formulário (`upsertEnvVars`): a que existe é atualizada (chave
    repetida no conteúdo: vale a última, conta como atualizada), a nova entra no fim, nenhuma sai; toast
    "N variável(is) adicionada(s), M atualizada(s), K linha(s) ignorada(s)". Sem linha aproveitável:
    aviso "Nenhuma variável encontrada" e a lista intacta. Nada é gravado antes de **Salvar**; **Cancelar**
    descarta o importado.
  - Portal do cliente e ferramentas do Agente Opex não mudam: sem valores (ver "Agente Opex").
- **Modal do deploy** (OPE-247, no lugar da página do log da OPE-208, decisão do dono: não sair de `/ambientes`):
  `DeployDialog`, o mesmo `Dialog` do `LogsDialog` (`max-w-4xl`).
  - **Cabeçalho**: título "Deploy de <ambiente>" ("Mudança de máquina de" / "Remoção de" nos outros tipos) e a linha
    build → execução · ref @ commit · início (`deploy-view.ts`, puro). Vêm de `GET /api/environments/deploys/[deployId]`
    (só o dono; `loadDeployPage` em `server/deploy-page.ts`: o resumo sem o log e o nome do ambiente, "Ambiente removido"
    se apagado; id inválido ou inexistente → 404 `DEPLOY_NOT_FOUND`, e o modal mostra "Deploy não encontrado"), hook
    `useEnvironmentDeploy` na chave `[environments, "deploy", id]`: o tempo real do módulo relê. Carregando, skeleton na
    descrição; erro, `ErrorState` com "Tentar novamente".
  - **Corpo**: o `DeployLog` (status animado, barra de progresso e terminal) numa caixa de altura fixa responsiva
    (`h-[min(32rem,65vh)]`, `DEPLOY_DIALOG_LOG_CLASS`). No sucesso, a linha "Implantado · v1.2.3 · main @ abc12345"
    (`deployResultText`; "Movido e implantado" no Mover) entra animada; na falha, o `DeployLog` mostra "Falhou: <erro>".
    O `onFinished` do `DeployLog` relê o resumo assim que chega o status final (versão e commit sem esperar o evento).
  - **Rodapé**: **Logs do ambiente** (só em `/ambientes`, com a mesma regra do botão Logs do card,
    `environmentLogsReason`: servidor pronto, PC aberto quando o ambiente usa o PC, já implantado e **sem deploy em
    andamento**, que o servidor recusaria). O `EnvironmentLogsLauncher` pede os logs e só quando eles chegam fecha o
    modal e abre o `LogsDialog` — desde que a mesma abertura do modal que pediu ainda esteja de pé. Fechar ou abrir o modal
    (até o mesmo deploy de novo) descarta o pedido pendente, e a resposta antiga não faz nada; recusada, o toast da ação aparece e o modal do deploy continua aberto. **Fechar**.
  - **Quem abre**: Deploy/Redeploy e "Fazer deploy" da faixa de aviso, Mover e implantar, o "Último deploy …" do rodapé,
    o **Ver log** da barra "Implantando" e as linhas do Histórico — todos pelo mesmo `openDeploy` da
    `EnvironmentsPage` (um único `deployId` em estado, que fecha os outros diálogos). No Editar, o "Fazer deploy" do
    aviso "Salvo" abre o mesmo modal ali.
  - **Id validado**: só um ObjectId (`isDeployId`) lê o resumo e monta o log; outro valor (ex.: um link adulterado no
    `?deploy=`) mostra "Deploy não encontrado" sem nenhuma requisição. O `DeployLog` codifica o id no caminho dos dois
    POSTs (retrato e stream).
  - **Não fica na URL**: recarregar fecha o modal, e ele é reaberto pelo card. `/ambientes?deploy=<id>` (`deployPath`)
    é só entrada: abre o modal uma vez e sai da URL por `replaceState` com estado `null` (`useDeployQueryParam` +
    `replaceInPage`; os filtros da URL ficam). A rota antiga `/ambientes/deploys/[deployId]` redireciona para lá (links
    salvos e o do Bootstrap de projeto continuam valendo).
  - Fechar só para de ler o stream (o deploy segue no servidor); reabrir lê o log inteiro de novo e nunca inicia nem
    duplica um deploy. Regra geral de qual padrão usar: `use-para-atualizar-tema-e-componentes-ui.md`, "Qual padrão
    usar para cada tipo de conteúdo".
- **Log do deploy ao vivo** no modal acima, com o xterm (NDJSON, pedaços da saída via
  `HostRunOptions.onOutput`), guardado em `environment_deploys`. Os passos, levantar/derrubar/
  reiniciar, o derrubar de Apagar e o `garbage-collect` rodam pelo **executor desacoplado** do
  Builder Machine (`detached: true`): o OpenCode descartar o shell no meio (diretório reciclado) não
  derruba o deploy. Logs e as leituras da descoberta usam `retryOnLost`. Se a conexão do log cair
  (o servidor reiniciou) ou o stream fechar sem o status final, o modal mostra "Reconectando ao
  servidor…" e tenta de novo a cada 3 s por até 3 min **contados desde a queda** (uma conexão que
  volta a entregar eventos zera a contagem), redesenhando o log inteiro ao reconectar. Desistindo, o status vira
  "Falhou: Sem conexão com o servidor … Feche e abra o deploy de novo para tentar."
  A cada conexão o modal também pede o retrato em JSON (`POST …/events?snapshot=1`, `deploySnapshot`: `meta` em
  andamento, o log até agora e o status final quando já encerrou; só lê, não retoma) e desenha o terminal com ele
  enquanto o stream não entregou nada — inspeções de rede (FortiGate, VPN) seguram o NDJSON por segundos; a
  primeira linha do stream redesenha tudo (OPE-188).
- **Barra de progresso do deploy** (OPE-202), entre o status e o terminal do modal do deploy (e no card, ver "Barra
  'Implantando'"), só enquanto o deploy está
  em andamento:
  - Vem do evento `meta` (`DeployMetaEvent`: `startedAt`, `serverNow`, `estimateMs`, `sampleSize`, `initial`), a primeira linha
    do NDJSON de um deploy `running` (inclusive quando outro processo conduz o deploy e o stream fecha sem status).
    Deploy já encerrado (aberto pelo Histórico) não recebe `meta`: só o resultado e o log, sem barra. O `meta` chega
    de novo a cada reconexão, e o tempo continua do `startedAt` absoluto.
  - **Estimativa** (`estimateDeployDuration`, `deploy-estimate.ts`; consulta em `server/estimate.ts`): mediana das
    durações dos 10 deploys mais recentes **com sucesso do próprio ambiente** (nunca de outros) e do mesmo tipo
    (Deploy/Mover/Apagar) quando há pelo menos 3; senão, dos 10 mais recentes de qualquer tipo do ambiente. Com 1 ou
    2 amostras a estimativa é "inicial" (o texto avisa "(estimativa inicial)"); sem nenhuma, `estimateMs: null`.
    Deploys retomados e com build reaproveitado entram na conta. Falha ao ler o histórico vai para o log e o `meta`
    sai sem estimativa (o stream não cai).
  - **Tela** (`DeployProgress` sobre a `UsageBar` compartilhada, `tone="primary"`: cor primária fixa, sem faixas de
    consumo nem pulso): rótulo "Deploy", detalhe "há 01:12 · restam ~02:05" e % = decorrido sobre a estimativa
    (`deployProgress`, `deploy-progress.ts`; tempo em `mm:ss`, `h:mm:ss` a partir de 1 h). Passou do previsto: o %
    trava em 99% e o detalhe vira "há 05:12 · mais que o previsto (~04:00)". Sem estimativa: barra indeterminada
    (segmento correndo; parado com movimento reduzido), sem % nem `aria-valuenow`, só "há 01:12".
  - O relógio é o `useTickingNow` (`src/hooks/`, `useSyncExternalStore`, tick de 250 ms, `null` no servidor): o
    decorrido é sempre `agora − diferença − startedAt`, nunca somado por tick, e segue contando durante "Reconectando…".
    A diferença entre o relógio do navegador e o do servidor (`clockSkewMs`, pelo `serverNow` do `meta`) é medida a
    cada `meta` recebido (inclusive nas reconexões): um dispositivo com o relógio adiantado ou atrasado vê o mesmo
    decorrido e o mesmo % que o servidor.
  - Ao chegar o status final (Concluído, Falhou ou a desistência por falta de conexão) a barra sai com fade e
    recolhe a altura (Framer Motion); nunca fica parada num % alto. `role="progressbar"` com `aria-label` explicando
    que é tempo decorrido sobre a duração prevista e `aria-valuetext` com o tempo.
- **Deploy retomado depois de o app reiniciar** (ex.: o redeploy do próprio my-tasks, em que o
  `up -d` recria o container do app no meio do deploy):
  - Durante o deploy, a cada 5 s, o log e o sinal de vida (`heartbeatAt`, `runnerId` do processo) vão
    para o banco.
  - A fase de execução (`executionSteps`: derrubar a origem antes, os passos do deploy, derrubar a
    origem depois) grava um **ponto de retomada** (`checkpoint`: índice do passo, falha anterior,
    ref, commit, tag, versão, serviços com build, build reaproveitado, origem); cada passo roda num
    job desacoplado de **id fixo** (`envdeploy-<deployId>-<índice>`).
  - Deploy `running` com o sinal de vida vencido (> 60 s) ou sem ele é **reivindicado** de forma
    atômica (`findOneAndUpdate`; só um processo ganha) e retomado (`server/resume.ts` →
    `resumeDeploy`): com o ponto de retomada, o mesmo job é reencontrado no host (`jobId`), o deploy
    segue do passo salvo e termina normalmente (estado, `deployedOn`/commit/versão, log, Pusher), com
    `resumed: true`; falha real no passo continua falha, com a mensagem. Sem o ponto de retomada (o app
    reiniciou antes da fase de execução) ou com o PC indisponível, encerra como falha ("O deploy foi
    interrompido antes de subir (o app reiniciou). Tente de novo."). Nunca fica em "Implantando".
  - A retomada roda no tick do agendador (`runEnvironmentsTick`), na lista (no máximo a cada 10 s por
    processo, em segundo plano) e ao abrir o log de um deploy órfão (o stream passa a seguir o
    deploy retomado). Deploy com o sinal de vida recente (outro processo vivo) não é tocado: o stream
    manda o log gravado e fecha sem status, e o modal do deploy reconecta.
  - Se a pasta do job sumiu entre o fim do passo e a gravação do índice seguinte, o passo roda de novo
    (`up -d`, saúde e repasses são idempotentes; um build repetido só custa tempo).
- **Lendo o compose**: a saída do `docker compose config` traz as variáveis já resolvidas (segredos)
  e **nunca vai para o log** nem para o debug; o log mostra só "Compose lido: N serviço(s): …" (na
  falha, só a última linha do erro, nunca o JSON).
- **Build reaproveitado**: com build e execução em máquinas diferentes e tag de commit, se todas as
  imagens `…:<commit>` já existem no Docker da máquina do build (`imagesExistCommand`), o passo de
  build é pulado (`skipBuild` em `deploySteps`) — uma nova tentativa depois de falha não refaz o
  build. Pastas sem git (tag de horário) sempre fazem o build; projeto **adotado** só reaproveita com
  a árvore limpa (`cleanTreeCommand`: `git status --porcelain`, inclusive arquivos não rastreados,
  fora o `.env.opex`, o override e os arquivos de variáveis do compose **vazios e não rastreados** de
  dentro da pasta, que são os que o app cria) — com alterações não commitadas o HEAD não descreve o
  código e o build é refeito ("Há alterações não commitadas na pasta"). Um arquivo de variáveis com
  conteúdo, ou rastreado e alterado, continua contando como alteração.
- **Sem variáveis extras** o deploy apaga o `.env.opex` (`removeEnvFileCommand`): o compose usa o
  arquivo sempre que ele existe, e o de um deploy anterior não pode continuar valendo.
- **Servidores** (botão no cabeçalho, no lugar das antigas Configurações; OPE-241): leva a `/ambientes/servidores`. A
  pasta base no servidor (`opex-envs`), a porta do registry (`5050`, só `127.0.0.1`), as tags mantidas por ambiente
  (`5`) e o **Endereço dos links das portas** (`portLinkHost`, só o host; vazio = o endereço da tela; OPE-211) passaram
  para a seção **Pastas e registry** do **Servidor do Opex**. A conexão com o PC é a do Builder Machine.
- **Servidor do Opex sem prontidão** (sem chave, sem identidade confiada ou com a identidade mudada): a linha de estado
  do cabeçalho mostra o motivo com o link **Abrir o Servidor do Opex**; a lista não roda nenhum comando (os ambientes vêm
  sem containers, sem 500); Deploy, Levantar, Derrubar, Reiniciar, Logs, Mover, Apagar e Adotar ficam desligados com o
  motivo abaixo do rótulo (como "PC indisponível"), a API responde 409 (`ENV_SERVER_NOT_READY`,
  `ENV_SERVER_UNTRUSTED` ou `ENV_SERVER_HOST_KEY_MISMATCH`) e o PC também fica indisponível (os comandos do PC passam
  pelo servidor). `EnvironmentsListDto` traz `serverAvailable`, `serverReason` e `serverId`.

### Servidores (OPE-241)

- **Página** `/ambientes/servidores` (`components/servers/ServersPage`): `CadastroHeader` "Servidores" com Voltar para
  Ambientes e **Novo servidor**; aviso animado no topo para cada servidor incompleto, sem identidade confiada ou com a
  identidade mudada (motivo + "Abrir <nome>"); lista em `CadastroTableCard` (`ServerRow`): nome (link para o
  formulário), selo **Padrão**, selo do estado quando não está pronto, `usuário@host:porta`, a conexão pelo último
  teste ("Conectou há 5 min"/"Falhou…"/"Nunca testado", a mensagem no `title`), "N ambientes" e **Remover** (desligado no
  padrão: "O Servidor do Opex não pode ser removido"). Remover pede confirmação e é otimista (volta animado com toast
  na recusa). Skeleton das linhas, erro com Tentar novamente.
- **Formulário** `/ambientes/servidores/novo` e `/ambientes/servidores/[id]` (`ServerEditorPage` → `ServerEditorForm`), na
  estrutura do editor de ambiente (mesmas peças de `src/components/form-page/`): índice de seções, status ao lado do
  Salvar ("Alterações não salvas em Conexão"), avisos "alterado em outro lugar" e "Salvo" (com o atalho **Testar
  conexão**), aviso do servidor sem prontidão com o atalho para a seção, guarda de alterações, Novo volta para a lista.
  react-hook-form com o mesmo `environmentServerInputSchema` da API (`environmentServerFormSchema` acrescenta a regra da
  credencial do que está salvo). Seções (`server-editor-sections.ts`):
  1. **Identificação**: nome.
  2. **Conexão**: host, porta, usuário e o **Testar conexão** (`ConnectionTestPanel`), que testa os valores do formulário
     mesmo antes de salvar (segredo vazio usa o salvo): lê a impressão digital do host sem autenticar; sem identidade
     confiada mostra a impressão (`HostKeyTrustPrompt`, dica `ssh-keygen -lf`) e **Confiar**, que preenche
     `hostFingerprint` no formulário só depois de o mesmo destino (host e porta testados) confirmar a impressão (Salvar
     grava); mudar o host ou a porta descarta o resultado e o Confiar, um resultado que chega depois da troca é ignorado e
     a impressão já confiada sai do rascunho (voltar ao destino salvo devolve a salva). A impressão nova vai com o destino
     que a confirmou (`hostFingerprintTarget`); salvar com outro host ou porta dá 422 `ENV_SERVER_FINGERPRINT_UNCONFIRMED`; com a identidade mudada explica e oferece "Testar e
     confiar de novo". Os passos (`StepsList`): Conexão SSH, `docker version`, `docker compose version` e a **Pasta base**
     (`test -w "$HOME/<pasta>"` ou o `$HOME` gravável; avisa quando o usuário SSH não grava nela). Testar o servidor
     salvo sem mudar a conexão grava o `lastTest`, com sucesso ou com a falha de qualquer passo (inclusive host fora do
     ar e a conexão caindo no meio de um passo, `SSH_CONNECTION_LOST`). A lista relê os servidores ao reinscrever no canal depois de uma queda (`pusher:subscription_succeeded`).
  3. **Autenticação**: `OptionTabs` Chave privada / Senha. A chave entra pelo `SshPrivateKeyField`
     (`src/components/ui/ssh-key-field/`): colar o bloco inteiro carrega na hora; o arquivo (sem extensão, `.pem`,
     `.key`) é lido no navegador (`File.text`) por clique ou arrastando sobre o próprio campo (variante `wrap` do
     `FileDropzone`). Validado no navegador (`classifyPrivateKey`): vazio, **chave pública** ("Esta é a chave pública
     (.pub)…") e formato desconhecido são recusados. Depois de carregada a chave **não fica à mostra**: cartão com tipo,
     impressão SHA256 (do bloco público do OpenSSH, sem cifra, via WebCrypto; PEM pela rota de inspeção) e nome do
     arquivo, com Trocar e Remover. Chave com senha faz a **Passphrase** aparecer em destaque. O Opex não gera chaves.
  4. **Pastas e registry**: pasta base, porta do registry (com o estado, só no padrão), tags mantidas e endereço dos
     links.
  5. **Builder do servidor** (em todo servidor salvo desde a OPE-242): o mesmo `BuilderCard` de `/ambientes`, fora do
     `<form>`, com o builder **daquele** servidor (`BuilderCard serverId`). O miolo das seções 1 a 4 é o
     `ServerEditorBody`, o mesmo do diálogo "Novo servidor" do editor de ambiente.
- **Servidor do Opex**: criado pela migração `seed-opex-environment-server` (só cria, idempotente; falha de banco é
  relançada) com o SSH da integração do OpenCode (`ai_opencode`: `sshHost` ou o host do `baseUrl`, `sshPort`, `sshUser`,
  `sshHostFingerprint`) e a chave copiada para uma caixa **nova** (decifrada só em memória; trocar uma não muda a
  outra), mais as configurações de `environments_state.settings`, que **continua intacto** (a prévia divide o banco com
  a produção; a cópia é feita uma vez). Sem SSH na integração, nasce **incompleto** ("Envie a chave SSH para gerenciar
  ambientes neste servidor", também quando faltam host e usuário). Não pode ser removido.
- **Chave carregada**: a estrutura OpenSSH inteira é conferida no navegador (parte privada presente, `checkint` iguais,
  mesma chave do bloco público) e o servidor confirma toda chave pela rota de inspeção antes de o campo mostrá-la como
  carregada.
- **Prontidão** (`serverReadiness`, `server-view.ts`): `incomplete` (sem host/usuário ou sem a credencial do tipo
  escolhido), `untrusted` (sem identidade confiada), `host-key-mismatch` (uma conexão achou outra impressão; gravada em
  `hostKeyMismatch`) e `ready`, cada um com o motivo em pt-BR.
- **Regras** (`server/servers.ts`): criar exige a credencial; na edição, segredo vazio mantém o salvo; trocar o tipo de
  autenticação exige a credencial nova e apaga a do tipo anterior; mudar host ou porta sem enviar uma impressão nova
  limpa a identidade confiada; mudar a conexão ou a credencial descarta o último teste; a edição vale só sobre a versão
  lida (`expectedUpdatedAt` do formulário e da ferramenta, mais a gravação condicionada ao `updatedAt` lido): outra
  gravação no meio dá 409 `ENV_SERVER_CONFLICT` sem gravar nada; chave com senha exige a passphrase certa (conferida com `ssh2.utils.parseKey`); remover o
  padrão dá 422 `ENV_SERVER_DEFAULT`; servidor com ambientes dá 409 `ENV_SERVER_IN_USE` com `details.environments`.
- **Segredos**: senha, chave privada e passphrase cifrados com `secretBox`; o DTO (`EnvironmentServerDto`) leva só
  `hasPassword`, `hasPrivateKey`, `hasPassphrase` e `keyInfo` (tipo, impressão, nome do arquivo, se tem senha). **Revelar
  sob demanda**: o **Visualizar** do campo salvo (`SecretValueInput` e `SshPrivateKeyField` com `onReveal`) chama `POST
  /api/environments/servers/[id]/reveal` `{ field }`, que decifra só aquele campo (`Cache-Control: no-store`), audita
  `REVELAR_SEGREDO` com `{ campo }` (nunca o valor; `recordAuditStrict`: sem o registro gravado o valor não sai e a
  resposta é 503 `ENV_SERVER_REVEAL_AUDIT_FAILED`), não publica evento e responde 404 `ENV_SERVER_SECRET_EMPTY` sem valor
  salvo. No cliente o valor vem de uma **mutação** (`useRevealServerSecret`, zerada logo depois, nunca em cache de
  consulta), fica só no estado do componente (`useSecretReveal`/`RevealedSecret`, com Copiar e Ocultar) e some no
  Ocultar, ao sair da página ou em 60 s; revelar não marca o formulário como alterado.
- **API**: `GET`/`POST /api/environments/servers`, `GET`/`PUT`/`DELETE /api/environments/servers/[id]`, `POST
  /api/environments/servers/[id]/reveal`, `POST /api/environments/servers/test` (`{ server, serverId?, trustFingerprint? }`)
  e `POST /api/environments/servers/inspect-key` (`{ privateKey, passphrase? }` → tipo, impressão, se tem senha e
  `passphraseOk`; não grava nem registra log). A antiga `PUT /api/environments/settings` saiu.
- **Tempo real**: `environment-servers-updated` `{ id, action: "created" | "updated" | "deleted" | "tested" }` em
  `private-app` (`useEnvironmentServersRealtime`); mudanças no Servidor do Opex também publicam `environments`
  `{ id: null, change: "settings" }` (a lista e o portal releem os links e a prontidão). Revelar não publica nada.
- **Auditoria**: entidade `Servidor`, com os campos públicos e `credencial: { tipo, chave: "SHA256:…" | null, senha:
  "definida" | null, passphrase: "definida" | null }`.

### Ambientes em outros servidores (OPE-242)

Todo ambiente roda num **servidor cadastrado** (`environments.serverId`; ausente/`null` = o Servidor do Opex, sem
migração). `Machine` continua `server | pc`: "server" é o servidor do ambiente.

- **Regra de máquinas** (`placementProblem(..., { remote })`): num servidor remoto, build **e** execução ficam nele (422
  `ENVIRONMENT_INVALID_PLACEMENT`, "O PC com outros servidores chega na OPE-243"); no editor e no Mover o PC fica
  desligado com esse motivo e escolher um remoto ajusta build e execução para o servidor. Adotado não troca de servidor
  (422 `ENVIRONMENT_ADOPTED_SERVER_LOCKED`).
- **Editor › Servidor e SSH** (`editor/ServerSection`, âncora `ambiente-servidor`, entre Origem e Execução): o
  `ServerPicker` (`components/servers/`, sobre o `SearchPicker`: o Servidor do Opex fixado com o selo Padrão; os outros
  com `usuário@host`, o ponto da conexão pelo último teste e o selo de prontidão; rodapé **+ Novo servidor**), o resumo
  do escolhido com **Editar servidor**, o aviso do servidor sem prontidão com **Resolver em <nome>**, o **modo do código**
  (só Central + remoto, `OptionTabs` com uma linha de explicação por opção: Transferir o código pelo Opex — padrão —,
  Clonar no servidor e "Buildar no Opex e transferir a imagem", desabilitada "Disponível em breve"; Clonar sem token
  avisa com o link para Integrações › GitHub) e, no ambiente implantado com o servidor trocado, "Está no ar em X. O
  próximo deploy sobe em Y e derruba em X…". Recursos e Serviços usam a capacidade do servidor escolhido.
- **Novo servidor sem sair do editor** (`servers/ServerFormDialog`): diálogo largo (gavetas laterais saíram do app na
  OPE-208) com o `ServerEditorBody`, **fora** do `<form>` do ambiente e com `stopPropagation` no submit. Criado, o diálogo
  fecha e o servidor criado é escolhido (toast); Editar/Resolver salvo fecha; fechar com alterações pergunta
  "Descartar o novo servidor?". O que foi digitado no ambiente continua.
- **Modos do código** (Central num remoto, `codeDelivery`):
  - **Transferir** (`transfer`): o Opex busca e resolve a ref no repositório da central (Servidor do Opex), roda `git
    archive` lá e `tar -x` no remoto, passando os bytes de um canal SSH ao outro com controle de fluxo
    (`server/code-transfer.ts`, `streamBetween`), com o progresso no log a cada ~2 s e o total no fim. O passo "Aplicando
    o código" usa o manifesto `$HOME/.opex/environments-code/<id>/files`: remove só os arquivos que saíram da ref; os
    gerados pelo Opex (`.env.opex`, override, arquivos de variáveis) ficam. O manifesto (`files0`, nomes separados por
    NUL, sem aspas nem escapes: aspas e quebra de linha no nome funcionam) é o inventário do código nos
    dois modos: o Clonar o grava (arquivos rastreados do commit) e, antes do checkout, tira os do manifesto que não estão
    no commit novo; o Transferir, sem manifesto e com um clone na pasta, usa os rastreados por ele e tira o `.git`. Trocar
    de modo nunca deixa arquivos de uma ref anterior na pasta do build. As duas pontas SSH (Servidor do Opex e destino)
    ficam presas no início do deploy: resolver a ref, transmitir e aplicar usam os mesmos alvos, mesmo que o cadastro mude
    no meio.
  - **Clonar** (`clone`): o servidor busca do GitHub (`Project.repoUrl` da central) com o token de Integrações › GitHub
    entregue por `secretEnv` do executor (lido da entrada padrão para `OPEX_GIT_TOKEN` antes de o script ir ao arquivo
    temporário; nunca no comando, no debug, no log nem no `.git/config`; `credential.helper` inline). Roda sem modo
    destacado (`secretEnv` + `detached` é recusado). Sem token: "Cadastre um token em Integrações › GitHub ou use
    Transferir o código pelo Opex".
  - O log abre com "Código: transferido pelo Opex…" ou "Código: clonado no servidor X (credencial do GitHub do Opex, não
    gravada no servidor)".
- **Executor por servidor** (`server/access.ts`): `envServerAccess(serverId, runners)` devolve o executor, as
  configurações (pasta base, registry, tags, endereço dos links) e o Docker do servidor; o Servidor do Opex segue pelo
  caminho de sempre (`machineAccess`, `runEnvHost`). `ServerRunners`/`toRunners` aceitam um `HostRunner` único (os testes
  antigos) ou um mapa por servidor; o padrão abre um executor SSH por servidor (`serverRunner`, conexões reaproveitadas).
  O deploy prende o destino de cada servidor (`pinServerRunner`) e a retomada só segue nos destinos gravados.
- **Trocar de servidor** (Editar ou Mover) grava o servidor; o **próximo deploy** é um mover (`deployedOn.serverId`
  registra onde está de fato; `EnvironmentDto.serverChangePending` = salvo ≠ implantado; a faixa do card diz "servidor
  trocado para Y"). A ordem segue o mover de sempre (`moveOrder` compara máquina **e** servidor): sem portas sobe no
  destino e depois derruba a origem; com portas derruba antes. O derrubar roda no executor da origem (`DeployStep.host:
  "origin"`), sempre sem `-v`.
- **Origem pendente** (`environments.pendingOrigin`): se o destino subiu e o deploy falhou antes de derrubar a origem
  (saúde do destino ou o próprio derrubar), o destino passa a ser o implantado e a origem fica pendente (o log avisa "…
  continua rodando em X"). O próximo deploy a retira (`originToRetire`: a pendente, se não for o destino, senão onde está
  implantado), com a mesma pergunta; concluído, a pendência sai. `EnvironmentDto.originServerId` (o que o próximo deploy
  retira) e `pendingOriginServerId`; `serverChangePending` também vale para a origem pendente. Com uma origem pendente, o
  ambiente roda em dois servidores: só se implanta onde está ou se volta para a origem; um terceiro servidor é recusado
  (409 `ENVIRONMENT_PENDING_ORIGIN`, e o Mover mostra o motivo com o botão desligado).
- **Servidor em uso** (remover em Servidores): o salvo, onde está implantado, a origem pendente e os deploys em
  andamento (destino ou origem) seguram a remoção (409 `ENV_SERVER_IN_USE`): sem o cadastro, o Opex não derrubaria o
  que roda lá.
- **Projeto do Compose homônimo**: num servidor novo para o ambiente (mover entre servidores ou primeiro deploy num
  remoto), o deploy confere antes de mexer no destino se já existe lá um projeto do Compose com o nome do ambiente noutra
  pasta (`working_dir` do Compose, `composeOwnersCommand`) ou volumes com o label do projeto (sobram de um `down` sem
  `-v`). Cada volume precisa do label `dev.opex.environment.id` com o ID do ambiente, aplicado pelo override do Opex
  na criação de volumes gerenciados pelo Compose. Pastas de preparação, containers e volumes legados sem o label não
  comprovam a propriedade de um volume. A exceção são os volumes registrados (`environments.ownedVolumes`, por servidor:
  nome e instante de criação): antes de mexer em qualquer servidor, todo mover registra os volumes que os containers do
  ambiente (os do projeto com a pasta dele) montam na origem (`mountedVolumesCommand`); voltar depois para aquele
  servidor reconhece os volumes legados mantidos lá com "Manter" (mesmo nome e mesma criação; recriado por outro
  projeto não vale). Se a origem não lista os volumes, o mover para antes de mexer em nada. **Derrubar** também registra
  os volumes montados antes do `down` (que mantém os volumes); sem conseguir listar, não derruba. A idade de um volume
  nunca prova o dono. Volume sem label nem registro (ex.: legado de um ambiente derrubado antes do registro) para o deploy
  com o pedido de vínculo: o deploy guarda os volumes (`unclaimedVolumes`: servidor, nome e criação), o card mostra
  **Vincular volumes** (o aviso e a confirmação dizem o servidor; a confirmação fica presa ao deploy, ao servidor e aos
  volumes mostrados ao abrir e fecha sem vincular se a pendência mudar) e, com a confirmação do dono,
  `POST /api/environments/[id]/volumes/link` `{ deployId, serverId, pendingId, confirm: true }` recusa (409
  `ENVIRONMENT_VOLUMES_CHANGED`) o que não for a pendência vigente (o último deploy do ambiente, no mesmo servidor e com
  o mesmo id de pendência, gerado ao parar o deploy e que representa o conjunto inteiro de volumes, de qualquer tamanho;
  uma pendência gravada antes do id ganha um id estável derivado do deploy, do servidor e dos volumes, `pendingIdOf`), confere de novo no servidor (mesmo nome e criação, ainda sem dono, sem containers de outra pasta nem volumes de outro
  ambiente; senão 409 `ENVIRONMENT_VOLUMES_CHANGED`), grava em `ownedVolumes` (independente do histórico dos deploys, que
  expira) e audita. Vincular e Derrubar mesclam numa gravação só, condicionada à revisão lida
  (`ownedVolumesRev`): se outra gravação mudou a lista no meio, a mescla é refeita sobre a lista nova (um não apaga o
  registro do outro), e uma falha deixa a lista anterior intacta. Containers de outra pasta e volumes de outro ambiente nunca são vinculáveis. Havendo colisão, o deploy
  falha sem tocar no destino nem na origem. Volumes externos não recebem o label. A
  descoberta esconde um gerenciado só no servidor e na máquina onde ele está (o homônimo de outro servidor aparece para
  adotar).
- **Pergunta da origem a cada mover entre servidores** (decisão do dono, D5): `originCleanup: "keep" | "delete"`
  obrigatório, junto com a origem e o destino que a pessoa viu (`expectedOriginServerId`, `expectedServerId`; sem eles,
  422 `ENVIRONMENT_ORIGIN_CHOICE_REQUIRED`, e a tela abre a pergunta). O deploy só aceita se a origem e o destino ainda
  forem esses e o ambiente não tiver sido gravado desde a leitura (gravação condicionada ao `updatedAt`); senão, 409
  `ENVIRONMENT_ORIGIN_CHANGED` e a pessoa confirma de novo. Na tela, a escolha fica presa ao par origem → destino mostrado
  (`useOriginChoice`): se uma ponta muda com o diálogo aberto (tempo real), a escolha some e a confirmação volta a ficar
  desligada, mesmo que o par anterior volte a aparecer. As ferramentas do agente mandam `originServer` (e, no deploy,
  `server`). `OriginCleanupChoice`
  (`FormNotice` com origem e destino + `OptionTabs` **sem opção marcada**): **Manter em X** (nada é apagado) ou **Apagar
  em X** (os volumes do projeto e a pasta do ambiente). O botão fica desabilitado até a escolha e vira destrutivo "Mover
  e apagar a origem". O apagar é o último passo ("Limpando a origem (X): volumes e pasta": `down -v`, a pasta — worktree
  no Servidor do Opex —, o manifesto e as cópias do último deploy lá) e roda **só depois de o deploy no destino
  concluir**; deploy falho não apaga nada (o log diz); a falha do apagar não derruba o deploy (aviso no log). Cada fase
  é conferida (a pasta tem de sumir) e o log diz o que ficou na origem; sem a pasta apagada, o manifesto e as cópias do
  Opex ficam para repetir a limpeza. Com Manter,
  o log diz "Volumes e pasta mantidos em X". A escolha fica no deploy (`originCleanup`, `fromServerId`), no ponto de
  retomada e na auditoria (`dadosDaOrigem`). Vale no **Mover** (`MoveDialog`, com o campo Servidor) e no **Deploy** que
  conclui uma troca salva (`DeployServerChangeDialog` "Implantar em Y", aberto pelo Deploy do card, pela faixa e pelo
  "Fazer deploy" do editor). Trocar só de máquina no mesmo servidor não pergunta nada.
- **Fila do build por servidor** (`runServerBuild`): o Servidor do Opex usa a fila global (com as mesas); cada remoto
  tem a própria fila FIFO (`runExclusiveBuild(run, { queue: "server:<id>" })`) e uma reserva no banco (`build_leases`,
  `agentic/server/build-lease.ts`: prazo de 60 s renovado enquanto builda) que vale entre processos (produção e prévias
  no mesmo banco); `isBuildActive("server:<id>")` conta a reserva de outro processo (o builder não é recriado no meio).
  A reserva leva o id do job remoto do build (ou da recriação do builder) e a identidade do local do job (host, UID e HOME).
  Vencida, só passa para outro job depois de confirmar o término no local original (`detachedAliveCommand`). Outra conta
  SSH ou uma reserva antiga sem identidade não permite inferir término: em vez de esperar para sempre, o build para com
  `BuildQueueBlockedError` (o job e a conta que o iniciou, `jobAccount`) e o Builder do servidor mostra a reserva vencida
  (`staleQueue`) com **Liberar a fila**, que pede a confirmação de que o job terminou no servidor e só tira a reserva
  vencida daquele job (`POST /api/environments/servers/[id]/builder/queue` `{ jobId, confirm: true }`, auditado; 409
  `BUILD_QUEUE_NOT_STALE` se ela foi retomada ou renovada). Recriar ou salvar o builder com a fila presa responde 409
  `BUILD_QUEUE_BLOCKED` com a mesma instrução; a recriação pendente que encontra a fila presa volta a ficar pendente
  só se ainda for daquela tentativa (`builderPendingClaim`: um pedido novo ou Apagar no meio invalidam a reivindicação, e a
  pendência cancelada não volta), a linha do builder diz por quê e o próximo tick a roda depois de liberar. O
  mesmo job pode retomar a reserva no local original.
  Se a reserva foi renovada durante a consulta, a tomada é recusada e a fila tenta de novo.
  Servidores diferentes buildam em paralelo.
- **Builder por servidor**: configuração, pendência e última ação em `environment_servers.builder*` (antes em
  `environments_state`; a migração `copy-builder-to-opex-server` copia uma vez para o Servidor do Opex, sem apagar a
  origem). Rotas `GET/PUT /api/environments/servers/[id]/builder` e `POST .../builder/actions` (as antigas
  `/api/environments/builder*` seguem como atalho do Servidor do Opex); a recriação pendente roda em cada servidor com
  pendência; evento `environments` `{ id: null, change: "builder", serverId? }`.
- **Limpeza do registry** em todos os servidores: resumo por servidor ("Servidor do Opex: 3 tag(s) apagada(s); Produção:
  falhou (…)"), tags protegidas só dos ambientes daquele servidor; um servidor inalcançável não interrompe os outros e a
  rotina só falha se todos falharem.
- **Lista** (`listEnvironments`): lê cada servidor pronto em paralelo com prazo de 15 s (`SERVER_SNAPSHOT_TIMEOUT_MS`); um
  lento ou fora do ar vira `available: false` com o motivo e não segura a lista; com o SSH no ar e o `docker ps` falhando
  (daemon parado, sem acesso ao socket), também ("O Docker de X não respondeu: …"), nunca "sem containers". `EnvironmentsListDto.servers` (id, nome,
  padrão, prontidão, capacidade, `linkHost`) e `githubTokenConfigured`; `UnmanagedProjectDto.serverId` (descoberta e
  **Adotar** em todos os servidores; as prévias das mesas só saem do Servidor do Opex). `/ambientes` agrupa por servidor
  (`groupByPlacement`: o do Opex primeiro com **Padrão**, os outros por nome, o PC por último; a contagem e o motivo do
  servidor indisponível no título), o selo do card diz "Build e execução em <servidor>", os não gerenciados vêm por
  servidor e o filtro **Máquina** lista os servidores e o PC (o valor antigo `server` da URL vale como o Servidor do Opex).
  Ações de um ambiente num servidor indisponível ficam desligadas com o motivo.
- **Links das portas** (D9): `portLinkHost` do servidor do ambiente; vazio num remoto, o host SSH dele; no Servidor do
  Opex, o de sempre. No portal só o endereço configurado explicitamente: num remoto sem ele, as portas aparecem sem link
  (`PortalEnvironmentDto.portLinks: false`) e o host SSH nunca vai ao portal.
- **Tempo real**: `environments` `{ id, change }` como antes; a lista também relê em `environment-servers-updated`.
  Nenhum payload leva dados de conexão.

### Compose gerenciado (OPE-191)

Terceira origem (`source.kind: "managed"`), para serviços sem repositório (Soketi, MinIO, um MCP, um banco auxiliar):
o `docker-compose.yml` é escrito no Opex, guardado em **revisões** no banco e gravado na pasta do ambiente no
servidor (`~/opex-envs/<slug>`, como a central) a cada deploy. As variáveis, o deploy e o histórico ficam no Opex.

- **Origem** (`managedSourceSchema`): `projectName`, `services` (vazio = todos), `composeVersion` (revisão vigente,
  ≥ 1) e `composeUpdatedAt`. Os dois últimos são gravados **só pelo serviço de revisões**: criar e editar o ambiente
  ignoram o valor da entrada (um formulário aberto há tempo não volta a versão). Aceita build/execução em qualquer
  máquina (os arquivos estão no servidor; executar no PC segue o bloqueio de bind mount).
- **Compose obrigatório** (decisão do dono): a tela e `create_environment` exigem o YAML; o ambiente nasce com a
  **v1**. A falha "O ambiente não tem compose" do deploy fica só como proteção.
- **Revisões** (`environment_compose_versions`): `environmentId`, `version` (crescente por ambiente; índice único
  `{ environmentId, version }`, duas gravações ao mesmo tempo tentam o número seguinte), `content` (YAML completo),
  `authorId`, `note`, `createdAt` e `deployedAt` (último deploy com sucesso daquela revisão; decisão do dono no
  lugar do `deployedVersion` da especificação, para marcar "Implantada" no histórico). A vigente é a de maior
  `version`. Uma revisão nunca é sobrescrita.
- **Validação** (`composeContentProblem`, `managed-compose.ts`, a mesma na tela e no servidor): recusa vazio, mais de
  256 KB (bytes UTF-8) e YAML inválido (`parseDocument` da lib `yaml`), com a linha: "YAML inválido na linha N: …". O
  servidor responde 422 `ENVIRONMENT_COMPOSE_INVALID` (`details.line`). A validação completa do compose continua no
  deploy (`docker compose config`).
- **Rotas**: `GET /api/environments/[id]/compose` (vigente com o conteúdo + as últimas revisões sem o conteúdo, com
  tamanho e `deployedAt`, e a revisão implantada), `PUT` (`{ content, note? }`: revisão nova), `GET
  /compose/[version]` (conteúdo de uma revisão) e `POST /compose/restore` (`{ version }`: revisão nova com o conteúdo
  da escolhida e a nota "Restaurada da vN"). **Conteúdo igual ao da vigente é recusado** (decisão do dono): 422
  `ENVIRONMENT_COMPOSE_UNCHANGED`, inclusive restaurar a própria vigente. Ambiente de outra origem: 422
  `ENVIRONMENT_NOT_MANAGED`. Auditoria `Ambiente` com a versão e o tamanho (nunca o conteúdo); evento `environments`
  `{ id, change: "compose" }`.
- **Tela**:
  - Novo ambiente › Compose gerenciado: editor monoespaçado (`ComposeEditorField`, o mesmo do diálogo) com o tamanho
    e o erro com a linha em tempo real; Criar fica bloqueado sem o compose válido.
  - Linha: selo **Gerenciado vN** (revisão vigente), aviso "Há compose novo não implantado (implantada: vM)" quando o
    ambiente já implantado tem a vigente diferente da implantada (`composeNotDeployed`), e o botão **Compose**.
  - Diálogo **Compose** (`ComposeDialog`): revisão vigente com data e autor, editor, nota opcional e **Salvar nova
    revisão** (desabilitado sem mudança ou com erro); lista das revisões (`ComposeRevisionList`) com Vigente/
    Implantada, **Ver** (só leitura, no mesmo editor) e **Restaurar** (confirmação; a vigente não oferece). Tudo
    vale a partir do próximo deploy. Skeleton e erro com "Tentar novamente". O editor acompanha a vigente enquanto não
    foi mexido (o tempo real pode trazer uma revisão nova).
  - Histórico de deploys: "Compose vN" em cada deploy de gerenciado.
- **Deploy** (`server/deploy.ts`):
  1. Sem git nem código: passo "Pasta do ambiente" (`mkdir -p`), "Compose gerenciado: sem código-fonte nem git." e
     `commit = null` (tag de horário, sem build reaproveitado). Outra `ref` é ignorada (só a central implanta outra
     ref; o registro do deploy fica sem ref).
  2. Antes do `.env.opex`: a revisão vigente é gravada como `docker-compose.yml` (`MANAGED_COMPOSE_FILE`) no passo
     "Compose gerenciado vN", com o debug "gravar docker-compose.yml (compose gerenciado vN, conteúdo omitido)"; o
     conteúdo nunca vai para o log. O deploy registra `composeVersion`.
  3. Depois do `config`: serviço escolhido com `build` falha **antes de qualquer build** com "Compose gerenciado não
     tem código-fonte: use `image:` nos serviços ou a origem central"; senão o log mostra "Compose gerenciado vN (K
     serviço(s)): …" no lugar de "Compose lido". O resto é o pipeline de sempre (`.env.opex`, arquivos de variáveis
     ausentes, override, `up -d`, saúde, portas).
  4. O ponto de retomada leva `composeVersion`: o deploy retomado termina gravando a mesma revisão.
  5. Só no sucesso: `environments.deployedComposeVersion` e o `deployedAt` da revisão.
- **Levantar/Reiniciar/Derrubar/Logs** usam o arquivo que está na pasta, ou seja, a revisão **implantada**.
- **Apagar**: derruba, remove a **pasta do ambiente inteira** (`rm -rf`, inclusive dados de volumes montados por
  caminho relativo, que moram nela) e todas as revisões do compose.
- **Portal do cliente**: aparece para os clientes do repositório escolhido no campo **Repositório do cliente**
  (OPE-264); sem repositório, só o dono vê.
### Limites de recursos (OPE-193)

- **Campos** (seção **Recursos** da página Novo/Editar, `ResourcesSection`; no modo "Por serviço", o grupo Recursos do
  painel de cada serviço, `ServiceLimitsGroup`, OPE-211): RAM (GiB), swap
  **além da RAM** (GiB) e CPUs (fração), com a mesma semântica, validação e textos do builder do servidor: vazio =
  sem limite; swap vazio = padrão do Docker; swap 0 = sem swap; swap sem RAM é erro ("Defina a RAM para limitar o
  swap"). Os três campos são o componente compartilhado `ResourceLimitsFields` (o mesmo do formulário do builder), e
  a ajuda mostra a RAM e as CPUs da máquina de execução (`EnvironmentsListDto.hosts`, do `docker info` do snapshot).
- **Modos** (`OptionTabs`): **Mesmos para todos** (`{ mode: "shared", memoryGb, cpus, swapGb }`: cada
  container do ambiente recebe esses limites) ou **Por serviço** (`{ mode: "service", services: [{ service, … }] }`:
  uma linha por serviço; serviço sem linha fica sem limite; nomes repetidos são erro). Trocar para "Por serviço" copia
  os valores do modo único para os serviços conhecidos (os do compose lido ou, antes da leitura, os do host); voltar ao
  modo único usa os valores quando são iguais em todas as linhas (`switchLimitMode`, `limits-form.ts`). No modo "Por
  serviço", a seção Recursos mostra o resumo de cada serviço ("RAM 2 GiB · …", "Sem limite" ou "Corrija os limites") e
  cada linha leva ao painel do serviço, no grupo Recursos: "Definir limites de <serviço>" / "Sem limite para
  <serviço>", com o declarado no compose e o aplicado no host.
- **Leitura do compose** (`POST /api/environments/compose-services` `{ source }`, só o dono, `readComposeServices`): os
  serviços do compose da origem e os limites declarados neles (`mem_limit`, `memswap_limit`, `cpus` ou
  `deploy.resources.limits`, em bytes ou com unidade), sem o override do app, com `config --no-env-resolution
  --no-interpolate` (valor com `${VAR}` volta vazio). Central: `git fetch` + a ref resolvida e uma pasta temporária
  com só o arquivo do compose e os `*.yml`/`*.yaml` da ref (`git archive`), apagada no fim — o worktree do ambiente
  no ar não é tocado; os serviços escolhidos na origem filtram a lista. Adotado: a pasta do projeto (servidor ou PC).
  Compose gerenciado: a **revisão vigente** guardada no Opex, lida do YAML (`parseComposeYaml`, sem Docker); no Novo
  ainda não há revisão: a página lê o YAML do editor no navegador (`parseComposeYaml`) e, sem `environmentId`, a rota
  responde 422 `ENVIRONMENT_COMPOSE_READ_UNAVAILABLE`.
  Na página Novo/Editar (OPE-211, `ComposeReadProvider`/`useComposeRead`, `hooks/useFormComposeRead.tsx`) a leitura é
  **automática e única para a página toda** (sugestões da Origem, Recursos e Serviços): sai na hora ao abrir (ou quando a
  origem fica completa) e de novo quando a origem muda, depois de 800 ms parada (`COMPOSE_READ_DEBOUNCE_MS`); pede sempre
  **todos** os serviços (`services: []`: a lista marca os que ficam fora do ambiente). "Ler de novo" no cabeçalho dos
  Serviços do compose. A leitura não preenche limites nem mostra toast. Falha: 502 `ENVIRONMENT_COMPOSE_READ_FAILED`
  com a última linha do erro (nunca o JSON) e o aviso com "Tentar novamente" na seção Serviços. Com a origem
  incompleta (ex.: Novo sem a central), nada é lido (`composeServicesInputSchema`) e a seção diz "Escolha a origem
  para ver os serviços". O DTO traz também o `limitStyle` de cada serviço (para a prévia do override).
- **Editar abre com o que vale**: os limites **configurados**, mesmo vazios ("sem limite" salvo reabre vazio); nunca
  configurados (`limits` ausente/`null`: ambiente antigo, adotado, criado pela ferramenta sem `limits`), os
  **aplicados** hoje nos containers (`docker inspect` no snapshot: `HostConfig.Memory`/`MemorySwap`/`NanoCpus`/
  `CpuQuota`, `appliedEnvironmentLimits`: modo único quando todos os serviços têm os mesmos, por serviço quando
  diferem); sem nenhum, vazio ("Sem limite"). O campo mostra "No host hoje: …".
- **Aplicação: só no deploy** (inclui Mover): o override `docker-compose.opex.yml` ganha os limites de cada serviço
  (`limitLines`) e o `up -d` recria os containers cuja configuração mudou. Reiniciar (`compose restart`) e Levantar
  (o override do último deploy) **não** aplicam limites novos. Chaves: RAM em `deploy.resources.limits.memory` (ou
  `mem_limit` quando o compose do projeto usa `mem_limit`), CPUs em `deploy.resources.limits.cpus` (ou `cpus` no
  serviço, idem) — o compose recusa as duas formas com valores diferentes no mesmo serviço ("can't set distinct
  values on 'cpus' and 'deploy.resources.limits.cpus'"), então o override segue a forma do compose base; swap em
  `memswap_limit` = RAM + swap (0 = igual à RAM; vazio = sem a chave). Com swap vazio e um `memswap_limit` declarado
  no compose, a chave é reescrita como RAM nova + o swap declarado (o total antigo poderia ficar abaixo da RAM nova e
  o Docker recusaria o container). Valor vazio não escreve chave. O log do deploy diz "Limites: app RAM 4 GiB · swap
  padrão · 2 CPUs; db sem limite" e, por serviço, "Limite do serviço X ignorado: o serviço não está no compose."
  (não bloqueia). O deploy com sucesso grava em `environments.deployedLimits` os limites que aplicou (vindos do ponto
  de retomada, `checkpoint.limits`).
- **Divergência** (`limitsPendingDeploy`): selo "Limites salvos diferem dos aplicados: faça Deploy" na linha e
  `limites.diferem` em `get_environment`, só em ambiente implantado, quando (a) os limites configurados diferem dos
  do último deploy (`sameEnvironmentLimits` com `deployedLimits`; inclui tirar um limite: salvo vazio × deploy com
  limite) ou (b) algum serviço **com limite salvo** tem outro aplicado no container (`environmentLimitsDiffer`, mesma
  regra do builder para o swap padrão). Serviço sem limite salvo não conta no (b): o que o próprio compose declara
  segue valendo.
- **Dados**: `environments.limits` (`Mixed`; `null`/ausente = nunca configurado, lido como sem limite por
  `environmentLimitsOf`, sem migração) e `environments.deployedLimits`; `EnvironmentDto.limits` (salvos),
  `limitsConfigured`, `deployedLimits` e `ServiceStatusDto.limits` (aplicados no container). `environmentInputSchema`
  aceita `limits: null` (as ferramentas sem `limits` mantêm o que está salvo, inclusive o `null`); a tela sempre
  envia o objeto. O portal do cliente não recebe limites. Auditoria: `limites` (texto) no antes/depois.

### Serviços do compose (OPE-211)

Ajustes dos dados de cada serviço do compose pela tela, sem mexer no repositório (nas três origens, inclusive no
compose gerenciado, por cima da revisão vigente). Entram no override `docker-compose.opex.yml` do próximo **Deploy**.

- **Dados** (`composeOverridesSchema`, `schemas.ts`): `environments.composeOverrides = { services: ServiceOverride[], yaml }`
  (`null`/ausente = nunca configurado, igual a sem ajustes) e `environments.deployedComposeOverrides` (os do último deploy
  com sucesso, vindos do ponto de retomada `checkpoint.overrides`). Sem migração. **Texto simples** (decisão do dono: nada
  é cifrado), mas o log do deploy e a auditoria mostram só as **chaves** do `environment`.
- **Por serviço** (`ServiceOverride`; em cada campo `null` = o valor do compose, "Personalizar" desligado; um valor
  substitui o do compose **por inteiro**, inclusive lista vazia):

| Campo | Formato | No override |
|---|---|---|
| `image` | referência sem espaços/aspas | `image: X` + `build: !reset null` |
| `command`, `entrypoint` | lista (um argumento por item) | lista; vazia = `!reset null` (o padrão da imagem) |
| `environment`, `labels` | `{ key, value }[]` (labels `com.docker.compose.*` recusados) | mapa com `!override` |
| `ports` | `{ target, published ("8080", "8000-8010" ou ""), protocol, hostIp }[]` | forma longa com `!override` |
| `volumes` | `{ type: bind\|volume\|tmpfs, source, target, readOnly }[]` | forma longa com `!override`; volume nomeado declarado no topo (`volumes: { nome: {} }`) |
| `restart` | `no`, `always`, `on-failure`, `unless-stopped` | `restart: X` |
| `healthcheck` | `{ mode: "disable" }` ou `{ mode: shell\|exec, test, interval, timeout, startPeriod, retries }` | `!override` (`CMD-SHELL`/`CMD`; duração vazia = padrão) |
| `dependsOn` | `{ service, condition, restart }[]` | `depends_on` com `!override` |

  Os valores vão como estão, com a semântica do compose: `${VAR}` é interpolado (`$$` = literal), diferente das
  Variáveis extras. O `environment` do serviço **vence** as Variáveis extras (`env_file`) com o mesmo nome (a tela avisa).
- **YAML avançado** (`yaml`, `override-yaml.ts`): o conteúdo do bloco `services:` (serviço → chaves), até 64 KB, com as
  tags `!reset`/`!override`. A validação (`overrideYamlProblem`, a mesma na tela e no servidor) recusa YAML inválido (com a
  linha), conteúdo que não seja mapa de serviços, as chaves que o Opex controla (`env_file`, `build`, `deploy`, `mem_limit`,
  `memswap_limit`, `cpus`) e a mesma chave personalizada no bloco guiado do mesmo serviço ("app.image está no bloco guiado e
  no YAML avançado: deixe em um só"). `image` no YAML avançado com uma referência (texto não vazio) também conta como
  imagem própria; `image: !reset null` (ou vazia) só tira a imagem e o build do compose continua.
- **Deploy** (`server/deploy.ts`, `overrideYaml`, `serviceOverrideLines`):
  1. Ordem no serviço: imagem do registry ou nenhuma (imagem própria), `env_file`, limites, campos guiados, `build: !reset
     null` (imagem própria) e, por último, as chaves do YAML avançado.
  2. **Imagem própria** (`ownImageServices`): o serviço sai de `buildServices` (não builda, não vai ao registry, não recebe
     `localhost:<porta>/opex-env/...`). No compose gerenciado, a recusa de `build` ignora esses serviços. Com build e execução
     na mesma máquina entra o passo **"Pull das imagens prontas"** (`compose pull <serviços>`, antes de subir; a tag nova de
     um `latest` vem a cada deploy); em máquinas diferentes, o `Pull` de sempre já os busca. Os serviços do pull vão no ponto
     de retomada (`checkpoint.pullServices`).
  3. Serviço dos ajustes que não está no compose: "Ajustes do serviço X ignorados: o serviço não está no compose." (não
     bloqueia).
  4. Executar no PC: os bind mounts dos ajustes entram no bloqueio (`withOverrideMounts`; volumes personalizados no bloco
     guiado e `volumes: !override`/`!reset` do YAML avançado substituem os do compose; `volumes` sem tag no YAML soma).
  5. Log: "Serviços: app imagem nginx:1.27, ports (2); db environment (3: A, B, C)" e "YAML avançado: serviços app,
     worker". O override é gravado com o debug "gravar docker-compose.opex.yml (conteúdo omitido)".
  6. **Conferência do override** (só com ajustes): passo "Conferindo o override" (`docker compose … -f
     docker-compose.opex.yml config --quiet`) antes de qualquer build. YAML avançado ruim ou um Compose sem as
     tags (exigem v2.24.4 ou mais nova; o servidor tem a v5) falham aqui. A saída da conferência **nunca vai para o log**:
     o erro do deploy leva só a última linha, com os valores do environment, dos labels e do YAML avançado trocados por
     `[valor oculto]`. Na falha, o override é regravado **sem os ajustes** (passo "Override sem os ajustes (a
     conferência falhou)") e, em seguida, a regra do item 8 o volta ao do último deploy concluído, quando existe.
  7. **Cópias dos arquivos gerados** (o override, o `.env.opex` e, no compose gerenciado, o `docker-compose.yml` da
     revisão, `deployedExtras`), numa pasta só do Opex, **fora da pasta do projeto**:
     `$HOME/.opex/environments-deployed/<id do ambiente>/` na máquina dos arquivos (`deployedStore`, `DEPLOYED_STORE`), com
     `current` (o último deploy concluído) e `pending` (o deploy em andamento). Antes de subir, o passo "Cópia dos arquivos
     deste deploy" prepara a `pending`; no sucesso, ela vira a `current` (a anterior só sai depois da troca). Se a troca
     falhar, o deploy **conclui assim mesmo** (containers, arquivos e `deployedComposeOverrides` ficam na configuração
     nova), as cópias saem e o log avisa "Não foi possível guardar a cópia…". Apagar o ambiente apaga só essa pasta do
     Opex, nunca nada da pasta do projeto. Reiniciar e Levantar usam o override do último deploy (não aplicam ajustes novos).
  8. **Deploy que falha antes de subir os containers** (antes do passo "Sobe no …", inclusive na retomada e **no mover**,
     em que o implantado continua sendo o da origem): o override, o `.env.opex` e, no gerenciado, o `docker-compose.yml`
     voltam aos da `current` ("Override[, compose gerenciado] e variáveis extras voltaram aos do último deploy concluído";
     a revisão que falhou não fica na pasta), para Derrubar, Levantar e Reiniciar seguirem com a configuração implantada.
     Cópia antiga sem o `docker-compose.yml` não o apaga (fica como está).
     **O passo que sobe terminou e um passo seguinte falhou** (ex.: a saúde): os containers estão com a configuração
     nova, então os arquivos ficam os deste deploy, a `pending` vira a `current` e o estado implantado (`deployedOn`, ref,
     commit, versão, limites, `deployedComposeOverrides`, revisão do compose) passa a ser o deste deploy, mesmo com o deploy
     falho; o log registra "Os containers subiram com a configuração deste deploy e um passo seguinte falhou…".
     **O próprio passo que sobe falhou** (estado dos containers indeterminado): os arquivos voltam aos da `current`, o estado implantado continua o do último deploy concluído e o log registra a deriva possível ("O passo
     que sobe os containers falhou: alguns podem ter ficado com a configuração deste deploy… faça um novo deploy…").
     Na retomada vale o mesmo, pelo passo gravado no ponto de retomada.
     Ambiente implantado antes das cópias existirem ganha a `current` no começo do deploy seguinte (passo "Cópia do último
     deploy", antes de regravar os arquivos). Sem cópia (nunca implantado), nada é restaurado.
- **"Ler compose"** (`POST /api/environments/compose-services`) passa a devolver também `values` por serviço
  (`normalizeServiceValues`, `service-overrides.ts`): do JSON do `config --no-env-resolution --no-interpolate` (central e
  adotado; `${VAR}` volta como escrito) ou do YAML bruto da revisão vigente (gerenciado; formas curtas de portas com IP e
  intervalo, volumes `:ro`, `environment` em lista, `command` em texto, `depends_on` em lista). `${VAR:-padrão}` fica inteiro
  ao separar por `:` (porta publicada e destino do volume aceitam `${VAR}`). Porta ou volume que não dá para ler na forma da
  tela (ex.: alvo `${VAR}`) vem em `unreadable` e o campo avisa "Não foi possível ler este item do compose: …" (ao
  personalizar, ele sai do serviço), em vez de sumir calado.
- **Tela** (seção **Serviços do compose** da página Novo/Editar, `ServicesSection`, OPE-211 v2): **lista e painel**.
  - **Lista** (`ServiceList`, à esquerda no `lg`; abaixo, um `SearchPicker` "Serviço: app" acima do painel): os serviços do
    compose lido, na ordem do compose, e depois os que têm ajuste ou limite salvo mas não estão no compose
    (`serviceListItems`, `services-form.ts`). Selos: "build" ou a imagem do compose, "imagem própria", "N ajustes", "fora do
    ambiente" (não está entre os escolhidos na Origem) e "não está no compose". Escolha por clique ou ↑/↓; o escolhido vai
    na URL (`?servico=`) e o primeiro vem escolhido. Lendo: skeleton das linhas; sem serviços, estado vazio.
  - **Painel** (`ServicePanel`): nome, resumo dos ajustes e "Desfazer os ajustes deste serviço" (com confirmação). Campos
    em grupos (`SERVICE_FIELD_GROUPS`): **Imagem e comando** (imagem, command, entrypoint), **Rede** (portas publicadas,
    depende de), **Armazenamento** (volumes), **Saúde e ciclo** (healthcheck, restart), **Variáveis e labels**
    (environment, labels) e **Recursos** (ver "Limites de recursos"). Cada campo (`ServiceFieldRow`) mostra o valor do
    compose com o selo "do compose" e **Editar**, que abre o editor no lugar já com o valor do compose (ou vazio, sem
    leitura); personalizado, mostra o editor, "No compose: …" e **Voltar ao do compose** (grava `null`, com "Desfazer" no
    toast). O serviço entra nos ajustes no primeiro campo editado e sai quando nenhum campo fica personalizado
    (`setOverrideField`). Editores: imagem (`Input`); command/entrypoint como **Linha de comando** (dividida como o
    compose faz, `splitCommandLine`) ou **Um argumento por linha**; environment e labels (`KeyValueRows`, compartilhado com
    as Variáveis extras); portas, volumes e dependências em tabelas com cabeçalho de coluna (`TableHeader`; abaixo do `sm`
    as linhas empilham), "Adicionar …" no fim, `OptionTabs` para protocolo, tipo e condição e o serviço da dependência por
    `SearchPicker`; restart em `OptionTabs` (Nunca, Sempre, Se falhar, Até ser parado); healthcheck Shell/Exec/Desligado
    com as durações. Avisos no campo: item do compose não lido, chave do environment também nas Variáveis extras e,
    executando no PC, porta publicada fora de Execução › Portas. As chaves do YAML avançado do serviço aparecem como chips
    no fim do painel, com "Abrir o YAML avançado".
  - **YAML avançado** (bloco recolhível, aberto quando há YAML salvo): o `ComposeEditorField` (limite de 64 KB, exemplo e
    ajuda próprios) com o erro em tempo real.
  - **O que muda no deploy** (bloco recolhível, `DeployPreview`): o `docker-compose.opex.yml` que o próximo deploy vai
    gerar com o que está na tela, pela mesma função do deploy (`deployPreview` → `overrideYaml`, `editor-sections.ts`):
    valores do environment como `[valor oculto]`, só os serviços escolhidos na Origem, `env_file` só com Variáveis extras e
    a imagem do registry com marcadores (`localhost:<porta>/opex-env/<slug>-<serviço>:<commit>`). No Editar de ambiente
    implantado, o selo "Difere do implantado"/"Igual ao implantado" e o resumo do implantado.
  - Falha da leitura: aviso com "Tentar novamente"; os ajustes salvos continuam na lista e Salvar fica livre.
- **Linha**: "serviços: app imagem nginx:1.27 · 3 ajustes" (os implantados) e o selo **"Ajustes dos serviços salvos diferem
  dos implantados: faça Deploy"** (`composeOverridesPendingDeploy`: salvo × `deployedComposeOverrides`, só em ambiente
  implantado; serviço sem campo personalizado, ordem e espaços nas pontas do YAML não contam).
- **Auditoria**: `servicos` (resumo em texto, do environment só as chaves) no antes/depois. O portal do cliente não recebe
  nada disso.

### Builder do servidor (OPE-186)

- **O que é**: o builder do buildx do host do OpenCode usado pelos deploys com build no servidor (e, quando é o
  builder atual do host, pelas prévias das mesas). O builder do PC (`opex-local-builder`) continua em
  Integrações › Builder Machine; a linha só traz um link para lá.
- **Linha** (`BuilderCard` → `BuilderRow`, `GET /api/environments/builder` a cada 10 s e pelo tempo real):
  nome, container, driver, selos (No ar / Parado / Não existe / Sem container / Não gerenciado / Padrão do
  host / Recriação pendente), limites **aplicados** no container (RAM, swap além da RAM, CPUs, lidos do
  `docker inspect`), uso de CPU/RAM (`docker stats --no-stream`), CPUs e memória do servidor e os avisos:
  falha da última ação ou do Docker, limites salvos diferentes dos aplicados ("use Recriar"), recriação
  pendente, flags do BuildKit que o Opex não recria e instância no buildx sem o container (removido por fora:
  Levantar usaria as opções antigas; salvar ou Recriar recriam com os limites salvos). Com o Docker do
  servidor fora do ar (`docker info` falha, marcador `docker-exit`), a linha fica em "Sem resposta" com o
  erro, nunca em "Não existe", e salvar responde 502 `BUILDER_DOCKER_FAILED` sem gravar. Skeleton com a
  estrutura da linha e erro com "Tentar novamente".
- **Sem configuração** (estado inicial): a linha mostra o builder **atual do host** (`docker buildx inspect`
  sem nome) como "Não gerenciado" com **Gerenciar**: o formulário vem com o nome, os limites lidos do
  container (inclusive os aplicados por `docker update`), a flag de `network.host` e "padrão do host" ligado
  quando ele é o atual. Salvar com os mesmos valores não recria nada. Se o atual usa o driver `docker` (sem
  container nem limites), a sugestão é um builder novo `opex-builder`.
- **Configuração** (`environmentsBuilderSchema`, em `environments_state.builder`): nome, RAM (GiB), CPUs
  (fração; até as CPUs do servidor), swap **além da RAM** (vazio = padrão do Docker, 0 = sem swap; exige a
  RAM; vai como `memory-swap` = RAM + swap), **Builder padrão do host** (`--use`/`docker buildx use`) e
  **Permitir network=host** (`--buildkitd-flags --allow-insecure-entitlement=network.host`). Limite vazio =
  sem limite. `PUT /api/environments/builder` (`saveBuilderConfig`):
  1. builder inexistente: só salva ("use Criar");
  2. limites e flag iguais aos aplicados: só salva (e marca como padrão do host, se pedido);
  3. sem build em andamento: recria com `docker buildx rm --keep-state` + `create` com os `--driver-opt`
     (`default-load=true`, `memory`, `memory-swap`, `cpu-period`/`cpu-quota`) + `--bootstrap`, **na vez da
     fila global do build** (`runExclusiveBuild`: nenhum build começa no meio);
  4. com build em andamento (`isBuildActive` da fila global): `docker update` no container na hora (RAM,
     swap e CPU no modo que o container já usa — `--cpus` ou quota) e a recriação fica **pendente**
     (`builderPending`).
- **Aplicar limites — alternativas avaliadas**: (a) recriar com `--keep-state` é o padrão: os limites ficam
  gravados no buildx (valem em toda recriação) e o cache é mantido, com alguns segundos fora do ar; (b)
  `docker update` só serve de ponte durante um build: não grava no buildx (uma recriação perde os limites) e
  não consegue tirar um limite de RAM. A recriação pendente corrige depois.
- **Recriação pendente** (`runPendingBuilderRecreate`): roda quando nenhum build está em andamento, no tick
  do agendador (`runEnvironmentsTick`) e no motor da fila do build (`runBuildPump`, **antes** de iniciar a
  próxima mesa, senão seria sempre passada para trás), na vez da fila. A pendência é **reivindicada de forma
  atômica** antes de recriar (`findOneAndUpdate` com `builderPending != null` → `null`): com o tick e o motor
  da fila chamando juntos, só um recria; numa falha ela não volta (a falha fica na linha) e audita como `system`. Não roda nas prévias das mesas (`isPreviewInstance`).
- **Ações** (`POST /api/environments/builder/actions` `{ action, confirm?, force? }`, `runBuilderAction`; exigem
  a configuração salva): **Criar** (só quando não existe; cria com os limites salvos), **Levantar**
  (`--bootstrap`), **Derrubar** (`buildx stop`, o cache continua), **Recriar** (`--keep-state`; com build em
  andamento fica pendente) e **Apagar** (`buildx rm`: remove o builder **e o cache**; confirmação explícita,
  que avisa quando ele é o builder do host). Derrubar e Apagar com um build em andamento respondem 409
  `BUILDER_BUILD_RUNNING` sem `force`; a tela pede confirmação dizendo que o build em curso falha.
  Levantar/Derrubar são otimistas (estado na hora, reversão e toast na falha); salvar e as ações mostram
  no toast a mensagem do servidor (aplicado, recriado ou pendente). Falha de comando: 502 `BUILDER_FAILED`
  com a última linha da saída, gravada em `builderLastAction` e mostrada na linha; o estado é sempre relido
  do host. Uma recriação que falha depois do `rm` deixa a linha em "Não existe" (Criar).
- **Deploys**: com o builder configurado, o build no servidor vai com `BUILDX_BUILDER=<nome>` (`dockerPrefix`,
  só em `build`/`up --build`) e o passo de build começa criando o builder quando ele sumiu ("Builder X não
  existia: criando com os limites salvos.", mesmo passo, dentro da trava). O log do passo diz o builder:
  "Build com o builder do buildx "X" (BUILDX_BUILDER)." ou, sem configuração, "Build com o builder padrão do
  host." (comando igual ao de antes). `machineAccess` lê a configuração (`loadBuilderConfig`); falha na leitura
  cai no padrão do host com aviso no log do servidor.
- **Auditoria e tempo real**: entidade `Ambiente`, `entidadeId: "builder"` (configurar, criar, levantar,
  derrubar, recriar, apagar, `forcado` quando houve build em andamento); evento `environments`
  `{ id: null, change: "builder" }` (não avisa o portal).

### Consumidores

- **Engramind** (`modules/engramind.md`): a integração aponta para um Ambiente (adotado em
  `/home/engramind`) e lê/grava o `.env` e recria o serviço `api` no host com o mesmo executor
  (`createHostRunner`/`runDetached`), usando `resolveEnvironmentRef` + `composePlanOf`. Trocar
  `APP_PORT` no Engramind atualiza o `source.projectName` do Ambiente adotado (`engramind-<porta>`).

### Agente Opex

Grupo de ferramentas **Ambientes** do Agente Opex **do dono** (`src/features/opex-agent/server/tools/environments.ts`, formatação pura em
`src/features/environments/opex-format.ts`), montado no registro do agente (`OPEX_TOOLS`). As ferramentas chamam os mesmos
serviços das rotas (`listEnvironments`, `createEnvironment`, `updateEnvironment`, `deleteEnvironment`,
`runEnvironmentAction`, `listDeploys`, `getDeploy`, `adoptProject`, configuração e registry), com a
mesma validação, auditoria, Pusher e erros.

- O ambiente é indicado por **id ou slug** (`resolveEnvironmentRef`).
- Leitura: `list_environments` (Servidor/PC, estado, portas, serviços no ar, versão, origem — `central (ref main)`,
  `gerenciado (v3)` ou `adotado (PC)` —, `composeImplantado` e `composeNaoImplantado` no gerenciado, build, último
  deploy com `compose: vN`, limites aplicados), `get_environment` (origem, máquinas, só os **nomes** das variáveis, URL de saúde,
  `limites: { salvos, configuracao, aplicados, diferem }`, serviços com os limites de cada container),
  `get_environment_logs` (últimas linhas, até 200, sem ANSI), `list_environment_deploys`
  (30 últimos), `get_environment_deploy` (resumo + fim do log, o ao vivo do processo quando em
  andamento), `list_unmanaged_projects`, `get_environments_settings` (OPE-241: os servidores sem segredos — tipo de
  credencial, `chaveDefinida`/`senhaDefinida`/`passphraseDefinida` e a impressão da chave —, identidade, prontidão e o
  motivo, último teste, configurações e os ambientes; com `server` (id ou `opex`), só aquele e o estado do registry; nunca
  revela segredo),
  `get_environments_builder` (builder do servidor: estado, limites aplicados e salvos, uso, avisos e, sem
  configuração, a sugestão para gerenciar).
- Escrita sem confirmação: `create_environment` (campo `kind`: `central`, o padrão, com `centralId` obrigatório e ref
  `main`; ou `managed`, com o YAML em `compose` obrigatório, que vira a v1, e sem central/ref/arquivo. A origem vai
  num campo achatado `kind`, no formato que a ferramenta já usava. Slug sugerido pelo nome, projeto = slug). O compose
  em si só se edita pela tela (não há ferramenta de revisões); `start_environment`, `create_environments_builder`, `start_environments_builder`.
- `create_environment` e `update_environment` aceitam `limits` (o mesmo `environmentLimitsSchema` da tela; substitui os
  limites salvos inteiros, `null` num campo = sem limite).
- `create_environment` e `update_environment` aceitam `composeOverrides` (OPE-211, o mesmo `composeOverridesSchema` da tela;
  substitui os ajustes salvos inteiros; ausente mantém; `null` no editar = sem ajustes). `get_environment` traz
  `ajustesDosServicos: { salvos, configuracao, implantados, diferem }` e `list_environments`, `ajustesImplantados` e
  `ajustesNaoImplantados`. Os valores do `environment`, dos `labels` e do YAML avançado nunca vão para o modelo, o card
  nem o histórico (`redactComposeOverrides`, `opex-format.ts`): a `configuracao` do `get_environment` e o `redact` das
  ferramentas de criar/editar levam as chaves (e, no YAML, as chaves e as tags) com os valores como `[valor oculto]`; o
  YAML mascarado sai **sem os comentários** (uma linha comentada pode guardar um segredo).
- **Reenviar a `configuracao`** do `get_environment` (`restoreHiddenOverrides`): `[valor oculto]` nunca é gravado. No
  `environment` e nos `labels` ele mantém o valor salvo da mesma chave no mesmo serviço; no YAML avançado, o YAML
  mascarado **igual** ao do salvo mantém o YAML salvo. Sem valor salvo para manter (chave nova, YAML mascarado alterado
  ou no `create_environment`), a ferramenta recusa dizendo o que fazer (enviar o valor real, tirar a chave ou reenviar o
  YAML sem mudar).
- Com confirmação por padrão (`confirmByDefault`): `update_environment` (só os campos enviados; no gerenciado,
  `projectName` e `services`; `env`
  é a lista completa, valor vazio mantém o salvo — só nas ferramentas, que nunca veem os valores; pela
  tela, vazio grava vazio), `restart_environment`, `adopt_project`,
  `clean_environments_registry`, `configure_environments_builder` (patch
  sobre a configuração salva ou, sem ela, sobre a sugestão do host; `null` tira um limite).
- `update_environments_settings` (OPE-241, **destrutiva**: grava usuário/senha/chave; exige `mcp:owner:destructive` no MCP
  do dono por token): `server` (padrão `opex`) e um patch — nome, host, porta, usuário, as configurações e os segredos
  `authKind`, `password`, `privateKey` e `passphrase` (ausente mantém o salvo), validados como na tela (`.pub` recusada,
  formato desconhecido, passphrase faltando ou errada; trocar o tipo exige a credencial nova). O `redact` troca os três
  segredos por `[valor oculto]` no card e no histórico; o resumo da confirmação cita só "senha nova", "chave privada
  nova (ed25519 SHA256:…)" e "passphrase nova"; a entrada pendente fica cifrada; a saída é o servidor sem segredos. A
  ferramenta não confia em identidade: mudar host ou porta limpa a confiada e a saída pede ao dono para confiar pela
  tela. **Risco aceito**: o valor passa pelo modelo do provedor de IA que o dono usar.
- Destrutivas (confirmação): `deploy_environment` (sem `ref` = a ref salva; outra ref só na origem
  central; o gerenciado implanta a revisão vigente), `move_environment` (a descrição manda avisar dos volumes e do tempo fora do ar; a saída
  traz `moveWarning`), `stop_environment`, `delete_environment` (`removeVolumes`),
  `stop_environments_builder`, `recreate_environments_builder` e `delete_environments_builder` (com
  `force` quando há um build em andamento, depois de avisar que ele falha).
- **Deploy/mover em segundo plano**: a ferramenta volta na hora com o `deployId`; o deploy grava
  `notifyOpexSessionId` e, no fim (`finishDeploy`, também no deploy retomado), `server/opex-notice.ts`
  manda à sessão um aviso `kind: "notice"` (resultado, duração, ref @ commit, versão, erro). Falha ao
  avisar só vai para o log. A limpeza do registry também roda em segundo plano e avisa no fim.
- **Segredos**: valores das variáveis nunca saem (só `envKeys`); em criar/editar o `redact` troca os
  valores por `[valor oculto]` no card e no histórico, o resumo da confirmação cita só as chaves e a
  entrada pendente fica cifrada. Os logs dos containers saem como na tela.
- **Servidores (OPE-242)**: o servidor é indicado por id, nome (sem diferenciar maiúsculas e acentos) ou `opex`
  (`resolveServerRef`). `create_environment` e `update_environment` aceitam `server` e `codeDelivery`
  (`transfer`/`clone`); `get_environment`/`list_environments` trazem `servidor: { id, nome }`, `codigo:
  "transferido" | "clonado"`, `trocaDeServidorPendente` e, com mais de um servidor, `porServidor`. `move_environment` aceita
  `server`, `codeDelivery` e `originCleanup`; `deploy_environment` aceita `originCleanup`: os dois exigem a escolha quando
  o ambiente troca de servidor (sem ela, o erro diz o que fazer), a descrição manda **perguntar ao dono** se os volumes e
  a pasta ficam na origem ou são apagados, e o resumo da confirmação diz a escolha ("e apagar os volumes e a pasta no
  servidor de origem"). `adopt_project` aceita `server` (o `serverId` de `list_unmanaged_projects`). As ferramentas do
  builder aceitam `server` (padrão `opex`).
- **`run_server_command`** (OPE-242, destrutiva com `confirmByDefault`; no MCP do dono por token exige
  `mcp:owner:destructive`): `{ server, command, timeoutSeconds ≤ 600 }` roda um comando bash no servidor pelo executor
  SSH do Opex (`runServerCommand`, `server/servers.ts`) — para os agentes operarem num servidor remoto sem ver as
  credenciais. A saída volta sem ANSI, cortada no fim em ~20 mil caracteres e com a senha e a passphrase do servidor
  trocadas por `[valor oculto]`; a auditoria (entidade `Servidor`) guarda o servidor, o código de saída, a duração e os
  200 primeiros caracteres do comando, nunca a saída.

### Servidor

- **Execução por SSH direto** (OPE-241, `server/ssh-runner.ts`): `runEnvHost` (`server/settings.ts`) é o executor SSH do
  Servidor do Opex, com a mesma interface `HostRunner` do shell do OpenCode que ele substituiu — todas as funções do
  módulo recebem `run = runEnvHost`. Uma conexão `ssh2` por servidor, reaproveitada, com até 8 canais `exec` ao mesmo
  tempo (o sshd aceita `MaxSessions 10`; o resto espera na fila), fechada depois de 60 s ociosa e refeita quando o
  servidor é salvo de novo. Cada comando vai pela **entrada padrão** para um arquivo temporário e roda como
  `timeout -k 5 <s> bash "$f"` (a linha do sshd é curta: um compose gerenciado em base64 passaria do limite de 128 KiB de
  um argumento; o processo morre no host e o arquivo sai no fim), com
  prazo do cliente +10 s (estourou: canal fechado e `exitCode: null`), stdout e stderr juntos na ordem, `onOutput` ao
  vivo (UTF-8 decodificado por fluxo, sem corromper um caractere dividido entre pacotes), corte em `HOST_OUTPUT_MAX`
  (`truncated`) e `signal` (cancelado ou vencido antes de o canal abrir, o canal é fechado assim que chega). Comandos longos (`detached`) usam o mesmo `runDetached`
  (jobs em `$HOME/.cache/opex/jobs`, inclusive a retomada de um deploy iniciado antes da troca), com o job **preso ao
  destino em que começou** (iniciar, consultar, cancelar e limpar vão ao mesmo host e usuário mesmo que o servidor seja
  salvo com outra configuração no meio; a conexão antiga fecha quando o job termina). O **deploy inteiro** também fica
  preso ao destino em que começou (`deployRunner`/`pinnedOpexRunner`: todos os passos vão ao mesmo `usuário@host:porta`
  com a mesma impressão digital confiada, gravados em `environment_deploys.serverDestination`); a retomada depois de o app
  reiniciar só acontece nesse destino — o mesmo endereço com outra impressão confiada (outra máquina) não conta — e,
  se o Servidor do Opex agora aponta para outro, o deploy falha sem rodar nenhum passo, dizendo onde o passo pode
  continuar rodando. Uma divergência de identidade vista por um alvo só é gravada se o servidor ainda está na mesma
  **revisão da identidade SSH** (`identityRevision`, que sobe a cada troca de host, porta ou impressão confiada — mesmo
  voltando a valores antigos, como A → B → A — e não muda com nome ou pastas) e com a impressão daquele alvo: renomear
  ou mudar as pastas não a descarta, e um aviso antigo não marca o servidor já salvo com outro destino nem uma
  identidade confiada de novo depois. `retryOnLost` repete uma
  vez a leitura cuja conexão caiu. **Toda conexão confere a impressão digital** do host: diferente grava
  `hostKeyMismatch` e responde 409; sem identidade confiada, nem conecta. Erros viram mensagens acionáveis
  (`src/lib/ssh/errors.ts`: porta fechada, host inalcançável, chave fora do `authorized_keys`, senha recusada,
  passphrase, Docker/compose ausente, sem permissão no socket). O debug continua no da integração **Builder Machine**,
  com o prefixo `ssh usuário@host`. O usuário SSH deve ser o mesmo do OpenCode (mesmo `$HOME`: socket do túnel do PC,
  `~/opex-envs`, jobs e repositórios das centrais). Continuam no OpenCode: publicar, restaurar e versão do banco
  (agentes), a integração Builder Machine, as prévias das mesas, o host-metrics e o Engramind.
- **Origem central**: `git fetch origin --prune --tags` no repositório da central
  (`config.sessionDirectory`); a ref é resolvida para um commit nesta ordem: branch remota
  (`origin/<ref>`), tag (`refs/tags/<ref>`) ou commit; `git worktree add --detach
  ~/opex-envs/<slug> <sha>` na 1ª vez, depois `checkout --detach <sha>`.
- **Compose gerenciado**: pasta do ambiente no servidor, com a revisão vigente gravada a cada deploy (ver "Compose
  gerenciado").
- **Adotado**: usa o `working_dir` do label (no servidor ou no PC, pela conexão mestra). Com git,
  `git pull --ff-only` opcional; sem git, só o build. Adotado do PC fica no PC (build e execução).
- **Variáveis**: `.env.opex` gravado em base64 na pasta do ambiente (o debug mostra só "valores
  ocultos"), com `$` escapado como `$$` (o valor chega literal), passado por `--env-file` e
  `env_file` no override — caminho relativo à pasta do primeiro arquivo do compose (ex.:
  `deploy/docker-compose.yml` → `../.env.opex`).
- **Limites** (OPE-193): no override, por serviço (ver "Limites de recursos").
- **Arquivos de variáveis do compose** (OPE-175, `server/env-files.ts` → `ensureComposeEnvFiles`): antes
  de toda ação que roda o compose (deploy/redeploy/mover, levantar, reiniciar, derrubar, logs e o
  derrubar de Apagar), em central ou adotado, no servidor ou no PC, o app lê os `env_file`
  declarados com `docker compose config --no-env-resolution --no-interpolate` (não falha com arquivo
  ou variável faltando; a saída nunca vai para o log) e cria **vazio** (com a pasta, `umask 077`) cada
  obrigatório que não existe — em qualquer caminho que o compose declare, na máquina dos arquivos.
  Nunca toca um arquivo que existe (`[ -e ]` + `: >>`), nunca cria `required: false`, caminho ainda
  com `$` nem o `.env.opex`. No deploy, o log mostra "Arquivo de variáveis do compose ausente: .env
  (criado vazio)" (relativo à pasta do ambiente quando está dentro dela); nas outras ações, só no log
  do servidor. Falha nessa preparação não bloqueia a ação (o compose mostra o erro real); no deploy, o
  log diz "Não foi possível verificar os arquivos de variáveis do compose: um arquivo ausente não foi
  criado." (leitura) ou "Não foi possível criar os arquivos de variáveis do compose ausentes." (criação). O Apagar
  continua igual (o worktree da central sai inteiro; no adotado só o override e o `.env.opex`).
  Compose sem `env_file` continua como antes.
- **Variável obrigatória faltando** (`${X:?…}`): a falha de "Lendo o compose" diz qual variável faltou e
  lembra de cadastrá-la em **Variáveis extras**.
- **Override** `docker-compose.opex.yml` (regravado a cada deploy; os comandos do compose só o
  incluem quando existe — um adotado ainda não implantado pelo app derruba/reinicia/apaga sem ele): `env_file`, os limites de
  recursos preenchidos, os ajustes dos serviços (OPE-211, ver "Serviços do compose") e, com build e execução em máquinas
  diferentes, `image: localhost:<porta>/opex-env/<slug>-<serviço>:<commit>` (menos nos serviços com imagem própria).
- Combinações (`pipeline.ts`, `deploySteps`):

| Build → Execução | Passos |
|---|---|
| Servidor → Servidor | build (fila global do build, `runExclusiveBuild`) → `up -d --no-build` |
| PC → PC | build com o contexto/builder do Builder Machine (trava própria do PC) → `up -d --no-build` → repasse das portas |
| PC → Servidor | build no PC → registry → `ssh -O forward -R` da porta do registry → `push` no PC → fecha o repasse → `pull` + `up` no servidor |
| Servidor → PC | build → registry → `push` → repasse `-R` → `pull` no PC → fecha o repasse → `up` no PC → repasse das portas |

  Sem serviço com `build`, não há registry. URL de saúde, quando informada, é esperada no fim.
- **Mover / trocar Executar em**: as máquinas novas só são gravadas depois de o deploy ser aceito
  (ambiente livre e PC alcançável); sem portas, implanta no destino e só então derruba a origem; com
  portas, derruba antes (aviso de tempo fora do ar). Volumes não migram.
- **Executar no PC** com os arquivos no servidor: `docker compose config` bloqueia bind mount e
  `develop.watch`, com a explicação.
- **Tick do agendador** (`runEnvironmentsTick`): com o túnel de volta (fechado → aberto, ou o 1º tick
  do processo), reabre os repasses das portas dos ambientes no PC.
- **Rotina** `environments-registry-cleanup` (diária às 04:00, nasce desligada): mantém as N últimas tags por ambiente (pelos deploys com sucesso) e roda o
  `garbage-collect` do registry. A tag da imagem implantada (`deployedCommit` e a do último deploy) e as
  dos deploys em andamento nunca são apagadas, e um ambiente sem nenhum deploy de sucesso conhecido
  (ex.: expirados pelo TTL de 90 dias) não perde nenhuma tag. O dono de cada repositório vem do registro exato dos deploys
  (`environment_deploys.repositories`, gravado nos deploys entre máquinas); sem registro, pelo
  prefixo `<slug>-` só quando um único slug casa (`repositoryOwner`) — com slugs de prefixo comum
  (`crm`/`crm-hml`) o repositório ambíguo fica de fora, nunca apaga tags de outro ambiente.
- Tempo real: evento `environments` no `private-app` com `{ id, change }`
  (`useEnvironmentsRealtime`). Auditoria: entidade `Ambiente` (sem valores de variáveis).
- Segurança: todo comando sai de `commands.ts` (puro) a partir de campos validados (slug, ref, caminho
  do compose relativo sem `..`, serviços, nome do projeto) ou passa por `quote`.

### Limitações

- Limites dos ambientes: campo vazio não escreve chave no override, então um limite declarado no próprio compose do
  projeto continua valendo (aparece em "No host hoje" no Editar); tirá-lo exige editar o compose. Limites novos só
  entram com Deploy (Reiniciar/Levantar não). "Ler compose" de uma central só traz os YAML da ref: `include`/`extends` de arquivos com outra extensão falham.

- Serviços do compose: as tags `!reset`/`!override` exigem Docker Compose v2.24.4 ou mais nova na máquina dos arquivos (a
  conferência do override falha cedo). `depends_on` para um serviço fora dos serviços escolhidos na origem sobe a
  dependência mesmo assim (regra do compose). Pasta (bind) relativa é a partir da pasta do primeiro arquivo do compose. O
  YAML avançado não declara `networks`/`volumes` de topo. Valores em texto simples no banco e nas ferramentas do Agente Opex.

- Builder do servidor: só os builds conhecidos pela fila global do build deste processo contam como "build
  em andamento"; um `docker build` manual no host não é detectado (recriar/derrubar/apagar o derrubaria).
  Recriar pode baixar uma imagem mais nova do BuildKit (`buildx-stable-1`); o estado `--keep-state`
  costuma ser compatível. Um `buildx rm` feito fora do Opex tira o builder do padrão do host (o `--use`
  só vale nas criações do Opex). Flags do BuildKit além de `network.host` se perdem ao recriar (a linha
  avisa).

- O arquivo de variáveis que o app cria vazio só é desconsiderado na checagem de pasta limpa do
  próprio app: por decisão do dono, nada é gravado no repositório (nem `.git/info/exclude`, que nos
  ambientes de central é compartilhado com o repositório da central). Num `git status` manual ele
  aparece como `??` quando o projeto não o ignora no `.gitignore` — central ou **adotado**.
- Commit novo que passa a **rastrear** um arquivo que o app criou vazio: na central, o `checkout --detach`
  recusa sobrescrever o arquivo não rastreado (erro no passo "Código da ref"); no adotado, o mesmo vale
  para o `git pull` ("git pull no redeploy") e para um `pull`/`checkout` manual. Apague o arquivo vazio
  da pasta e implante (ou atualize) de novo.
- Compose gerenciado: sem suporte a `build` (não há código-fonte na pasta), sem editor no portal do cliente e sem
  ferramenta do Agente Opex para editar o compose. Apagar remove a pasta inteira, com os dados de volumes montados
  por caminho relativo.
- O deploy só pode ser retomado a partir da fase de execução: reiniciar o app durante a preparação
  (código, variáveis, compose, build reaproveitado) encerra o deploy como falha, e é preciso
  implantar de novo.
- Volumes não migram ao mover. O registry não tem autenticação (só `127.0.0.1`).
- Outros servidores (OPE-242): o PC só vale com o Servidor do Opex e buildar no Opex para transferir só a imagem chega na
  OPE-243. O servidor remoto precisa de `bash`, `timeout`, `tar`, `git` (só no modo Clonar) e Docker Compose ≥ 2.24.4. No
  modo Clonar, o token fica visível ao mesmo usuário do servidor em `/proc/<pid>/environ` do git durante o clone (nunca em
  disco nem no log). A fila do build de cada servidor remoto e a leitura da lista são por processo (em memória). Com
  "Manter na origem", a pasta e os volumes ficam no servidor antigo; apagar o ambiente depois só limpa o servidor atual.
  O builder copiado para o Servidor do Opex diverge do `environments_state` que a produção antiga lê até o merge.
- O repasse `-R` da porta do registry pela conexão mestra precisa estar liberado no SSH do servidor
  (padrão do OpenSSH).

### Portal do cliente (`/cliente/ambientes`)

- Item **Ambientes** no menu do portal (`clienteNav`), para **todos** os usuários do cliente; a página
  (`ClienteAmbientesPage`) lista os ambientes **no mesmo card do dono** (OPE-211, `PortalEnvironmentCard` com as peças de
  `components/card/`): estado ("No ar", "Parcial", "Parado", "Nunca implantado", "Implantando"), nome (sem link), slug,
  ref e versão em execução (ou a implantada); os containers com serviço (o nome do container no `title`, OPE-265),
  situação, **portas** (link e copiar, com o
  endereço dos links configurado no servidor do ambiente, `PortalEnvironmentDto.portLinkHost`, ou o da página; num remoto
  sem endereço configurado as portas ficam sem link, `portLinks: false`, e o host SSH nunca vai ao portal — OPE-242) e o selo com o **nome do servidor** (`serverName`, sem host, usuário nem dados de conexão).
  Admin: **Implantar** visível e Levantar/Derrubar/Reiniciar no menu ⋯ (a ordem do dono). Atualiza a cada 15 s e em tempo real.
- **Filtros** (OPE-265, D7): a mesma barra do dono (`EnvironmentsFiltersBar`, com as props `machineOptions`, `origins` e
  `searchPlaceholder`; sem elas o dono não muda), com os valores na URL (`useUrlFilters`,
  `PORTAL_ENVIRONMENT_FILTER_SCHEMA`) e a filtragem pura `filterPortalEnvironments` (`filters.ts`): E entre os filtros,
  OU dentro de cada um. **Busca** ("Buscar por nome, serviço ou porta") no nome, slug, serviços, containers e ref, sem
  acento nem maiúsculas, e termo numérico = porta exata dos containers; ela **não** alcança pasta, arquivo do compose,
  projeto do compose nem as portas liberadas (fora do DTO do portal). **Máquina**: as opções saem da própria lista
  (`portalMachineOptions`: os servidores pelo nome que o card mostra, em ordem alfabética, e o PC no fim), com os valores
  `server:<nome>` e `pc` (`portalMachineOf`; o prefixo não confunde um servidor chamado "pc" com o PC, e o id do servidor
  segue fora do portal; na URL cada valor vai codificado, `urlFilterCodecs.encodedStrings`, porque um nome de servidor pode ter
  vírgula). **Situação**: a do dono. **Origem**: só Central, Gerenciado e Adotado (`PORTAL_ORIGINS`; a URL
  recusa "Não gerenciado", que o portal não lista). Sem resultado com filtro ativo: "Nenhum ambiente com estes filtros"
  com "Limpar filtros". A barra aparece também durante o carregamento, como no dono.
- **Uso, logs e deploys no portal** (OPE-265, decisão do dono: "mostrar tudo" do card do dono que faça sentido ao
  cliente), para **todos** os usuários do cliente (D1; só as ações seguem com o admin):
  - **Recursos**: a coluna das quatro barras compactas por container e a faixa "Uso do ambiente" (`EnvironmentUsageSummary`,
    com 1 container ou mais, como no dono), com a mesma base de cálculo (`resource-usage.ts`: o limite aplicado ou a
    capacidade da máquina) e os mesmos textos ("Sem swap", "lendo…", "não lido", "parado"). O DTO leva por serviço o
    `container`, o `usage` e os `limits` aplicados, e `usageContext` (`machine` onde roda e `capacity`, a do servidor do
    ambiente, `view.snap[runOn].host`). A grade dos containers é uma só para os dois cards (`CONTAINER_GRID`, coluna
    Recursos de 16rem), e o skeleton também (`EnvironmentCardSkeleton`, sem variante: faixa, barras por container e três
    ações).
  - **Logs** (`EnvironmentLogsButton`, o mesmo botão do dono): `POST /api/cliente/ambientes/[id]/logs`
    (`readPortalEnvironmentLogs`: o vínculo, depois `runEnvironmentAction` com `logs`, as 200 últimas linhas). Bloqueio
    pela regra do dono (`environmentLogsReason`) calculado no servidor em `logsBlockedReason` (`portalLogsReason`): deploy
    em andamento, nunca implantado, e servidor ou PC indisponível no texto neutro `PORTAL_SERVER_UNAVAILABLE` (a troca de
    servidor pendente não bloqueia, como no dono). A API responde 404 fora do vínculo, 409 `ENVIRONMENT_NOT_DEPLOYED`
    nunca implantado, 409 `ENVIRONMENT_BUSY` com o último deploy `running` no banco (vale para um deploy de outro
    processo ou à espera de retomada, que o `busy` do processo não vê), 409 neutro com o servidor ou o PC fora do ar e 502
    neutro (`PORTAL_ACTION_FAILED`) na falha do comando, inclusive quando o `docker compose logs` sai com código diferente
    de zero (`runEnvironmentAction` devolve o `exitCode` dos logs; o dono continua vendo a saída). A leitura do portal não
    grava nada no host (`readOnlyLogs`: sem o `ensureComposeEnvFiles` que cria o arquivo de variáveis ausente, já que quem lê
    pode não ser admin); faltando o arquivo, o compose falha e o portal responde o 502 neutro; o log do servidor leva só `{ id, clientId, userId }`, nunca a saída. Sem auditoria (como a leitura do dono).
  - **Deploy** (D3: o modal completo, com o log ao vivo, ref @ commit e erro): a barra "Implantando" com **Ver log**
    (`deployProgress`, pelo mesmo `withDeployProgress` do dono; sem o relógio da lista, usa o do navegador), o rodapé
    com o último deploy clicável (`LastDeployButton`, o mesmo do dono) e o **Histórico de deploys** no menu ⋯ (para
    todos). O modal (`DeployDialog`), o histórico (`DeployHistoryDialog`), o log (`DeployLog`) e o atalho "Logs do
    ambiente" (`EnvironmentLogsLauncher`) são os do dono, com a fonte trocada pelo contexto `deploys-api.tsx`
    (`EnvironmentDeploysApiProvider`; o padrão é o dono, `OWNER_DEPLOYS_API`; o portal injeta `portalDeploysApi`):
    `GET /api/cliente/ambientes/[id]/deploys`, `GET /api/cliente/ambientes/deploys/[deployId]` e
    `POST /api/cliente/ambientes/deploys/[deployId]/events` (NDJSON e `?snapshot=1`), em `server/portal-deploys.ts`: o
    deploy precisa ser de um ambiente do cliente (`assertPortalDeploy`); id inválido, inexistente, de ambiente apagado
    ou de outro cliente respondem o mesmo 404 `DEPLOY_NOT_FOUND`. O texto do log do deploy aparece como no dono. Com a
    conexão do log ao vivo aberta, o acesso é conferido de novo (`openPortalDeployStream`, que recebe o ator inteiro): antes
    de entregar cada trecho do stream (o `ping` também), o usuário é relido do banco (`clientActorStillValid`: ativo e ainda
    no cliente; a pré-visualização do dono passa) e o cliente também, sem reaproveitar a conferência anterior, numa consulta
    restrita ao ambiente do deploy e com projeção (`portalClientReaches`: a mesma regra de vínculo, sem carregar os
    outros ambientes do cliente); repositório tirado do cliente, ambiente com outro repositório ou
    cliente desativado, assim como o usuário tirado do cliente ou desativado, encerram a conexão sem entregar a linha. O retrato e o NDJSON vão por `fetch` (sem o
    `x-client-id` do axios), então o caminho leva `?clientId=` para a pré-visualização do portal pelo dono. Como no
    dono, os logs pedidos pelo modal ficam presos à abertura que os pediu: fechar, reabrir ou trocar o modal descarta a
    resposta pendente.
  - Chaves do TanStack Query do portal sob `portalEnvironmentsKey(clientId)` (lista em `…, "list"`, histórico e deploy):
    o evento do canal do cliente relê tudo de uma vez.
- **Vínculo** (OPE-264): o cliente vê os ambientes dos repositórios dele (`client.projectIds`), qualquer que seja a
  origem, conferido em **toda** requisição (`server/portal.ts`):
  - **central**: pela central (`AgenticCentral.projectId`), a fonte de verdade; um `projectId` enviado para a central é
    ignorado e gravado `null`;
  - **adotado** e **compose gerenciado**: pelo `projectId` gravado no ambiente (`Environment.projectId`, id de `Project`),
    escolhido pelo dono no Adotar (sugerido pelo git remote) e no Editar (`server/project-link.ts`). Na gravação, ausente
    fica fora do `$set` (as ferramentas do Agente Opex e o bootstrap não conhecem o campo; uma remoção concorrente não é
    desfeita), `null` tira e um id inexistente responde 422 `ENVIRONMENT_PROJECT_INVALID` — o mesmo id já salvo passa
    sem conferir, para um repositório removido não travar a edição do resto; a auditoria leva só o `owner/repo`
    (`repositorio`) no antes/depois quando o vínculo muda;
  - vínculo a um repositório removido do Opex (vínculo órfão) não vale: o portal só considera os `client.projectIds`
    que ainda existem em `Project`;
  - ambiente sem vínculo ou de outro cliente nunca aparece e responde 404 nas ações, mesmo com o id em mãos.
- **Ref**: `PortalEnvironmentDto.ref` é `null` no adotado e no gerenciado (sem ref): o card esconde o selo "ref" e a
  confirmação de Implantar diz "O ambiente é reconstruído e publicado novamente…". Da origem só vai o tipo
  (`origin`: `central`, `managed` ou `adopted`, OPE-265, para o filtro Origem); os caminhos e dados dela não.
- **Visão reduzida** (`PortalEnvironmentDto`, `toPortalEnvironment`): por serviço, o estado, a situação, a versão, as
  portas que ele escuta (`listen`, OPE-211) e, desde a OPE-265 (decisão do dono, que mudou o critério escrito da tarefa
  nos itens 5 e 6), o nome do container, o uso e os limites aplicados; o tipo da origem (`origin`); o `usageContext`, o `deployProgress`, o
  `logsBlockedReason` e o último deploy completo (`PortalDeploySummaryDto`: ref, commit, erro, máquinas do build e da
  execução). **Continua oculto**: variáveis (`envKeys` e valores), host/usuário/credencial SSH, campos de caminho e da
  origem (`source.*`: pasta, arquivo do compose, central, projeto), portas liberadas do ambiente (`env.ports`),
  `healthUrl`, os limites e ajustes salvos (`limits`, `composeOverrides`), os ids internos de servidor do deploy
  (`serverId`, `fromServerId`, `originCleanup`) e os volumes sem dono (`unclaimedVolumes`, ação só do dono). O Agente
  Opex do portal vê o mesmo DTO (`list_environments`).
- **Ações só do admin do cliente** (`assertClientAdmin`, 403 para os demais): **Implantar** (a ref
  salva, quando houver, sem trocar de ref nem de máquina), **Levantar**, **Derrubar** (OPE-265, D8: o `down` do dono,
  que remove os containers e mantém os volumes; no PC os repasses das portas só saem depois de um down concluído, e um
  down que falha responde erro, no dono e no portal) e **Reiniciar** — `POST
  /api/cliente/ambientes/[id]/actions` `{ action: "deploy" | "up" | "down" | "restart" }`, chamando
  `runEnvironmentAction` do dono (no adotado, o deploy refaz o build da pasta, com `git pull --ff-only` quando
  ligado, como o redeploy do dono; no gerenciado, sobe a revisão vigente; mesma fila global do build, bloqueio de deploy em andamento,
  auditoria `Ambiente` com o usuário do portal). Implantar, Derrubar e Reiniciar pedem confirmação (no dono, Derrubar roda
  direto; no portal ela tira o ambiente do ar até alguém levantar: "Derrubar {nome}?", "Os containers do ambiente são
  removidos e ele fica fora do ar até ser levantado ou implantado de novo. Os dados (volumes) são mantidos."); Levantar,
  Derrubar e Reiniciar ficam bloqueados em ambiente nunca implantado e respondem 409 `ENVIRONMENT_BUSY` com o último deploy
  `running` no banco (um deploy de outro processo ou à espera de retomada, que o `busy` do processo não vê). A garantia
  entre processos é a **reserva do ambiente no banco** (`server/action-lock.ts`, campo `Environment.actionLock`
  `{ owner, kind, until, jobId, serverId, jobLocation }`, no dono e no portal): Levantar/Derrubar/Reiniciar reivindicam a
  reserva com escrita condicional, só de preparação (sem job: se o processo cair antes do disparo, ela vence sozinha,
  sem sondar o host), e releem com ela o deploy em andamento. Logo antes do disparo, o destino é fixado
  (`pinServerRunner`), a identidade dele é lida nesse executor fixado (`readJobLocation`: hash de máquina, conta e
  `$HOME`; sem ela, nada é disparado e responde 502) e o id do job destacado (`envaction-…`), o servidor e a identidade
  vão juntos para a reserva numa gravação condicional pelo dono que exige a reserva de preparação ainda válida e sem job e
  renova a validade (`recordLockJob`; vencida, nada é disparado e responde 409); o mesmo executor fixado dispara o job. A
  tomada de uma reserva vencida só grava sobre o estado que leu (o mesmo dono, a mesma validade e o mesmo job ou nenhum):
  um job preso entre a leitura e a gravação faz a tomada não casar. Seguram a reserva até saber o fim do comando.
  Fim desconhecido **mantém** a reserva: a chamada falhou depois do disparo, ou o executor destacado marcou
  `outcomeUnknown` (o início não foi confirmado porque o canal venceu sem resposta, o prazo do job venceu ou a pasta dele
  sumiu). Vencida, ela só é tomada depois de o host confirmar que o job não roda mais, no mesmo destino do disparo
  (`jobAliveAt`: o servidor salvo com outro usuário, `$HOME` ou máquina responde "vivo"; sem resposta, também); o deploy reivindica a mesma
  reserva só enquanto cria o registro `running` e grava o `lastDeployId` (depois dele, o registro bloqueia as ações, e a
  retomada segue o mesmo registro). Quem não consegue a reserva recebe 409 `ENVIRONMENT_BUSY` ("Há uma ação deste
  ambiente em andamento…") e não executa; a liberação só apaga a reserva do próprio dono, uma falha ao liberar só vai
  para o log (o deploy segue e o `busy` do processo é limpo normalmente) e a reserva sem job de um processo que morreu
  vence sozinha (10 min na ação, acima do tempo máximo do comando; 2 min no início do deploy). Os logs só leem e não
  reservam; o toast de
  sucesso vem de `PORTAL_ACTION_SUCCESS` ("Ambiente derrubado" no Derrubar); tudo bloqueia durante um deploy. Com o servidor sem
  prontidão (OPE-241) as ações ficam paradas com um motivo neutro (`blockedReason`, "O servidor dos ambientes está
  indisponível no momento…", sem a chave nem a identidade) e a API responde 409 `ENVIRONMENT_SERVER_UNAVAILABLE`. Com o
  servidor trocado pelo dono e ainda não implantado (OPE-242), o motivo é "Há uma mudança de servidor pendente: o
  responsável precisa implantar pelo Opex" e Implantar responde 409 `ENVIRONMENT_SERVER_CHANGE_PENDING` (só o dono decide
  sobre os dados da origem). Falha do comando no servidor (`ENVIRONMENT_ACTION_FAILED`, cuja mensagem do dono traz a
  última linha da saída, com caminhos e arquivos do compose) chega ao cliente como 502 com texto neutro
  (`PORTAL_ACTION_FAILED`); o motivo fica no log do servidor. As ações rodam no servidor do ambiente. Resposta
  otimista no deploy (a linha vai para "Implantando") com reversão e toast em falha.
- **Tempo real**: cada `publishEnvironment` também publica `cliente-environments-updated` `{ id, change }`
  nos canais `private-client-{clientId}` dos clientes ativos vinculados ao repositório do ambiente, em todas as origens
  (`publishPortalEnvironment`: o repositório da central ou o `projectId`). Na exclusão, a central ou o `projectId` vêm do
  registro apagado; ao trocar o repositório no Editar, o de antes também é avisado (o ambiente some na hora do portal do
  cliente antigo). Ambiente sem vínculo não avisa ninguém, e o vínculo a um repositório removido do Opex (atual ou de
  antes) também não, como no acesso. O portal invalida as consultas dos ambientes (`usePortalEnvironmentsRealtime`).
  A leitura do disco (`publishEnvironment(null, "usage")`, OPE-265) publica `{ id: null, change: "usage" }` nos canais
  dos clientes ativos com algum ambiente vinculado (`publishPortalUsage`): o uso no card do cliente se atualiza sem
  esperar os 15 s, e a lista nunca espera a leitura do disco.
- **Agente Opex do portal**: grupo **Ambientes** (`client-tools/environments.ts`):
  `list_environments` (todos) e `deploy_environment`*, `start_environment`, `stop_environment`* (OPE-265, D9: a ação
  `down`), `restart_environment`* (admin; * = destrutiva, pede confirmação), pelos mesmos serviços do portal.

## Código

- `src/features/environments/`: `constants.ts`, `schemas.ts`, `types.ts`, `commands.ts`,
  `builder-commands.ts` e `builder-view.ts` (builder do servidor, puros), `server/builder.ts`,
  `hooks/useEnvironmentsBuilder.ts`, `components/builder/` (`BuilderCard`, `BuilderRow`, `BuilderFormDialog`,
  `BuilderConfirmDialog`),
  `compose-config.ts`, `pipeline.ts`, `view.ts`, `opex-format.ts`, `managed-compose.ts` (regras puras do compose
  gerenciado), `service-overrides.ts`, `override-yaml.ts` e `services-form.ts` (serviços do compose, puros),
  `hooks/useFormComposeRead.tsx`, `hooks/useEnvironmentEditor.ts`, `editor-sections.ts`, `environment-editor-layout.ts`,
  `components/editor/` (página Novo/Editar, OPE-211) e `components/services/` (editores dos campos), `server/compose-revisions.ts`, `hooks/useEnvironmentCompose.ts`, `components/` (tela do dono;
  `EnvironmentStatus.tsx` com o botão e os selos compartilhados com o portal), `hooks/`,
  `portal/` (página, linha e hooks do portal) e `server/` (`models`, `service`, `deploy`, `resume`,
  `hub`, `stream`, `forwards`, `registry`, `settings`, `opex-notice`, `portal`, `project-link` (OPE-264), `servers`, `ssh-client`, `ssh-runner`,
  `readiness`, `access` — executor e acesso por servidor, OPE-242 —, `code-transfer` — transferência do código).
- Outros servidores (OPE-242): `components/editor/ServerSection.tsx`, `components/servers/` (`ServerPicker`,
  `ServerEditorBody`, `ServerFormDialog`), `components/OriginCleanupChoice.tsx`, `components/DeployServerChangeDialog.tsx`,
  `OptionTabs.description` (`src/components/ui/option-tabs.tsx`), regras puras em `view.ts` (`groupByPlacement`,
  `placementLabel`, `moveWarning`, `originCleanupText`, `machineOptions({ remote })`) e `filters.ts`; rotas
  `servers/[id]/builder` e `servers/[id]/builder/actions`; migração `src/lib/db/migrations/copy-builder-to-opex-server.ts`.
- Servidores (OPE-241): `server-schemas.ts`, `server-view.ts`, `server-editor-sections.ts` (puros),
  `hooks/useEnvironmentServers.ts`, `hooks/useServerEditor.ts`, `components/servers/`; SSH puro em `src/lib/ssh/`
  (`private-key.ts` isomórfico, `fingerprint.ts`, `parse-key.ts`, `errors.ts`); compartilhados em
  `src/components/form-page/` (`FormStatusText`, `form-status.ts`, `FormNotice`, `FormPageSkeleton`,
  `form-page-layout.ts`, `useEditorSession`), `src/components/ui/` (`collapsible-block`, `steps-list`, `revealed-secret`,
  `ssh-key-field/`) e `src/components/ssh/HostKeyTrustPrompt.tsx`; migração `src/lib/db/migrations/seed-opex-environment-server.ts`.
- Rotas: `src/app/api/environments/**` (dono; builder do servidor em `builder/` e `builder/actions/`; servidores em
  `servers/`), `src/app/api/cliente/ambientes/**` (portal); páginas `src/app/(app)/ambientes/` (com `servidores/`) e
  `src/app/cliente/(portal)/ambientes/`.
- Integração: item em `APP_NAV`, tick no `runSchedulerTick` (`runEnvironmentsTick`), rotina
  `environments-registry-cleanup` (`catalog.ts` + `registerBuiltInJobs`), `runExclusiveBuild` na fila
  global do build (`agentic/server/build-queue.ts`), ferramentas no registro do Agente Opex do dono e do
  portal, `kind: "notice"` nas mensagens do Agente Opex (avisos de fim de deploy) e `readNdjson`
  (`src/lib/ndjson-client.ts`, log ao vivo do deploy).
- Dados: `environments` (com `serverId?` — ausente = Servidor do Opex —, `codeDelivery?` e `deployedOn.serverId`),
  `environment_deploys` (com `serverId`, `fromServerId`, `fromServerDestination` e `originCleanup`; TTL de
  90 dias), `environment_compose_versions` (revisões do compose gerenciado, sem TTL; saem ao apagar o ambiente),
  `environment_servers` (OPE-241; índice único parcial em `kind: "opex"`; `builder*` desde a OPE-242), `environments_state`
  (o `settings` e o `builder*` antigos só são lidos pelas migrações); auditoria `entidade: "Ambiente"` e `"Servidor"`.
- Testes: `__tests__/features/environments/` (`commands`, `deploy`, `resume`, `environments-ui`, `managed-compose`,
  `compose-revisions`, `compose-ui`, `service-overrides`, `editor-sections`, `environment-editor-ui`,
  `opex-tools`, `portal`, `portal-ui`, `project-link`, `portal-realtime` (cadeia real até o Pusher) e `adopt-dialog-ui` (OPE-264), `builder-commands`, `builder`, `builder-ui`, `ssh-runner`, `servers`,
  `seed-opex-server`, `environments-readiness`, `servers-ui`; OPE-242: `deploy-servers`, `remote-commands`,
  `code-transfer`, `environment-placement`, `list-servers`, `run-server-command`, `registry-cleanup`; reserva da fila em
  `__tests__/features/agentic/build-queue.test.ts`), `__tests__/lib/db/migrations/copy-builder-to-opex-server.test.ts`, `__tests__/lib/ssh/` (`private-key`, `ssh-errors`),
  `__tests__/components/ssh-key-field-ui.test.tsx` e `__tests__/helpers/ssh-keys.ts` (chaves geradas só para os testes),
  `__tests__/features/agentic/build-queue.test.ts` (`runExclusiveBuild` e a recriação pendente antes da
  próxima mesa), `__tests__/features/opex-agent/client-tools.test.ts` (grupo do portal).
