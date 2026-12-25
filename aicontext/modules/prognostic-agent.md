# Agente Prognóstico (OPE-277, OPE-278)

Analisa como as entregas de um épico se comportam em produção: uso, erros e tempo. Entrega achados com evidência, a saúde de cada
entrega e propostas. Só roda quando o dono pede, só lê, e não cria tarefa nem altera código: quem aprova uma proposta, e assim cria
a tarefa, é o dono (ver "Propostas e tarefas"). O agente não tem ferramenta de aprovação.

- Código: `src/features/prognostic-agent/` (`logic/` é puro; `server/` tem o ciclo e os motores).
- Página: `/agente-prognostico`. Configuração: Integrações › Agentes › Agente Prognóstico (`agente-prognostico`).
- Dados: vêm da observabilidade, pelo contrato de leitura dela (ver `modules/observability.md`).

## O que se analisa

- **Escopo**: o épico inteiro ou entregas escolhidas. Marcar uma entrega marca também as que dependem dela dentro do épico; cada
  uma pode ser desmarcada. Entrega não publicada aparece desabilitada, com o motivo.
- **Janela**: 7 (padrão), 14, 30 ou 90 dias, ou datas próprias de 24 horas a 90 dias. É comparada com o período anterior do mesmo
  tamanho.
- **Vínculos**: uma medição só pertence a uma entrega quando o dono confirmou a operação e ela é só daquela entrega. Operação
  compartilhada ou ainda não confirmada conta para o épico. A nova análise lista as hipóteses para confirmar ou recusar ali mesmo;
  é opcional.
- **A entrega só é medida enquanto esteve no ar**: a leitura usa o filtro `tasks` da E05, que recorta pelas versões. O uso depois
  de um rollback não entra, e a entrega republicada soma os trechos. Só contam horas cheias, e a cobertura é a desses trechos.
- **Referência da entrega**: se ela já estava no ar antes do período anterior, é comparada com ele, no mesmo recorte. Se entrou
  depois, é comparada com o que havia antes da publicação, em duração equivalente.

## Ciclo

`Coletando → Analisando → Validando → Concluída`

| Outro fim | Quando |
|---|---|
| Sem evidência suficiente | Nenhum alvo tem base para avaliar. Nenhuma IA é usada |
| Falhou | Motor, limite, isolamento ou relatório inválido. A tela diz a etapa e o motivo |
| Cancelada | O dono cancelou |
| Interrompida | O servidor parou: sem batimento por 90 s. Não retoma sozinha |

1. **Disparo**: confere escopo, motor, modelo, cota e teto, congela a configuração e responde. O trabalho segue fora da requisição.
   A `key` do pedido é única: repetir o pedido devolve a mesma análise.
2. **Coleta**, sem IA: compara os períodos e grava cada medição como um **fato** numerado (`F1`, `F2`). A conferência de cada entrega
   (`checks`) é gravada assim que termina, antes de avisar o passo: se a análise parar no meio, as já conferidas continuam registradas
   e o relatório mostra as outras como "Não conferida".
3. **Análise**: o motor recebe um dossiê com os fatos, as entregas, o resultado anterior, as propostas e as tarefas abertas do
   épico, e pode pedir mais leituras. O conteúdo das fontes vai delimitado como dado, não como instrução.
4. **Validação**: ver "Relatório".

**Concorrência**: uma análise ativa por épico e duas no total, sem fila. Quem garante são índices únicos parciais, que valem também
entre a prévia e a produção, porque as duas usam o mesmo banco.

**Resultado atrasado**: toda gravação exige que a análise esteja ativa e na mesma `activationId`. Cancelar grava primeiro no banco;
o que chegar depois é ignorado. O consumo já feito continua contado.

**Tentar de novo**: só para análise que não chegou a um resultado, e uma vez por análise. Repete recorte, período e configuração,
com as condições conferidas outra vez, e cria uma análise nova ligada à anterior (`retryOf`, índice único). Pedir de novo, em outra
aba ou ao mesmo tempo, devolve a tentativa que já existe.

## Base mínima

`logic/precheck.ts` decide sem IA e lista o que falta:

- projeto na Observabilidade, publicação registrada e 24 horas no ar dentro do período;
- ao menos uma operação ligada, com 30 medições (`MIN_SAMPLE_COMPARE`);
- coleta de 90% do período (`MIN_COVERAGE`).

