# Módulo: Telemetria (OPE-275)

Mede uso, erros e tempo das operações do Opex, no navegador e no servidor, com o SDK `@nandobfer/integracoes/telemetria`
(≥ 0.30.3, `docs/telemetria.md` da lib). O Opex é o piloto do SDK. A coleta nunca impede nem atrasa a ação medida.

Três coisas diferentes, que a tela nunca mistura: **cadastro** (o projeto tem alvo no Prometheus ou site no Umami),
**instrumentação** (a versão publicada usa o SDK) e **coleta efetiva** (chegaram sinais). Cadastro não comprova coleta.

## Caminho dos sinais

| Destino | O que recebe | Ambientes |
|---|---|---|
| MongoDB (`telemetry_rollups`) | Resumos por hora, com versão e build | Todos os ligados |
| Prometheus | Totais desde o início do processo, lidos em `:9464/metrics` (ver `deployment.md`) | Produção |
| Umami | Páginas e eventos de produto (ver `layout.md`) | Produção |

O navegador envia lotes a `POST /api/telemetry`; o servidor valida, soma na memória e grava a cada 15 s. O navegador nunca
fala com o Prometheus.

## Operações medidas (`src/features/telemetry/catalog.ts`)

| Operação | Onde | Início e fim | Evento no Umami |
|---|---|---|---|
| `tasks.list.open` | Navegador | Da entrada em `/tarefas` até a lista aparecer | — |
| `tasks.list.read` | Servidor | `GET /api/tasks` | — |
| `tasks.list.filter` | Navegador | Da mudança do filtro até a lista atualizar | `task_filter_apply` (só quando termina com `ok`) |
| `observability.<consulta>.read` | Servidor | Consulta do painel ou de um agente, uma operação por tipo (`OBSERVABILITY_QUERIES`) | — |
| `observability.detail.open` | Navegador | Do clique na operação até o detalhe aparecer | — |
| `epics.health.open` | Navegador | Da troca para o modo Saúde até a saúde aparecer nos cartões | `epic_health_open` |
| `epics.health.read` | Servidor | Consulta da saúde de um épico | — |
| `prognostic.findings.open` | Navegador | Da abertura da aba Saúde de uma entrega até os achados aparecerem | `prognostic_findings_open` |
| `prognostic.proposal.convert` | Servidor | Criação da tarefa e da issue de uma proposta aprovada; a nova tentativa conta de novo | — |
| `prognostic.monitor.check` | Servidor | Conferência de um épico acompanhado (agenda, cobrança, orçamento e dados), sem IA | — |
| `prognostic.cycle.compare` | Servidor | Leitura do período depois de cada correção, sem IA | — |

- Métrica única `app_operation_duration_seconds` (histograma, em segundos; a contagem dá o total), com labels fechadas
  `feature`, `operation`, `side`, `outcome` (`ok`, `error`, `cancelled`) e `error_type`. Versão, commit, id, URL e texto nunca
  viram label.
- As operações do navegador também somam em `app_operation_release_total`, com `operation`, `outcome` e `release_age`: quantas
  versões a aba está atrás do servidor (`0` a `5`, ou `other` quando não dá para saber).
- **Filtro** (`useTaskListTelemetry`): a busca conta uma vez, 600 ms depois da última tecla. "Mostrar arquivadas" espera a
  consulta ao servidor; os outros filtros rodam no navegador. Restaurar filtros salvos, ordenar, trocar de visualização ou
  repetir o mesmo valor não conta. O valor pesquisado ou escolhido nunca sai da tela.
- A medição fica **fora** do atualizador passado ao `setState`: o React pode executá-lo duas vezes.
- Entrar em Tarefas pela visualização Épicos não mede a abertura da lista. Sair antes de a lista aparecer é `cancelled`.

**Operação nova:** declare no catálogo e use `useTelemetry()` (navegador) ou `telemetry.measure`/`telemetry.start` de
`src/lib/telemetry/server.ts` (servidor). Ela aparece sozinha no diagnóstico e na observabilidade.

Erros e operações a partir de 2,5 s também viram ocorrências (`onMeasurement`). O histórico por versão, tarefa e épico fica em
`observability.md`.

## Ligar, desligar e amostrar

- Um interruptor por ambiente, porque a prévia usa o mesmo banco da produção: `productionEnabled` (nasce ligado),
  `previewEnabled` e `developmentEnabled` (nascem desligados). O ambiente vem de `telemetryEnvironment()`
  (`src/lib/telemetry/production.ts`): prévia com `OPEX_PREVIEW=1`, produção só com o override de deploy, senão desenvolvimento.
- Não exige reiniciar. Cada processo relê a configuração salva a cada 15 s, sem o cache de 30 s da central.
- **Amostragem** (`samplePercent`, 100% de fábrica): um sorteio por interação, igual para métrica, erro e evento do Umami. A
  tela mostra o recebido e o total estimado.
