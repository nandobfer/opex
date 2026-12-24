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
| Prometheus | Métricas próprias de cada projeto (`PROJECT_METRICS`) | `observability_hours`; o Prometheus guarda 15 dias ou 6 GiB |
| Umami | Páginas vistas e eventos | No Umami |
| GitHub | Commits entre duas versões | `observability_diffs` |

- `app_operation_*` também chega ao Prometheus, mas não está em `PROJECT_METRICS`: a fonte dessas operações é o MongoDB.
- **Ações do produto** (`operation`) e **chamadas HTTP** (`request`) medem o mesmo uso por ângulos diferentes. Aparecem lado a
  lado e nunca são somadas.
- Só a produção tem alvo no Prometheus. Prévia e desenvolvimento mostram as operações do SDK, com cobertura desconhecida.

**Métrica nova de um projeto:** declare em `src/features/observability/project-metrics.ts` o nome, a label da operação, o
significado de cada resultado e os limites do histograma. Valor de label fora do mapa aparece com o próprio nome. Um alvo do
Prometheus sem mapa aparece na lista de projetos, sem página.

## Consolidação (rotina `observability-rollup`, 15 min)

`server/consolidate.ts`, nesta ordem:

1. Copia as versões: `telemetry_releases` no Opex, deploys com sucesso dos Ambientes nos demais.
2. Registra a primeira e a última medição de cada operação e a versão em que ela apareceu.
3. Verifica o site de cada projeto no Umami e o alvo no Prometheus.
4. Fecha as horas pendentes, 5 min depois do fim de cada uma, e refaz as 2 últimas.
5. Compara no GitHub os commits de cada troca de versão. Uma falha é repetida depois, com espera crescente.

- Uma hora com deploy é dividida no instante da troca, um documento por versão.
- O `_id` é `projeto|ambiente|início`. Rodar de novo, ou em duas instâncias, substitui e nunca soma.
- `coverage` é a fração de coletas recebidas. Hora sem coleta é gravada com zero. Se o Prometheus for recriado, uma hora vazia
  não substitui a que já tinha dados.
- O que o Prometheus apagou antes da consolidação vira lacuna em `observability_state.gaps`.
- Na prévia o agendador não roda (ver `deployment.md`): ela mostra o histórico gravado pela produção.

A leitura usa as horas fechadas e completa com o Prometheus **a partir da última hora consolidada**, até 48 h. Sem sobreposição,
o total não muda quando uma hora é fechada.

## Números

- **Taxa de erro** = erros ÷ (concluídas + erros). Canceladas ficam à parte. A tela mostra sempre a base ("3 de 120").
- **p50 e p95** saem das faixas somadas do histograma, nunca da média de percentis. Exigem 20 e 100 medições e aparecem como
  faixa ("até 250 ms", "acima de 10 s"). Sem histograma, ou com faixas diferentes no período, só a média.
- `increase` do Prometheus é aproximado: a resposta traz `approximate`.

| Cobertura | Significado |
|---|---|
| `ok` | Coleta completa, com medições |
| `unused` | Coleta completa, sem medições |
| `partial` | Faltaram coletas (menos de 90%) |
| `uncollected` | Nenhuma coleta |
| `expired` | Os dados foram apagados antes de serem guardados |
| `unknown` | O ambiente não tem como comprovar a coleta |

**Comparação** (`logic/compare.ts`): valores dos dois lados, diferença e intervalo de confiança da taxa de erro. O veredito é
"Piorou", "Melhorou" ou "Inconclusivo", nunca "estável". Com menos de 30 medições em um lado é sempre inconclusivo. Avisa também
volumes mais de 5 vezes diferentes, cobertura abaixo de 90% e amostragens diferentes. Entre versões, cada lado usa só o tempo em
que ela esteve no ar no período.

## Versões, entregas e vínculos

- A entrega está numa versão quando o commit do merge está entre os que a troca trouxe. Um rollback a retira; publicar de novo a
  devolve. Troca não conferida no GitHub aparece como "não conferida", não como "sem entregas".
- Os merges vêm de `task_deliveries` e, nas tarefas avulsas, do PR da mesa.
- **Hipótese**: a operação foi medida pela primeira vez na versão que trouxe a entrega. É calculada na leitura, não é gravada, e
  diz quantas outras entregas vieram junto.
- **Confirmar, recusar e desfazer** são só do dono, pela tela (`operation_links`, com histórico e auditoria). Recusada não volta
  como hipótese. Nenhum agente tem ferramenta para isso.
- O filtro de tarefa ou épico vira um conjunto de operações confirmadas e das versões em que a entrega esteve no ar. A soma é
  sobre esse conjunto: operação dividida por duas entregas conta uma vez.

## Contrato de leitura (D26)

`runObservabilityRead(entrada, escopo)` (`server/contract.ts`) é o único caminho da tela, das ferramentas dos agentes e do MCP.
Consultas: `projects`, `overview`, `series`, `operations`, `compare`, `evidence` e `associations`. A entrada é
`observabilityReadSchema`: não há PromQL, nome de métrica nem consulta livre.