Sem nenhuma medição, só é "ninguém usou" quando a coleta respondeu no período inteiro e a leitura não aponta lacuna
(`provesZero`); os 90% não bastam para isso. No resto dos casos é "pode ser falta de coleta". Faltar o período anterior não
impede a análise, mas impede provar estabilidade.

Zero não comprovado é gravado como **sem medição** (`value: null`): não mostra queda, não sustenta achado e não muda a saúde da
entrega. Uma operação usada antes e sem medição no período também impede provar estabilidade.

**Referência equivalente** (`reference.comparable`): a contagem de uso só diz que subiu ou desceu quando os dois lados têm o mesmo
tempo no ar e a mudança é maior do que a falta de coleta explicaria. O tempo no ar não conta os intervalos em que a entrega foi
retirada. Entre versões, tarefas ou épicos, a contagem nunca indica sentido. Taxas e tempos médios continuam comparáveis.

## Relatório

O agente devolve JSON e o Opex confere tudo em `logic/report.ts`:

- fato, entrega e achado citados precisam existir na análise;
- **o agente não escreve medidas**. Em cada fato citado ele diz só a leitura: `value` (o valor), `up` (subiu) ou `down` (desceu). O
  Opex confere o sentido contra a referência gravada e escreve a frase com métrica, valor, unidade e comparação;
- número, porcentagem ou quantidade por extenso nos textos do agente é recusado, inclusive entre crases. Só escapam formatos
  reconhecidos, como códigos de tarefa, versões e datas. Metas cabem só em `expectedResult` e `reassessment`;
- o achado precisa de um fato que meça a categoria dele, e fatos de melhora não sustentam um problema;
- título, impacto, motivo da confiança, resumo e evidência contrária não podem afirmar subida ou queda que os fatos não mostram. A
  conferência reconhece os verbos mais comuns; o impacto aparece na tela como leitura do agente;
- a atribuição a uma entrega exige que todos os fatos do achado sejam só dela; sem isso, o achado passa para o épico;
- a confiança é reduzida quando os fatos não a sustentam: baixa com menos de 30 medições, média com coleta incompleta ou sem
  comparação conclusiva. A tela mostra o ajuste.

Com problemas, o relatório volta ao agente **uma vez**, dentro dos mesmos limites. O que continuar inválido sai e é contado na
tela. Se nada sobrar, a análise falha.

Cada achado separa o que os dados mostram, as hipóteses e a evidência contrária. Propostas são identificadas por tipo, alvo e
título: a mesma sugestão em outra análise não se repete, só ganha a referência (`seenIn`). Cada análise mostra o próprio texto e os
próprios achados, com um link para a primeira que sugeriu. A coleção guarda a origem (`runId`) e a versão mais recente (`latest`,
com `runId`, achados e versão do app), que é a usada ao decidir e ao criar a tarefa.

Cada proposta traz também o `brief`: experiência, regras, critérios de aceite, testes e dependências sugeridas. Sem ele a proposta
continua valendo, mas só pode ser aprovada depois que o dono completar o texto.

## Propostas e tarefas (OPE-278)

`Aguardando decisão → Criando a tarefa → Aprovada`, ou `Descartada` (com motivo, pode ser reaberta). Regras puras em
`logic/proposals.ts`, decisões em `server/proposals.ts` e criação em `server/conversion.ts`.

- **Versão vista**: toda decisão leva a `version` do texto que estava na tela. Se o texto ou a análise de origem mudou, nada é gravado
  (409 `PROPOSAL_CHANGED`).
- **Editar**: o texto do dono fica em `edit` e uma análise nova não o substitui; a tela avisa que existe outro texto. Evidência, alvo
  e achados não são editáveis.
- **Descrição** (`logic/task-draft.ts`, sem IA): segue o modelo da skill `planejar-epico` e basta sozinha. Medida, referência,
  operação, fonte e versão vêm dos fatos guardados. Endereços internos e ids de evidência ficam de fora, porque o texto vai para a
  issue. A aprovação mostra o texto exato que será gravado. A gravidade mais alta dos achados define a prioridade, e a tarefa vai
  para o projeto da entrega investigada.