- Desligada em produção, `/metrics` responde só `telemetry_collection_enabled 0` e nada vai ao Umami.

## Recepção (`POST /api/telemetry`)

- Só a sessão do dono, na mesma origem. Portal, visitante e sessão expirada recebem 401; outra origem, 403. O middleware deixa
  este caminho exato passar (`PUBLIC_ROUTES`) porque roda separado dos contadores: a rota confere a sessão **antes de ler o
  corpo**.
- Um 401 só entra no diagnóstico com o **cookie vencido do dono**, assinado pelo Opex (`expiredSessionFromRequest`), e dentro do
  limite de lotes. Esse cookie comprova que o pedido é de uma aba do dono, mas nunca autoriza a ingestão. Pedido anônimo, cookie
  forjado ou do portal recebe 401 sem alterar nada, mesmo com os cabeçalhos de origem do app, que qualquer um pode enviar.
- Limites em `docs/telemetria.md` da lib: 16 KB por lote, 30 lotes por minuto por sessão, 500 séries por processo.
- Operação fora do catálogo ou campo a mais recusa o lote inteiro (400). A sessão só limita a frequência e não é gravada.
- Fora do `withRoute`, para o envio não virar medição de si mesmo. Falhas, descartes e tempo de envio vão no cabeçalho do lote
  seguinte e aparecem em "Envio do navegador".
- Uma aba aberta antes do deploy informa o build com que foi carregada. Build que nunca rodou no ambiente entra sem
  identificação.

## Versão publicada

`src/lib/telemetry/release.ts`: versão (`APP_VERSION`), build (`APP_BUILD_ID`) e commit. O commit é a tag da imagem, que o
`docker-compose.deploy.yml` repassa em `OPEX_IMAGE`; fora do deploy oficial fica vazio. O deploy da produção sai pelo GitHub
Actions, sem registro em Ambientes, e a versão do `package.json` se repete entre deploys: só o commit distingue as entregas.

Versão e commit ficam só no MongoDB. Cada início de processo entra em `starts` de `telemetry_releases`, e `releaseRanges`
(`server/release-ranges.ts`) calcula os intervalos em que cada build esteve no ar, inclusive ao voltar a um build anterior.
**Verificar agora** consulta o Prometheus por intervalo.

Em "Versões medidas", a versão de uma operação do **navegador** é a carregada na aba, gravada no MongoDB; a de uma operação do
**servidor**, a do processo. Cada fonte externa chega à mesma versão por um caminho próprio:

| Fonte | Operação do servidor | Operação do navegador |
|---|---|---|
| Prometheus | Contagem nos intervalos do build | `release_age` em cada intervalo: idade 1 com o build B no ar é o build anterior a B |
| Umami | Sem evento | `tag` do evento, com o build da aba (`AdminAnalytics`) |

A idade vem do histórico de `telemetry_releases` até o processo atual (`releaseAge`, `server/store.ts`) e é convertida de volta
em build na leitura, com o mesmo histórico (`releaseRanges`). Aba mais de cinco versões atrás, ou de build desconhecido, entra em
"Versão não identificada" no Prometheus.

O Umami recebe o build inteiro, então não depende dessa idade. A verificação consulta até `UMAMI_RELEASES_LIMIT` (20) tags, com
as vagas nesta ordem (`umamiBuilds`, `server/discovery.ts`):

1. o build no ar;
2. os builds que estiveram no ar nas últimas 24 h e têm evento a conferir;
3. os builds de abas antigas com evento a conferir, das medições mais novas para as mais antigas;
4. os outros builds, do mais recente para o mais antigo.

"Evento a conferir" é uma medição concluída (`ok`), nas últimas 24 h, de uma operação que gera evento no Umami. Por versão, o Umami
conta as últimas 24 h, como as outras fontes; em "Operações", os últimos 7 dias.

**Ausência não é zero.** O Prometheus é coletado a cada 30 s e só calcula o aumento com duas coletas no intervalo. Uma operação só
mostra zero numa versão quando todos os intervalos em que ela poderia aparecer têm a série; senão, aparece "Não comprovada" (em
"Operações", um traço). Um aumento já medido é mostrado mesmo que falte um intervalo. Medições dos últimos segundos antes de um
deploy podem faltar.

## Coleções (`src/lib/db/models/Telemetry.ts`)

| Coleção | Conteúdo | Retenção |
|---|---|---|
| `telemetry_rollups` | Contadores por hora por operação, resultado, erro e build; perdas do transporte | 400 dias em produção, 30 nos demais |
| `telemetry_flushes` | `savedUntil`: até onde os contadores do ambiente estão gravados por inteiro | Sem expiração |
| `telemetry_losses` | Trechos em que contadores podem ter se perdido com o fim de um processo (`from`, `to`) | 400 dias em produção, 30 nos demais |
| `telemetry_releases` | Versões executadas por ambiente | Igual, a partir do último início |
| `telemetry_catalog` | Operações que cada ambiente sabe medir | Sem expiração |
| `telemetry_projects` | Última leitura do Prometheus e do Umami por projeto | Sem expiração |
| `telemetry_sources` | Resultado da última verificação de cada fonte, por ambiente | Sem expiração |

