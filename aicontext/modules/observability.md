# Módulo: Observabilidade dos projetos (OPE-276)

Uso, erros e tempo dos projetos em produção, por versão, tarefa e épico, com o histórico guardado no Opex. Só o dono vê.
A medição em si é do módulo `telemetry.md`; aqui ficam a leitura, a consolidação e os vínculos.

Princípios que todo ajuste precisa manter:

- **Ausência não é zero.** Todo número vem com a amostra e a cobertura da coleta.
- **Cada operação tem uma fonte só.** Somar MongoDB e Prometheus contaria em dobro.
- **Hipótese não entra em total.** Só o vínculo confirmado pelo dono conta para uma tarefa ou épico.
- **Pedido fora do escopo é recusado**, nunca reduzido em silêncio.

## Fontes

| Fonte | O que dá | Onde fica o histórico |
|---|---|---|
| MongoDB (`telemetry_rollups`) | Operações do SDK, hoje só no Opex | Na própria coleção, 400 dias |
| Prometheus | Métricas próprias de cada projeto (mapeadas no cadastro) e as do SDK nos demais projetos | `observability_hours`; o Prometheus guarda 15 dias ou 6 GiB |
| Umami | Páginas vistas e eventos | No Umami |
| GitHub | Commits entre duas versões | `observability_diffs` |

- `app_operation_*` do Opex também chega ao Prometheus, mas a rotina nunca a consulta para ele: a fonte dessas operações é o
  MongoDB. Nos demais projetos ela é lida do Prometheus, sem mapeamento (ver "SDK sem mapeamento").
- **Ações do produto** (`operation`) e **chamadas HTTP** (`request`) medem o mesmo uso por ângulos diferentes. Aparecem lado a
  lado e nunca são somadas.
- Só a produção tem alvo no Prometheus. Prévia e desenvolvimento mostram as operações do SDK, com cobertura desconhecida.

## Cadastro dos projetos (OPE-283)

Projetos e mapeamentos ficam na coleção `observability_projects` e são editados em `/observabilidade`. Não há lista no código. A
tela, a rotina, a cobertura da telemetria, os vínculos, o épico, os agentes e o MCP leem o mesmo cadastro, por
`server/registry.ts`: um `ObservedProject` por requisição, sem cache, então a edição vale na leitura seguinte.

- **Identificador** (`_id`): a label `project` do Prometheus, que não muda. Só se cadastra um alvo que o Prometheus já coleta; com
  ele fora do ar, valem os últimos alvos vistos. Alvo sem cadastro aparece na lista com "Cadastrar".
- **Site do Umami**: a leitura usa só o ID. Nome e domínio são para exibição e se atualizam sozinhos: renomear o domínio não perde
  as visitas, e uma falha da fonte não apaga o vínculo. `websiteHint` é o domínio que a rotina procura enquanto não há ID; só a
  migração o preenche.
- **Ambiente**: dá as versões. Ao trocar, entram a versão no ar e os deploys seguintes (`environmentSince`).
- **Repositório**: dá as entregas. Ao trocar, só as comparações que falharam são refeitas.
- Sem site, ambiente ou repositório o projeto funciona, e o card e a página dizem o que falta.

**Mapeamento.** Cada grupo tem um contador, o rótulo que separa as operações, a origem do resultado (rótulo, métrica de falhas ou
não informado), o significado de cada valor e o tempo (histograma, soma das durações ou nenhum).

- **Uma mudança vale do início da hora corrente em diante**, que nunca está consolidada. Cada hora é lida com o mapeamento vigente
  nela (`mappings[].effectiveFrom`), inclusive quando a rotina a refaz. Várias edições na mesma hora valem como uma. O período que
  cruza a mudança traz a lacuna `mapping`, com a data.
- **Nomes e funcionalidades são só exibição**: valem para todo o histórico e não criam versão.
- **O id do grupo** é gerado no servidor, não muda e não é reutilizado: as operações gravadas são `grupo.valor`, e os vínculos
  dependem dele.
- Valor de operação sem nome aparece com o próprio nome. Valor de resultado sem significado conta como erro não identificado e
  aparece destacado na edição.