- **Aprovar** (até 20 por vez) é uma operação retomável do épico (`epic_operations`, tipo `proposals`; ver `epics.md`):
  1. reserva todas as propostas ou nenhuma, com o id da tarefa já definido;
  2. cria tarefa e issue de cada uma. Se parar no meio, "Tentar novamente" continua de onde parou, sem repetir tarefa nem issue;
  3. marca a proposta como aprovada, com a tarefa e a origem congelada (análise, achados e versões).
  Dois cliques ou duas abas acompanham a mesma operação. O índice único de `createdTaskId` impede duas propostas com a mesma tarefa.
- **Nada começa sozinho**: a tarefa nasce retida e espera a liberação do dono (ver `epics.md`, "Tarefa aprovada numa análise"). A
  aprovação é recusada se a coluna do épico for a fila da central. A coluna é conferida de novo antes de criar cada tarefa, porque a
  fila pode mudar até a retomada.
- **Dependências** sugeridas aparecem desmarcadas; só as que o dono marcar são gravadas. A origem não é dependência.
- **Épico concluído ou arquivado**: dá para ler, editar e descartar. Aprovar exige "Retomar desenvolvimento" antes.

## Saúde das entregas

Calculada pelo servidor (`logic/health.ts`), nunca pelo agente.

| Estado | Regra |
|---|---|
| Não avaliada | Sem publicação, sem análise, ou só tentativas sem resultado |
| Aguardando dados | A última análise não teve base para esta entrega, ou o "Estável" venceu |
| Estável | Sem achados **e** com prova: em todas as operações usadas, o aumento da taxa de erro fica até 2 pontos no pior caso do intervalo de 95%, e o tempo médio não sobe mais que 10% |
| Pode melhorar | O pior achado é uma oportunidade |
| Atenção | Há problema, mas de gravidade menor ou de confiança baixa |
| Com problema | Há problema de gravidade alta ou crítica, com confiança média ou alta |
| Em reavaliação | Houve publicação depois do fim da janela do último resultado |

Comparação inconclusiva ou achado recusado na validação nunca viram "Estável". Falha, cancelamento ou falta de dados não apagam o
último resultado válido: a tela mantém o resultado e avisa da tentativa.

**Validade** (OPE-278): "Estável" vale por 30 dias (`STABLE_VALID_DAYS`) contados do fim do período analisado. Depois vira "Aguardando
dados", com o último resultado e a data à vista. Só a estabilidade vence: um problema continua valendo até uma análise mostrar o
contrário. A conta é feita na leitura, sem rotina.

A saúde aparece no modo Saúde do grafo (`epics.md`), na aba Saúde da entrega (achados, indicadores, o que faltou e histórico) e na
página da tarefa, só no app do dono. Os achados da aba são sempre os da análise do resultado em vigor, mesmo fora das 20 últimas do
histórico, com a medição de cada evidência, inclusive a contrária.

## Motores

A configuração vale nesta ordem: só esta análise, ajuste do épico, padrão do agente. As escolhas dos dois motores ficam guardadas;
trocar de motor não perde a outra. Não há modelo reserva. Sem modelo escolhido, o disparo é bloqueado.

| | Opex | OpenCode no host |
|---|---|---|
| Execução | `streamText`, um passo por vez, em `engines/opex.ts` | Sessão própria, em `engines/opencode.ts` |
| Ferramentas | As da análise, em memória | As mesmas, pelo MCP temporário |
| Teto em dólares | Sim, com preço conhecido | Não: o disparo é bloqueado |
| Custo | Tabela e efetivo | Só a estimativa informada pelo OpenCode |

**Ferramentas** (`server/tools.ts`), só de leitura:

- `read_observability`: a da observabilidade, presa aos projetos, à produção e ao período da análise. Pedir outra tarefa ou outro
  épico é recusado. `compare`, `operations`, `overview` e `evidence` geram fatos; as demais consultas não sustentam número.
- `read_delivery`: descrição, especificação e Pull Requests de uma entrega da análise.
- `read_release_code`: só com "Ler o código publicado" ligado (desligado por padrão). Lê até 400 linhas de um arquivo alterado por
  um PR da entrega, no commit do merge. Arquivos de ambiente, chaves, credenciais e gerados são recusados (`logic/code-paths.ts`).

Por análise: 40 leituras, 12 delas de código, e 400 fatos.

### Isolamento no host

