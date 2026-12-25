# Agentes rotineiros (OPE-130)

Agentes autônomos que o dono cria e lança. Cada agente rotineiro tem objetivo, instruções, motor,
modelo, ferramentas, limites, gatilhos e **memória própria no Engramind**. Cada disparo cria uma
**execução**, que planeja e age sozinha. Quando precisa esperar, ela fica em **espera viva** (turno
aberto) ou **hiberna** com reverificação agendada. Antes de uma ação irreversível, pede confirmação
ao dono (switch ligado). O webhook só cria execuções novas: nunca reativa uma existente.

Código: `src/features/routine-agents/` (regras puras na raiz, `server/`, `hooks/`, `components/`),
modelos em `src/lib/db/models/RoutineAgent.ts` (`routine_agents`, `routine_runs`,
`routine_run_steps`, `routine_entries`, `routine_agent_settings`; índices pela migração
`ensure-routine-agent-indexes`).

## Decisões do plano aprovado

| # | Decisão |
|---|---|
| D1 | O limite "Custo máximo por execução (USD)" virou **"Máximo de tokens por execução"** (`limits.maxTokens`): os provedores diretos não informam custo. O teto vale nos dois motores, é conferido a cada passo e, estourado, encerra em **Erro** "Limite de tokens atingido". O custo continua só informativo (aparece quando o provedor informa; soma parcial é sinalizada). |
| D2 | O subagente de provisionamento usa uma **configuração própria** de provedor/modelo (topo da aba Rotineiros). Sem ela, o provisionamento fica "com erro" com "Configure o modelo do provisionamento". |
| D3 | O **tempo ativo** conta Executando + Esperando (turno vivo). Hibernada e Aguardando confirmação contam no tempo máximo total esperando, que expira a execução. |
| D4 | No **motor Opex**, com o switch ligado, as ferramentas que já pedem confirmação no Agente Opex são **interceptadas**: destrutivas e `confirmByDefault` (inclusive de MCP) e os ajustes "Pede confirmação" do dono em Agente Opex › Ferramentas, que vencem os dos MCPs (mesma mescla do runner do Agente Opex; um ajuste que libera uma destrutiva também vale). A execução vai para Aguardando confirmação e a ação só roda depois de confirmada. No OpenCode, a confirmação depende de o agente chamar `request_confirmation`. |

| D5 | **Segredos** numa aba "Segredos" da página de cada rotineiro, só daquele agente. O Agente Opex usa a Chamada HTTP **sem** segredos. |
| D6 | Uma ferramenta **"Chamada HTTP"** (`http_request`, grupo `http`) para qualquer método, `risk: "write"` e **sem** confirmação por padrão; o dono liga em Agente Opex › Ferramentas e o ajuste vale nos rotineiros (D4). |
| D7 | A Chamada HTTP **não bloqueia endereços** (inclui a rede interna e os containers). Por isso o grupo `http` fica fora dos tokens de sistema. |
| D8 | **Nome e objetivo opcionais**: o subagente de provisionamento gera o que ficar vazio. O nome gerado é **só o papel** ("Recrutador"), como o `navLabel` dos agentes fixos; as telas mostram "Agente <nome>" (`routineAgentTitle`). |
| D9 | O **motor Opex não usa o OpenCode**: os provedores dele são os do Agente Opex (Gemini, Anthropic, OpenAI, DeepSeek e, desde a OPE-154, OpenCode Go por API e, desde a OPE-190, Command Code — `OPEX_PROVIDER_IDS` —, mais o Vercel AI Gateway e os provedores customizados pela lista compartilhada `provider-choices.ts`, OPE-250); o OpenCode é só o motor "OpenCode no host". O card do subagente de provisionamento continua aceitando o OpenCode (D2). |
| D10 | A aba **Memórias** do rotineiro é **um card** com o **universo do agente igual ao de `/engramind`** (`AgentUniverse` da lib `@engramind/client`, o mesmo componente da rede): todas as memórias dos canais que ele assina. |
| D11 | **"Nova memória"** no universo do agente escolhe o **canal** entre os assinados e não arquivados (inicial: o canal próprio do rotineiro), em `/engramind` e no rotineiro. |
| D12 | Com o cursor sobre a partícula de uma memória, o nome aparece **completo e destacado** (antes sumia), em todos os universos. |
| D13 | As ferramentas de memória do rotineiro funcionam em **qualquer canal assinado e não arquivado** (próprio, global dos rotineiros, `opex` e extras do provisionamento), com o token do agente. Sem `canal`, vale o próprio. |
| D14 | **Gravação por chave**: `remember` aceita `canal`, `chave`, `titulo` e `tags`; com `chave` é idempotente (upsert do Engramind: a mesma chave atualiza a entrada, `criada: false`). `update_memory` edita por id com a versão lida. |
| D15 | **Leitura completa**: `list_my_memories` aceita `canal`, `chave` e `formato` (`completo`/`titulos`), devolve o texto inteiro e pagina por cursor, avisando `parcial: true` quando há mais. Desde a OPE-209, o uso normal é por `chave`, começando pela memória `indice` do canal; listar o canal inteiro é exceção. |
| D16 | O catálogo do Indexador fica em `experiencia/desenvolvimento` com chave `catalogo-<dono>-<repo>`; as 18 memórias de catálogo em prosa (sem chave) do canal próprio foram arquivadas (`scripts/routine-indexador-cleanup.ts`, reversível). |
| D18 | `/agentes-rotineiros` mostra **um item por agente** (card na largura inteira; desde a OPE-213 a identificação fica em linha própria acima, com gatilhos, próxima execução e Pausar/Retomar, e embaixo os 12 KPIs e "Execuções por dia") com os filtros padrão `ListFilters`: busca, status, motor e período, na URL. |
| D19 | No cabeçalho da página de agente, **"Configurar" e as ações ficam na linha do título**, sempre juntos (sem quebrar entre si); a descrição longa fica abaixo, na largura inteira, sem aumentar a distância entre título e descrição (escolha do dono na implementação, no lugar de cortar a descrição em 2 linhas). |
| D20 | O "Configurar" da página do agente rotineiro **abre o editor ali mesmo** (`?configurar=1`), sem navegar para a integração. |
| D21 | Na lista da aba Rotineiros da integração, o **nome do agente é um link** para `/agentes-rotineiros/[id]`. |
| D22 (OPE-143) | O dono **remove** um canal extra pelo card Provisionamento: cancela só a assinatura do agente no Engramind (canal e memórias intactos) e **bloqueia** o canal naquele agente. O provisionamento nunca assina nem cria um bloqueado. Reversível (assinar de novo ou desbloquear). Ver "Canais extras e bloqueados". |
| D23 (OPE-252) | **Clonar** cria um agente novo idêntico ao original, mudando só o nome (enumerado). O clone nasce **Pausado** com os gatilhos agendados desligados, assina só os extras do original (sem o subagente) e copia os bloqueados; segredos, execuções, entradas, memórias e token não são copiados. Ver "Clonar (OPE-252)". |
| D17 | Configuração do Indexador ajustada nesta tarefa: gatilho a cada **30 min**, lote de até 5, e as seções "Ordem do trabalho", "Receita 1", "Onde gravar" e "Idempotência" reescritas (catálogo primeiro, todas as páginas, chave fixa, pulados numa entrada `catalogo-pulados`). |

## Configuração (Integrações › Agentes › aba "Rotineiros")

- **Subagente de provisionamento** (`RoutineProvisioningModelCard`, `GET/PUT /api/routine-agents/settings`):
  provedor, modelo, variante e agente do OpenCode, com **"Salvar modelo"** e **"Desfazer"** (ativos só
  com alteração; toast "Modelo do provisionamento salvo"). Com provedor escolhido, o modelo é
  obrigatório ("Escolha o modelo", na tela e na API pelo `routineAgentSettingsSchema`); sem provedor,
  salvar desliga o provisionamento. O card **não tem `<form>` próprio**: as abas de `/integracoes/ia`
  ficam dentro do formulário do `AiEditorForm`, e um formulário aninhado é descartado pelo HTML (o
  botão enviaria o formulário de fora e recarregaria a página) — salva por botão `type="button"`.
- Lista com status (**Ativo**, **Pausado**, **Arquivado**) e o selo de provisionamento. Filtro padrão
  "Ativos e pausados"; o filtro **"Arquivados"** mostra os arquivados.
- Barra da lista: **"Importar"** e **"Exportar"** (OPE-257, ver "Exportar e importar em JSON"), antes de "Novo agente
  rotineiro", desativados com a lista carregando ou em erro.
- Ações: **"Novo agente rotineiro"**, editar, **"Clonar"** (OPE-252, também nos arquivados; ver "Clonar"),
  **Pausar/Retomar**, **Arquivar/Desarquivar** (com confirmação) e **"Reprovisionar"**. O editor abre por `?agente=<id>` (ou `?agente=novo`), que é o
  destino do "Configurar" da página do agente.