A resposta traz id da evidência (`obs_…`, igual para a mesma pergunta e janela em qualquer porta), unidade, janela com fuso,
amostra e amostragem por camada, cobertura, situação das fontes e lacunas (`gaps`).

| Quem | Escopo | Período máximo |
|---|---|---|
| Tela | `owner` | 400 dias |
| Agente Opex e Maddox do dono | `agent`, ferramenta `read_observability` | 90 dias |
| Sessão do OpenCode no host | `grant`, pelo MCP | 90 dias, dentro da concessão |

O escopo é montado no servidor e nunca vem da entrada. Outros limites: 400 pontos, 100 operações, 50 ocorrências por página, 10 s
por consulta e 2 consultas simultâneas ao Prometheus.

**MCP** (`POST /api/observability/mcp`, fora da guarda de sessão): exige `Authorization: Bearer obs_<id>.<segredo>`.
`issueObservabilityGrant` cria a concessão com projetos, ambientes, período e validade (até 24 h) e devolve o segredo uma única
vez; o banco guarda só o hash. `revokeObservabilityGrant` a encerra. Sem concessão válida, 401; fora dela, `OUT_OF_SCOPE`. Ainda
não há quem emita concessões: isso é do Agente Prognóstico (E06 do épico OPE-271).

## Ocorrências

`src/lib/telemetry/evidence.ts` guarda erros e operações a partir de 2,5 s, só no Opex. Vêm do SDK (`onMeasurement`) e das rotas
(`startApiMeasurement`).

- Só valores fechados: operação, tipo do erro, status, duração, versão e `ref`. Sem mensagem, URL, id ou conteúdo.
- `ref` localiza a linha no log do servidor ("API error" ou "API occurrence"). Pedido recusado (4xx) rápido não tem `ref`.
- Até 200 por hora e ambiente, 100 delas de pedidos recusados. Expiram em 30 dias.

## O painel não se mede

`observability.read` e `observability.detail.open` ficam fora dos totais do Opex e aparecem em "Saúde do painel".
`/api/observability/*` não entra em `opex_api_*` nem nas ocorrências, e a página não vai ao Umami. Os filtros usam rota própria
porque `GET /api/tasks` contaria como `tasks.list.read`.

## Telas

- `/observabilidade` (Configurações › Observabilidade): projetos, com Prometheus, Umami, instrumentação e coleta em separado.
- `/observabilidade/[projeto]`: Visão geral, Operações, Comparar, Evidências e Associações. Filtros e aba ficam na URL.
- **Detalhe da operação**: painel sobre a página (`?detalhe=`), com entrada própria no histórico; o Voltar do navegador o fecha.
- **Tarefa do dono**: aba "Observabilidade", passada por `extraTabs` do `TaskDetailTabs`. O portal usa as mesmas abas sem ela.
  Aberta pelo painel, a tarefa mostra "Voltar à observabilidade" (`?voltar=`, só endereços do painel: `safeReturnPath`).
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
| `POST /api/observability/mcp` | MCP, só com concessão |

Tempo real em `private-app`: `observability-updated` (`{ project, part: "hours" | "releases" | "links" }`).

## Coleções (`src/lib/db/models/Observability.ts`)

| Coleção | Conteúdo | Retenção |
|---|---|---|
| `observability_hours` | Horas fechadas do Prometheus, por versão | 400 dias |
| `observability_releases` | Versões e quando entraram no ar | 400 dias |
| `observability_diffs` | Commits de cada troca de versão | 400 dias |
| `observability_operations` | Primeira e última medição de cada operação | 400 dias depois da última |
| `observability_evidence` | Ocorrências | 30 dias |
| `observability_state` | Andamento, lacunas e situação das fontes | Sem expiração |
| `observability_grants` | Concessões do MCP | Até vencer |
| `operation_links` | Decisões do dono | Sem expiração |

## Limites conhecidos

- Sete dos oito projetos ainda não usam o SDK: mostram só as métricas que já expõem. Grimfight conta requisições sem o
  resultado; Fomia e Engramind não têm histograma.
- O histórico começa com o que o Prometheus ainda guardava na primeira execução da rotina.
- Projeto sem deploy registrado nos Ambientes aparece sem versões.
- Mudar o nome de uma métrica no projeto exige atualizar `PROJECT_METRICS`; até lá as operações dela somem do painel.

## Testes

`__tests__/features/observability/`: `logic` (regras puras), `consolidation` (rotina, versões e entregas), `contract` (leitura,
vínculos, ocorrências, concessões e MCP) e `screen` (telas com os hooks reais). `__tests__/helpers/observability.ts` simula o
Prometheus por eventos no tempo: os totais saem da mesma conta da fonte real. A captura nas rotas fica em
`__tests__/lib/telemetry/metrics.test.ts`, e os leitores do Prometheus e do Umami são testados na lib.