1. Cria uma pasta vazia própria e emite uma concessão da observabilidade para o recorte.
2. Registra o MCP `opex_prognostico_<análise>` em `/api/prognostic-agent/mcp/<análise>`, sem Code Mode, e espera conectar.
3. Cria a sessão com `* → deny` e libera só as leituras da análise.
4. Relê a sessão. Se as permissões ou a pasta forem diferentes, encerra **antes da primeira mensagem**.
5. Durante o turno, ferramenta de fora encerra a análise como falha de isolamento; pedido de permissão é recusado.
6. No fim, por qualquer motivo, revoga a concessão e remove MCP, sessão e pasta.

O pedido de criação da sessão é gravado antes de ser enviado (`sessionRequestedAt`). Se a resposta se perder, a limpeza procura a
sessão pela pasta e pela metadata da análise e remove só ela. Lista vazia não encerra a busca, por mais tempo que passe, porque o
host ainda pode terminar a criação: a limpeza guarda o processo do host (`sessionServer`, do `server.info`) e só desiste quando ele
muda. Até lá o pedido e a pasta continuam registrados na análise.

O segredo do MCP é o da concessão. Só abre a análise que a recebeu, enquanto ela está analisando ou validando.

O endereço do MCP é a URL pública do Opex (Integrações › Engramind › Conexão) ou, na prévia, a URL dela.

## Limites, cota e custo

| Limite | Padrão | Faixa |
|---|---|---|
| Duração | 20 min | 1 a 120 |
| Passos | 30 | 2 a 100 |
| Tokens | 400 mil | 10 mil a 5 milhões |
| Teto em dólares | Sem teto | Até 1.000 |

- A duração é medida por relógio. Passos e tokens são conferidos entre os passos: o último pode passar do limite.
- **Teto em dólares**: cada passo só começa se o pior caso dele couber no que resta: um token por byte de entrada, sem cache, e a
  maior resposta possível, com o raciocínio. O motor Opex não repete chamada sozinho. Preço desconhecido com teto bloqueia o disparo.
- **Cota**: só a comprovadamente esgotada bloqueia. A que não dá para medir aparece assim.
- **Cobrança além da cota** (`server/extra-usage.ts`): nas assinaturas, nada é enviado sem garantia de que a chamada cabe na cota.
  - **OpenCode Go**: antes de cada passo o Opex lê a conta da chave na hora, sem cópia em memória. Só envia com "Use balance"
    desligado e o pior caso do passo, somado ao que a análise já gastou, dentro do que resta nas três janelas. Assim o passo cabe na
    cota mesmo que a opção seja ligada logo depois. A chave conferida é a única usada até o fim da análise, sem rodízio. A
    conferência e o envio usam o mesmo segredo: se ele for trocado no mesmo cadastro durante a análise, ela para antes da próxima
    chamada, porque a nova conta não é a que seria cobrada. Opção
    ligada, sem espaço ou sem resposta: bloqueia. O disparo confere só a opção.
  - **Command Code**: recusado. A API da conta não informa a recarga automática de créditos nem quanto a chamada desconta da cota.
  - **No host** o Opex não vê a conta usada, então os dois são recusados lá.
- **Custo desconhecido aparece como "Desconhecido"**, nunca como zero. Zero só quando nada foi enviado ao modelo.
  Cada chamada é registrada antes do envio (`calls.started`) e confirmada quando o consumo chega (`calls.settled`); com alguma sem
  confirmação, o custo total é desconhecido.
- O consumo é gravado com a origem `prognostic-agent`.

## Telas

- `/agente-prognostico`: Visão geral (métricas), Análises (filtros na URL; com um épico escolhido, mostra também a saúde das
  entregas) e Configuração dos épicos.
- **Nova análise**, em etapas: entregas, período, vínculos e motor. A última mostra motor, modelo, origem da escolha e do consumo,
  cota, preço e limites. Abre também pelo botão **Analisar** do painel do épico (`?aba=analises&nova=<épico>`).
- `/agente-prognostico/analises/[id]`: Visão geral, Achados, Métricas, Propostas, Execução e Histórico (`?aba=`). Etapas e passos
  aparecem ao vivo.
- Cada evidência abre `/observabilidade` com o mesmo recorte. O original expira na observabilidade, contado pela data da medição
  (ocorrências em 30 dias, totais em 13 meses); a tela mostra a cópia guardada e avisa se expirou inteiro ou em parte.
  Valem os períodos medidos do fato e da referência, não a janela da consulta.
- A Visão geral separa falhas de interrupções, mostra a etapa em que as análises pararam e as entregas com evidência suficiente
  sobre as conferidas na coleta. Os mesmos dados vão para o painel comum (`agent_runs.data`).