- Um contador de segundos (`..._seconds_total`) é tratado como soma das durações, e não como uso.

**SDK sem mapeamento.** A rotina detecta `app_operation_*` e grava `sdk.since`: a métrica só passa a ser esperada dali em diante.
As operações entram no grupo reservado `sdk`. `app_operation_*` e `telemetry_*` não são oferecidas na tela e são recusadas num
mapeamento. Com amostragem abaixo de 100%, `count` é o que foi medido e `estimated`, o total corrigido por
`telemetry_sample_ratio`.

**Validação** (`project-schemas.ts` e `logic/groups.ts`), igual na tela, na API e nas ferramentas:

- Schema estrito: só nomes de métricas e de rótulos. Não existe campo de consulta, e um campo a mais é recusado.
- Métrica nova ou alterada precisa existir no projeto, com o tipo e os rótulos certos. Uma já salva que deixou de ser exposta gera
  aviso, sem bloquear.
- Até 12 grupos e 100 valores por rótulo. O mesmo contador não entra em dois grupos. As faixas vêm do Prometheus.
- Com o Prometheus fora do ar, nome, site, ambiente e repositório podem ser salvos; o mapeamento, não.
- Métrica salva que sumiu não aceita rótulo novo: não há como conferi-lo.
- Editar, arquivar e restaurar exigem a `version` lida; se alguém salvou depois, a resposta é 409.
- A primeira consolidação marca `historyAt` no cadastro, na versão que leu. Sem a marca, o mapeamento novo vale desde o início dos
  dados; com ela, da hora corrente em diante. As duas gravações disputam o mesmo documento, então nunca se misturam.
- Trocar o repositório guarda o anterior em `pastRepositories`: as versões publicadas a partir dele continuam com as entregas de lá.
  Uma tarefa só mergeada no anterior, sem publicação neste projeto, não vira entrega nem opção dos filtros, salvo com vínculo confirmado.
- **Prévia**: ela usa o banco da produção, então a mudança de mapeamento de um projeto já cadastrado é recusada. O resto funciona.

**Conferência** (`server/project-check.ts`): mostra o que cada fonte devolve nas últimas 24 h, com amostra e o que falta. Usa a
leitura da rotina e não grava nada. Cada fonte falha em separado.

**Arquivar**: a rotina fecha as horas até ali e para. O histórico e os vínculos ficam, só para leitura. O período arquivado vira a
lacuna `archived` e não é preenchido ao restaurar, mesmo que o Prometheus ainda tenha os dados. As visitas do Umami nesse período
também ficam fora dos totais. O Opex não pode ser arquivado,
porque a saúde do painel depende dele.

**Agentes e MCP do dono** editam pelos mesmos serviços: `get_observability_project`, `list_observability_sources`,
`check_observability_project`, `create_observability_project`, `update_observability_project`, `restore_observability_project` e
`archive_observability_project` (destrutiva). As quatro que gravam pedem confirmação no chat e, por token de sistema, exigem
`mcp:owner:destructive`. O portal e o MCP por concessão não têm nenhuma delas. A auditoria registra se a mudança veio da tela, de um
agente ou de um token.

**Migração** (`seed-observability-projects`): cria os oito projetos que ficavam no código, com os mesmos ids de grupo, e não altera
um que já exista. `seed-observability-projects.data.ts` é uma cópia congelada: mudá-la não chega a quem já migrou.

## Consolidação (rotina `observability-rollup`, 15 min)

`server/consolidate.ts`, nesta ordem:

1. Copia as versões: `telemetry_releases` no Opex, deploys com sucesso dos Ambientes nos demais.
2. Registra a primeira e a última medição de cada operação e a versão em que ela apareceu.
3. Verifica o site de cada projeto no Umami (pelo ID), o alvo no Prometheus e se ele já publica as métricas do SDK.
4. Fecha as horas pendentes, 5 min depois do fim de cada uma, e refaz as 2 últimas.
5. Compara no GitHub os commits de cada troca de versão. Uma falha é repetida depois, com espera crescente.