- Editor (react-hook-form + o mesmo `routineAgentInputSchema` da API), em seções:
  - **Geral**: nome (opcional — D8; único sem diferenciar maiúsculas/acentos; o slug nasce dele e
    não muda — um "Agente" no começo não entra no slug, `global` é reservado, colisão ganha sufixo),
    objetivo (opcional — D8), instruções (markdown) e o switch
    **"Pedir confirmação antes de ações irreversíveis"** (ligado por padrão).
  - **Motor** (`OptionTabs`): **Opex** (só os provedores do Agente Opex — D9, inclusive o OpenCode Go,
    com `x-opencode-session` `opex-routine-<execução>` e o custo do Go em cada passo; o OpenCode de sessão não aparece,
    com a dica "Para usar o OpenCode, escolha o motor OpenCode no host") ou **OpenCode no host** (modelos e
    agente do serviço OpenCode). O `ProviderModelCard` compartilhado aceita caminhos aninhados
    (`names`). Trocar o motor ou o modelo vale só para as próximas execuções (cada execução guarda um
    `snapshot` da configuração). No motor OpenCode, o card traz os **Modelos de fallback**
    (`opencode.fallbacks`, OPE-181; `fallbacksName`): até 5 modelo + variante, mesma validação das mesas;
    agentes gravados antes carregam sem fallback (`withRoutineEngineDefaults`). O motor Opex não tem corrente.
  - **Ferramentas**: Opex = a mesma árvore do Agente Opex (`ClienteOpexToolsCard` com a árvore do
    dono, **sem os grupos Agentes rotineiros, Murais dos agentes rotineiros (OPE-256: o rotineiro usa as ferramentas internas de
    mural, mas não cria para outros agentes, não muda o acesso nem exclui), Observação de eventos e Agente Secretário** —
    `ROUTINE_FORBIDDEN_TOOL_GROUPS`: um rotineiro não
    confirma ações de outras execuções nem afrouxa a própria política, a observação (OPE-194) acorda uma conversa do
    Agente Opex, que o rotineiro não tem — ele hiberna por tempo —, e a configuração do Agente Secretário (OPE-200)
    ficou fora por decisão do dono: liberá-la com escopo restrito é tarefa futura). O fim de uma execução (ou a parada aguardando confirmação)
    acorda as observações do Agente Opex sobre ela (`afterSettle` → `watchRoutineRunSettled`, ver `modules/opex-agent.md`,
    "Observação de eventos") + os MCPs cadastrados no Opex
    (`ClienteOpexMcpCard`); OpenCode = os MCPs do
    `opencode.jsonc` do host (`GET /api/routine-agents/opencode-options`), com o MCP de navegador
    detectado pelo nome. As ferramentas internas aparecem fixas ("Sempre liberadas").
  - **Skills por motor** (OPE-153), no mesmo bloco de Ferramentas/MCPs, com a lista compartilhada
    `SearchableCheckList` (`src/components/ui/check-list/`: busca, switches, skeleton e as chaves salvas que
    sumiram como "(não encontrada)", sem impedir o salvamento). Os MCPs do host usam a mesma lista.
    - **Motor Opex** (`RoutineOpexSkillsCard`): **todas** as skills de Agente Opex › Skills (D2), com
      "Ligada/Desligada no Agente Opex" só como informação; grava `opex.enabledSkills` (nomes). A lista vem
      de `GET /api/opex/skills?versions=0` (`useOpexSkillOptions`), sem a verificação de versão no GitHub:
      o editor não depende do GitHub estar no ar. Skill
      recém-adicionada que não existe → 400 `ROUTINE_SKILL_NOT_FOUND`.
    - **Motor OpenCode** (`RoutineOpencodeSkillsCard`, D8): as skills **globais** ligadas e as
      **nativas** do host (selo "Nativa"), vindas de `GET /api/routine-agents/opencode-options` (campo
      `skills`, pela mesma listagem da aba Skills do OpenCode, `listResources("skill", "global")`;
      as desligadas na aba do OpenCode não aparecem); grava `opencode.enabledSkills`. OpenCode
      desligado → `ErrorState` com "Tentar novamente" (vale também para os MCPs do host) e a seleção
      salva continua visível ("(salva; OpenCode indisponível)").
    - **D3:** agente novo ou configuração antiga sem o campo começa com **nenhuma** skill nos dois
      motores (`withRoutineEngineDefaults` em `schemas.ts`, aplicado no DTO, no snapshot e nos motores).
  - **Limites** (vazio = sem limite): execuções simultâneas, tempo máximo ativo, tempo máximo total
    esperando, **máximo de tokens** (D1) e espera viva máxima (sem valor: 10 min).
  - **Gatilhos** (vários): a cada N minutos/horas, diário em horário fixo, dias da semana com
    horário, único (data e hora) — sempre no horário de Brasília (UTC−3 fixo) — e **Webhook
    externo** (liga/desliga). O manual está sempre disponível.
    - **Horário digitado (OPE-253)**: todos os campos de horário dos gatilhos (Das/Às do intervalo e o
      horário do diário, semanal e único) usam o `TimePicker` digitável: digita-se o `HH:mm` (máscara 24 h,
      Brasília) ou escolhe-se na lista de 5 em 5 min. Qualquer minuto vale (ex.: 08:07); horário inválido
      não é gravado e o campo volta ao anterior. Limpar a janela continua sendo pelo botão "Limpar".
    - **Intervalo com janela (OPE-1)**: o gatilho `kind: "interval"` aceita dois campos opcionais
      `from`/`to` (`HH:mm`, horário de Brasília), exibidos como **Das/Às** no editor, mesmo padrão do
      horário diário. **Sem janela** (ambos vazios): comportamento idêntico ao atual (a cada N
      minutos/horas contados do último disparo, dispara 24h); **nada é migrado nem alterado**. **Com
      janela**: dispara só dentro dela, **inclusive `das` e `às`**. `das` sempre dispara; `às`
      dispara quando `(às − das)` é múltiplo do intervalo (`(toMin − fromMin) % stepMinutes == 0`),
      ex.: *a cada 15 min das 08:00 às 20:00 → 08:00, 08:15, …, 20:00*; caso contrário o último
      disparo fica antes de `às`. **Fora da janela não dispara e não acumula**: depois do último
      disparo do dia, o próximo é o `das` do dia seguinte; o disparo perdido continua sendo **um
      só** (nada de rajada na abertura). **Grade diária ancorada em `das`**: `das`, `das+N`,
      `das+2N`, …; reinicia a cada dia; **ignora `lastFiredAt`, considera `now`**; próximo horário
      **estritamente depois** de `after`. **Um único gatilho**: não consome o teto de 20 gatilhos.
      `nextFireAt`/`nextAt` (`schedule[].nextAt`)/`nextFireAt` (lista e página) refletem a janela;
      `buildTriggerStates` recalcula ao salvar com o mesmo critério (gatilho inalterado mantém
      `nextAt`, alterado ganha novo; comparação `JSON.stringify(old.trigger) ===
      JSON.stringify(trigger)`); `describeTrigger` descreve `A cada N min (HH:mm–HH:mm)`, ex.: `A
      cada 15 min (08:00–20:00)`. **Validação 400** (`routineTriggerSchema`, `superRefine`, pt-BR):
      intervalo com **só uma das pontas** preenchida; **`às <= das`**; **`HH:mm`** inválido. A janela
      **não pode cruzar a meia-noite** (`às > das` obrigatório; mensagem documenta a restrição).
  - **Murais** (OPE-256, só editando, entre Gatilhos e Provisionamento): os murais a que o agente tem acesso, na ordem
    das abas dele (arrastar reordena só neste agente), com os selos "Criado por …" e "Compartilhado com N", criar
    (nasce vazio), editar nome, descrição e **agentes com acesso** (`SearchPicker` com seleção múltipla), histórico do
    layout com "Voltar a esta versão" e excluir. Cada ação salva na hora, fora do "Salvar" do agente (a seção fica fora
    do `<form>` do agente, que é enviado pelo próprio botão "Salvar"). Ver `modules/murals.md`, "Gestão no editor".
  - **Provisionamento** (só editando): status, agente no Engramind, canais base, extras com o motivo
    (cada um com **"Remover"**), **canais bloqueados** (com **"Assinar de novo"** e **"Desbloquear"**) e o
    campo **"Bloquear canal"**, avisos, pasta no host, **"Tentar de novo"** e **"Reprovisionar"**.
- Não existe exclusão. **Pausar**: agendados não disparam (o vencido na pausa é descartado, sem
  acumular), webhook 409 `ROUTINE_AGENT_PAUSED`, execuções em andamento terminam normalmente.
  **Arquivar**: os efeitos da pausa + sai da lista padrão e de `/agentes-rotineiros`; desarquivar volta
  **pausado**. O Engramind fica intacto (agente, token, canais, memórias).
- Editar objetivo ou instruções **não** reprovisiona.

## Clonar (OPE-252, D23, `clone.ts` + `cloneRoutineAgent`)

- **Onde**: botão **"Clonar"** em cada agente da lista da aba Rotineiros (inclusive arquivados) e no cabeçalho de
  `/agentes-rotineiros/[id]`, logo depois de "Configurar" (`RoutineCloneButton`). Desativado com a dica "Aguarde o nome
  do agente ser gerado" enquanto o original não tem nome (D8). A mesma regra vale no servidor: prévia e criação de uma
  origem sem nome (inclusive a que perdeu o nome depois de o diálogo abrir) respondem 409 `ROUTINE_AGENT_NAME_PENDING`.
- **Diálogo** (`RoutineCloneDialog`): lê `GET /api/routine-agents/[id]/clone` (`{ suggestedName, takenNameKeys,
  secretNames }`) e mostra o nome sugerido, o que é e o que não é copiado, o aviso "nasce pausado" e os segredos a
  preencher. O nome usa o MESMO schema da API (`routineCloneInputSchema`, 2 a 80 caracteres); na tela, com as chaves
  já usadas (inclusive arquivados), recusa na hora "Já existe um agente rotineiro com esse nome" e desativa "Clonar";
  o 409 `ROUTINE_AGENT_NAME_TAKEN` da API (corrida) vira erro no campo. Sucesso: toast "Agente X criado: o
  provisionamento começou" com **"Abrir"** (na aba Rotineiros abre o editor do clone; na página, a página do clone).
  Na aba Rotineiros, clonar a partir do filtro "Arquivados" volta a lista para "Ativos e pausados", onde o clone aparece.
  Reler a prévia com o diálogo aberto (reconexão, tempo real) não apaga o nome digitado: a sugestão nova só entra com o
  campo intacto; editado, o valor do dono fica e é revalidado contra os nomes novos. Se a releitura falhar com uma prévia
  válida já carregada, o formulário continua montado (com o rascunho) e um aviso traz "Tentar novamente". A volta para
  "Ativos e pausados" acompanha a mutação: vale mesmo se o diálogo for fechado antes da resposta.
- **Nome enumerado** (`nextCloneName`): o nome do original + o primeiro número livre ("Garimpeiro" → "Garimpeiro 2",
  "Garimpeiro 3"…); se o original termina em número, a contagem parte dele ("Garimpeiro 2" → "Garimpeiro 3"). Sem
  diferenciar maiúsculas nem acentos (`routineNameKey`); a base é cortada para caber em 80 caracteres e o sufixo é
  incrementado com inteiro exato (`BigInt`), mesmo acima de `Number.MAX_SAFE_INTEGER`. Se o sufixo não couber junto de
  ao menos um caractere da base, o nome inteiro vira a base e a contagem recomeça em 2 (a base nunca some). O slug nasce do
  nome novo pelas regras de sempre (colisão ganha sufixo) e não muda depois.
- **Copiado** (`POST /api/routine-agents/[id]/clone`, pelo mesmo caminho de criação `insertRoutineAgent` do "Novo"):
  objetivo, instruções, motor, os blocos `opex`/`opencode` inteiros (provedor, modelo, variante, fallbacks,
  ferramentas, MCPs, skills, `httpRequests`), `confirmIrreversible`, limites e gatilhos (mesmas janelas, horários e
  dias). As skills são copiadas como estão, sem a conferência `ROUTINE_SKILL_NOT_FOUND`; um provedor inválido de antes
  de D9 também (o clone herda o mesmo aviso).
- **Estado inicial**: **Pausado**, com os gatilhos agendados (intervalo, diário, semanal e único) desligados
  (`enabled: false`, `cloneTriggers`); o webhook mantém o estado do original (a pausa já o recusa com 409). O **manual
  segue disponível** no clone pausado (`clonedFrom.manualWhilePaused`, `isCloneManualHold`): "Executar agora" fica
  liberado (`runDisabledReason`) e o POST manual passa por `assertRunnable(agent, "manual")`; agendados, webhook e Agente
  Opex continuam recusados (409 `ROUTINE_AGENT_PAUSED`). A marca some na primeira mudança de status feita pelo dono
  (Retomar, Pausar, Arquivar): dali em diante o clone segue a regra de qualquer agente. Clonar um arquivado gera um clone pausado (fora do arquivo).
- **Não copiado**: execuções, entradas, memórias, murais (OPE-255), token, pasta de trabalho e os **valores** dos segredos. O clone é
  um agente novo no Engramind, com agente, token e canal próprios (provisionamento normal, ver abaixo).
- **Segredos**: o clone grava em `clonedFrom` (`{ agentId, name, secretNames, at }`) só os **nomes** dos segredos do
  original (projeção de `name`; o valor nunca é lido). O DTO traz `clonedFrom: { id, name }` e `missingSecrets` (os
  nomes que ainda faltam no clone, numa consulta de nomes por lote só para os clones). O aviso
  `RoutineMissingSecretsNotice` aparece no editor (seção Geral), acima das abas da página ("Ir para Segredos") e no
  topo da aba Segredos, onde **"Preencher"** abre "Novo segredo" com o nome já preenchido. Some sozinho quando todos
  são cadastrados (o `routine-agent-updated` do segredo relê o agente).
- **O original não recebe escrita** (nem nome, estado, provisionamento ou auditoria). A auditoria `CRIAR` fica no
  clone, com `evento: "clonar"`, `origem: { id, nome }` e `segredosPendentes` (nomes).

## Exportar e importar em JSON (OPE-257, `transfer.ts` + `server/transfer.ts`)

Leva a configuração dos rotineiros entre ambientes/contas sem recriar cada agente no editor. Segue o padrão do
Exportar/Importar das contas do OpenCode (OPE-237) e do JSON da Visualização do Engramind (OPE-142), com os componentes
compartilhados de `src/components/ui/json-import/` e `JsonExportDialog`.

- **Formato** (`opex-routine-agents`, versão 1, módulo puro `transfer.ts`; o MESMO schema na tela e na API):
  `{ "$schema": "opex-routine-agents", "version": 1, "exportedAt": "<ISO>", "agents": [...] }`, até 200 agentes
  (`ROUTINE_AGENTS_FILE_MAX`). `$schema`, `version` e `exportedAt` são opcionais, mas `$schema`/`version` diferentes são
  recusados no próprio campo. Cada agente leva o que o Clonar copia: `name` (obrigatório, 2 a 80), `objective`,
  `instructions`, `engine`, os blocos `opex` e `opencode` inteiros (provedor, modelo, variante, fallbacks, ferramentas,
  MCPs, skills, `httpRequests`), `confirmIrreversible`, `limits`, `triggers` e `secretNames` (só os **nomes**). Campos
  ausentes assumem o padrão do "Novo agente" (D5); o mínimo válido é nome, objetivo ou instruções e o modelo do motor
  (o padrão é o motor Opex, que exige provedor e modelo; no OpenCode, o modelo), porque as regras do editor
  (`routineAgentInputSchema`) valem com o caminho `agents[i].…`. O exemplo do campo "Colar texto" é esse mínimo
  (`ROUTINE_IMPORT_EXAMPLE`). Chave desconhecida é erro ("Campo desconhecido").
- **MCPs do motor Opex pelo slug** (D3): o id do banco muda entre instâncias; o Exportar troca cada id pelo slug do MCP
  (um MCP apagado sai) e o Importar troca o slug pelo id local (slug inexistente sai da lista, com aviso). Ferramentas
  (`mcp_{slug}_{ferramenta}`), skills e MCPs do OpenCode no host entram como estão (D4).
- **Nunca vão no arquivo**: valores de segredo, execuções, entradas, memórias, murais, token, pasta de trabalho,
  provisionamento (canais extras e bloqueados, D1: os slugs têm o espaço de nomes da instância de origem), status,
  slug e ids.
