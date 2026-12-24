# Agente Prognóstico (OPE-277)

Analisa como as entregas de um épico se comportam em produção: uso, erros e tempo. Entrega achados com evidência, a saúde de cada
entrega e propostas. Só roda quando o dono pede, só lê, e não cria tarefa nem altera código. O que fazer com as propostas é da
E07 do épico OPE-271.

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
- A medição da entrega começa na hora cheia depois da publicação dela.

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
2. **Coleta**, sem IA: compara os períodos e grava cada medição como um **fato** numerado (`F1`, `F2`).
3. **Análise**: o motor recebe um dossiê com os fatos, as entregas, o resultado anterior, as propostas e as tarefas abertas do
   épico, e pode pedir mais leituras. O conteúdo das fontes vai delimitado como dado, não como instrução.
4. **Validação**: ver "Relatório".

**Concorrência**: uma análise ativa por épico e duas no total, sem fila. Quem garante são índices únicos parciais, que valem também
entre a prévia e a produção, porque as duas usam o mesmo banco.

**Resultado atrasado**: toda gravação exige que a análise esteja ativa e na mesma `activationId`. Cancelar grava primeiro no banco;
o que chegar depois é ignorado. O consumo já feito continua contado.

**Tentar de novo**: só para análise que não chegou a um resultado, e uma vez por análise. Repete recorte, período e configuração,
com as condições conferidas outra vez, e cria uma análise nova ligada à anterior (`retryOf`).

## Base mínima

`logic/precheck.ts` decide sem IA e lista o que falta:

- projeto na Observabilidade, publicação registrada e 24 horas no ar dentro do período;
- ao menos uma operação ligada, com 30 medições (`MIN_SAMPLE_COMPARE`);
- coleta de 90% do período (`MIN_COVERAGE`).

Sem uso com coleta comprovada é "ninguém usou". Sem uso e sem coleta é "pode ser falta de coleta". Faltar o período anterior não
impede a análise, mas impede provar estabilidade.

## Relatório

O agente devolve JSON e o Opex confere tudo em `logic/report.ts`:

- fato, entrega e achado citados precisam existir na análise;
- **todo número escrito precisa aparecer nos fatos citados**;
- a atribuição a uma entrega exige um fato só dela; sem isso, o achado passa para o épico;
- a confiança é reduzida quando os fatos não a sustentam: baixa com menos de 30 medições, média com coleta incompleta ou sem
  comparação conclusiva. A tela mostra o ajuste.

Com problemas, o relatório volta ao agente **uma vez**, dentro dos mesmos limites. O que continuar inválido sai e é contado na
tela. Se nada sobrar, a análise falha.

Cada achado separa o que os dados mostram, as hipóteses e a evidência contrária. Propostas são identificadas por tipo, alvo e
título: a mesma sugestão em outra análise não se repete, só ganha a referência (`seenIn`).

## Saúde das entregas

Calculada pelo servidor (`logic/health.ts`), nunca pelo agente.

| Estado | Regra |
|---|---|
| Não avaliada | Sem publicação, sem análise, ou só tentativas sem resultado |
| Aguardando dados | A última análise não teve base para esta entrega |
| Estável | Sem achados **e** com prova: em todas as operações usadas, o aumento da taxa de erro fica até 2 pontos no pior caso do intervalo de 95%, e o tempo médio não sobe mais que 10% |
| Pode melhorar | O pior achado é uma oportunidade |
| Atenção | Há problema, mas de gravidade menor ou de confiança baixa |
| Com problema | Há problema de gravidade alta ou crítica, com confiança média ou alta |
| Em reavaliação | Houve publicação depois do fim da janela do último resultado |

Comparação inconclusiva ou achado recusado na validação nunca viram "Estável". Falha, cancelamento ou falta de dados não apagam o
último resultado válido: a tela mantém o resultado e avisa da tentativa.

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
- **Teto em dólares**: cada passo só começa se o pior caso dele couber no que resta, com a entrada sem cache e a maior resposta
  possível. Preço desconhecido com teto bloqueia o disparo.