- Uma hora é um documento só. Com deploy no meio, ela tem um trecho por versão (`segments`), divididos no instante da troca.
- O `_id` é `projeto|ambiente|hora`. Rodar de novo, ou em duas instâncias, substitui e nunca soma. Como os trechos são trocados
  juntos, quem lê durante a gravação vê a divisão antiga ou a nova, nunca as duas.
- `coverage` é a fração de coletas recebidas, descontadas as métricas esperadas que não apareceram (`missing`). Contador exposto
  e parado volta com aumento zero, e isso comprova a falta de uso; sem série nenhuma, é falta de coleta.
- A hora só conta como consolidada depois de gravada. Um documento recusado pelo schema derruba a gravação
  (`throwOnValidationError`): `consolidatedUntil` não avança e a leitura continua no Prometheus.
- Hora sem coleta é gravada com zero. Se o Prometheus for recriado, uma hora vazia não substitui a que já tinha dados.
- O que o Prometheus apagou antes da consolidação vira lacuna em `observability_state.gaps`.
- Na prévia o agendador não roda (ver `deployment.md`): ela mostra o histórico gravado pela produção.

A leitura usa as horas fechadas e completa com o Prometheus **a partir da última hora consolidada**, até 48 h. Sem sobreposição,
o total não muda quando uma hora é fechada.

**Gravação confirmada das ações do produto.** O corte é o `savedUntil` de `telemetry_flushes`, que só avança quando todos os
contadores entram (ver `telemetry.md`). Tempo decorrido e `lastAt` não servem: numa falha, total ou parcial, os contadores voltam
para a memória enquanto as ocorrências, gravadas à parte, já aparecem em Evidências. Com mais de 1 min de atraso
(`SDK_DELAY_MS`), o trecho vira lacuna e a cobertura das ações deixa de ser "Coleta completa" ou "Sem uso". Um ambiente sem esse
registro usa a última gravação conhecida.

- **Reinício**: o trecho entre o último corte e o início do processo novo fica em `telemetry_losses`, porque contadores na memória
  podem ter se perdido. O corte volta a avançar, mas o trecho continua como lacuna, também em Evidências, e a cobertura das ações
  nele é parcial (ou desconhecida, sem medições). Todo deploy deixa um trecho desses, em geral curto.
- **Horários das lacunas**: trechos e mensagens são recortados pelo período da consulta. Um corte ou um reinício anterior a ele não
  mostra o próprio horário, que pode estar fora da concessão.
- **Gravação parcial**: o agregado da hora não separa o que entrou depois do corte. O ponto que já soma algo assim vem com
  `beyondCut: true` e coleta parcial, mesmo com menos de 1 min de atraso, e a tela avisa em vez de abrir um intervalo que omitiria
  o que ele conta.

## Números

- **Taxa de erro** = erros ÷ (concluídas + erros). Canceladas ficam à parte. A tela mostra sempre a base ("3 de 120").
- **Sem resultado** (`unclassified`): o projeto conta o uso, mas não diz se deu certo. Entra no total e fica fora da taxa. Com
  tudo assim, a tela mostra "sem resultado informado", nunca 0%. Vale para contador sem `outcome` nem `outcomeLabel` no
  mapeamento e para operação cuja série de falhas não apareceu.
- **Os totais são por hora cheia.** A hora cortada pelo começo ou pelo fim do período fica de fora e vira lacuna; a corrente
  entra quando o período vai até agora. Sem nenhuma hora cheia, a resposta vem sem totais, com a lacuna `no_full_hour`, e a tela
  diz isso no lugar de "sem medições". As ocorrências têm horário exato e usam o período exato.
- **p50 e p95** saem das faixas somadas do histograma, nunca da média de percentis. Exigem 20 e 100 medições e aparecem como
  faixa ("até 250 ms", "acima de 10 s"). Sem histograma, ou com faixas diferentes no período, só a média.
- `increase` do Prometheus é aproximado: a resposta traz `approximate`.