- **Exportar** (botão na aba Rotineiros e no cabeçalho de `/agentes-rotineiros/[id]`, logo depois de "Clonar";
  `RoutineExportDialog`): o diálogo abre com o `SearchPicker` de seleção múltipla já aberto, com **"Todos (N)"**
  fixo no topo (marca todos os exportáveis; com todos marcados, limpa) e todos os agentes, arquivados com o selo
  "Arquivado" e os sem nome (D8) bloqueados com a dica "Aguarde o nome do agente ser gerado". Da página do agente,
  ele já vem marcado. **Teto de 200 por arquivo** (dito sob o seletor): acima disso "Todos" fica bloqueado com "Mais de
  200 agentes: escolha até 200 por arquivo e exporte em lotes" e, com 200 marcados, os demais ficam bloqueados (nada é
  cortado em silêncio). "Todos" só libera com as duas listas (ativos/pausados e arquivados) carregadas; se uma falhar,
  um aviso sob o seletor diz qual e traz "Tentar novamente". Sem escolha, o estado vazio "Escolha os agentes" fica no
  lugar do JSON e Copiar fica desativado; com escolha, o JSON acompanha (`POST /api/routine-agents/export` `{ ids }`,
  consulta fora de `routineKeys.all` e sem cache), com **Copiar** e o aviso "Contém as instruções e os nomes dos segredos
  (os valores não vão no arquivo)". Ao trocar a escolha, o JSON anterior não fica copiável: o bloco volta ao skeleton e
  Copiar fica desativado até chegar o da escolha atual. Respostas: `{ json, count, skipped }`; 409
  `ROUTINE_EXPORT_EMPTY` ("Nenhum agente para exportar"), 409 `ROUTINE_AGENT_NAME_PENDING` (agente sem nome) e 409
  `ROUTINE_EXPORT_INVALID` (nenhum escolhido passa nas regras do Importar). Cada agente é conferido com as regras do
  Importar (`fileAgentIssues`): o que seria recusado no destino (ex.: provedor inválido de antes da D9 no motor Opex)
  fica fora do arquivo e aparece em `skipped` (nome e motivo), listado no diálogo com "corrija em Configurar e exporte
  de novo" — o arquivo nunca é recusado inteiro. Os **nomes** dos segredos são os cadastrados (projeção de `name`; o
  valor nunca é lido) mais os ainda pendentes do clone ou da importação (`clonedFrom`/`importedFrom.secretNames`), sem
  repetir: reexportar um agente que ainda não recebeu o segredo leva o aviso adiante. O arquivo representa **todos** os
  nomes já gravados, sem teto de quantidade em `secretNames` (inclusive registros antigos acima de 50): o Exportar nunca
  omite um agente por causa dos segredos, e o Importar guarda todos como pendentes. No cadastro (`server/secrets.ts`),
  um **nome pendente sempre pode ser preenchido**, mesmo com 50 ou mais cadastrados; o teto de 50 cadastrados
  (`MAX_ROUTINE_SECRETS`, 409 `ROUTINE_SECRET_LIMIT`) vale só para nomes fora dos pendentes — inclusive ao renomear um
  pendente preenchido para um nome fora dos pendentes, que conta como cadastrar esse nome (os outros segredos já no teto →
  409); trocar valor ou descrição e renomear entre nomes fora dos pendentes seguem livres. A edição só grava sobre o nome
  lido (filtro `_id` + `name`): se outra edição renomeou o segredo no meio-tempo, nada é gravado e a resposta é 409
  `ROUTINE_SECRET_CHANGED` ("recarregue e tente de novo"). Como o arquivo não tem teto
  de nomes, o cadastro não precisa travar nem desfazer gravações: cadastro, renomeação e troca de valor gravam direto,
  como antes da OPE-257. A aba Segredos virtualiza a lista acima de 50 segredos (`VirtualizedRows`). O diálogo lista
  os omitidos numa área rolável de altura limitada; o diálogo inteiro cabe na altura da janela, com o corpo rolando e o
  rodapé com Copiar sempre visível (`JsonExportDialog`). Auditoria `EXECUTAR` em cada agente exportado
  (`{ operacao: "exportar", quantidade }`).
- **Importar** (`RoutineImportDialog`): **Arquivo** (`.json`) ou **Colar texto**; o JSON é validado na tela
  (`parseRoutineAgentsJson`), sem consultar o servidor: inválido lista os erros em pt-BR por caminho
  (`agents[1].triggers[0].to`) e não grava nada; lista vazia mostra "Nenhum agente no arquivo". Em seguida, a
  **prévia** (`POST /api/routine-agents/import/preview`, o arquivo; não grava) devolve por agente: situação **Novo**,
  **Já existe** (nome usado no Opex, inclusive arquivado, sem diferenciar maiúsculas/acentos) ou **Repetido no
  arquivo**; o **nome final**; o agente de mesmo nome e as diferenças (rótulos: objetivo, instruções, motor, modelo,
  ferramentas, MCPs, skills, chamadas HTTP, confirmação, limites, gatilhos; vazio = "Igual ao existente"); motor e
  modelo; quantos agendados serão desligados; se a URL do webhook muda; os segredos a preencher; e os avisos (MCP
  inexistente, skill do Agente Opex inexistente, provedor não configurado neste Opex por `getAiProviderStatuses` e, no
  motor Opex com provedor configurado, o **modelo** conferido no catálogo do destino — `listAiModels`, uma consulta por
  provedor do arquivo, em paralelo e com prazo de 8 s (`PREVIEW_CATALOG_TIMEOUT_MS`; ao expirar, a consulta é abortada e
  só aquele agente fica sem conferência): "Modelo X não está disponível em Y neste Opex" ou, com o catálogo fora do ar
  ou sem resposta no prazo, "o modelo não foi conferido" —; no OpenCode, "O modelo do OpenCode no host não é conferido na importação"). Os avisos não bloqueiam: o
  agente nasce pausado.
- **Nome final** (D2, `planImportNames`): na ordem do arquivo, o nome livre fica e o já usado (no Opex ou num item
  anterior do arquivo) ganha o próximo número livre (`nextCloneName`, "Garimpeiro" → "Garimpeiro 2"). Não depende da
  seleção (marcar ou desmarcar não muda nomes); o card mostra "Será criado como **X**" e a gravação usa exatamente
  esse nome. Agentes existentes nunca são sobrescritos.
- **Revisão**: cards marcáveis (começam desmarcados), resumo com selecionados, novos, já existentes e repetidos,
  "Selecionar todos"/"Limpar seleção" e lista virtualizada. Rodapé com o aviso "Isso cria N agentes pausados e inicia
  o provisionamento de cada um no Engramind" e a confirmação explícita "Entendo que os agentes serão criados"; o botão
  "Importar N agentes" só libera com seleção e confirmação.
- **Gravação** (`POST /api/routine-agents/import` `{ total, exportedAt?, items: [{ key, name, agent }] }`, 201
  `{ created, failed }`): só os marcados, na ordem do arquivo, pelo mesmo caminho do "Novo" e do Clonar
  (`insertRoutineAgent`). Antes de gravar, confere que os nomes continuam livres e únicos entre si; senão 409
  `ROUTINE_IMPORT_NAMES_CHANGED` sem criar nada, e a tela refaz a prévia sozinha mantendo a seleção. Falha no meio
  (corrida) responde 409 `ROUTINE_IMPORT_PARTIAL` com os criados e as falhas (a tela refaz a prévia). Sucesso: toast
  "N agentes importados: o provisionamento começou" (com 1, "Abrir" abre o editor do agente) e a lista volta para
  "Ativos e pausados".
- **Estado inicial** (mesma regra do Clonar): **Pausado**, com os gatilhos agendados desligados (`cloneTriggers`; o
  webhook mantém o estado do arquivo e a pausa o recusa; a URL é a do agente novo). "Executar agora" fica liberado até
  a primeira mudança de status feita pelo dono (`importedFrom.manualWhilePaused`, `isCloneManualHold`). Um "once" com
  data passada entra desligado e continua assim. O provisionamento normal roda em seguida (agente, token, canais e o
  subagente escolhe os extras do zero); cada agente dispara o próprio provisionamento, como no "Novo".
- **Segredos**: `importedFrom` (`{ name, secretNames, exportedAt, at, manualWhilePaused }`) guarda o nome no arquivo e os
  **nomes** dos segredos; o DTO traz `importedFrom: { name, manualWhilePaused }` e `missingSecrets`. O aviso
  `RoutineMissingSecretsNotice` (com `origin: { kind: "import" }`) diz "Importado de um arquivo JSON. Os valores dos
  segredos não vão no arquivo: cadastre, na aba Segredos, os que o agente usa." nos mesmos lugares do clone, com
  "Preencher".
- **Auditoria**: `CRIAR` em cada agente criado, com `evento: "importar"`, `origem: { arquivo: { quantidade, exportedAt },
  item, nomeNoArquivo }` e `segredosPendentes` (nomes). Tempo real pelo `routine-agent-updated` de sempre.

## Nome e objetivo gerados (D8, `identity-plan.ts` + passo `identity`)