- **Cota**: só a comprovadamente esgotada bloqueia. A que não dá para medir aparece assim.
- **Custo desconhecido aparece como "Desconhecido"**, nunca como zero. Zero só quando nenhum passo usou IA.
- O consumo é gravado com a origem `prognostic-agent`.

## Telas

- `/agente-prognostico`: Visão geral (métricas), Análises (filtros na URL; com um épico escolhido, mostra também a saúde das
  entregas) e Configuração dos épicos.
- **Nova análise**, em etapas: entregas, período, vínculos e motor. A última mostra motor, modelo, origem da escolha e do consumo,
  cota, preço e limites. Abre também pelo botão **Analisar** do painel do épico (`?aba=analises&nova=<épico>`).
- `/agente-prognostico/analises/[id]`: Visão geral, Achados, Métricas, Propostas, Execução e Histórico (`?aba=`). Etapas e passos
  aparecem ao vivo.
- Cada evidência abre `/observabilidade` com o mesmo recorte. A ocorrência original expira em 30 dias; depois disso a tela mostra a
  cópia guardada e avisa.
- Propostas são só leitura, marcadas "Em desenvolvimento".

## APIs (`/api/prognostic-agent`)

| Rota | Uso |
|---|---|
| `GET` e `PUT /settings` | Padrão do agente |
| `GET` e `PUT /epics/[id]/settings` | Ajuste do épico; `settings: null` volta ao padrão |
| `GET /epics/[id]/health` | Saúde das entregas |
| `POST /preview` | Entregas, dependentes, vínculos e bloqueios de um recorte |
| `POST /check` | Situação do motor, da cota e do preço, sem iniciar |
| `GET` e `POST /runs` | Listar e iniciar |
| `GET /runs/[id]`, `POST /runs/[id]/cancel` e `/retry` | Ler, cancelar e tentar de novo |
| `POST /mcp/[runId]` | MCP temporário, só com a concessão da análise (fora da guarda de sessão) |

Tempo real em `private-app`: `prognostic-run-updated` (`{ id, epicId, status, stage }`), `prognostic-health-updated`
(`{ epicId }`) e `prognostic-settings-updated` (`{ epicId }`, `null` para o padrão do agente).

Auditoria: `PrognosticoAnalise` (iniciar e encerrar) e `PrognosticoConfiguracao`.

Os logs do módulo levam só a classe, o status e o local do erro (`server/log.ts`), nunca a mensagem.

## Coleções (`src/lib/db/models/Prognostic.ts`, sem expiração)

| Coleção | Conteúdo |
|---|---|
| `prognostic_runs` | Análise: recorte, configuração congelada, etapas, relatório, consumo, custo e recursos temporários |
| `prognostic_evidence` | Cópia dos fatos lidos |
| `prognostic_health` | Último resultado válido e última tentativa de cada entrega |
| `prognostic_proposals` | Propostas, com impressão digital única por épico |
| `prognostic_settings` | Padrão do agente (`agent`) e ajustes por épico |

## Limpeza (rotina `prognostic-sweep`, 1 min)

Encerra as análises sem batimento, reaplica efeitos que não foram gravados (custo, saúde e propostas) e remove concessão, MCP,
sessão e pasta que sobraram. Na prévia a rotina não roda, então o disparo e as leituras também encerram as análises paradas.

## Testes

`__tests__/features/prognostic-agent/`: `rules` e `report` (regras puras), `cycle` (disparo, corrida, cancelamento, queda e nova
tentativa), `opex-engine`, `opencode-engine` (isolamento e MCP) e `screens`. `__tests__/helpers/prognostic.ts` tem os dados de
exemplo. Provedores e host são simulados: **o isolamento no host precisa ser conferido com uma análise real na prévia**.