- A aba Propostas permite aprovar, editar, descartar e reabrir, com o link para a tarefa criada. Os links para outras telas levam o
  endereço de volta (`?voltar=`, `useWithReturn`).
- A Visão geral mostra a parte aprovada das propostas decididas no período, no total e por categoria dos achados.

## APIs (`/api/prognostic-agent`)

| Rota | Uso |
|---|---|
| `GET` e `PUT /settings` | Padrão do agente |
| `GET` e `PUT /epics/[id]/settings` | Ajuste do épico; `settings: null` volta ao padrão |
| `GET /epics/[id]/health` | Saúde das entregas |
| `GET /epics/[id]/health/[taskId]` | Achados, indicadores, histórico e propostas de uma entrega; com o id da tarefa principal, o que ficou só no épico |
| `POST /epics/[id]/proposals/approve` | Aprova propostas (`key` e, em cada uma, `version` e `dependencies`) |
| `GET` e `PATCH /proposals/[id]` | Proposta com evidência e descrição final (`?dependencies=` = as marcadas) · edita |
| `POST /proposals/[id]/discard` e `/reopen` | Descarta com motivo · reabre |
| `POST /preview` | Entregas, dependentes, vínculos e bloqueios de um recorte |
| `POST /check` | Situação do motor, da cota e do preço, sem iniciar |
| `GET` e `POST /runs` | Listar e iniciar |
| `GET /runs/[id]`, `POST /runs/[id]/cancel` e `/retry` | Ler, cancelar e tentar de novo |
| `POST /mcp/[runId]` | MCP temporário, só com a concessão da análise (fora da guarda de sessão) |

Tempo real em `private-app`: `prognostic-run-updated` (`{ id, epicId, status, stage }`), `prognostic-health-updated`
(`{ epicId }`), `prognostic-proposals-updated` (`{ epicId }`, a cada decisão e passo da criação) e `prognostic-settings-updated`
(`{ epicId }`, `null` para o padrão do agente). A saúde aberta também é relida em `observability-updated` com `part` `releases` ou
`project`: uma publicação nova muda a situação sem nenhuma análise.

Auditoria: `PrognosticoAnalise` (iniciar e encerrar), `PrognosticoProposta` (editar, descartar, reabrir e aprovar) e
`PrognosticoConfiguracao`.

Os logs do módulo levam só a classe, o status e o local do erro (`server/log.ts`), nunca a mensagem. O texto livre do provedor ou do
host também não vai para a tela, os passos ou a auditoria: vira uma mensagem fixa em pt-BR.

## Coleções (`src/lib/db/models/Prognostic.ts`, sem expiração)

| Coleção | Conteúdo |
|---|---|
| `prognostic_runs` | Análise: recorte, configuração congelada, etapas, relatório, consumo, custo e recursos temporários |
| `prognostic_evidence` | Cópia dos fatos lidos |
| `prognostic_health` | Último resultado válido e última tentativa de cada entrega |
| `prognostic_proposals` | Propostas, com impressão digital única por épico, edição e decisão do dono, tarefa criada, origem e liberação |
| `prognostic_settings` | Padrão do agente (`agent`) e ajustes por épico |

## Limpeza (rotina `prognostic-sweep`, 1 min)

Encerra as análises sem batimento, reaplica efeitos que não foram gravados (custo, saúde e propostas) e remove concessão, MCP,
sessão e pasta que sobraram. As pendentes se revezam: a que não sai não atrasa as outras. Na prévia a rotina não
roda, então o disparo e as leituras também encerram as análises paradas.

## Testes

`__tests__/features/prognostic-agent/`: `rules` e `report` (regras puras), `collect` (contra o contrato real da E05: rollback,
republicação e zero), `cycle` (disparo, corrida, cancelamento, queda e nova tentativa), `engine-status` (cobrança além da cota),
`opex-engine`, `opencode-engine` (isolamento e MCP), `proposals` (regras, descrição e decisões), `delivery-health` (validade e detalhe),
`metrics` e `screens`. A criação das tarefas é testada em `__tests__/features/epics/epic-lifecycle.test.ts`. `__tests__/helpers/prognostic.ts` tem os dados de
exemplo. Provedores e host são simulados: **o isolamento no host precisa ser conferido com uma análise real na prévia**.