| Cobertura | Significado |
|---|---|
| `ok` | Pelo menos 90% das coletas, com medições |
| `unused` | Sem medições, com o zero comprovado no período inteiro (até 2 min sem coleta por trecho) |
| `partial` | Menos de 90% das coletas, ou nenhuma medição e alguma parte sem coleta ou sem a métrica esperada |
| `uncollected` | Nenhuma coleta |
| `expired` | Os dados foram apagados antes de serem guardados |
| `unknown` | O ambiente não tem como comprovar a coleta |

**Comparação** (`logic/compare.ts`): valores dos dois lados, diferença e intervalo de confiança da taxa de erro. O veredito é
"Piorou", "Melhorou" ou "Inconclusivo", nunca "estável". Com menos de 30 medições em um lado é sempre inconclusivo. Avisa também
volumes mais de 5 vezes diferentes, cobertura abaixo de 90% e amostragens diferentes. Entre versões, cada lado usa só o tempo em
que ela esteve no ar no período, e os filtros de versão, tarefa e épico escolhem só as operações. Entre períodos, todos os filtros
valem nos dois lados.

## Versões, entregas e vínculos

- A entrega está numa versão quando o commit do merge está entre os que a troca trouxe. Um rollback a retira; publicar de novo a
  devolve. Troca não conferida no GitHub aparece como "não conferida", não como "sem entregas".
- Os merges vêm de `task_deliveries` e, nas tarefas avulsas, do PR da mesa.
- **Hipótese**: a operação foi medida pela primeira vez na versão que trouxe a entrega. É calculada na leitura, não é gravada, e
  diz quantas outras entregas vieram junto.
- **Confirmar, recusar e desfazer** são só do dono, pela tela (`operation_links`, com histórico e auditoria). Recusada não volta
  como hipótese. Nenhum agente tem ferramenta para isso. Num projeto arquivado, os vínculos ficam só para leitura.
- O filtro de tarefa ou épico vira um conjunto de operações confirmadas e das versões em que a entrega esteve no ar. A soma é
  sobre esse conjunto: operação dividida por duas entregas conta uma vez.

## Contrato de leitura (D26)

`runObservabilityRead(entrada, escopo)` (`server/contract.ts`) é o único caminho da tela, das ferramentas dos agentes e do MCP.
Consultas: `projects`, `overview`, `series`, `operations`, `compare`, `evidence` e `associations`. A entrada é
`observabilityReadSchema`: não há PromQL, nome de métrica nem consulta livre.

A resposta traz id da evidência (`obs_…`, igual para a mesma pergunta e janela em qualquer porta), unidade, janela com fuso,
amostra e amostragem por camada, cobertura, situação das fontes e lacunas (`gaps`). `evidence` e `associations` devolvem uma
página por vez (`page`, com `total` e `pageSize`), cortada no banco, inclusive as hipóteses (`server/hypotheses.ts`). As associações vêm como hipóteses, confirmadas e recusadas,
cada grupo por operação, com as 10 decisões mais recentes de cada uma.

| Quem | Escopo | Período máximo |
|---|---|---|
| Tela | `owner` | 400 dias |
| Agente Opex e Maddox do dono | `agent`, ferramenta `read_observability` | 90 dias |
| Sessão do OpenCode no host | `grant`, pelo MCP | 90 dias, dentro da concessão |

O escopo é montado no servidor e nunca vem da entrada. Outros limites: 400 pontos, 100 operações, 50 itens por página, 50 trocas
de versão, 10 s por consulta e 2 consultas simultâneas ao Prometheus.

Numa concessão:

- Os limites do período são exatos. O pedido é conferido antes de qualquer arredondamento.
- `compare` entre períodos exige os dois lados dentro do acesso, mesmo quando o trecho não tem hora cheia e a resposta vem sem
  totais.
- `projects` também segue o ambiente e o período: a versão mostrada é a que esteve no ar dentro dele, e uma verificação de fora
  aparece como "não verificado". Sem `environment`, vale a produção ou, se o acesso não a inclui, o primeiro ambiente dele.