A gravação (`server/store.ts`) soma aos documentos da hora. Se falhar, os contadores voltam para a memória; numa falha parcial,
só o que não entrou é repetido. Um processo encerrado perde o que ainda estava na memória: até 15 s ou, com a gravação falhando,
tudo desde a última que deu certo.

`savedUntil` avança a cada ciclo em que nada ficou por gravar, inclusive sem medições, e para enquanto houver falha. É um por
ambiente: prévias simultâneas dividem o mesmo.

Um processo novo começa com a memória vazia, e isso não prova que o anterior gravou tudo. Antes de avançar `savedUntil` pela
primeira vez, ele registra em `telemetry_losses` o trecho entre o último corte e o próprio início (`server/flushes.ts`). Se esse
registro falhar, o corte não avança.

## Tela Integrações › Telemetria (`/integracoes/telemetria`)

- **Geral**: interruptores, amostragem, endereço do Prometheus e acesso ao Umami, com o passo a passo.
- **Diagnóstico**: situação de cada fonte, números por operação nas últimas 24 h (contagem, resultados sobre o total, erros por
  categoria, média e p95 pela faixa), envio do navegador e as mesmas operações separadas por versão, por ambiente. **Verificar
  agora** consulta o Prometheus e o Umami; não há consulta periódica. As consultas ao Prometheus filtram projeto e ambiente
  (`production`): um alvo de teste do mesmo projeto não entra na soma.
- **Cobertura**: os projetos ativos do cadastro da observabilidade (ver `observability.md`) com cadastro, instrumentação, coleta e versão em colunas separadas.
- **Debug**: console padrão da central.

| Situação | Significado |
|---|---|
| Recebendo | Chegaram sinais no período |
| Recebendo com perdas | Chegaram sinais do navegador, mas outros se perderam ou foram recusados |
| Coleta desligada | O interruptor do ambiente está desligado |
| Sem uso | A fonte funciona, mas não há sinais (séries em zero no Prometheus não contam) |
| Acesso negado | A credencial foi recusada |
| Falha de transporte | A fonte não respondeu, ou não alcança o app |
| Não se aplica a este ambiente | Prometheus e Umami fora de produção |
| Não configurado / Não verificado | Falta o acesso, ou ninguém usou Verificar agora |

**Navegador** e **Servidor** têm situações separadas: `tasks.list.read` é medida no servidor e não comprova o envio do navegador.
As perdas do navegador aparecem por categoria (falha de envio, fila cheia, medições recusadas) e os lotes recusados, por motivo
(sem acesso, outra origem, limite de envios, tipo de conteúdo, tamanho, fora do contrato).

Uma fonte que falha mantém a última leitura dos projetos e mostra o motivo.

**Acesso ao Umami** (campos privados, cifrados): usuário e senha, ou chave de API. A chave só existe a partir do Umami
**3.4.0** (*Settings › API keys*) e tem prioridade quando preenchida; a versão instalada é a 3.1.0, que só aceita usuário e
senha. Conta com verificação em duas etapas precisa da chave. Chave recusada não faz a leitura trocar de credencial.

## APIs (só o dono)

| Rota | Uso |
|---|---|
| `POST /api/telemetry` | Lote do navegador; responde a configuração em vigor, sem o envelope `ApiResponse` |
| `GET /api/telemetry/config` | Ambiente, coleta ligada e amostragem |
| `GET /api/telemetry/diagnostics?environment=` | Números das últimas 24 h |
| `GET /api/telemetry/coverage` | Projetos |
| `POST /api/telemetry/verify` | Consulta as fontes e devolve a cobertura |

Tempo real em `private-app`: `telemetry-updated` (`{ environment }`, a cada gravação ou verificação) e
`telemetry-config-updated` (`{ environment }`, quando a coleta ou a amostragem muda).

## Limites conhecidos

- A prévia comprova só o caminho até o MongoDB. Prometheus e Umami são conferidos em produção.
- Os totais do Prometheus reiniciam a cada deploy; as contagens usam `increase`, que trata o reinício e é aproximada.
- Bloqueador de anúncios pode impedir o Umami sem afetar as outras fontes.
- O grafo de épicos mantém a coleta própria (`epic_graph_metrics`, ver `epics.md`) e usa daqui só o ambiente e a versão.

## Testes

`__tests__/features/telemetry/` (`telemetry-server`, `telemetry-screen` e `telemetry-flow`, que usa os filtros da
página Tarefas e segue até o diagnóstico com o SDK, a guarda de acesso, a rota e os leitores reais), `__tests__/lib/telemetry/`,
`__tests__/features/tasks/use-task-list-telemetry.test.tsx` e `__tests__/features/layout/AdminAnalytics.test.tsx`. O SDK, os
leitores e o adaptador são testados na lib.