- **Objetivo ou instruções são obrigatórios** ("Preencha o objetivo ou as instruções: o provisionamento
  gera o resto a partir deles"); nome e objetivo podem ficar vazios (campos com "Opcional: gerado pelo
  provisionamento se ficar vazio").
- Criado sem nome, o agente ganha slug `pendente-<id>` e `nameKey` `pendente:<id>` provisórios
  (chaves únicas próprias); a tela mostra "Agente rotineiro (gerando nome…)".
- Passo **`identity`** (o primeiro do provisionamento, antes do Engramind): o mesmo modelo do card
  "Subagente de provisionamento" responde `{ name, objective }` só com o que está vazio. Validação
  restritiva (`parseGeneratedIdentity`): nome com uma ou duas palavras, inicial maiúscula, só letras,
  até 30 caracteres, sem "Agente"/"Rotineiro" e sem repetir um agente fixo (`navLabel` do
  `AGENT_CATALOG`) nem outro rotineiro (sem diferenciar acentos); objetivo não vazio. Recusada, **uma**
  nova tentativa com o motivo; recusada de novo → "com erro" com "Não foi possível gerar o nome do
  agente: <motivo>. Informe o nome e o objetivo e tente de novo." ("Tentar de novo" retoma por ele).
- Grava só se o campo continua vazio, marca `generated.name`/`generated.objective` (selo **"Gerado"**
  no editor, que some quando o dono edita o campo), troca o slug provisório pelo definitivo e audita
  "gerar identidade".
- Edição: esvaziar o nome ou o objetivo de um agente provisionado roda só o passo (modo `identity`); o
  slug e os canais não mudam.

## Subagente de provisionamento (`server/provisioning.ts`)

- Cada chamada ao modelo do provisionamento tem teto de 3 min (`PLANNER_TIMEOUT_MS`, com `AbortSignal` e
  corrida que fecha o passo mesmo que o provedor ignore o sinal): estourou → provisionamento "com erro"
  com mensagem acionável, o registro em processo é liberado e "Tentar de novo" funciona.

Roda sozinho ao criar (em segundo plano, deduplicado por agente) e aplica tudo sem aprovação:

Os nomes de canal abaixo são **lógicos**: no Engramind eles levam o app da instância na frente
(`<app>/agentes/rotineiros/<slug>`, OPE-206), e as telas continuam mostrando o nome lógico
(`channelDisplay`). Ver `modules/engramind.md`, "Isolamento por instância e nomes dos canais (OPE-206)".

1. cadastra o agente `<app>/rotineiro-<slug>` no Engramind (app da chave da instância) com o nome **"Agente <nome>"** (OPE-170: o
   prefixo não é duplicado quando o nome já começa com "Agente ", até 120 caracteres; a rede esconde o
   prefixo e mostra só "<nome>"), com token de app (admin se não houver). Reprovisionar não renomeia:
   agente que já existe mantém o nome;
2. emite o token `agent` (escopos `read`, `write`) e guarda **cifrado** em `engramindToken` do
   documento — nunca vai para DTO, navegador, modelo, log ou auditoria (só o prefixo);
3. cria `agentes/rotineiros/global` e o canal próprio `agentes/rotineiros/<slug>` (admin) e assina
   `opex`, o global e o próprio (`inject`);
4. lista os canais (`GET /v1/channels`), pede ao modelo de D2 um JSON com `subscribe`/`create`
   (`provision-plan.ts`): canal inexistente é descartado com aviso, `create` que já existe vira
   assinatura, os canais reservados (`isReservedChannel`: a raiz do app, `<app>/agentes/...` e os nomes
   antigos `agentes/...`) ficam de fora, no máximo 8 extras; canais de **outros apps** continuam elegíveis;
5. motor OpenCode: cria `~/opex-rotineiros/<slug>` no host pelo OpenCode (`workdir`).

**Clone (OPE-252, D23):** o clone nasce com os extras do original (`created: false`) e os bloqueados na semente do
provisionamento. No passo 4, em `create`/`retry`, ele **não chama o subagente**: assina os extras do original que ainda
existem no Engramind e não estão bloqueados; os que sumiram (ou bloqueados) saem dos extras com aviso ("Canal extra do
original não existe mais: X — ignorado"). "Reprovisionar" no clone segue o subagente, como em qualquer agente.

Cada passo marca `provisioning.steps.*`. Falha → status **"Provisionamento com erro"** com a
mensagem; o agente não executa. **"Tentar de novo"** retoma: os passos são idempotentes (agente,
token válido, canais e assinaturas não duplicam) e os extras já avaliados não são reavaliados.
**"Reprovisionar"** refaz só os extras e **acrescenta** — nunca remove os base nem os extras antigos,
e nunca traz de volta um canal **bloqueado** (ver abaixo).

O provisionamento vivo fica num registro em processo (`server/provisioning-registry.ts`). Um
"Provisionando"/pendente **sem** provisionamento vivo é obsoleto (o servidor reiniciou no meio): o tick
o marca "com erro" depois de 2 min ("O provisionamento foi interrompido… Use \"Tentar de novo\"") e
"Tentar de novo"/"Reprovisionar" o aceitam na hora; com o provisionamento vivo, a API responde 409
`ROUTINE_AGENT_PROVISIONING`.

## Canais extras e bloqueados (`server/provisioning-channels.ts`, OPE-143)

- `provisioning.blocked` (`{ channel, name, at }[]`, ausente = vazio) é a lista de canais que o dono
  removeu ou bloqueou **naquele agente**; `channels` e `extras` não mudam de forma. O bloqueio é por
  agente: outro agente que assine o mesmo canal não é afetado.
- **Remover** (extra) / **Bloquear canal** (qualquer canal elegível fora dos extras, escolhido entre os
  canais ativos do Engramind): o Opex cancela a assinatura **exata** do agente (`DELETE
  /v1/subscriptions/:id` do alvo exato, nunca por prefixo; sem assinatura = `absent`, sem erro), tira o
  canal de `extras` e o registra em `blocked`. O canal, as memórias e os outros assinantes continuam.
  Confirmação na tela (destrutivo).
- **Assinar de novo**: assina o canal (`inject`), devolve-o aos extras (motivo "Assinado de novo pelo
  dono") e o retira do bloqueio; recusa com 409 `ROUTINE_CHANNEL_LIMIT` acima de 8 extras e com 409
  `ROUTINE_AGENT_NOT_PROVISIONED` se o agente ainda não foi cadastrado no Engramind. **Desbloquear**: só
  retira do bloqueio (o canal volta apenas se um Reprovisionar o propuser).
- O Engramind é acionado **antes** de gravar: se falhar, 502 `ROUTINE_CHANNEL_ENGRAMIND_FAILED` ("Nada foi
  alterado") e o registro do agente fica como estava. Canais base (`opex`, o global e o próprio) → 400
  `ROUTINE_CHANNEL_BASE`; slug não elegível (`agentes/...` reservados) → 400 `ROUTINE_CHANNEL_INVALID`. **Exceção
  do dono**: o canal próprio de **outro rotineiro existente** (`agentes/rotineiros/<slug>`, `isOtherRoutineChannel`)
  pode ser ligado de propósito por Remover/bloquear + **Assinar de novo** (ex.: o Acompanhador lendo as receitas e
  contas do Candidatador); o provisionamento automático continua sem nunca propor nem assinar esse canal; com o
  provisionamento vivo → 409 `ROUTINE_AGENT_PROVISIONING` (o `save()` dele gravaria por cima).
- As ações de canal de um agente correm **em fila** (`withChannelLock`, em `provisioning-registry.ts`): cada uma lê
  o estado já com o resultado da anterior, então duas ações quase simultâneas em canais diferentes mantêm as
  duas. Um provisionamento iniciado no meio de uma ação espera a fila esvaziar antes de ler o agente
  (`whenChannelActionsDone` em `startProvisioning`), para o `save()` dele não apagar o bloqueio recém-gravado.
- No provisionamento o bloqueio vale em três pontos: o prompt do subagente tira o bloqueado da lista e
  traz "Bloqueados pelo dono (não assine nem crie…)"; `parseExtraChannelPlan` descarta o bloqueado em
  `subscribe` e em `create` (aviso "está bloqueado neste agente: ignorado"); e a assinatura final filtra
  os bloqueados. "Tentar de novo" preserva a lista. Na execução, os canais assinados saem de `extras`, então
  o bloqueado fica fora do contexto e da lista de memória.
- API do dono: `POST /api/routine-agents/[id]/provisioning/channels` com `{ action: "block" | "unblock" |
  "resubscribe", channel }` (devolve o DTO). Auditoria `ATUALIZAR` na entidade do agente, com
  antes/depois de `extras` e `bloqueados` e `evento` ("remover canal extra", "bloquear canal", "desbloquear
  canal", "assinar canal de novo"); tempo real `routine-agent-updated`.
- Agente Opex: `block_routine_agent_channel` (destrutiva; exige `mcp:owner:destructive` por token) e
  `unblock_routine_agent_channel` (`assinar=true` assina de novo).

## Memória e rede (`src/features/ai/agents.ts`)

- Listas `routine-global` (`agentes/rotineiros/global`) e `routine-specific` (`scope: "routine"`,
  `agentes/rotineiros/<slug>`); `MemoryListScope.routineSlug`; `listOfChannel` reconhece os dois.
- Cada rotineiro é uma identidade dinâmica `rotineiro-<slug>` (fora de `MEMORY_IDENTITIES`):
  `isOpexMemoryAgent` marca o selo nas Identidades e a rede `/engramind` usa o ícone dos rotineiros.
  O consumo aparece como o dos outros agentes porque toda leitura usa o token do agente (webhook
  `memory.consumed`).
- Cada ativação lê o contexto com o token do agente (`getAgentMemoryContext(..., { target })`):
  `opex`, o global, o próprio e os extras. Engramind fora do ar sem cache → **Erro** acionável.
- O agente lê e grava em qualquer canal assinado e não arquivado (D13; lista de permissão conferida
  antes de chamar o Engramind, `ROUTINE_CHANNEL_NOT_ALLOWED` com os canais válidos), por
  `server/memory-channels.ts` com o token do agente:
  - `remember` (`texto`, `canal?`, `chave?`, `titulo?`, `tags?`, `categoria?`; `lista` só por
    compatibilidade): com `chave`, `POST /v1/memories` com `key` + `upsert: true` — uma entrada por item
    (D14). Sem chave e com similar ≥ 0,9, a resposta orienta usar `update_memory` ou chave.
  - `update_memory` (`id`, `texto?`, `titulo?`, `categoria?`, `tags?`, `versao?`): `PATCH` com
    `expected_version`; versão diferente → 409 acionável; memória de canal fora da lista é recusada.
  - `list_my_memories` (`canal?`, `chave?`, `formato`, `cursor?`, `limite`): texto inteiro (sem corte),
    `titulos` com `fields=title` (até 200 por página; 50 no completo), `parcial` + `proximoCursor` + aviso
    quando há mais páginas (D15). A descrição da ferramenta (igual nos dois motores, sem citar outras
    ferramentas pelo nome) trata a consulta por `chave` como uso normal, começando pela chave `indice`
    (`ROUTINE_MEMORY_INDEX_KEY`, `constants.ts`), e a listagem `titulos` do canal inteiro como exceção (OPE-209).
  - Sem limite de gravações por turno: `remember` e `update_memory` gravam quantas o trabalho exigir (o
    teto de 5 caiu na OPE-163; a memória própria dos outros agentes mantém o `SELF_MEMORY_TURN_LIMIT`).
    Decisão do dono no planejamento da OPE-163: **não** há configuração de limite (nem nas configurações do
    Engramind); as travas contra laço são as que já existem (tokens, tempo ativo e teto técnico do turno).
  - Token do agente recusado (`AUTH_INVALID`, pelo código): repete com a credencial do Opex no mesmo
    canal (já conferido na lista), com aviso no log e na execução. Escrita negada no canal
    (`SCOPE_REQUIRED`/`CHANNEL_NOT_SUBSCRIBED`) → `ROUTINE_CHANNEL_FORBIDDEN` (reprovisionar); outros
    erros sobem sem repetir. Auditoria na entidade das memórias (`canal`, `chave`, `execucao`, sem texto).
  - As instruções da execução listam os canais graváveis e mandam usar chave fixa por item.
  - **Memórias por índice (OPE-209)**: as instruções não mandam mais listar o canal inteiro antes de
    trabalhar (em canais grandes, a listagem de títulos ocupava dezenas de milhares de caracteres reenviados
    em todos os passos). A regra geral, nos dois motores e com o prefixo das ferramentas no OpenCode:
    - ler primeiro a memória de chave `indice` do canal (`list_my_memories` com `chave: "indice"`, o mapa
      das chaves, uma por linha `chave — o que guarda`) e buscar o resto por `chave`;
    - listar os títulos do canal inteiro (formato `titulos`, seguindo o cursor) só quando o canal não tem
      `indice` ou o item não está nele, acrescentando ao índice o que encontrar;
    - canal sem `indice`: o agente cria o índice uma única vez, com as chaves que já existem, por `remember`
      com `chave: "indice"`. Não há verificação no servidor: conferir a cada execução custaria uma chamada ao
      Engramind e mudaria as instruções (quebra o cache); depois de criado, a regra de leitura passa a valer.
      Se o índice não couber numa memória (`ROUTINE_MEMORY_TEXT_MAX`, 20 mil caracteres, o teto do `texto` de
      `remember`/`update_memory`), o `indice` fica como mapa curto e o resto vai para índices por tema
      (`indice-<tema>`), citados nele — como o `indice-receitas` do Candidatador;
    - chave nova criada na execução entra no `indice` do mesmo canal na mesma execução, editado com
      `update_memory` com o id e a `versao` lidos: duas gravações simultâneas no índice de um canal
      compartilhado dão o 409 "releia e tente de novo", em vez de uma apagar a outra (`remember` com a mesma
      chave sobrescreveria sem conferir a versão);
    - leituras e consultas independentes (várias chaves, canais diferentes) saem juntas, no mesmo passo;
    - instruções próprias do agente (ex.: o Candidatador, com `indice` e `indice-receitas`) valem por cima da
      regra geral. A listagem continua disponível: nenhum agente perde acesso a memória nenhuma.
    - Validação depois da implantação: comparar tokens por execução e taxa de cache por agente em
      `ai_consumption_logs.tokenDetails` (origem `routine-agent`) antes e depois da mudança.
- Aba **Memórias** da página: um card só (`AgentUniverseCard`, compartilhado com os demais agentes desde a
  OPE-148) com o universo do agente `opex/rotineiro-<slug>`; "Nova memória" começa no canal próprio. O card
  inteiro ocupa a altura visível da tela (`fill="viewport"`, ver `aicontext/modules/engramind.md`, "Altura dos
  universos").

## Conversa com o agente (OPE-160)

Na Visão geral da página do agente, o dono **conversa** com o agente sem disparar uma execução: o turno
carrega só as ferramentas e as memórias dele e **nenhuma instrução** além do que o dono digita.

- **Não é execução**: não cria `routine_runs`, não entra na fila nem ocupa vaga, não consome nem estoura
  os limites de tempo e tokens, não muda última execução nem próximo disparo e não aparece em Execuções
  nem nas métricas das execuções (nem nas conversas das métricas do Opex/Maddox).
- **Sessões**: várias por agente, nas coleções do Agente Opex (`opex_sessions.agent = "routine"` +
  `routineAgentId`, índice `{ agent, routineAgentId, lastMessageAt }`, migração
  `ensure-routine-chat-session-indexes`). O filtro "sessões do Agente Opex" (`opexSessionAgentFilter`,
  `src/features/opex-agent/session-filter.ts`) exclui `maddox` e `routine`: a conversa de rotineiro nunca
  aparece na lista, nos jobs, na retenção nem nas métricas do Agente Opex. Sessão de outro agente → 404.
  A retenção automática não arquiva nem exclui essas conversas: o dono as exclui na lista de sessões.
- **Turno** (`server/chat/turn.ts`, `prepareRoutineChatTurn`), montado para o runner do Agente Opex (o mesmo
  stream NDJSON, gravação, título e confirmações; perfil de turno `PreparedChatTurn` em `runner.ts`):
  - modelo e provedor da **configuração atual** do agente (motor Opex);
  - ferramentas liberadas (`appToolsFor`: menos as desligadas pelo dono no Agente Opex e os grupos
    proibidos), MCPs liberados (`mcpToolsFor`), skills da seleção (`routineSkillsForRun`) e a memória
    (`remember`, `update_memory`, `list_my_memories`, mesmas regras de canal e sem limite de gravações
    por turno; a auditoria registra `conversa` no lugar de `execucao`);
  - contexto de memórias com o **token do agente** (`getAgentMemoryContext(..., { target })`, canais por
    `routineMemoryChannels`: `opex`, o global, o próprio e os extras ativos), com o foco na mensagem;
    Engramind fora do ar sem cache → erro acionável na resposta; com cache → aviso no chat;
  - ferramentas de mural (OPE-255, as mesmas da execução, sem confirmação; auditoria com `conversa`);
  - prompt de sistema = `routineChatInstructions` (`src/features/routine-agents/chat.ts`, puro): só o bloco
    de memórias, o catálogo das skills, a seção "Murais" (catálogo e contrato do layout) e, com a Chamada HTTP liberada, os **nomes** dos segredos aceitos em
    `{{secret:NOME}}`. Objetivo, instruções do dono, "Como trabalhar", canais graváveis, data/hora e as
    ferramentas `finish`/`hibernate`/`wait`/`request_confirmation` não entram;
  - avisos (ferramenta removida/desligada, skill indisponível, canal arquivado, cache) aparecem no início da
    resposta, nunca no prompt;
  - **confirmação**: com "confirmar ações irreversíveis" ligado, as ferramentas que pedem confirmação no
    Agente Opex (mesma mescla de ajustes dos MCPs e do dono) mostram o card Confirmar/Cancelar no chat;
    desligado, executam direto. Memória e skills nunca pedem confirmação. Antes de cada ferramenta e antes
    de executar uma ação confirmada, a política é conferida de novo (`assertRoutineChatToolAllowed`: ainda
    liberada, não desligada, fora dos grupos proibidos, MCP ainda liberado; falha fechada), e a ação
    confirmada recebe os segredos do agente;
  - **arquivos (OPE-222)**: `gerar_pdf`, `obter_pdf`, `preparar_curriculo` e `obter_curriculo` aparecem como **cartão
    de arquivo** na conversa (Baixar gera a URL na hora) e o modelo recebe o resultado **sem as URLs assinadas**, com a
    instrução de não escrever link (ver `opex-agent.md`, "Chat"). Só na conversa: nas **execuções** o motor Opex
    (`engines/opex.ts`) continua entregando o resultado inteiro, com as URLs, e o anexo da candidatura
    (`page.request.get(url)` no `setInputFiles`) não muda. Se, na conversa, o agente precisar da URL, o `get_s3` pelo id
    continua devolvendo-a;
  - **teto técnico** do turno: 30 min (`ROUTINE_CHAT_TURN_TIMEOUT_MS`); estourou → erro, e o turno fecha
    15 s depois mesmo se o motor não parar;
  - consumo com a origem `routine-agent-chat` (título: `routine-agent-chat-title`, pelo subagente de título
    do Agente Opex ou, sem modelo dele, o do agente).
- **Disponibilidade** (`chatDisabledReason`/`assertRoutineChatAvailable`): pausado/arquivado (409
  `ROUTINE_AGENT_PAUSED`), sem provisionamento (409 `ROUTINE_AGENT_NOT_PROVISIONED`), motor OpenCode (409
  `ROUTINE_CHAT_ENGINE_UNSUPPORTED`, "A conversa está disponível só no motor Opex por enquanto") e provedor
  inválido (409 `ROUTINE_ENGINE_PROVIDER_INVALID`). Sem anexos (400 `ROUTINE_CHAT_FILES_UNSUPPORTED`).
- **Interface**: o mesmo chat do Agente Opex/Maddox (`AgentChatBody` + `useAgentChat`, extraídos do
  `AgentChatPanel`) num `OpexScopeProvider` do agente (`routineChatUiScope`: rotas
  `/api/routine-agents/[id]/chat`, eventos `routine-chat-session-*`, cache e abas por agente, descritor
  `id: "routine"`, `attachments: false`). Cabeçalho com o agente e o modelo (`ActiveAgent`), Sessões,
  Nova sessão e **Recolher**. Mensagem enviada com o agente respondendo entra no turno em andamento (OPE-280, ver
  `opex-agent.md`, "Mensagem durante a execução"). Sem sugestões no estado vazio: a primeira mensagem é a do dono.
- **Coluna recolhível** (`RoutineChatColumn`): a partir de `lg` fica à direita das métricas (440 px, presa
  ao topo com a altura da área visível); recolhida vira um contêiner compacto de 56 px (`RoutineChatRail`)
  com Expandir, o avatar com a situação (`chatRailStatus`: aguardando confirmação > respondendo > erro da
  sessão ativa), o número de sessões aguardando confirmação, Nova sessão e Sessões. A largura é animada
  com Framer Motion (movimento reduzido respeitado) e a escolha fica no navegador
  (`opex:routine-chat:collapsed:v1`). Abaixo de `lg`, a conversa fica abaixo das métricas (recolhida = barra).

## Execução

| Status | Significado | O que dispara |
|---|---|---|
| Na fila (`queued`) | Esperando vaga | Disparo/retomada com o limite de simultâneas atingido |
| Executando (`running`) | Turno ativo | Início ou retomada |
| Esperando (`waiting`) | Espera viva | `wait`, até a espera viva máxima |
| Hibernada (`hibernating`) | Turno encerrado, "Próxima verificação às HH:mm" | `hibernate` ou espera viva estourada |
| Aguardando confirmação | Ação irreversível pendente | `request_confirmation` ou ferramenta interceptada (D4) |
| Concluída / Erro / Cancelada / Expirada | Fim | `finish` / falha ou limite / dono / limite total de espera |

- Só Executando e Esperando ocupam vaga; a fila anda por ordem de chegada (`queuedAt`), com um lock
  em processo por agente e a reserva atômica `queued → running`.
- Ferramentas internas (sempre, nos dois motores): `remember`, `update_memory`, `list_my_memories`, as de mural
  (`list_murals`, `create_mural`, `read_mural_data`, `update_mural_data`, `read_mural_layout`, `write_mural_layout`,
  `edit_mural_layout`, `update_mural_info`, `read_mural_errors`; OPE-255, ver `modules/murals.md`), `wait`
  (espera viva cancelável; soma por ativação; estourou → hiberna em 1 min), `hibernate` (mínimo
  1 min, com o motivo), `request_confirmation` (só com o switch ligado) e `finish` (relato final). As
  três últimas encerram o turno. Turno sem `finish` conclui com o último texto e um aviso.
- **Cache de prompt (OPE-204)**: as instruções do sistema (`routineInstructions`, `run-prompt.ts`) não
  trazem data e hora nem nada que mude a cada execução: com a mesma configuração, as mesmas memórias e os
  mesmos avisos, saem idênticas byte a byte, e o 1º passo de cada execução acerta o cache de prefixo do
  provedor. A ordem das seções vai do mais estável ao mais variável e deve ser mantida: identidade →
  objetivo → instruções do dono → como trabalhar → HTTP e segredos → skills → murais (só o catálogo e o
  contrato do layout, OPE-255) → avisos → memórias. A data e
  a hora (`Data e hora atual: … (horário de Brasília).`) vão na mensagem de cada ativação
  (`activationMessage`), logo depois do cabeçalho, no disparo e na retomada (com a hora da retomada); na
  mensagem combinada da retomada sem histórico (disparo + retomada), aparecem uma vez só, na parte da retomada.
  Vale para os dois motores. A regra das memórias por índice (OPE-209) é texto fixo e mantém as instruções
  idênticas entre execuções.
- **Motor Opex** (`server/engines/opex.ts`): `prepareModel` + `streamText` (o mesmo loop do Agente
  Opex; o `streamAi` não aceita ferramentas), o registro do Agente Opex filtrado pelas liberadas, os
  MCPs liberados (`loadMcpTools(..., { serverIds })`) e o histórico do modelo em `messages` para a
  retomada. As ferramentas chegam ao modelo em ordem fixa entre execuções (cache de prompt): as externas
  (app e MCPs) ordenadas pelo nome (código de caractere, sem depender do locale) e as internas num bloco
  depois, sem depender da ordem dos servidores, do `tools/list` de cada um nem da seleção. Ficam de fora, com aviso na execução: ferramentas removidas do catálogo, desligadas pelo
  dono no Agente Opex (`disabledTools`) e as do grupo proibido aos rotineiros (também recusadas ao
  executar uma ação confirmada). Consumo por passo em `recordAiConsumption` (origem `routine-agent`).
  **Uma ferramenta por vez depois de encerrar**: se uma ferramenta do passo já encerrou o turno
  (confirmação, hibernação, conclusão), as chamadas seguintes do mesmo passo não executam nem
  sobrescrevem a ação pendente (respondem "turno já encerrado, chame uma ferramenta por vez").
  **Histórico entre ativações** (`history.ts`, `trimRoutineHistory`): sem o raciocínio passado e
  cortado por ativação com histerese (OPE-267) — a primeira ativação (disparo) fica sempre; enquanto o
  histórico cabe no orçamento (`ROUTINE_HISTORY_CHAR_BUDGET`, o mesmo do Agente Opex) nada muda e a ativação
  seguinte só acrescenta ao fim; ao estourar, ficam as mais recentes que cabem em cerca de metade, com um aviso
  que soma as omitidas dos cortes anteriores e os resultados grandes de ferramenta compactados (as duas últimas
  ativações ficam inteiras; as duas ativações mais recentes ficam sempre, inteiras (o alvo da histerese só
  corta as anteriores); os da primeira ativação também são compactados quando já há duas ativações depois dela, mantendo o disparo e os pares
  chamada/resultado, e o
  tamanho é medido já compactado); o corte vale no envio e no que é gravado em `messages`. Ferramenta de MCP chamada
  depois que outra do mesmo passo encerrou a ativação (inclusive enquanto a definição vigente era resolvida) responde
  `TURN_ALREADY_CLOSED`, sem executar nem sobrescrever o desfecho.
  **Skills (OPE-153):** o mesmo mecanismo do Agente Opex (`routineSkillsForRun` em
  `opex-agent/server/skills/turn.ts`): o catálogo (nome + descrição) da seleção do snapshot entra nas
  instruções (`skillsBlock` de `routineInstructions`) e `load_opex_skill`/`read_opex_skill_file` entram
  como ferramentas internas, restritas à seleção (vale mesmo com a skill desligada no Agente Opex, D2).
  Skill da seleção que não existe mais vira aviso "Skill indisponível…" e a execução segue; removida no
  meio do turno, a ferramenta devolve "indisponível" sem erro (D6).
- **Retenção dos passos**: ao fechar cada turno ficam só os `MAX_RUN_STEPS` passos mais recentes da
  execução (`pruneRunSteps`).
- **Motor OpenCode** (`server/engines/opencode.ts`): sessão na pasta do agente (recriada se apagada;
  sessão sumida → nova, com aviso), instruções por `session.instructions`, permissões que negam os
  MCPs do host não liberados, e as ferramentas internas **por rede** num MCP do Opex por execução
  (`POST /api/routine-agents/mcp/<runId>`, em `PUBLIC_PREFIXES`, autenticado por um segredo
  aleatório da execução — só o hash no banco; registrado como `rotina_<id>` e removido no fim).
  Como o prefixo `rotina_<id>_` muda a cada execução e entra nas instruções e nas ferramentas, o cache de
  prompt do motor OpenCode só se repete entre as ativações (retomadas) da mesma execução.
  Subagentes em segundo plano (OPE-216): o turno espera a sessão ficar quieta; cada espera vira um passo de
  aviso "Aguardando trabalho em segundo plano" (com a contagem) e o relato da execução é o da execução final
  (`onSegment` zera o texto acumulado).
  Serviço desligado → **Erro** com o motivo. As permissões falham fechadas: sem conseguir listar os
  MCPs do host → **Erro** acionável; sessão reaproveitada cujas permissões não puderam ser atualizadas
  → sessão nova, com aviso. As chamadas ao MCP da execução (memória, Chamada HTTP) viram passos.
  **Fallback (OPE-181):** o turno roda pela corrente `runWithFallback` com `providerLimit` (agente,
  modelo, variante e `fallbacks` do snapshot): o modelo que falha no provedor (cota/limite com `retry-after`
  longo, indisponível) dá lugar ao próximo na mesma sessão, com um passo "Modelo de fallback" ("X falhou
  (motivo): continuando com Y — fallback N de M.") e o log; o uso de cada passo vai para o modelo da
  tentativa e o relato é só o da tentativa que concluiu. Se o agente já concluiu/hibernou/pediu
  confirmação, não há troca. Corrente esgotada ou sem fallback: **Erro** com o motivo real. Execuções
  disparadas antes da mudança seguem o snapshot antigo, sem fallback.
  **Skills do host (OPE-153):** as mesmas permissões da sessão levam `{ action: "skill", resource: "*",
  effect: "deny" }` e depois `allow` para cada skill selecionada que existe no host
  (`routineSkillPermissions`; a última regra que casa vence no OpenCode). O curinga bloqueia também as
  nativas, as de projeto e as que surgirem. Falha fechada: sem conseguir listar as skills do host
  (`client.skill.list`) → **Erro** acionável, antes de registrar o MCP da execução. A lista é lida por
  `listOpencodeSkillsAt` (`@nandobfer/integracoes/modules/integrations/ia/ai/opencode-skill-list`, OPE-158), que espera o diretório da execução
  carregar as skills (diretório recém-aberto responde vazio e depois só com as nativas) até as selecionadas
  aparecerem; a seleção casa por id ou nome (`matchOpencodeSkill`, ver `modules/refinement.md`) e o `allow`
  usa sempre o id do OpenCode. Skill selecionada que sumiu do host vira aviso e é ignorada. A sessão reaproveitada recebe as regras novas; sem conseguir
  atualizá-las → sessão nova, com aviso (o mesmo caminho dos MCPs).
- Limites conferidos a cada passo (tokens) e por temporizador (tempo ativo). Estourou → **Erro**.
- **Teto técnico do turno** (`ROUTINE_TURN_TIMEOUT_MS`, 6 h, nos dois motores): sem "Tempo máximo
  ativo" (ou com um maior), o turno é interrompido no teto → **Erro** "O turno passou do teto técnico de
  6 h…". Interrompido por qualquer motivo, se o motor não parar em 15 s (provedor ou ferramenta que
  ignoram o sinal), o turno fecha mesmo assim: a vaga é liberada e a fila anda.
- Confirmar/recusar (`server/run-actions.ts`): atômico; a segunda resposta → 409
  `ROUTINE_ACTION_ALREADY_RESOLVED`. Confirmar uma ferramenta interceptada a executa no servidor e
  retoma com o resultado; confirmar um pedido retoma com "Confirmado: execute agora"; recusar retoma
  com a recusa. A execução volta para a fila (respeita a vaga). A resposta grava já no claim o texto
  da retomada (com o aviso de que o resultado pode não ter chegado, trocado pelo resultado quando a
  ação roda); se o processo cair ou a gravação falhar antes da fila, o agendador retoma a execução com
  esse texto (a auditoria que falha só vira aviso no log).
- **Aprovação pedida pelo servidor MCP (form elicitation, OPE-259)** — regra completa em `modules/opex-agent.md`,
  "Aprovações do servidor". No motor Opex (e na ferramenta de MCP confirmada depois), a chamada a um MCP vai em
  `auto` (o Opex responde sozinho "Permitir uma vez" e a execução segue) quando a ferramenta **não** pede confirmação
  **e** o switch "confirmar ações irreversíveis" está desligado; senão, em `ask`: o desafio do servidor leva a
  execução a **Aguardando confirmação** com o card do servidor (`pendingAction.approval`; passo "(aguardando
  aprovação)", etapa "Aguardando aprovação"). Nos MCPs do Google Workspace não há a interceptação prévia do D4: o card
  do Google decide (D1). Na página da execução, o card tem um botão por opção (`RoutinePendingAction` →
  `McpApprovalCard`); `POST /api/routine-agents/runs/[runId]/confirm` aceita `{ actionId, note?, choice? }` (sem `choice`,
  "Permitir uma vez"; fora das opções → 400 `ROUTINE_APPROVAL_CHOICE_INVALID`) e grava a escolha em
  `pendingAction.choice`; confirmar chama de novo a ferramenta com a mesma entrada e responde ao desafio novo com a
  escolha só se ele for o mesmo pedido, da mesma conexão (o `requestState` nunca é guardado; pedido que mudou não é
  aprovado e a retomada avisa o agente para pedir de novo). **`actionId` obrigatório** em `confirm` e `reject`: é a
  pendência exibida no card; outra pendência na mesma execução (card antigo numa segunda aba) → 409
  `ROUTINE_ACTION_CHANGED`, sem decidir a pendência atual (o `id` vai também no filtro da gravação atômica). Dois
  desafios no mesmo passo (chamadas em paralelo): o primeiro fica com a pendência e os outros voltam como "turno já
  encerrado", sem sobrescrevê-la. Recusar (ou "Não permitir") não chama o MCP e retoma com "O dono NÃO
  PERMITIU … não repita a ação nem tente outra ferramenta de escrita". As ferramentas do Agente Opex que confirmam
  execuções respondem sempre "Permitir uma vez" (o agente nunca escolhe opção persistente). Na conversa com o
  rotineiro, o card é o do chat. Com MCP liberado, as instruções da execução (seção "Aprovações dos MCPs") e as da
  conversa ganham a regra do Google para aprovações negadas. A auditoria leva só MCP, ferramenta e escolha (`acao: "{MCP} · {ferramenta}"`, `aprovacao`), nunca
  o resumo com a pergunta do servidor.
- **Cancelar** existe em todo status não final (confirmação na tela; ferramenta destrutiva no Agente
  Opex).
- **Batimento da instância (OPE-147, `server/heartbeat.ts`)**: o turno vive na memória de um processo,
  mas a prévia do Opex e o Opex original usam o **mesmo banco**. Por isso quem diz se algo está vivo é
  o banco: a reserva `queued → running` grava `activationId`, `instance` e `heartbeatAt`, e um laço por
  processo (`ensureHeartbeat`, a cada **15 s**) bate por cada turno, provisionamento
  (`provisioningInstance`/`provisioningBeatAt` no agente) e resposta a uma confirmação
  (`pendingAction.resolvingBy`/`resolvingBeatAt`) que rodam nele. Algo só é dado como interrompido
  depois de **90 s sem batimento** (`isBeatStale`, `heartbeat-rules.ts`; a folga cobre diferença pequena
  de relógio entre containers); registros anteriores ao batimento contam do início
  (`activationStartedAt`, `provisioning.at`, `resolvedAt`). Uma instância nunca derruba o que bate
  noutra; "Tentar de novo" e as ações de canal também recusam com 409 enquanto outra instância bate.
- **Só a ativação dona grava** (`activationId` no filtro): a fase (`running`/`waiting`), o fecho do turno,
  o MCP e a sessão do motor OpenCode. Um processo que volta depois de travado não conclui por cima de uma
  execução já retomada (o fecho dele é descartado, só os tokens somam), e o batimento dele interrompe o
  turno quando a execução não é mais sua (cancelada ou retomada noutra instância).
- **Retomada única depois de interrupção** (deploy, container parado, prévia derrubada no meio de um
  disparo manual): na **primeira** interrupção a execução volta para a fila (`requeueInterruptedRun`,
  `interruptions` 1), com o tempo ativo até o último batimento em `activeMs`, o tempo parado em
  `waitingMs`, um passo "Turno interrompido" e a nota `INTERRUPTED_RESUME_NOTE` na retomada (que leva
  também o disparo quando o turno caiu antes de salvar o histórico). No motor OpenCode a retomada usa a
  **mesma sessão** (`opencodeSessionId`) e, se o turno antigo ainda estiver ativo no host, ele é
  interrompido antes (`interruptStaleTurn`). Na **segunda** interrupção da mesma execução → **Erro** "O
  turno da execução foi perdido", e a fila segue.
- **Prévia do Opex**: o agendador automático fica desligado nela (ver `modules/integrations.md`, "Crons
  e agendador interno"), então disparos agendados, retomadas, turnos interrompidos e expirações rodam
  **só no Opex original**. O disparo manual em `/agentes-rotineiros` funciona na prévia, roda no
  container dela com as mesmas regras de fila e simultaneidade (a fila do agente anda inteira, como em
  produção) e, no motor OpenCode, o MCP da execução aponta para a própria prévia (`OPEX_PREVIEW_URL`).
  A tela mostra o aviso "Agendador desligado nesta prévia: as rotinas rodam só no Opex original."
  (`PreviewSchedulerNotice`, lido de `GET /api/instance`).

### Agendador (`runDueRoutineAgents`, fim de `runSchedulerTick`)

Roda só no Opex original (na prévia o agendador fica desligado).

0. Provisionamento "Provisionando"/pendente sem batimento há mais de 90 s → **com erro**.
1. Executando/Esperando sem batimento há mais de 90 s → volta para a fila na primeira interrupção;
   na segunda → **Erro** "O turno da execução foi perdido".
2. Confirmação já respondida que não voltou para a fila, sem batimento de quem a resolvia há mais de
   90 s → volta para a fila com o texto gravado na resposta. Hibernada/aguardando além do
   tempo total de espera → **Expirada**.
3. Hibernada vencida → volta para a fila na mesma sessão, com o motivo e o atraso.
4. Gatilho vencido: **um** disparo mesmo com várias janelas perdidas (atraso em `delayMs`); o
   próximo horário é gravado antes de disparar (dois ticks não repetem a janela); agente pausado,
   arquivado ou sem provisionamento descarta o disparo. Com **janela** (`from`/`to`, OPE-1): só
   dispara se o horário agendado está in-janela; `nextAt` = `nextFireAt(trigger, now, now)` considera
   **`now`, não `lastFiredAt`** e só recalcula para horário válido; **fora da janela não dispara e
   não acumula** (próximo `das` do dia seguinte); **não exige `now` in-janela** (o horário agendado
   é in-janela; um disparo único atrasado pela tick não é perdido).
5. A fila de cada agente anda.

## Páginas

- `/agentes-rotineiros` (item **"Rotineiros"** da categoria Agentes, entrada `rotineiros` do
  `AGENT_CATALOG`, D18): um item por agente não arquivado (`RoutineAgentRow`, classes de
  `routine-agents-layout.ts` compartilhadas com o skeleton `RoutineAgentsSkeleton`):
  - **linha 1, identificação na largura inteira** (OPE-213): o nome é o link para a página do agente
    (`ItemNameLink`), selos de status e provisionamento, objetivo inteiro (quebra a linha, sem corte), motor e
    modelo, última execução, os **gatilhos e a próxima execução** (`RoutineScheduleIndicators`, ver abaixo) e, à
    direita, **Pausar/Retomar** (`RoutinePauseToggle`);
  - **linha 2, na largura inteira** (`ROUTINE_ROW_BODY`; KPIs e gráfico lado a lado a partir de `xl`), **12 KPIs** em
    duas fileiras de seis (`routineRowKpis`, puro, em `routine-row-kpis.ts`): Execuções, Concluídas, Com erro, Tokens,
    **Tokens por execução** (tokens ÷ execuções) e **Tokens por dia** (tokens ÷ dias corridos; `kpis.tokensPerRun` e
    `kpis.tokensPerDay` da mesma agregação); **Custo efetivo**, **Média por execução (efetivo)**, **Média por dia
    (efetivo)**, **Custo de tabela**, **Média por execução (tabela)** e **Média por dia (tabela)** — US$ no valor, o
    R$, a base ("N execução(ões) com custo" / "N dia(s) corrido(s)") e parcial/estimado na dica; sem dado "—", nunca
    0. Médias com o critério da Visão geral (`cost.perRun` = custo ÷ execuções com custo; `cost.perCalendarDay` =
    custo ÷ dias corridos do período), recalculadas com o período do filtro. Efetivo e tabela com cores diferentes
    (`COST_KIND_TONE`). E o gráfico "Execuções por dia" (`UsageByDateChart` compacto) do período escolhido; sem
    execuções → "Sem execuções no período.";
  - filtros (`RoutineAgentsFilters`, `ListFilters`; regras puras em `list-filters.ts`, estado na URL):
    busca por nome/objetivo (fuse.js), Status (Ativo, Pausado, Provisionando, Com erro de provisionamento —
    o provisionamento incompleto vence o status do agente), Motor (Todos/Opex/OpenCode) e Período
    (`MetricsPeriodFilter`, compartilhado com o `MetricsFiltersBar`) na segunda linha;
  - métricas de todos numa chamada (`GET /api/routine-agents/metrics?periodo=&de=&ate=`,
    `getRoutineAgentsMetrics`), com a mesma agregação pura da Visão geral (`aggregateRoutineMetrics`);
    o tempo real invalida a chave em `routine-run-updated`;
  - vazio sem agentes leva a `?aba=rotineiros&agente=novo`; vazio com filtros oferece "Limpar filtros";
    mais de 50 agentes → `VirtualStack`.
- `/agentes-rotineiros/[id]`: `AgentPageFrame` (moldura extraída da `AgentPage`), com a **seta de voltar**
  antes do ícone (para `/agentes-rotineiros`, prop `backHref` do `AgentPageHeader`, OPE-160), **Configurar**
  (abre o `RoutineAgentEditor` na própria página, `?configurar=1`, D20), **"Clonar"** (OPE-252, logo depois de
  Configurar), **"Conversar"** (OPE-160: vai para a
  Visão geral e expande a conversa; desabilitado com o motivo, como o "Executar agora", e no motor OpenCode)
  e **"Executar agora"**, na linha do título (D19), (diálogo com "Solicitação desta execução"; desabilitado
  pausado ou sem provisionamento). Abas na URL (`?aba=`): **Visão geral** em duas colunas (OPE-160,
  `RoutineOverviewLayout`): à esquerda o filtro de período compartilhado, os KPIs (execuções, concluídas,
  com erro, tempo médio, tokens e os seis de custo da OPE-203, ver "Custos") e os gráficos (`GET /api/routine-agents/[id]/metrics?periodo=`):
  "Custo por dia" (largura toda), "Execuções por dia", "Tokens por dia" e "Divisão do custo";
  à direita a conversa com o agente, recolhível (ver "Conversa com o agente"). O carregamento da página
  (`RoutineAgentPageSkeleton`) tem o cabeçalho com as ações, a faixa dos gatilhos, as abas e as duas colunas.
  **Pausar/Retomar** (OPE-213) também fica na linha do título. **Menu no celular (OPE-254):** a linha de ações só
  aparece quando cabe na coluna do título (container query de 40rem, `agent-page-header-layout.ts`; o pior caso, com
  "Retomar", soma ~620 px); senão (celular, tablet em retrato, janela estreita) ela dá lugar a um menu "⋯" ("Mais
  ações do <título>") com Configurar, Clonar, Exportar (OPE-257), Pausar/Retomar, Conversar e Executar agora, na mesma ordem. Cada item
  faz o mesmo que o botão (o mesmo diálogo de Clonar, de Exportar e de Executar agora, a mesma mutação de `useRoutinePauseAction`, uma só instância passada ao botão e ao menu: com o pedido pendente,
  os dois ficam desativados), e o título quebra até palavra sem espaço ao lado do gatilho;
  e a ação indisponível fica desativada com o motivo escrito abaixo do rótulo (sem toque não há dica): Clonar
  enquanto o nome é gerado, Exportar (mesmo motivo), Conversar (`chatDisabledReason`) e Executar agora (`runDisabledReason`). Os itens vêm de
  `routineHeaderMenuItems` (`header-menu.ts`, puro); o skeleton tem a linha e o gatilho com as mesmas classes. Os
  **gatilhos e a próxima execução** ficam acima das abas (espaço `notice` do `AgentPageFrame`), visíveis em todas.
  **Execuções** (lista ao vivo de cards, ver "Card da
  execução" abaixo), **Entradas**, **Memórias**, **Segredos** e, depois, **uma aba por mural** do agente
  (`?aba=mural-<id>`, OPE-255, ao vivo; ver `modules/murals.md`).
- **Gatilhos e próxima execução** (OPE-213, pedido do dono em 27/11/2026; `routineScheduleSummary`, puro, em
  `schedule-summary.ts`): um chip por gatilho **ligado** com o ícone do tipo e o texto de `describeTrigger` (dica: o
  próximo horário daquele gatilho); sem gatilhos ligados, "Só manual". Próxima execução: ativo com horário →
  "Próxima execução dd/MM/yyyy HH:mm (em 2 horas)" (o relativo se atualiza a cada minuto); pausado → "Pausado: sem
  disparos"; ativo sem horário → "Sem disparo agendado". **Pausar/Retomar** usa `useRoutineAgentStatus` com resposta
  otimista (status no cache do agente e das listas, pausado sem próximo disparo; reverte com toast na falha) e não
  aparece para agente arquivado.
- **Card da execução** (OPE-213, aba Execuções, `RoutineRunCard`; regras puras em `runs/run-card.ts`): um card por
  execução, mais recentes primeiro, `VirtualStack` (inteira até 50, virtualizada acima), ao vivo pelo tempo real. Mostra
  a situação com cor e ícone (`ROUTINE_RUN_STATUS_ICONS`), **"Execução #N" como link** para a página da execução (sem
  botão "Abrir", regra da OPE-172 confirmada pelo dono), a origem gravada (só as que existem; não há origem
  "retomada"), motor · modelo, início e, terminada, término e duração; "Pedido:" quando houver; o **início do relato**
  em texto simples (`reportExcerpt`, sem marcação do Markdown) cortado em 3 linhas, sem bloco quando não há relato;
  Erro com o motivo; Aguardando confirmação com o resumo do pendente e o link **Responder** (abre a página da execução,
  sem Confirmar/Recusar no card); Hibernada com a próxima verificação e o motivo; tokens e os custos efetivo e de
  tabela nas suas cores (`*` = parcial; R$ e estimado na dica; sem custo "—"). Executando e Esperando ficam
  **destacados** (borda e ponto pulsante, sem pulso com movimento reduzido). **Cancelar** só nos status não finais, com
  a mesma confirmação da página da execução. Skeleton no formato do card. Decisões do dono de 27/11/2026: destaque =
  em execução (Executando/Esperando); Responder abre a página; relato pelo início; título é o link.
- **Página da execução** (OPE-208, no lugar da gaveta `?execucao=`, decisão do dono):
  `/agentes-rotineiros/[id]/execucoes/[runId]` (`routineRunPath`), `RoutineRunPage`. Cabeçalho `AgentPageHeader` com a
  seta **Voltar para as execuções** (`routineRunsHref`: a página do agente com `?aba=execucoes`), o título "Execução #N",
  a linha agente · origem · motor · modelo e, na linha do título, o status e **Cancelar execução** (com confirmação).
  Corpo em duas colunas no computador (`run-page-layout.ts`; uma só no celular): à esquerda a ação pendente
  (Confirmar/Recusar), a hibernação, a solicitação, o erro, o relato final e os passos (`RoutineRunMain`); à direita,
  fixo ao rolar, o resumo com início, fim, duração ativa, esperando, tokens, custos de tabela/efetivo/economia, custo
  por modelo, avisos e ferramentas usadas (`RoutineRunAside`). Tudo atualiza pelo tempo real (`useRoutineRealtime`).
  Estados: skeleton com a mesma grade (`RoutineRunPageSkeleton`), erro com Tentar novamente e, para
  `ROUTINE_RUN_NOT_FOUND` (sem repetir a consulta), "Execução não encontrada" com **Ver as execuções do agente**.
  Execução de outro agente: o endereço é trocado (`router.replace`) para o do agente dela. O toast "Abrir execução"
  (`routine-run-attention`) leva para esta página. **Link antigo** `?execucao=<id>` na página do agente (da gaveta
  removida) é redirecionado com `router.replace` para a página da execução; `execucao` só continua no schema da URL
  para isso. O `RoutineRunDetailSheet` foi apagado.
- **Memórias** (`RoutineMemoriesTab`, D10/D11): um card "Rede de memórias" com o `AgentUniverse` da lib
  (`agent="opex/rotineiro-<slug>"`, `defaultCreateChannel` = canal próprio), dentro do
  `OpexEngramindProvider`: as memórias de `opex`, `agentes/rotineiros/global`, do canal próprio e dos
  extras, com as ações do `/engramind` (ativar, fixar, editar, mover, histórico, excluir, pelo proxy do
  gestor) e o tempo real pelo SSE da lib. "Nova memória" pede o canal entre os assinados. Agente ainda não
  cadastrado no Engramind: estado vazio da lib (concluir o provisionamento). As Entradas continuam
  gravando no canal próprio ou no global.
- **Agente gravado com o OpenCode no motor Opex** (antes de D9): o DTO devolve o provedor e o modelo
  vazios (o editor pede outro; o banco só muda ao salvar); o disparo (manual, agendado, webhook, Agente
  Opex) é recusado com 409 `ROUTINE_ENGINE_PROVIDER_INVALID`, sem criar execução, e "Executar agora" fica
  desativado com o motivo; uma execução já na fila com esse snapshot termina em Erro sem chamar o modelo.
- **Entradas do dono** (não é chat): texto + destino "Este agente"/"Todos os rotineiros"; cada entrada
  grava uma memória (`routine_entries` guarda o histórico); vazio é recusado e, com o Engramind fora
  do ar, o toast de erro mantém o texto no campo. A aba Entradas de um agente lista as entradas dele
  **e** as de destino "Todos os rotineiros" gravadas em qualquer agente (OPE-149; `agentId` só registra
  quem criou, sem duplicatas, mais recentes primeiro, até 200); a global aparece com o rótulo em destaque
  e o canal `agentes/rotineiros/global`, e "Este agente" só aparece no agente dono. O evento
  `routine-agent-updated` refaz as listas de entradas montadas.
- Toast em qualquer tela (`useRoutineAttentionToasts`, no `AppLayoutShell`): confirmação pendente e
  fim da execução, com **"Abrir execução"**.

## Custos: custo de tabela e custo efetivo (OPE-203, só motor Opex)

- **Custo de tabela por passo**: no início do turno, `createStepPricer` (`@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server`) carrega o preço
  do modelo (prazo próprio + sinal da execução; falhou, a última cópia boa em memória e depois em `ai_price_catalogs`,
  com aviso no log; sem cópia, o passo fica sem preço com o motivo; cancelamento propaga). A cada `finish-step` o
  motor grava no **mesmo registro** de `ai_consumption_logs` (`origin: routine-agent`, `subject: execução`, `apiKeyId`
  da chave que respondeu) os tokens separados (`tokenDetails`: sem cache, cache lido, cache escrito, saída, reasoning,
  de `inputTokenDetails`/`outputTokenDetails` da SDK `ai` v7) e o `listCost` (`usd`, `source`, `price` congelado com a
  faixa — pico/fora de pico/contexto longo —, `estimated`, `missingReason`). O preço vale pelo **início do passo**
  (`start-step`). Fontes por provedor: DeepSeek (tabela oficial, pico seg–sex 01–04h e 06–10h UTC, feriados chineses
  da lista da integração DeepSeek fora de pico), OpenCode Go (`list_cost` da própria resposta), Command Code
  (`pricing` do catálogo `?view=client`, com cache e faixas de contexto) e Anthropic/OpenAI/Gemini (models.dev). Ver
  `modules/ai.md`, "Custo de tabela".
- O motor OpenCode de sessão também grava `tokenDetails` desde a OPE-205, pelo runner compartilhado em
  `session.step.ended`, sem duplicar a linha no `onUsage`. A medição de custo de tabela por passo não muda.
- **Custo efetivo** (derivado na leitura, `@nandobfer/integracoes/modules/integrations/ia/features/ai-billing/effective`): pelo plano de cobrança da chave que
  respondeu (`modules/ai.md`, "Plano de cobrança"). Pago por uso = tabela; Créditos = tabela × (pago ÷ face), fora da
  validade/esgotados/antes do início = tabela com aviso; Assinatura = cota do dia × min(1, uso do passo ÷ uso total do
  dia) + uso extra do Go. Alterar o plano recalcula o efetivo; o custo de tabela gravado não muda. **Economia** =
  tabela − efetivo. Valores em US$ e R$ (PTAX do dia do passo em Brasília, `fx_rates_daily`).
- **Agregação única** (`server/run-costs.ts`): `computeRunCosts` lê os passos, monta o contexto de cobrança
  (`buildBillingLookup`) e soma por execução; a lista de execuções, o detalhe, a Visão geral e `/agentes-rotineiros`
  usam a mesma função. O custo de uma execução conta no **dia em que ela foi disparada** (Brasília), como tokens e
  execuções; o rateio da assinatura usa o dia UTC de cada passo. Falha na leitura dos custos não derruba a tela (custos
  desconhecidos, com log).
- **Desconhecido não é zero**: passo sem preço ou sem efetivo deixa o total **Parcial**, e a tela lista os modelos sem
  preço (`provedor/modelo`) e os avisos (PTAX ausente, dia da assinatura não lido, créditos vencidos/esgotados, chave
  removida — tratada como pago por uso). Execução do motor Opex com tokens e sem passos gravados = custo desconhecido.
- **Histórico**: passos antigos sem `listCost` recebem, na primeira leitura, a **estimativa** pelo preço atual e os
  tokens de entrada e saída (sem a separação do cache), gravada uma vez com `estimated: true` e marcada "estimado"
  nas telas (no Go o `list_cost` gravado no `billing` é exato, não estimado).
- **DTOs**: `RoutineRunDto.cost` (`RoutineCostDto`: `listUsd/Brl`, `effectiveUsd/Brl`, `savingsUsd/Brl`, `partial`,
  `brlPartial`, `missingPrices`, `estimated`, `notices`; `null` no motor OpenCode, "fora desta versão"),
  `RoutineRunDetailDto.costByModel` e, nas métricas, `cost` (`totals`, `perRun`, `perCalendarDay`, `perActiveDay`,
  contagens), `days[].cost` e `breakdown` (`providers`, `models`, `plans`).
- **Telas**: Visão geral com os KPIs "Custo de tabela", "Custo efetivo", "Economia", "Média por execução", "Média por
  dia" (dias corridos) e "Média por dia ativo" (dias com execução) — valor em US$, R$ no rodapé ("R$ indisponível" sem
  PTAX) —, os avisos do custo, o gráfico "Custo por dia" (séries tabela e efetivo) e "Divisão do custo" (abas
  Provedor, Modelo e Chave/plano). Card da execução com os valores tabela e efetivo (`*` = parcial; R$ na dica) e o
  detalhe com tabela, efetivo, economia, custo por modelo e avisos. Skeletons com as mesmas quantidades
  (`ROUTINE_OVERVIEW_KPI_COUNT` = 11, `ROUTINE_OVERVIEW_CHART_COUNT` = 4, `ROUTINE_ROW_KPI_COUNT` = 12). **Cores** (OPE-213, decisão do dono em 27/11/2026): custo de tabela em
  `var(--chart-info-1)` e custo efetivo em `var(--chart-positive-1)` (`COST_KIND_TONE`, `src/features/ai-billing/cost-tone.ts`,
  as mesmas séries do "Custo por dia") nos KPIs da lista, nos da Visão geral (prop `accentColor` do `KpiCard`: tabela,
  efetivo e as médias, que mostram o efetivo; Economia neutra) e no card da execução; a página da execução não muda.
- **Tempo real**: além de `routine-run-updated`, `useRoutineRealtime` relê execuções, detalhe e métricas em
  `ai-provider-keys-updated` (plano alterado), `ai-billing-updated` (PTAX ou uso das assinaturas gravados) e
  `ai-consumption-updated` com `origin: routine-agent` (uma vez por rajada de 5 s).
- **Fora do escopo** desta versão: os outros agentes, o motor OpenCode dos rotineiros, painel geral e orçamento.

## API

- Dono (`requireAdminSession`): `GET/POST /api/routine-agents` (`?filtro=arquivados`),
  `GET/PATCH /api/routine-agents/[id]`, `POST .../status` (`pause|resume|archive|unarchive`),
  `POST .../provisioning` (`reprovision|retry`), `POST .../provisioning/channels` (OPE-143), `GET/POST .../runs`, `GET .../metrics`,
  `GET /api/routine-agents/metrics` (todos os agentes não arquivados, lista `/agentes-rotineiros`),
  `GET/POST .../clone` (OPE-252: prévia e criação do clone, 201 com o DTO; 409 `ROUTINE_AGENT_NAME_TAKEN`),
  `POST /api/routine-agents/export`, `POST /api/routine-agents/import/preview` e `POST /api/routine-agents/import`
  (OPE-257, ver "Exportar e importar em JSON"),
  `GET/POST .../entries`, `.../memories`, `GET /api/routine-agents/runs/[runId]` e
  `POST .../confirm|reject|cancel`, `GET/PUT /api/routine-agents/settings`,
  `GET /api/routine-agents/opencode-options`.
- Conversa (OPE-160, dono): `GET .../chat/status` (`{ enabled, available, reason, modelLabel, files }`),
  `GET/POST .../chat/sessions` (POST com `text` opcional já envia a primeira mensagem),
  `GET/PATCH/DELETE .../chat/sessions/[sessionId]`, `POST .../chat/sessions/[sessionId]/messages`,
  `GET .../chat/sessions/[sessionId]/stream` (NDJSON), `POST .../chat/sessions/[sessionId]/interrupt` e
  `POST .../chat/actions/[actionId]` (`{ decision: "confirm" | "cancel", choice? }`, `choice` = opção do card de aprovação do
  servidor MCP, OPE-259). Mesmos contratos das rotas do
  Agente Opex.
- Pública: `POST /api/v1/routine-agents/{id}/runs` (escopo `api:v1:routine-agents`), corpo opcional
  `{ request?, payload? }` (POST sem corpo, inclusive `Content-Length: 0`, vale como `{}`; JSON inválido → 400
  `INVALID_JSON`) (payload até 64 KB, senão 400 `PAYLOAD_TOO_LARGE`). Respostas: 201
  `{ runId, status }`, 404, 409 `ROUTINE_AGENT_PAUSED` / `ROUTINE_AGENT_WEBHOOK_DISABLED` /
  `ROUTINE_AGENT_NOT_PROVISIONED`, 401/403. Documentada na OpenAPI e em `PUBLIC_TOKEN_ROUTES`.

## Agente Opex

- **Token de sistema não amplia o próprio alcance pelo rotineiro**: em `create_routine_agent` e
  `update_routine_agent` chamados por token (`origin.kind = "api-token"`, com `origin.scopes`), cada
  ferramenta NOVA em `opex.enabledTools` precisa da mesma decisão que o token teria para chamá-la
  (`mcpOwnerToolDecision`: `http` e `files` nunca; destrutivas só com `mcp:owner:destructive`); MCPs novos
  e a Chamada HTTP do motor OpenCode só pelo dono. **Skills novas** (`opex.enabledSkills` e
  `opencode.enabledSkills`, OPE-153) também só pelo dono. O que o dono já liberou continua como está.
  As duas ferramentas aceitam a seleção de skills dos dois motores (`enabledSkills` em `opex`/`opencode`).

- **Documentos (OPE-210)**: o grupo `documents` (`gerar_pdf`, `obter_pdf`, `upload_s3`, `get_s3`,
  `preparar_curriculo`, `obter_curriculo`) aparece na árvore do motor Opex e é liberado por agente. O contexto das
  ferramentas leva `routine: { agentId, runId }` (motor Opex, MCP da execução e ação confirmada; na conversa,
  `runId: null`) e o catálogo grava a origem (agente, execução e ferramenta). O Candidatador recebeu as
  ferramentas de currículo, o bloco de instruções e as memórias novas pela migração
  `candidatador-curriculo-tools` (ver `modules/agent-documents.md`, "Candidatador").

- **Ferramentas sob demanda (OPE-267)**: `opex.toolLoading` (`dynamic` padrão, ou `full`) por agente, no editor do motor
  Opex, na cópia e na transferência. No modo sob demanda o motor (e a conversa com o rotineiro) envia só as ferramentas
  internas (controle da execução, memória, skills, murais) mais `ferramentas_buscar`/`ferramenta_executar`; as liberadas
  ao agente ficam no pool da proxy e rodam pelo mesmo `runRoutineTool` (política do dono, confirmação D4, aprovação
  dos MCPs e passo da execução com a ferramenta real). Ferramenta não liberada volta `TOOL_UNAVAILABLE`. As instruções
  continuam sem relógio e, na Anthropic, levam `cacheControl` (ver `modules/opex-agent.md`, "Ferramentas sob demanda e
  cache de prompt").

Grupo `routine-agents` (`server/tools/routine-agents.ts`, só no dono): `list_routine_agents`,
`get_routine_agent`, `create_routine_agent`, `update_routine_agent`, `pause_routine_agent`,
`archive_routine_agent` (destrutiva), `reprovision_routine_agent`, `run_routine_agent`,
`list_routine_runs`, `cancel_routine_run` (destrutiva), `confirm_routine_action` (`confirmByDefault`:
a ação confirmada pode ser destrutiva, então pede Confirmar/Cancelar no chat e exige
`mcp:owner:destructive` por token), `reject_routine_action` e `add_routine_entry`. Chamam os serviços reais; nenhum DTO traz o token.

## Segredos (D5, aba "Segredos", `server/secrets.ts`)

- Coleção `routine_agent_secrets` (`RoutineAgentSecret`, índice único `agentId + name`): `name`
  (`^[A-Z][A-Z0-9_]{1,63}$`), `description` (até 300, o agente lê), `value` cifrado (`secretBox`, de 4 caracteres
  a 16 KB), `allowedHosts` (domínios ou `*.dominio`; vazio = qualquer), `lastUsedAt`. Até 50 por agente.
- Rotas do dono: `GET/POST /api/routine-agents/[id]/secrets`, `PATCH/DELETE .../secrets/[secretId]`
  (`routineSecretCreateSchema`/`routineSecretUpdateSchema`). No PATCH, valor vazio mantém o atual.
- O valor **só entra**: nenhuma resposta, DTO, auditoria (`SegredoAgenteRotineiro`, só nome,
  descrição e domínios), log ou evento o traz. Tempo real pelo `routine-agent-updated` `{ id }`
  (o `useRoutineRealtime` invalida também os segredos).
- Tela (`components/page/secrets/`): lista com nome, "Valor: definido", descrição, domínios,
  atualizado/último uso, o aviso dos segredos a preencher de um clone (OPE-252, com "Preencher"), **"Novo segredo"**, **Editar** (valor vazio, "Deixe vazio para manter o valor
  atual") e **Excluir** (confirmação); diálogo com o mesmo schema, valor tipo senha com mostrar/ocultar.
- Na ativação, o cofre (`loadRoutineSecretVault`) é lido na hora (uma edição vale já na próxima
  ativação); os valores só ficam em memória. Com a Chamada HTTP liberada, as instruções listam nome,
  descrição e domínios e a regra `{{secret:NOME}}` — nunca o valor.
- **Chamada HTTP**: motor Opex = a ferramenta `http_request` liberada na árvore (recebe o cofre pelo
  contexto; confirmação pelo ajuste do dono, D4/D6); motor OpenCode = switch **"Chamadas HTTP com
  segredos"** (`opencode.httpRequests`, desligado por padrão) que põe a `http_request` no MCP da
  execução — a chamada sai do servidor Opex e o OpenCode recebe só a resposta mascarada (webfetch e
  bash do OpenCode não têm os segredos). Nesse caminho vale a mesma política do motor Opex
  (`guardedRoutineTool`): desligada no Agente Opex, a ferramenta fica de fora com aviso; com o switch
  de confirmação ligado e o ajuste "pede confirmação" do dono, vira Aguardando confirmação. Cada
  chamada ao MCP da execução vira passo da execução (entrada sem segredos). Uma ação confirmada que é
  Chamada HTTP também recebe o cofre.
  Detalhes da ferramenta em `aicontext/modules/opex-agent.md`, "Chamadas HTTP".

## Auditoria, logs e tempo real

- `recordAudit` em `AgenteRotineiro` (criar, clonar — `CRIAR` no clone com `evento: "clonar"`, a origem e os nomes dos
  segredos pendentes, OPE-252 —, importar — `CRIAR` com `evento: "importar"` e exportar — `EXECUTAR`, OPE-257 —, editar — com as skills dos dois motores —, pausar/retomar, arquivar/desarquivar,
  provisionar/reprovisionar, remover/bloquear/desbloquear canal, entrada, skill removida do Agente Opex
  — D6) e `ExecucaoAgenteRotineiro` (disparar, confirmar, recusar,
  cancelar, concluir/erro/expirar). Logs Pino (`module: routine-agents`).
- Pusher em `private-app`: `routine-agent-updated` (`{ id }`), `routine-run-updated`
  (`{ id, agentId, status }`), `routine-run-attention` (`{ id, agentId, kind, status, agentName }`) e
  `routine-mural-updated` (`{ id, revision, part }`, OPE-255).
  As telas invalidam o TanStack Query (`useRoutineRealtime`).
- Conversa (OPE-160): `routine-chat-session-updated` / `routine-chat-session-deleted` em `private-app`
  (`{ id, agentId }`); a resposta ao vivo vai pelo NDJSON. Sessões auditadas em `ConversaAgenteRotineiro`.
- Custos (OPE-203): as telas também reagem a `ai-provider-keys-updated`, `ai-billing-updated` e
  `ai-consumption-updated` (ver "Custos").

## Limitações conhecidas

- O turno vive no processo do servidor: reinício durante Executando/Esperando retoma a execução uma
  vez (do último ponto salvo); a segunda interrupção vira Erro. Efeitos externos do turno interrompido
  não são desfeitos (a nota da retomada pede para conferir o estado).
- O navegador do motor Opex depende de um MCP de navegador cadastrado no Opex (o container não tem
  navegador); no OpenCode, do MCP de navegador do host.
- No OpenCode, a confirmação depende de o agente chamar a ferramenta (cliques no navegador não são
  interceptados).
- O mascaramento dos segredos cobre o valor literal, codificado para URL e em base64; um valor
  transformado de outro jeito pelo destino (hash, por exemplo) não é reconhecido. Por isso o valor
  tem no mínimo 4 caracteres (um segredo mais curto é recusado no cadastro e na chamada).