**MCP** (`POST /api/observability/mcp`, fora da guarda de sessão): exige `Authorization: Bearer obs_<id>.<segredo>`.
`issueObservabilityGrant` cria a concessão com projetos, ambientes, período e validade (até 24 h) e devolve o segredo uma única
vez; o banco guarda só o hash. `revokeObservabilityGrant` a encerra. Sem concessão válida, 401; fora dela, `OUT_OF_SCOPE`. Quem
emite é o Agente Prognóstico, uma por análise no host, e o segredo também autentica o MCP temporário dela (ver
`modules/prognostic-agent.md`). O acompanhamento contínuo lê pelo mesmo contrato, dentro do servidor, sem emitir concessão.

## Ocorrências

`src/lib/telemetry/evidence.ts` guarda erros e operações a partir de 2,5 s, só no Opex. Vêm do SDK (`onMeasurement`) e das rotas
(`startApiMeasurement`).

- Só valores fechados: operação, tipo do erro, status, duração, versão e `ref`. Sem mensagem, URL, id ou conteúdo.
- `ref` localiza a linha no log do servidor ("API error" ou "API occurrence"). Pedido recusado (4xx) rápido não tem `ref`.
- Até 200 por hora e ambiente, 100 delas de pedidos recusados. Expiram em 30 dias.

## O painel não se mede

Cada tipo de consulta tem a própria operação (`observability.<consulta>.read`), para uma lenta não sumir na média das leves. Elas e
`observability.detail.open` ficam fora dos totais do Opex e aparecem em "Saúde do painel", uma linha por tipo.
`/api/observability/*` não entra em `opex_api_*` nem nas ocorrências, e a página não vai ao Umami. Os filtros usam rota própria
porque `GET /api/tasks` contaria como `tasks.list.read`.

## Telas

- `/observabilidade` (Configurações › Observabilidade): projetos ativos ou arquivados (aba na URL), com Prometheus, Umami,
  instrumentação, coleta e versões e entregas em separado, e "Adicionar projeto".
- `/observabilidade/projetos/novo` e `/observabilidade/[projeto]/editar`: formulário com Projeto, Fontes, Métricas e Conferência
  (`components/project-editor/`, estado em `hooks/useProjectEditor.ts`). Ao escolher o alvo, o Opex sugere o resto
  (`logic/suggest.ts`), marcado como "Sugerido"; nada é gravado sem o dono salvar. Uma fonte fora do ar não apaga o que foi
  preenchido. Se o projeto mudar em outra aba ou por um agente, aparece o aviso para recarregar ou manter.
  Manter refaz só as mudanças desta tela sobre o cadastro atual, grupo a grupo (`rebaseProject`); no mesmo grupo, vale a desta tela, e um aviso aponta a métrica.
- Nenhuma rota fixa fica ao lado de `[projeto]` (tela) ou `projects/[id]` (API): a label pode ser qualquer palavra, como "novo".
- `/observabilidade/[projeto]`: Visão geral, Operações, Comparar, Evidências e Associações. Filtros e aba ficam na URL.
- **Período** (`PeriodFilter`): até agora (`?periodo=`) ou um intervalo (`?de=&ate=`, ISO), que vale em todas as abas e no
  detalhe. Clicar num ponto do gráfico, ou arrastar sobre ele, preenche o intervalo e mantém os outros filtros; escolher um período pronto o desfaz.
  Cada ponto da série traz `until`, o fim do que ele mediu, e o intervalo termina ali: nunca traz o que ainda não estava no
  gráfico. Na hora corrente, as chamadas HTTP vão até o último minuto inteiro lido do Prometheus, e as ações do
  produto, até a última gravação confirmada (`savedUntil` de `telemetry_flushes`). Um ponto ainda sem medições, ou com `beyondCut`, avisa em vez de abrir o intervalo.
  Os campos usam o fuso das medições, e não o do navegador. O gesto é o `onSelectRange` dos gráficos compartilhados
  (`src/components/metrics/charts/use-range-selection.tsx`).
- **Detalhe da operação**: painel sobre a página (`?detalhe=`), com entrada própria no histórico; o Voltar do navegador o fecha.
- **Tarefa do dono**: aba "Observabilidade", passada por `extraTabs` do `TaskDetailTabs`. O portal usa as mesmas abas sem ela.
  Aberta pelo painel, a tarefa mostra "Voltar à observabilidade" (`?voltar=`: `safeReturnPath` só aceita endereços do painel, do grafo
  de um épico e do relatório de uma análise, e o texto do link muda com a origem).
- **Épico**: botão "Observabilidade", com o épico já filtrado.
- Confirmar e recusar têm resposta otimista, com reversão e aviso na falha.

## APIs (só o dono, menos o MCP)

| Rota | Uso |
|---|---|
| `POST /api/observability/read` | Contrato de leitura |
| `PUT /api/observability/links` | Confirmar, recusar ou desfazer (`state: null`) |
| `GET /api/observability/options` | Opções dos filtros |
| `GET /api/observability/health` | Saúde do painel |
| `GET /api/observability/tasks/[id]` | Aba da tarefa |
| `GET` e `POST /api/observability/projects` | Listar e cadastrar projetos |
| `GET` e `PUT /api/observability/projects/[id]` | Ler e editar o cadastro |
| `POST /api/observability/projects/[id]/archive` e `/restore` | Arquivar e restaurar |
| `POST /api/observability/check` | Conferência, sem gravar |
| `GET /api/observability/sources` | Alvos, sites, ambientes, repositórios e métricas de um projeto |
| `POST /api/observability/mcp` | MCP, só com concessão |

Tempo real em `private-app`: `observability-updated` (`{ project, part: "hours" | "releases" | "links" | "project" }`). A parte
`project` (cadastro) também atualiza a cobertura da telemetria e o épico.

## Coleções (`src/lib/db/models/Observability.ts`)

| Coleção | Conteúdo | Retenção |
|---|---|---|
| `observability_projects` | Cadastro, versões do mapeamento e períodos arquivados | Sem expiração |
| `observability_hours` | Horas fechadas do Prometheus, com um trecho por versão | 400 dias |
| `observability_releases` | Versões e quando entraram no ar | 400 dias |
| `observability_diffs` | Commits de cada troca de versão | 400 dias |
| `observability_operations` | Primeira e última medição de cada operação | 400 dias depois da última |
| `observability_evidence` | Ocorrências | 30 dias |
| `observability_state` | Andamento, lacunas e situação das fontes | Sem expiração |
| `observability_grants` | Concessões do MCP | Até vencer |
| `operation_links` | Decisões do dono | Sem expiração |

## Limites conhecidos

- Sete dos oito projetos migrados ainda não usam o SDK: mostram só as métricas que já expõem. Grimfight conta requisições sem o
  resultado; Fomia e Engramind não têm histograma.
- O histórico começa com o que o Prometheus ainda guardava na primeira execução da rotina.
- Projeto sem deploy registrado nos Ambientes aparece sem versões.
- Corrigir um significado errado vale da hora da correção em diante: as horas já consolidadas não são refeitas.
- Mudar o nome de uma métrica no projeto exige trocá-la no cadastro; até lá o período dela aparece sem coleta, com o nome
  da métrica que falta.
- Um contador que só passa a existir no primeiro uso também aparece como falta de coleta até lá: não há como distinguir os casos.

## Testes

`__tests__/features/observability/`: `logic` (regras puras), `consolidation` (rotina, versões e entregas), `contract` (leitura,
vínculos, ocorrências, concessões e MCP), `registry` (cadastro, versões do mapeamento, arquivamento, SDK e conferência),
`registry-tools` (ferramentas dos agentes), `project-editor` (formulário), `screen` (telas com os hooks reais) e `series-charts` (escolha do intervalo no gráfico). `__tests__/helpers/observability.ts` simula o
Prometheus por eventos no tempo: os totais saem da mesma conta da fonte real. A migração é testada em
`__tests__/lib/db/migrations/seed-observability-projects.test.ts`. A captura nas rotas fica em
`__tests__/lib/telemetry/metrics.test.ts`, e os leitores do Prometheus e do Umami são testados na lib.
