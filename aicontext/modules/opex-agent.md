# Módulo: Agente Opex (`src/features/opex-agent/`)

Assistente por chat que executa as funcionalidades do app com ferramentas (tool calling da AI SDK),
sem limite de passos nem de chamadas. Portado do My Tasks (OPE-81, bloco H) como recurso **nativo**
(sem gate de Recursos beta).


Página `/agente-opex` (categoria **Agentes** da sidebar, OPE-122): Visão geral das conversas, Histórico
(conversas do dono e do portal, só leitura; a estatística de cada conversa sobrevive à retenção em
`agent_conversations`) e Memórias — ver `modules/agent-metrics.md`.

## Onde fica e como abre

- **Item único dos agentes de chat** (`AgentChatNavItem`, `components/agents/`), no rodapé da barra
  lateral do **dono** (`AppLayoutShell` passa `sidebarFooterItems` ao `AppShell`) e do **portal do
  cliente** (`ClientePortalShell`) quando o Agente Opex ou o Agente Maddox está ligado para o cliente
  (ver "Agente no portal do cliente" e `modules/maddox-agent.md`). O item abre o **último agente
  escolhido** (guardado no navegador) e mostra o nome, o ícone e a cor do agente ativo. No celular
  (< 1024px) o item fica no **cabeçalho do celular** (`variant="header"`, OPE-168: botão de ícone com o
  nome do agente como rótulo acessível e o ponto de atividade; ver `modules/layout.md`) e não se repete
  na gaveta; abaixo de 768px o chat abre em tela cheia e, entre 768 e 1023px, abaixo do botão.
- Clicar abre um **popover** ancorado no item, com abertura animada (spring de escala a partir da
  âncora, Framer Motion, respeitando movimento reduzido). O botão **Maximizar** amplia o painel.
- **Cabeçalho com troca de agente** (`AgentSwitcherHeader`): à esquerda o agente ativo (avatar, nome e
  `Provedor · modelo`; no Maddox, o seletor de modelo da sessão); ao lado, o **outro agente**, menor,
  apagado e em tons de cinza, que acende com a cor dele no hover/foco e troca o agente do popover e do
  item ao clicar. Depois: Sessões, Nova sessão, **engrenagem** (só no dono: leva à configuração do
  agente ativo e fecha o popover), Maximizar e Fechar.
- O popover é o componente compartilhado `AgentChatPanel`: o agente vem do escopo
  (`OpexScopeProvider` com o descritor do agente — rotas, eventos, abas, rótulo, ícone, atalho e
  seletor de modelo — em `components/agents/agent-descriptors.ts`). Os painéis já abertos ficam
  montados ao trocar de agente (abas e envios preservados). Fechar o popover desmonta o chat, mas o
  texto do campo de mensagem volta ao reabrir (rascunho por aba, ver "Chat").
- No celular (< 768 px) abre em painel de tela cheia (Dialog do Radix).
- Atalho global **Ctrl+Shift+O** (⌘+Shift+O no Mac) abre e fecha no Agente Opex (`isOpexShortcut`);
  **Ctrl+Shift+M** é do Agente Maddox.
- Atalho global **Ctrl+O** (⌘+O no Mac, OPE-198), em qualquer tela do dono e do portal: abre o agente
  **selecionado** (Opex ou Maddox) já na **"Nova sessão"**. Com o chat aberto numa sessão, troca para a
  "Nova sessão" (a sessão anterior continua na aba e no histórico); nunca fecha o painel. É o mesmo fluxo
  do botão "Nova sessão" (sem chamada ao servidor: a sessão nasce na primeira mensagem), e o rascunho
  digitado na "Nova sessão" continua lá; o campo recebe o foco. Mora no mesmo listener dos outros atalhos
  (`AgentChatNavItem`), que pede a aba ao painel por `focusTab = OPEX_DRAFT_TAB` (o `useAgentChat` chama o
  `newSession`). O `preventDefault` (que também impede o "Abrir arquivo" do navegador) só acontece quando o
  Opex trata o atalho: `isNewSessionShortcut` exige Ctrl/⌘ sem Shift e sem Alt, e `ignoresGlobalShortcut`
  deixa o evento intacto quando já foi tratado (`defaultPrevented`), durante composição (IME) ou com o foco
  num editor que dá sentido próprio ao Ctrl+O (`.cm-editor` do modo Vim ou `[data-shortcut-scope="editor"]`).
  Campos de texto comuns, inclusive o do chat, disparam o atalho. Tecla segurada não repete a ação. A dica do
  botão "Nova sessão" mostra "(Ctrl+O)".
- Um ponto pulsando no ícone avisa que alguma sessão (de qualquer agente) está respondendo ou aguarda
  confirmação; o botão do outro agente tem o próprio ponto.

## Sessões

- **Sessões em abas**, sem limite; cada aba tem o próprio contexto. Fechar a aba não exclui a sessão.
- A faixa de abas rola na **horizontal com a roda vertical do mouse**, sem Shift
  (`useHorizontalWheelScroll`, `src/hooks/useHorizontalWheelScroll.ts`): a decisão pura
  `resolveHorizontalWheel` ignora Shift, Ctrl/zoom e o gesto horizontal do trackpad (o navegador já
  os trata), não sequestra a roda quando as abas cabem e, no início/fim da faixa, devolve a rolagem
  para a página.
- As abas abertas ficam no `localStorage` (`opex:opex-agent:tabs:v1`, `usePersistentState` + Zod).
- As sessões guardam o agente (`opex_sessions.agent`; ausente = Agente Opex): o Agente Opex nunca vê as
  sessões do Maddox (404) e os jobs não usam sessão do Maddox. Desde a OPE-160 as coleções guardam também
  as conversas com os agentes rotineiros (`agent: "routine"` + `routineAgentId`, ver
  `modules/routine-agents.md`, "Conversa com o agente"): todo filtro de sessões do Agente Opex passa por
  `opexSessionAgentFilter` (`src/features/opex-agent/session-filter.ts`, `$nin: ["maddox", "routine"]`) —
  lista, jobs, retenção e métricas. O runner monta o turno por perfil (`PreparedChatTurn`): o do Agente
  Opex (`prepareOpexTurn`) ou o da conversa com um rotineiro (`prepareRoutineChatTurn`); o resto (reserva,
  stream, gravação, título, confirmações) é o mesmo. O miolo do popover (`AgentChatBody` + `useAgentChat`)
  também é usado pela conversa com o rotineiro; o descritor do agente tem `attachments` (sem anexos, o
  campo esconde o anexar). O histórico do modelo vem de `loadSessionHistory` (`server/turn-history.ts`).
- **Sessões** abre a lista de todas: busca tolerante (fuse.js) por título e resumo, filtro das
  arquivadas, renomear, arquivar e excluir (com `AlertDialog`) e lista virtualizada acima de 50.
- A primeira mensagem de uma "Nova sessão" cria a sessão.

### Limpeza automática das sessões (OPE-106)

- Rotinas `opex-agent-sessions-cleanup` (Agente Opex, inclusive as sessões antigas sem `agent`) e
  `maddox-agent-sessions-cleanup` (Agente Maddox), em Integrações › Crons, com **X dias** configurável
  ("Dias sem interação", padrão 30; nascem desligadas). Valem para as sessões do dono e do portal.
  Lógica única em `server/session-retention.ts` (`cleanupIdleAgentSessions(agent, dias)`).
- Sessão **não arquivada** com `lastMessageAt` anterior ao corte → **arquivada** (`archived: true`,
  `archivedAt` = agora), auditada (`ATUALIZAR`, `motivo: "inatividade"`) e avisada no canal da sessão
  (`private-app` ou `private-opex-{clientId}-{userId}`). No Maddox, arquivar **mantém** a sessão do
  OpenCode vinculada (`opencodeSessionId`, protegida da limpeza do OpenCode).
- Sessão **arquivada** cuja última atividade — o maior entre `lastMessageAt` e `archivedAt` (sem
  `archivedAt`, arquivada antes do campo: `updatedAt`) — é anterior ao corte → **excluída** de vez pelo
  mesmo caminho do botão Excluir (`purgeSession`: arquivos, mensagens, ações, sessão do OpenCode do
  Maddox, auditoria `EXCLUIR` com `motivo` e evento de exclusão). Assim, a sessão fica **pelo menos X
  dias arquivada** antes de sumir.
- `archivedAt` também é gravado ao arquivar pela tela (`updateSession`) e zerado ao desarquivar.
- Nunca entram: sessão respondendo ou aguardando confirmação (só `idle`/`error`), com turno vivo neste
  processo, vinculada a um job ativo (`scheduled`, `running` ou `awaiting_confirmation`, por
  `sessionId`, `originSessionId` ou `resultSessionId`) ou com observação de evento ativa (`watching`, `triggered`
  ou `delivering`, OPE-194: a sessão é a que vai acordar). A condição de arquivar é reconferida na
  gravação, e a de excluir é relida logo antes da exclusão. Teto de 200 por etapa e execução; falha numa sessão não interrompe as demais.

## Chat

- Streaming de texto com cursor e raciocínio recolhível ("Pensando…").
- Cards de ferramenta com estado animado, duração e entrada/saída recolhíveis. O ícone vem do grupo da
  ferramenta; chamadas antigas de um grupo já removido aparecem com o ícone genérico e o histórico é
  mantido: `toMessageDto` troca o grupo desconhecido (nem do dono nem do portal) por `null`
  (`normalizeOpexParts`) e `toolIcon`/`fileIcon` usam ícones de reserva.
- Rodapé de cada resposta com modelo, tokens e duração.
- **Cartão de arquivo (OPE-222, porte do ZC-30 do Zaturno CRM):** ferramenta com `chatFiles: true` (as 4 de
  documentos que entregam PDF: `gerar_pdf`, `obter_pdf`, `preparar_curriculo`, `obter_curriculo`) cujo resultado traz o
  envelope `arquivo` vira, no chat, um cartão logo depois do card da ferramenta (`OpexFileCard`: ícone ou miniatura da
  prévia PNG, nome, "tamanho · páginas · PDF" e **Baixar**). O `buildToolRuntime` (turno do dono, do portal e da conversa
  com um rotineiro) e a ação confirmada (`decideAction`) usam o mesmo `chatToolOutput`: guardam os cartões
  (`runtime.files` → linha `tool-end` com `files` → `applyLiveLine` → `OpexToolPart.files`, gravado com as partes) e
  entregam ao modelo o resultado **sem as URLs assinadas** (`withoutDownloadUrls`), com a instrução "O arquivo já
  aparece para a pessoa como cartão na conversa, com o botão de baixar. Não escreva link, URL nem caminho do arquivo;
  só comente o conteúdo." (no plural com mais de um arquivo). Esse mesmo texto vai para o card da ferramenta, o NDJSON,
  o `modelMessages`, o `result` da ação confirmada e a mensagem de retorno: a URL assinada e a chave do storage não
  ficam no histórico. Ferramenta sem o flag (ex.: MCP externo com um campo `arquivo`) segue intacta. O Baixar pede a
  URL na hora do clique (`useAgentFileDownload` → `GET /api/agent-files/[id]/download`), então funciona depois dos
  15 min da URL do turno; falha → toast "Não consegui preparar o download agora. Tente novamente em instantes.". Regras
  e rotas em `aicontext/modules/agent-documents.md`, "Cartão de arquivo no chat".
- Cada linha das respostas tem, no hover, **Citar no campo de resposta**: insere `> linha` no cursor
  do campo do chat sem apagar o texto (`ReplyTargetProvider` no `OpexChat`, `ReplyTextarea` no
  `OpexComposer`); selecionando texto, o botão no fim da seleção cita só o trecho.
- Todo bloco de código das respostas (aqui e no Agente Maddox) tem o botão **Copiar bloco de código**,
  sempre visível no canto superior direito, numa faixa fora da área que rola, à direita do citar
  (posição decidida pelo dono no plano da OPE-189, no lugar de "à esquerda do citar"; componente compartilhado do `Markdown`,
  ver `aicontext/use-para-atualizar-tema-e-componentes-ui.md`, "Copiar bloco de código").
- **Tentar novamente** quando a resposta falha ou é interrompida; **Parar** durante o turno (a
  resposta parcial é mantida); **Ir para o fim**; conversa virtualizada acima de 50 mensagens.
- **Mensagem durante a execução (steer, OPE-280):** com o agente trabalhando, o campo continua enviando e **Parar** fica
  ao lado de **Enviar**. A mensagem entra no turno em andamento; regras em "Mensagem durante a execução".
- **Envio que falha:** a mensagem otimista some com um toast, o texto volta ao campo **antes** do que foi digitado depois
  (`joinDrafts`; com o chat fechado, volta ao campo quando ele reabrir) e os anexos continuam na fila. Se os dois textos
  não couberem no limite do campo, o recusado fica inteiro acima dele ("Mensagem não enviada", `OpexReturnedMessages`,
  guardado por aba), com **Voltar ao campo** (troca de lugar com o rascunho) e **Descartar**. Os anexos de um envio aceito
  saem da fila mesmo com o chat fechado.
- **Abre sempre no fim (OPE-188):** ao abrir o agente ou voltar a uma sessão, a conversa começa na última
  mensagem e acompanha o fim enquanto o usuário não sobe (`useStickToBottom` de `src/hooks/`, o mesmo da Saída
  da IA da mesa): o bloco interno é observado (mensagem que cresce depois de medida — Markdown, imagem — mantém
  o fim) e só a rolagem do usuário (roda, toque, tecla, arrastar a barra) solta; a rolagem que a lista
  virtualizada faz sozinha ao montar não solta mais (antes deixava a conversa no topo).
- **Rascunho do campo por aba (OPE-195):** o texto digitado sobrevive ao fechamento do popover (Esc,
  clique fora, item da barra lateral, ícone do cabeçalho no celular, Fechar) e ao recarregar a página.
  Fica no `localStorage` em `composerDraftsKey(tabsKey)` (`<chave das abas>:composer-drafts:v1`: separa
  agente, cliente e usuário do portal e o agente rotineiro), como um mapa `{ abaId: texto }` (id da
  sessão ou `draft` da "Nova sessão"), validado por Zod (`hooks/useComposerDraft.ts`). O `OpexComposer`
  lê o rascunho ao montar (`initialText`, quando vier, tem precedência) e grava a cada mudança do
  campo (inclusive a citação); o envio esvazia o campo e apaga o rascunho da aba. Anexar um arquivo na
  "Nova sessão" cria a sessão e **move** o rascunho para ela (`moveComposerDraft`). Fechar a aba de uma
  sessão mantém o rascunho; ele só é esquecido quando a sessão sai da lista (`pruneDrafts`, junto com
  as abas). Os anexos pendentes continuam na fila do `OpexUploadsProvider`.
- Estados: vazio com sugestões, carregando (skeleton), erro (tentar novamente), agente não
  configurado (link para a aba) e reconectando.
- Cores só por tokens (`warning`/`success`/`destructive`/`primary`); cada `Tooltip` traz o próprio
  `TooltipProvider`; ids gerados com `randomId()` (contexto HTTP não seguro).

## Arquivos no chat (Storage S3 com upload assinado)

- O kit é compartilhado com os campos da mesa de trabalho (ver `agentic-dev.md`, "Anexos nos campos
  da mesa"): tipo/rótulos/contratos em `src/lib/chat-files/kind.ts`, conferência e promoção no S3 em
  `src/lib/storage/staged-upload.ts`, fila genérica `src/hooks/useChatUploads.tsx` (`useOpexUploads` é
  um wrapper que passa as rotas do escopo — dono ou portal — ao provider) e componentes em
  `src/components/chat-attachments/` (`AttachmentChips`, `FileDropZone`, `MessageFiles` com `fileHref`
  para a rota do escopo, `AttachButton`; os `Opex*` reexportam ou envolvem).
- O usuário anexa pelo clipe, colando (Ctrl+V de print) ou arrastando (área de soltar animada). Cada
  arquivo vira um chip com miniatura/ícone, **progresso real do PUT** (axios `onUploadProgress`),
  "Confirmando…", erro com **Tentar novamente** e X para remover. Enviar só libera com todos os
  envios concluídos; dá para mandar só arquivos.
- Fluxo igual ao dos anexos de tarefa:
  1. `POST /api/opex/sessions/[id]/files` valida nome/tamanho/tipo contra os limites e grava o
     metadado **pendente** (`opex_files`, `uploadKey` temporária `opex/tmp/{id}/{nome}`), devolvendo a
     URL assinada do PUT;
  2. o navegador faz o PUT direto no S3;
  3. `POST /api/opex/files/[id]/complete` confere o objeto (HeadObject, tamanho real × limite),
     promove para a chave definitiva `opex/{sessão}/{id}/{nome}` e marca `ready` (idempotente; só a
     ausência comprovada descarta a reserva, falha de storage vira 502 preservando a reserva).
- A mensagem leva `fileIds` e os vincula (`pending: false`, `messageId`). Pendentes não usados são
  apagados (objeto **e** metadado) pela rotina **`opex-files-cleanup`** (Integrações › Crons, a cada
  60 min) depois de 24 h. Excluir a sessão apaga os arquivos (S3 + metadados).
- Limites **configuráveis** no card "Arquivos no chat": arquivos por mensagem (padrão 10, até 50) e
  tamanho máximo (padrão e teto **100 MB**, o limite dos anexos de tarefa).
- Na "Nova sessão", anexar cria a sessão na hora e leva o texto digitado para a aba dela. A fila de
  envio fica no item da barra lateral (`OpexUploadsProvider`): fechar o popover não perde envios.
- A mensagem mostra imagens em miniatura (amplia num visualizador) e os demais com download, pela
  rota autenticada `GET /api/opex/files/[id]` (repasse do S3, com `Range`).
- Ao modelo: o histórico guarda só marcadores `{ type: "opex-file", fileId, weight }`; a cada turno
  eles viram conteúdo conforme o provedor (`opexFileDelivery`), **baixando do S3 no turno**, sempre
  com uma linha de referência com o `fileId`:

  | Tipo | Gemini | Anthropic | OpenAI | DeepSeek | OpenCode Go |
  |---|---|---|---|---|---|
  | Imagem (png, jpg, webp, gif) | conteúdo | conteúdo | conteúdo | referência | conforme o modelo |
  | PDF | conteúdo | conteúdo | conteúdo | referência | conforme o modelo |
  | Texto/código | inline (até 100 mil caracteres) | inline | inline | inline | inline |
  | Áudio/vídeo | conteúdo | referência | referência | referência | conforme o modelo |
  | Outros (docx, xlsx, zip, SVG…) | referência | referência | referência | referência | referência |

  No **OpenCode Go** (OPE-154) os tipos aceitos são **por modelo**: vêm dos tipos de entrada do
  catálogo do Go (`modalities.input`, ex.: `image/png` → imagem, `application/pdf` → PDF;
  `opencodeGoFileKinds` + `opexFileDelivery(..., accepted)`). Catálogo indisponível ou modelo fora
  dele = só texto inline e o resto como referência.

  Tetos por arquivo: conteúdo até **20 MB** (`OPEX_FILE_CONTENT_MAX_BYTES`) e texto até **5 MB**
  (`OPEX_FILE_TEXT_MAX_BYTES`); acima disso o arquivo vai só como referência (o agente ainda pode
  anexá-lo). O peso conta no orçamento do histórico (`historySize`); turnos antigos fora dele não
  levam o conteúdo. Falha do storage no turno vira referência com aviso.

## Título, resumo e turnos

- **Título e resumo** atualizados a cada turno por um subagente com provedor, modelo e variante
  próprios (ou os do agente principal). Renomear à mão fixa o título; o resumo continua.
- **Turnos em segundo plano** (barramento em memória `server/hub.ts`, em `globalThis`): fechar o
  popover não interrompe. Quem conecta no meio recebe o retrato (`snapshot`). Sessão "respondendo"
  sem turno vivo (servidor reiniciou) volta a erro com aviso; turno ainda começando (`markTurnStarting`) não conta como
  perdido.

## Mensagem durante a execução (steer, OPE-280)

Vale para o Agente Opex, o Agente Maddox (dono e portal) e a conversa com um agente rotineiro (sem anexos). Fora do
escopo: editar ou cancelar a mensagem enviada, responder confirmação por texto e o chat ao vivo das mesas.

- **Aceite** (`acceptSteer`, `server/steer.ts`): o mesmo `POST .../messages`. Com turno vivo, a mensagem é gravada em
  `opex_messages` com `steer.state: "pending"` **antes** de ir ao turno, publicada como linha `steer` do stream e repassada
  pelo hub (`pushSteer`/`setSteerSink`; o que chega na preparação do turno espera). Iniciar turno, aceitar mensagem e
  encerrar turno rodam na mesma trava por sessão (`withSessionLock`): duas mensagens simultâneas nunca abrem dois turnos.
- **Entrega no Agente Opex** (`server/model-steering.ts`): `experimental_steering` do `streamText`, o único arquivo que usa
  essa API experimental (a `ai` tem versão fixa: ao atualizá-la, rode os testes `steer*`). Entra entre as etapas, na ordem,
  sem cancelar ferramentas; se o modelo já ia terminar, abre mais uma etapa. A mensagem só conta como entregue na
  **primeira saída do modelo** na etapa em que entrou: se o provedor falha ou a pessoa para antes disso, ela segue
  pendente e abre o turno seguinte. No Agente Maddox, ver `maddox-agent.md`.
- **Acesso no ponto da entrega (portal):** além da conferência no envio, o vínculo e a habilitação do agente são relidos
  imediatamente antes de a mensagem ir ao modelo ou ao OpenCode, inclusive no pedido que **abre** o turno seguinte (depois
  de preparar os anexos). Sem acesso, ela não é entregue e o motivo aparece na mensagem.
- **Estados** (`steer.state`): `pending` → `delivered` (o modelo recebeu: faz parte da resposta em andamento), `turn` (abriu
  o turno seguinte ou entrou nele) ou `failed` (o turno seguinte não pôde começar: o motivo aparece na mensagem e ela entra
  junto da próxima enviada). A que abre um turno fica `pending` com `steer.absorbedBy` (a resposta daquele turno) até o
  modelo receber o pedido (`reserveSteers` → `confirmReservedSteers`): se o processo cair na preparação, ela ainda é
  recuperada. Na tela, já aparece como mensagem comum.
- **Turno que falha antes de o modelo receber o pedido** (`settleReservedSteers`): gravar a resposta de erro não confirma a
  mensagem. Ela volta a `pending`, depois da resposta que falhou, e o agendador tenta de novo sozinho **até o serviço
  voltar**, com intervalo que dobra a cada falha (30 s até 1 h: `steerRetryDelay`, em `steer.attempts` e `steer.retryAt`).
  Só a recusa que se repete igual (`isPermanentOpeningError`, pelo tipo ou status do erro: credencial, modelo, pedido
  inválido) desiste, no 3º turno (`STEER_OPENING_ATTEMPTS`), e vira `failed` com o motivo. Se a pessoa **parou** esse
  turno, ele não volta sozinho: a mensagem vai junto da próxima enviada (se outra já tinha sido enviada durante ele, as
  duas são respondidas em seguida).
- **Provedor fora do ar ao abrir o turno** (`isTransientOpeningFailure`): falha passageira de conexão ou do banco mantém a
  mensagem `pending` e o agendador tenta no próximo tick. Agente desligado, sem modelo, provedor não configurado ou acesso
  revogado não se resolvem sozinhos: `failed`.
- **Nenhuma se perde:** as não entregues até o fim do turno abrem **um** turno só, com todas na ordem do envio, antes do
  subagente de título. Vale também depois de **Parar** e de erro. Servidor reiniciado: o tick do agendador
  (`recoverPendingSteers`, pendentes há mais de 30 s) abre o turno que faltou; a já entregue não é reexecutada. As aceitas
  numa prévia (`steer.origin: "preview"`) não são retomadas pelo app.
- **Sem duplicar:** o navegador envia uma chave (`clientId`) e repetir o mesmo conteúdo após uma falha usa a mesma chave: o
  servidor devolve a mensagem já gravada.
- **Exibição:** a entregue fica dentro da resposta, no ponto do envio (parte `{ type: "steer" }` de `OpexPart`), com a marca
  "Enviada durante a execução" e, enquanto espera, "aguardando a próxima etapa". O texto que estava sendo escrito termina
  acima dela. A posição vai no retrato do turno: recarregar ou abrir outra aba mostra a mesma ordem.
- **Histórico do modelo** (`turn-history.ts`): a resposta grava, por etapa, as mensagens que ele recebeu e as que produziu
  (anexos só como marcador `opex-file`); a `delivered` contida na resposta não é repetida e a `pending` fica de fora,
  salvo a que abre o turno atual. Turno interrompido ou com erro grava as etapas concluídas do mesmo jeito, e o texto de
  reserva traz só o que a etapa inacabada produziu.
- **Limite:** hub e trava ficam na memória e valem para um processo.

## Ferramentas sob demanda e cache de prompt (OPE-267)

Padrão do assistente do Zaturno (ZC-91), com o núcleo genérico na lib
(`@nandobfer/integracoes/modules/integrations/ia/ai/dynamic-tools/index` e `.../ia/ai/prompt-cache`, v0.28.0) e a ponte
no Opex (`dynamic-tools.ts`, puro, e `server/dynamic-tools.ts`).

- **Modo de entrega** (`toolLoading` nos ajustes do Agente Opex, Integrações › Agentes › Agente Opex › Ferramentas;
  padrão `dynamic`): `dynamic` (Sob demanda) ou `full` (Todas, como antes). Vale para o dono, o portal e a conversa com
  um rotineiro (que usa o modo do motor do agente).
- **Lista fixa**: no modo sob demanda o provedor recebe sempre, na mesma ordem, o **núcleo** (grupos `context`, `docs` e
  `files`, memória própria e skills) mais `ferramentas_buscar` e `ferramenta_executar`. As demais ferramentas permitidas no
  turno (já filtradas pela política: desligadas pelo dono, catálogo do cliente, MCPs) formam o *pool*. As instruções
  ganham o bloco do catálogo (grupos e MCPs em ordem fixa, com contagem).
- **Busca** (`ferramentas_buscar`): `{ consulta, grupo? }` devolve até 6 ferramentas (nome, título, resumo, risco e
  esquema de entrada) dentro de um orçamento de saída; `{ nome, parte? }` lê o esquema de uma ferramenta pelo nome (em
  partes quando grande). Ferramenta fora do pool não aparece.
- **Proxy** (`ferramenta_executar`): `{ nome, entrada }`. Nome desconhecido, desligado ou proibido volta
  `TOOL_UNAVAILABLE` (mesmo texto para todos); entrada inválida volta `INVALID_INPUT` com os campos e o esquema, sem
  executar. A chamada válida roda **pelo mesmo caminho da chamada nativa** (`runOpexTool` no chat, `runRoutineTool` no
  motor): `authorize` do portal, confirmação, aprovação dos MCPs, arquivos do chat, auditoria e redact da ferramenta
  real (o card, o histórico e a confirmação mostram a ferramenta real).
- **Meta-ferramentas são infraestrutura**: ficam no bloco "Sempre ligadas" da aba Ferramentas (switch travado, com o
  motivo), nunca pedem confirmação (a execução ignora ajuste gravado) e a API recusa desligar ou ligar a confirmação
  delas com 400 `OPEX_TOOL_LOCKED`, sem gravar.
- **Acesso e definição vigentes**: a busca, o esquema devolvido e o `INVALID_INPUT` só aparecem depois de revalidar o
  acesso à ferramenta real (portal e conversa com rotineiro), conferido de novo depois da leitura do esquema (que pode
  esperar o MCP) e logo antes de devolver; perdido no meio do turno, a busca não a mostra e a proxy responde
  `TOOL_UNAVAILABLE`. Ferramenta de MCP montada pelo retrato tem risco, confirmação e aprovação decididos pela
  definição atual do servidor (`resolveCurrent`) e, se saiu do catálogo, é `TOOL_UNAVAILABLE`.
- **Entrada pela proxy**: o card ao vivo e o gravado nascem no `tool-call`, já com o nome e o grupo da ferramenta real;
  a entrada passa pela máscara estrita (entrada que não valida no esquema real de uma ferramenta com `redact` não sai
  no card, no NDJSON nem em `modelMessages`). Envelope da proxy sem `nome` válido: a entrada sai vazia (`{}`) e o erro
  de validação do envelope (o que a SDK devolve sem chegar ao `execute`, que repete o valor recebido) vira um texto fixo,
  ao vivo e no resultado de erro gravado; o erro da execução da ferramenta real (ex.: MCP pedindo nova autorização)
  fica com o motivo original.
- **MCPs sem conexão antecipada**: o retrato do servidor (`opex_mcp_servers.tools`) guarda também o `inputSchema` de
  cada ferramenta (até 32 mil caracteres; acima disso o campo fica de fora). No modo sob demanda o pool vem do retrato e a
  conexão só abre na primeira chamada (ou na busca, para ler o esquema que faltar no retrato antigo); uma conexão por
  servidor no turno, fechada no fim.
- **Prefixo estável (cache)**: a data/hora vai numa nota gravada na mensagem do usuário (`turnContext`) e volta igual
  nos turnos seguintes; o corte do histórico tem histerese (`historyCut` na sessão: só anda quando o que vem depois
  dele passa do orçamento, voltando a cerca de metade, com a cópia do resumo daquele momento e os resultados grandes
  de ferramenta das mensagens antigas compactados — os da busca ficam); as memórias ficam congeladas na sessão
  (`memorySnapshot`) e só são relidas no 1º turno, no corte ou depois de uma leitura que falhou (a leitura que falha
  mantém o último bloco válido, com `ok: false` para reler no turno seguinte; vale também na conversa com rotineiro,
  com os canais e o token do agente; ali o bloco vale só para a identidade e os canais que o geraram — canal
  arquivado invalida o congelado e ele não serve de reserva; se a conferência dos canais falha, o congelado não é usado e
  a leitura sai com `noCache` (`getAgentMemoryContext`: sem `If-None-Match` nem cache de reserva, só vale o bloco do
  corpo de uma resposta válida), com aviso; o MCP de uma ferramenta precisa estar liberado no agente e habilitado no
  cadastro de MCPs); um corte cuja fronteira não avança (um único turno acima do orçamento) não muda
  o resumo nem o corte gravados; o raciocínio passado
  só volta ao mesmo provedor que o gerou (nunca na Anthropic). Na **Anthropic** as instruções e a última mensagem de
  cada etapa levam `cacheControl` efêmero (`cachedInstructions`/`markLastMessageForCache`, cópia só no envio, nunca
  gravada).
- **Métricas** (`server/turn-metrics.ts`, só números e hashes): cada resposta grava `toolStats` (modo, ferramentas
  enviadas, buscas, execuções e inválidas, o que mudou no prompt desde o turno anterior pelo `promptState` da sessão e,
  por etapa, duração, primeiro trecho, primeiro texto e tokens de entrada, cache lido/gravado, raciocínio e saída) e o
  log Pino `[opex] métricas do turno`. Comparativo por modo: `npx tsx scripts/opex-tool-loading-report.ts [--days 7]`.
- Os campos novos (`historyCut`, `memorySnapshot`, `promptState` na sessão; `turnContext`, `toolStats` na mensagem)
  ficam fora dos DTOs. Mensagens anteriores à OPE-267 voltam sem nota de contexto (sem nota retroativa).

## Agente no portal do cliente (OPE-83)

O mesmo painel/hooks do dono atende o portal. O **escopo** (`src/features/opex-agent/scope.ts`
puro e `server/scope.ts`) decide sessões, canal, abas e catálogo: `owner` (app interno) ou
`client` (portal, com o `ClientActor` revalidado no banco).

- **Configuração por cliente**: aba **"Agente Opex"** em `/integracoes/clientes/[id-cliente]`
  (`ClienteOpexAgentTab`), salva em `orcamento_clients.opexAgent` (`{ enabled, disabledTools,
  enabledOptInTools }`). Sem configuração, vale o padrão: **ativado** e com todas as ferramentas do
  portal, exceto as **desligadas por padrão**. Guardar as **desligadas** faz ferramenta nova entrar
  ligada; o contexto (`get_portal_overview`) é sempre ativo.
- **Opt-in** ("Desligado por padrão"): ferramentas com `optIn: true` no catálogo puro
  (`OPEX_CLIENT_OPT_IN_TOOLS`; hoje os grupos **Jobs agendados** e **Observação de eventos**) só valem quando estão em
  `opexAgent.enabledOptInTools` (padrão `[]`). `enabledOpexClientToolNames(disabled, isAdmin,
  enabledOptIn)` exige a presença na lista para as opt-in; `saveClientOpexConfig` separa as marcadas
  opt-in em `enabledOptInTools` (as demais seguem em `disabledTools`) e audita `ligadasPorEscolha`.
  Clientes existentes ficam **sem jobs** até o dono ligá-los. Na árvore, o grupo mostra o selo
  "Desligado por padrão". A seleção é por ferramenta, na **mesma árvore** da seleção do dono (`CheckTree`: módulo
  por grupo com caixa tri-estado, contador, busca; Contexto travado como "Sempre ligada"), com o
  selo de risco em cada ferramenta e "Só admin do cliente" nos grupos/ferramentas de admin. Salvar é auditado (`ClienteOrcamentoOpexAgent`) e publica
  `opex-client-config-updated` em `private-app` e `private-client-{clientId}`.
- **Ativação**: `orçamento_clients.opexAgent.enabled`. Desativado, o item **não aparece** no portal
  (o layout calcula `opexEnabled` e o `AgentChatNavItem` também consulta `GET /api/cliente/opex/status`)
  e todas as rotas do agente respondem 403 `OPEX_CLIENT_DISABLED`.
- **Sessões privadas**: cada usuário só vê as próprias sessões naquele cliente
  (`opex_sessions.clientId` + `userId`); o dono (app interno) só vê `clientId: null`, e na
  pré-visualização do portal usa `userId` local. Sessão de outro escopo responde **404**.
- **Ferramentas próprias do portal** (`server/client-tools/`, catálogo puro em `client-tools.ts`):
  não reaproveitam as do dono — chamam os serviços do portal, que já filtram pelo cliente.

  | Grupo | Ferramentas |
  |---|---|
  | Contexto (sempre) | `get_portal_overview` |
  | Tarefas | `list_tasks`, `get_task`, `add_comment`, `set_task_priority` |
  | Orçamentos | `list_previews`, `get_preview`, `create_preview`, `generate_preview`, `set_preview_correction`, `estimate_preview`, `approve_preview` |
  | Arquivos do chat | `list_chat_files`, `read_chat_file`, `attach_files_to_task`, `attach_files_to_preview` |
  | Dashboard | `get_dashboard` |
  | Ambientes | `list_environments` (todos); `deploy_environment`*, `start_environment`, `stop_environment`* (OPE-265), `restart_environment`* (**admin**) — só os ambientes dos repositórios do cliente (ver `modules/environments.md`) |
  | Financeiro (**admin**) | `get_finance`, `get_service` |
  | Usuários (**admin**) | `list_users`, `update_user`, `delete_user`* |
  | Jobs agendados (**opt-in**) | `list_jobs`, `schedule_job`, `update_job`, `cancel_job`* — só os jobs do próprio usuário naquele cliente |
  | Observação de eventos (**opt-in**, OPE-194) | `watch_event`, `list_watches`, `cancel_watch` — só tarefas do cliente, jobs do próprio usuário e deploys dos ambientes do cliente (ver "Observação de eventos") |

  `*` destrutivo. Criar usuário e gerar token ficam **fora**: devolvem segredo que não pode chegar
  ao modelo. `update_user` redige a senha. As de admin só entram no turno quando o usuário é
  **admin do cliente**.
- **Escopo no servidor, não na interface**: o turno monta o catálogo pela configuração + papel, e
  o runtime **revalida antes de cada ferramenta** (`authorize`): relê o vínculo, o cliente e a
  configuração, e troca o ator pelo atual (papel pode mudar no meio do turno). A confirmação
  (`decideAction`) também resolve a sessão no escopo e revalida antes de executar. Cada ferramenta
  chama o serviço do portal, que filtra de novo pelo cliente — três camadas independentes.
- **Instruções** próprias (`DEFAULT_OPEX_CLIENT_INSTRUCTIONS`) + cliente, usuário e papel; a dica
  de jobs (`OPEX_CLIENT_JOBS_INSTRUCTION`) só entra quando o grupo Jobs está ligado no turno, e a de observação
  (`OPEX_CLIENT_WATCH_INSTRUCTION`) só com o grupo Observação de eventos ligado; o
  modelo do dono é reaproveitado. Consumo em origens `opex-client-agent` / `opex-client-title`.
- **Interface**: `OpexScopeProvider` (dono por padrão) fornece `apiBase` (`/opex` ou
  `/cliente/opex`), o axios do portal (`x-client-id`), o canal, a chave do cache e a chave das abas
  (`opex:opex-agent:tabs:v1:{clientId}:{userId}`). Hooks e painel não sabem em qual escopo estão.
- Excluir o cliente apaga as sessões, mensagens, ações, arquivos e **jobs** do agente daquele
  cliente (`deleteClientOpexData`). Usuário desvinculado: o job só falha na execução.

## Configuração

- Aba **"Agente Opex"** (`agente-opex`, ícone `Bot`) em `/integracoes/ia?aba=agente-opex`
  (`AiEditorForm` + `AI_TABS`), salva em `ai_feature_settings` (`feature: "opex-agent"`).
- Organizada em **seções** (abas internas copiadas do Ciliar, `AgentSettingsTabs`, parâmetro de URL
  `?secao=`; a padrão `geral` fica fora da URL). Um único formulário fica acima das seções: trocar de
  seção **mantém o rascunho** sem pedir descarte; o rodapé Desfazer/Salvar aparece em Geral e em
  Ferramentas e salva tudo (com erro de validação, volta para Geral).
  - **Geral**: ativo, agente principal (provedor, modelo, variante; temperatura e máximo de tokens
    nos provedores com amostragem), subagente de título e resumo, instruções dos dois ("Restaurar
    padrão") e o card "Arquivos no chat".
  - **Ferramentas** (`OpexToolsCard`): árvore do Ciliar (`CheckTree` de
    `src/components/ui/check-tree`, helpers puros em `src/lib/check-tree.ts`): um módulo por grupo
    com caixa tri-estado, contador `x/y`, busca sem acento e expansão animada. Cada ferramenta mostra
    o nome técnico, o selo de risco (Leitura/Altera/Destrutiva), "Sempre ligada" (grupo Contexto,
    travado) e o switch **"Pede confirmação"** — ligado por padrão nas destrutivas e nas marcadas com
    `confirmByDefault` (as escritas no GitHub), com a marca
    "· personalizado" quando difere do padrão e o aviso "Ação destrutiva sem confirmação". Não há
    mais política geral ("Só ações destrutivas"/"Toda alteração").
  - **Terminal do host** (card na seção Ferramentas, `OpexHostCard`; `settings.host`): diretórios
    permitidos (`allowedDirectories`, caminhos absolutos em `ChipInput`, até 30, normalizados e sem
    repetição ao salvar; **vazio = qualquer diretório**, com aviso animado) e tempo máximo por comando
    (`maxTimeoutSeconds`, 5–1800, padrão 300). Configuração antiga sem `host` recebe o padrão.
  - **MCPs** (`OpexMcpSection`, `?secao=mcps`): lista, cadastra, edita, habilita/desabilita e exclui
    os servidores MCP do agente; salva sozinha (cada ação grava na hora). Detalhes em "MCPs".
  - **Skills** (`OpexSkillsSection`, `?secao=skills`, OPE-153): lista, cria com texto, edita, instala/
    atualiza do GitHub, remove e liga/desliga as skills que o agente usa nas conversas do dono; salva
    sozinha. Detalhes em "Skills".
  - **Memórias** (`OpexMemoriesSection`): chave **Aprendizado autônomo** do Agente Opex
    (`SelfMemorySwitch`) e **um card só** com o universo do agente `opex/opex` (OPE-148,
    `MemoryUniverseSection`): Memórias do Opex, globais, do dono, do portal e as de cada cliente (canal
    rotulado pelo nome do cliente, sem seletor); salvam sozinhos (ver `aicontext/modules/ai.md`, "Memórias
    dos agentes"). O Agente Maddox usa a mesma seção com o agente `opex/maddox`.
- Configuração salva: `disabledTools` (as **desligadas**; ferramenta nova nasce ligada; Contexto
  nunca fica desligado) e `confirmationOverrides` (`{ [ferramenta]: boolean }`; ausente = padrão pelo
  risco). Nomes fora do registro dão 400 `OPEX_TOOL_NOT_FOUND`. A configuração antiga é convertida
  na leitura (`withDefaults` + `migrateLegacyToolSettings` de `tool-tree.ts`): grupo desligado vira
  todas as ferramentas dele desligadas e a política "Toda alteração" vira confirmação ligada em cada
  ferramenta `write`.
- Provedores: **Gemini, Anthropic, OpenAI, DeepSeek, OpenCode Go e Command Code** (o OpenCode de sessão não executa
  ferramentas do app; o OpenCode Go e o Command Code são só inferência por API e executam — `modules/ai.md`,
  "OpenCode Go" e "Command Code"). No Go, o turno usa o `x-opencode-session` `opex-agent-<sessão>` (estável na
  conversa) e grava no consumo o custo informado pelo Go (cota + Extra Usage); o Command Code (OPE-190) não informa
  custo (`null`). Nos dois, os tipos de arquivo lidos como conteúdo vêm do catálogo, por modelo (`modelFileKinds`).
  Ativar exige provedor conectado; modelo e variante conferidos no catálogo (`assertCatalog`).

## Ferramentas (`server/tools/`)

Cada ferramenta chama a **função de serviço real** do Opex (nunca HTTP), herdando validação Zod,
auditoria e tempo real. Risco: `read`, `write` ou `destructive`. **Confirmação por ferramenta**: sem
ajuste, as `destructive` e as `confirmByDefault` pedem Confirmar/Cancelar; o switch "Pede confirmação" da configuração
liga (ex.: numa `write`) ou desliga (inclusive numa `destructive`, com aviso na tela) cada uma
(`needsConfirmation(tool, confirmationOverrides)`). No portal do cliente vale sempre o padrão pelo
risco (os catálogos são distintos).

| Grupo | Ferramentas |
|---|---|
| Contexto (sempre ligado) | `get_app_overview` |
| Documentação do app | `list_app_docs`, `read_app_doc`, `search_app_docs` — os `.md` de `aicontext/` para explicar como usar o app, regras e funcionalidades. Só no agente do **dono** (detalhes abaixo) |
| Arquivos do chat | `list_chat_files`, `read_chat_file`, `attach_files_to_task` (cópia server-side do S3 para `task_attachments`, opcionalmente no fim da descrição), `attach_files_to_preview` (anexos do rascunho de prévia); `create_task` e `create_preview` aceitam `chatFileIds` |
| Documentos (OPE-210, `server/tools/documents.ts`) | `gerar_pdf`, `upload_s3` e `preparar_curriculo` (escrita, sem confirmação por padrão); `obter_pdf`, `get_s3` e `obter_curriculo` (leitura). HTML → PDF pelo Gotenberg com ajuste a N páginas, arquivos só no espaço `agent-files/` do bucket (por id do catálogo) e URLs temporárias pelo Endpoint público; `upload_s3` não busca URL. Também nos rotineiros (motor Opex) e no MCP do dono (`mcp:owner:group:documents`); fora do portal. Origem gravada no catálogo pelo contexto: `context.routine` (`{ agentId, runId }`) nos rotineiros, token de sistema ou sessão (Opex/Maddox). Ver `modules/agent-documents.md` |
| Tarefas (a tarefa também pode ser referida pela issue vinculada, `repo#N`/`dono/repo#N`) | `get_task_options`, `list_tasks`, `get_task`, `create_task` (com issue; ver "Criar tarefa"), `update_task`, `move_task`, `add_comment`, `set_task_archived`*, `delete_task`*, `sync_task_issue`, `generate_task_summary`, `generate_task_tags`, `estimate_task`, `set_task_estimate`, `set_task_client` (lote; ver "Cliente da tarefa") |
| Prévias | `create_preview`, `get_preview`, `generate_preview` (com clareza e estimativa), `set_preview_correction`, `estimate_preview`, `approve_preview` (cria a tarefa local com issue) |
| Horas (somente leitura) | `list_active_periods`, `list_time_logs` |
| Mesas de trabalho | `list_workbenches`, `get_workbench`, `get_workbench_output`, `start_workbench`, `revise_plan`, `implement`, `request_correction`, `submit_pr_feedback`, `reopen_workbench`, `approve_workbench`, `retry_workbench`, `reconnect_workbench`, `cancel_workbench_wait`, `interrupt_workbench`*, `complete_workbench`* (concluir sem PR, com motivo) e `set_workbench_stage` (definir etapa de espera, confirmação por padrão; ambas pela mesma `setWorkbenchStage` da tela — `get_workbench` traz `settableStages`), `set_workbench_model` (papel `planning`/`implementation`/`adversarial`/`build`/`pr`/`fork`, vale no próximo turno; `adversarial` = Agente Adversário, base na aba dele — OPE-187; `model: null` volta ao modelo do épico ou ao padrão), `reply_workbench_permission`, `reply_workbench_form`, `delete_workbench`* |
| Centrais | `list_centrals`, `get_central`, `create_central`, `update_central`, `test_central`, `delete_central`*, `get_agentic_settings`, `update_agentic_settings` |
| Issues e dependências | `get_issue`, `list_issues`, `get_issue_dependencies`, `rank_ready_tasks` (qual tarefa começar), `add_issue_dependency`†, `add_sub_issue`†, `update_issue`†, `remove_issue_dependency`*, `remove_sub_issue`* — detalhes abaixo |
| Épicos (OPE-272, OPE-274, OPE-289, OPE-290, OPE-291, OPE-292, OPE-293) | `list_epics`, `get_epic`, `list_epic_available_tasks`, `preview_epic_conversion`, `create_epic`, `resume_epic_operation`, `update_epic`, `import_epic_issues`, `link_epic_tasks`, `set_task_dependencies`, `sync_epic`, `get_epic_execution`, `configure_epic_execution`, `get_epic_promotion` (entrega final, só leitura: abrir o PR, aprovar e mergear ficam com o dono), `get_epic_models`, `set_epic_model` (modelo de uma etapa nas mesas do épico; `model: null` volta a herdar), `pause_epic_execution`, `preview_epic_branch`, `check_epic_branch`, `configure_epic_branch`*, `get_epic_test_status`, `get_epic_test_telemetry`, `preview_epic_sync`, `sync_epic_branch`*, `preview_epic_environment`, `publish_epic_environment`*, `stop_epic_environment`*, `start_epic_tasks`*, `start_epic_execution`*, `resume_epic_execution`*, `reopen_epic`*, `convert_to_epic`*, `unlink_epic_tasks`*, `transfer_epic_tasks`*, `conclude_epic`*, `archive_epic`* — os mesmos serviços da tela. Não há ferramenta de exceção de dependência: só o dono libera, pela interface. Ver `modules/epics.md` |
| Observabilidade (OPE-276) | `read_observability` — o mesmo contrato de leitura da tela, até 90 dias por consulta. Cadastro dos projetos (OPE-283), pelos mesmos serviços da tela: `get_observability_project`, `list_observability_sources`, `check_observability_project`, `create_observability_project`†, `update_observability_project`†, `restore_observability_project`†, `archive_observability_project`*. Confirmar ou recusar vínculo é só do dono, pela interface. Fora do portal. Ver `modules/observability.md` |
| Repositórios GitHub | `list_repository_links`, `link_repository`†, `update_repository_link`† (vínculos; OPE-2), `list_repositories`, `get_repo_tree`, `read_repo_file`, `search_repo_code`, `list_branches`, `list_commits`, `get_commit`, `compare_refs`, `create_branch`†, `write_repo_file`†, `delete_repo_file`*, `delete_branch`* — detalhes abaixo |
| Integrações | `list_integrations`, `get_integration` (sem segredos), `update_integration`* (grava segredos, nunca lê), `test_integration` |
| Rotinas | `list_routines` (sem o `cronSecret`), `run_routine` |
| Jobs agendados | `list_jobs` (dono e portal, filtro `origin`), `schedule_job`, `update_job` (só jobs do dono), `cancel_job`* (dono e portal) — ver "Jobs" |
| Observação de eventos (OPE-194) | `watch_event` (assina e permite encerrar o turno sem job), `list_watches` (desta conversa ou todas, inclusive as do portal), `cancel_watch` (`write`, sem confirmação por padrão) — ver "Observação de eventos". Fora do Maddox, dos tokens e dos agentes rotineiros |
| Agentes rotineiros (só no dono) | `list_routine_agents`, `get_routine_agent`, `create_routine_agent`, `update_routine_agent`, `pause_routine_agent`, `archive_routine_agent`*, `reprovision_routine_agent`, `block_routine_agent_channel`*, `unblock_routine_agent_channel`, `run_routine_agent`, `list_routine_runs`, `cancel_routine_run`*, `confirm_routine_action`, `reject_routine_action`, `add_routine_entry` — os mesmos serviços da aba Rotineiros e das páginas `/agentes-rotineiros`; nenhum DTO traz o token do agente no Engramind. Ver `modules/routine-agents.md` |
| Murais dos agentes rotineiros (OPE-256, só no dono) | `list_routine_murals`, `read_routine_mural`, `read_routine_mural_data`, `create_routine_mural`, `update_routine_mural` (nome, descrição e a lista completa de agentes com acesso, ao menos um), `update_routine_mural_data`, `write_routine_mural_layout`, `edit_routine_mural_layout`, `read_routine_mural_errors`, `list_routine_mural_revisions`, `restore_routine_mural_revision` (`confirmByDefault`, como a tela), `delete_routine_mural`* — o mesmo serviço da seção Murais do editor (validação, auditoria e tempo real); o autor é o dono "pelo Agente Opex", "pelo Maddox" (pela sessão) ou "por um token". Escrever o layout e mudar o acesso não pedem confirmação por padrão (o histórico permite voltar o layout; o acesso é reversível). Chega ao Maddox pelo `opex_app`; fora dos agentes rotineiros (`ROUTINE_FORBIDDEN_TOOL_GROUPS`), que usam as ferramentas internas `list_murals`… Ver `modules/murals.md` |
| Features de IA | `get_ai_feature_settings`, `update_ai_feature_settings` |
| Agente Revisor | `list_pr_reviews`, `get_pr_review`, `request_pr_review`, `rerun_pr_review`, `stop_pr_review`* |
| Dashboards | `get_dashboard` |
| Serviços | `list_services`, `get_service`, `create_service`, `update_service`, `set_service_archived`*, `regenerate_service_ai` |
| Financeiro (leitura) | `get_finance` (totais e grupos por cliente/período, itens opcionais) |
| Terminal do host | `get_host_terminal`, `run_host_command`* — detalhes abaixo |
| Ambientes | `list_environments`, `get_environment`, `get_environment_logs`, `list_environment_deploys`, `get_environment_deploy`, criar/editar/adotar/apagar, `deploy_environment`*, `move_environment`*, levantar/derrubar*/reiniciar, configuração e limpeza do registry — os mesmos serviços de `/ambientes`; o fim de um deploy pedido pelo agente chega à sessão como aviso (`kind: "notice"`). Desde a OPE-242 aceitam o servidor (`server`: id, nome ou `opex`) e, ao trocar de servidor, `originCleanup` (perguntado ao dono); `run_server_command`* roda um comando num servidor pelo executor SSH do Opex, sem expor credenciais. Detalhes em `modules/environments.md` |
| Agente de Bootstrap (`project-bootstrap`, OPE-215) | `list_bootstrap_tech_catalog`, `create_bootstrap_tech_group`, `update_bootstrap_tech_group`, `delete_bootstrap_tech_group` (**destrutiva**), `create_bootstrap_technology`, `update_bootstrap_technology`, `delete_bootstrap_technology` (**destrutiva**), `get_bootstrap_agent_skills`, `set_bootstrap_agent_skills` (quais skills do OpenCode do host o agente usa; o conteúdo fica com `opencode-resources`), `list_project_bootstraps` e `get_project_bootstrap` (só leitura). **Iniciar, retomar ou cancelar um bootstrap não é ferramenta** (só pela tela). Detalhes em `modules/project-bootstrap.md` |
| Aparência | `list_favorite_colors`, `add_favorite_color`, `update_favorite_color`, `remove_favorite_color` — as cores favoritas do seletor de cores (Configurações › Aparência), com os mesmos serviços da tela. **Nenhuma pede confirmação** (decisão do dono, OPE-136, inclusive remover). Só no dono (fora do portal). Detalhes em `modules/settings.md` |
| Agente Secretário (OPE-200) | `get_secretary_settings` (retrato legível, sem ids, com as perguntas pendentes e o que falta para ligar), `list_secretary_model_options`, `find_secretary_conversations`, `get_secretary_personality`, `update_secretary_settings`, `update_secretary_subjects`, `update_secretary_personality_block`, `set_secretary_variant` e, com confirmação por padrão (†), `set_secretary_enabled`, `set_secretary_mode`, `set_secretary_instance`, `set_secretary_agent_model`, `update_secretary_audience`, `remove_secretary_subject`, `remove_secretary_personality_block`, `remove_secretary_variant`, `discard_secretary_question`, e `answer_secretary_question`* (pode enviar mensagem ao contato) — mesma validação da tela; no Maddox e por token, fora dos agentes rotineiros. Detalhes em `modules/secretary-agent.md`, "Pelo Agente Opex" |
| Engramind | Uma por operação do catálogo `features/engramind/operations.ts` (configurações e por canal, `set_engramind_secret`, testers, modelos, `reembed_engramind`, apps, agentes, tokens, canais, assinaturas, memórias — inclusive `create/update_engramind_memory` e a busca, que publica o consumo na rede (OPE-109) —, jobs, chamadas ao LLM, consumo, auditoria) mais `get_engramind_connection`, `run_engramind_bootstrap`, `import_engramind_memories`, `get_engramind_env`, `update_engramind_env`, `apply_engramind_env`, `get_engramind_ai_source`, `apply_engramind_ai_source`† (IA do Opex: a chave é lida no servidor) e `resend_engramind_ai_key`. Destrutivas: `delete_engramind_{channel,memory,app,agent}`*, `archive_engramind_{channel,memory}`*, `revoke_engramind_token`*. `issue_engramind_token` devolve só o prefixo e o card ganha **"Ver token"** (ver "Ação no resultado") — `modules/engramind.md` |
| Serviço do OpenCode | `get_opencode_service_status` (com o impacto: mesas e refinamentos rodando), `get_opencode_service_logs`, `start_opencode_service`, `stop_opencode_service`*, `restart_opencode_service`*, `upgrade_opencode`* (última 2.x; major nova só com `allowMajor`; em segundo plano, o fim chega como `notice`), `get_opencode_service_operation`, `list_opencode_backups`, `restore_opencode_backup`* — ver `modules/opencode-resources.md` |
| Recursos do OpenCode | `list_opencode_scopes`, `list_opencode_resources` (`kind` skill/agent/command/plugin/mcp, escopo, nome, situação; sem caminho no host), `get_opencode_resource` (MCP só com os nomes dos segredos), `create_opencode_resource`, `update_opencode_resource` (o que não vier fica; segredos do MCP mantidos), `set_opencode_mcp_secrets`* (`redact` nos valores), `set_opencode_resource_enabled`†, `delete_opencode_resource`*, `install_opencode_resource`† (código de terceiros no host), `check_opencode_updates`, `update_opencode_resources`† (ids ou `all`), `test_opencode_mcp` |
| MCPs | `list_mcp_servers`, `get_mcp_server`, `test_mcp_server` (conecta e atualiza as ferramentas descobertas), `create_mcp_server`*, `update_mcp_server`*, `set_mcp_server_enabled`, `set_mcp_tool_confirmation`†, `delete_mcp_server`*, `set_client_mcp_access`* (libera/retira um MCP de um cliente) — mesmos serviços da seção MCPs; `create`/`update` aceitam `auth` e `oauth` (OPE-176; autorizar exige o navegador do dono, então não há ferramenta de Autorizar); headers/variáveis e o client secret saem do histórico (`redact`) e nunca são lidos de volta |
| Plugins (OPE-172) | `list_plugins`, `get_plugin`, `read_plugin_source`, `diff_plugin_versions`, `inspect_plugin_runtime`, `set_plugin_active`*, `archive_plugin`*, `rollback_plugin`* — criar ou alterar um plugin é por uma tarefa do tipo Plugin (`create_task` com `taskType: "plugin"` e `pluginTarget`). Ver `modules/plugins.md` |
| Ferramentas de plugins (`plugin-tools`) | Registradas em tempo de execução pelos plugins do dono (`ctx.tools.register`), com o nome `plugin_{id}_{nome}`. Entram no catálogo e no MCP do dono sem build, com a mesma política de desligar e confirmar; num turno com a prévia do plugin ligada no navegador valem as da versão `preview` |
| Ferramentas dos MCPs (dinâmicas) | `mcp_{identificador}_{ferramenta}` de cada MCP habilitado — ver "MCPs" |
| Clientes | `list_clients`, `get_client` (usuários do portal e prévias de orçamento recentes), `create_client`*, `update_client`, `regenerate_client_token`*, `delete_client`*, `create_client_user`*, `update_client_user`*, `regenerate_client_user_token`*, `delete_client_user`* |

\* `destructive`. Regra (testada): toda ferramenta de exclusão, arquivamento, gravação de integração
ou credencial/token/senha de cliente é `destructive` — exceto `list_engramind_tokens`,
`issue_engramind_token` e `update_engramind_token` (lista explícita no teste: o segredo do token
emitido nunca vai ao modelo e só revogar pede confirmação). Tokens, `portalPath` (que carrega o token) e
senhas nunca saem para o modelo nem para os cards (`redact` + saídas enxutas). † `write` com
`confirmByDefault` (pede confirmação por padrão). O texto do card vem de `summarize` ou, quando precisa do estado atual, de
`describeConfirmation`, montado no servidor; se ele falha, o modelo recebe o motivo e não há card. `context.confirmed` diz à ferramenta que
a pessoa confirmou.

### Ação no resultado (genérica)

Uma ferramenta pode devolver `resultAction` na saída (`src/features/opex-agent/result-actions.ts`) e
o `OpexToolCard` mostra o botão (`ToolResultAction`). Hoje há `reveal-secret`: o segredo fica cifrado
em `opex_secret_reveals` (`createSecretReveal(secret, { title, label, ttlMs })`, TTL) e
`POST /api/opex/reveals/[id]` (só o dono) devolve e apaga na primeira leitura (`410` se já lido ou
vencido); o card mostra o valor num diálogo com `SecretReveal` + Copiar e depois "Token já exibido".

### Criar tarefa (`create_task`)

`create_task` é o caminho principal do agente do dono para criar tarefas (cria no Opex com a issue no
GitHub, por `createTaskWithIssue`); as prévias (`create_preview` e afins) ficam para quando o usuário
pedir uma prévia ou orçamento.

- Entrada: `projectId` (de `get_task_options`), `title`, `description` (Markdown, com o contexto que o
  usuário deu), `technicalSpec` opcional (ex.: Critérios de aceite e Localização com o que o usuário
  disse, sem inventar), `taskType`, `priority`, `columnId` **opcional** — sem ele, a tarefa entra na
  **primeira coluna do quadro**, na ordem do layout (`firstBoardColumnKey` em
  `tasks/server/columns.ts`) — e `chatFileIds` (até 50 arquivos do chat).
- Regra do pedido mínimo (descrição da ferramenta e `OPEX_CREATE_TASK_INSTRUCTION`): antes de criar, o
  agente avalia se dá para entender o que fazer, onde (tela, rota ou módulo) e quando estará pronto; se
  algo essencial faltar claramente, pergunta **uma vez**. Se o usuário responder ou mandar seguir,
  cria assim mesmo: a ferramenta nunca recusa por critério vago.
- `clientId` opcional (OPE-177, de `list_clients`): a tarefa já nasce com o cliente de orçamento. O
  cliente é conferido **antes** da issue no GitHub (`assertAssignableClient`: existe, ativo e com o
  projeto em `projectIds`; `CLIENT_NOT_FOUND`/`CLIENT_INACTIVE`/`CLIENT_NOT_FOR_PROJECT`), então um
  cliente recusado não cria issue nem tarefa. A estimativa inicial é a mesma que o card Cliente gravaria
  (horas 0, fator e custo/hora do cliente, `clientEstimateSnapshot`), e o retorno traz `clientId`. Sem
  `clientId`, a tarefa nasce sem cliente, como antes.

### Cliente da tarefa (`update_task` e `set_task_client`, OPE-177)

O agente atribui, troca ou remove o cliente de orçamento pela mesma regra do card Cliente
(`setTaskClient`), sem validação própria:

- `update_task` aceita `clientId` (`string | null`; `null` remove). O cliente é validado contra o
  projeto **final** (o `projectId` da mesma chamada, se houver) antes de gravar qualquer campo; depois
  `updateTask` grava os outros campos (se houver) e `setTaskClient` grava o cliente e recalcula a
  estimativa preservando as horas reais (`null` zera a inflação). O retorno traz `clientId` e
  `estimate`.
- `set_task_client` (`risk: "write"`, grupo `tasks`) aplica o cliente (ou `null`) a várias tarefas:
  `projectId` (todas as **não arquivadas** do projeto) e/ou `tasks` (códigos, ids ou `repo#N`), até
  `SET_CLIENT_BATCH_MAX` (200) por chamada, já sem repetidas. Cliente inexistente ou inativo é erro do
  lote, antes de qualquer gravação; tarefa que já está com o cliente vai para `skipped`
  (idempotente); tarefa não encontrada ou recusada (ex.: `CLIENT_NOT_FOR_PROJECT`) entra em `failed`
  `{ task, code, error }` sem interromper o lote. Retorno: `{ clientId, total, updated, skipped, failed }`.
- `chatFileIds`: depois de criada a tarefa, os arquivos são copiados no servidor para os anexos dela
  (`chatFilesToAttachments`, como em `attach_files_to_task`); a resposta traz
  `attachments: { attached, failed }` e uma falha de arquivo não desfaz a tarefa.
- Instruções já salvas com as frases padrão antigas (criação pela prévia e arquivos do chat) são
  trocadas pelas novas (`LEGACY_OPEX_INSTRUCTION_LINES` em `migrateOpexInstructions`); texto editado à
  mão fica como está.

### Documentação do app

Grupo `docs` (todas de leitura, ligadas por padrão e desligáveis), **só no agente do dono**: o portal
do cliente não recebe o grupo, porque a documentação interna traz regras do dono (ex.: fator de lucro
e estimativa interna). O agente consulta a documentação para responder "como faço X", regras e
funcionalidades. As instruções padrão (`OPEX_DOCS_INSTRUCTION`) mandam buscar antes de responder,
traduzir para passos do usuário (telas, menus, botões), citar o arquivo e não inventar; instruções
já salvas com a frase padrão exata de criação de tarefa ganham a regra logo depois
(`migrateOpexInstructions`, idempotente; texto editado à mão fica como está).

- `list_app_docs` (`dir?`): os `.md` de `aicontext/**` (guias da raiz primeiro), com título (primeiro
  `#`), número de linhas e seções `##`.
- `read_app_doc` (`path` relativo a `aicontext/`, `section?`, `startLine?`, `maxLines?` até 600, padrão
  200): linhas numeradas; com `section`, só a seção (até o próximo título de nível igual ou acima;
  título sem acento/caixa, exato antes de "contém"). Teto de 24 mil caracteres; devolve
  `totalLines` e `truncated` para continuar. Seção inexistente lista as seções do arquivo.
- `search_app_docs` (`query`, `limit?` até 30, padrão 10): busca por palavras sem acento/caixa, linha
  a linha (título vale o dobro; frase inteira e nome do arquivo dão bônus), com arquivo, linha, seção e
  trecho.
- Segurança: só `.md` dentro de `aicontext/` (`normalizeDocPath` recusa `..`, absoluto, byte nulo e
  outras extensões; o caminho real é conferido com `realpath`, então symlink para fora é recusado).
  Sem a pasta: erro "Documentação do app indisponível nesta instalação".
- A raiz é `process.cwd()/aicontext`. Na imagem Docker a pasta é copiada para `/app/aicontext`
  (`Dockerfile`, estágio runner; `aicontext` saiu do `.dockerignore`).

### Repositórios GitHub

Usam o token da integração GitHub (`githubRequest`; nada de `gh` CLI). Qualquer repositório que o
token alcance. Só no app do dono (o catálogo do portal não tem o grupo).

- **Branch de consulta** (`resolveRepoRef`, `server/repo-snapshot.ts`): a pedida (`ref`/`branch`);
  senão a **branch base da central** do repositório (Git e PR › Branch base, via vínculo projeto ↔
  repositório); senão a **branch padrão** do repositório (cache de 10 min). Toda resposta traz `ref`,
  `refSource` (`requested`/`central`/`default`) e, nas leituras de conteúdo, o `sha`.
- **Snapshot por commit**: a ref vira SHA (`Accept: application/vnd.github.sha`) e o tarball do commit
  (`/tarball/{sha}`) é baixado uma vez, descompactado em fluxo (`zlib` + leitor de tar próprio,
  `server/repo-tar.ts`, com PAX) e guardado em memória: texto até 2 MB por arquivo (binários só com
  caminho), até 400 MB de texto e 150 MB compactados. Cache de até 4 snapshots, 20 min ocioso;
  downloads simultâneos do mesmo commit são compartilhados. Árvore, leitura e busca usam o snapshot.
- **Busca** (`search_repo_code`, `searchFiles` em `repo-search.ts`): grep linha a linha em qualquer
  branch, texto ou regex JS, sem diferenciar maiúsculas por padrão, filtros `path`/`glob`, contexto até
  5 linhas, 100 ocorrências (até 500). Pula binários, arquivos grandes e `node_modules`, `.git`, `dist`,
  `build`, `.next`, `coverage`, `vendor`, `out` (salvo com `path` dentro deles). Não usa a busca do
  GitHub, que só olha a branch padrão.
- **Leituras**: `list_repositories` (com central e branches dela), `get_repo_tree` (glob `**`/`*`/`?`/`{a,b}`,
  500 itens, até 3000), `read_repo_file` (linhas numeradas, 400 por janela, até 2000; sugere caminhos
  parecidos), `list_branches`, `list_commits`, `get_commit` e `compare_refs` (diffs cortados em 6 mil
  caracteres por arquivo e 60 mil no total).
- **Escritas** (`risk: "write"` + `confirmByDefault`): `create_branch` e `write_repo_file` (conteúdo
  completo, até 1 MB, via Contents API com o SHA atual; a entrada guardada corta o conteúdo em 2 mil
  caracteres). **Destrutivas**: `delete_repo_file` e `delete_branch` (recusa a branch padrão e as
  branches base/destino da central). Escritas auditam na entidade `RepositorioGithub` (`entidadeId` =
  repositório). Snapshots só em memória do processo (nada persistido).
- **Vínculos (OPE-2, `tools/github-links.ts`)**: `list_repository_links`, `link_repository` e `update_repository_link` usam os
  serviços da aba Vínculos (`createLink`/`updateLink`, com a auditoria `VinculoGithub` e o evento deles) e chegam ao Maddox pelo
  MCP do app. As duas escritas pedem confirmação por padrão; o card é montado no servidor (`describeConfirmation`) e a ação que
  seria recusada nem chega a ele. Além das regras do serviço, recusam: repositório fora da lista do token (relida uma vez sem
  cache), chave de coluna inexistente, entrada igual à conclusão e coluna de entrada que seja a **fila das mesas** (a da central do
  projeto ou, sem central, a padrão global) ou de um **épico**. Na alteração, a entrada só é reavaliada quando muda. Trocar o
  repositório de um vínculo e desvincular ficam só na tela.

### Issues e dependências

Para responder "qual tarefa começo?" com dependências reais. Usam as **relações formais do GitHub**
(bloqueada por / bloqueia, épico e sub-issues), nunca o título ou o texto da issue. Token da
integração GitHub (Issues: leitura; escrita para registrar relações). Só no app do dono.

- **Grafo** (`server/issue-graph.ts`, `loadIssueGraph`): GraphQL (`githubGraphql` do cliente
  nativo) com até 20 issues por consulta (aliases `iN`), seguindo "bloqueada por" e "bloqueia" nível a
  nível até a profundidade pedida (até 200 issues; `truncated` avisa o corte). Por issue: estado e
  motivo, responsáveis, labels, tipo, milestone, épico (`parent`), resumo das sub-issues, bloqueios e
  PRs ligados (os que a fecham + os do mesmo repositório que a citam). Issues só citadas ficam como
  referência leve (`lite`). Conversão pura em `issue-nodes.ts`.
- **Tarefa vinculada** (`linkedTasksByIssue` + `loadTaskSituation`): a tarefa do Opex com o vínculo
  da issue (`github_issue_links`), com a coluna (nome), se está **concluída** (na coluna de conclusão do
  projeto, `closedColumnKey`) e se tem **mesa de trabalho aberta** (não concluída).
- **Entrega** (`deliveryOf`, módulo puro `issue-readiness.ts`), nesta ordem:
  1. issue fechada: `completed` → `done`; `not_planned`/`duplicate` → `cancelled`;
  2. tarefa vinculada concluída → `done`;
  3. PR **mesclado** numa branch de entrega (base/destino da central e a padrão do repositório) que
     **fecha** a issue, tem o **código da tarefa** no título ou contém o **título da issue** → `merged`
     (o caso comum: código no `dev`, issue aberta e tarefa ainda aberta). Só citar `#N` não conta:
     PRs citam issues futuras;
  4. tarefa com mesa de trabalho aberta ou PR forte aberto → `in_progress`;
  5. senão `pending` (`unknown` = não carregada ou sem acesso).
  - `deliveredAt`: `merged` (padrão; mesclado já libera quem depende) ou `done`. Cancelada sempre libera.
- **Veredito** (`verdictOf`): `delivered` (a própria já foi entregue), `epic` (tem sub-issues),
  `ready` (bloqueadoras resolvidas), `partial` (restam só as em andamento/mescladas sem valer),
  `unknown`, `blocked` (alguma `pending`).
- **Ferramentas de leitura**:
  - `get_issue`: corpo (12 mil caracteres), estado, autor, tipo, labels, milestone, responsáveis,
    épico, sub-issues, entrega, tarefa vinculada, bloqueadoras e bloqueadas (com entrega), PRs e os
    últimos 20 comentários. Recusa PR.
  - `list_issues`: REST sem PRs (estado, responsável/`none`/`*`, labels, milestone por título ou
    número) com as contagens de dependências e sub-issues; `query` usa a busca do GitHub; `parent`
    lista as sub-issues do épico (GraphQL, filtros aplicados no app).
  - `get_issue_dependencies`: árvore de "bloqueada por" (profundidade 1–5, padrão 2; ciclo marcado com
    `cycle`), "bloqueia", `waitingOn` e veredito.
  - `rank_ready_tasks`: tarefas abertas (não arquivadas e fora da coluna de conclusão do projeto;
    filtros projeto, colunas e épico). Grafo com 2 níveis de "bloqueada por" e 3 de "bloqueia". Ordem
    (`compareRank`): veredito → quantas issues não resolvidas destrava (direta e indiretamente,
    `unlocksOf`) → prioridade → menor estimativa → número. Cada linha traz `waitingOn`,
    `resolvedBlockers` e `unlocks`. Também devolve `withoutIssue` e alertas: **gargalos sem
    responsável** (bloqueadoras sem assignee no GitHub nem tarefa no Opex), **entregues sem fechar**
    (`merged` com issue aberta → concluir a tarefa), **itens já entregues** e **títulos parecidos**
    (Jaccard ≥ 0,6 entre tarefas abertas dos mesmos projetos; possíveis duplicadas).
- **Escritas** (auditoria `RepositorioGithub`): `add_issue_dependency` e `add_sub_issue`
  (`confirmByDefault`; `replaceParent` troca o épico), `remove_issue_dependency` e `remove_sub_issue`
  (destrutivas). Usam o `id` numérico da issue (REST `dependencies/blocked_by` e `sub_issues`); recusam
  PR e bloqueio de si mesma.
- **Relações pelo Opex** (OPE-272, `src/features/epics/server/issue-bridge.ts`): quando a issue já tem tarefa, a dependência é
  gravada no Opex (com ciclo e limite conferidos) e enviada ao GitHub; a sub-issue também, se o pai é épico no Opex. A resposta
  traz `savedInOpex` e `githubSync`. Sem tarefa, vai direto ao GitHub. `rank_ready_tasks` segue o portão do Opex nas filhas
  de épico (`blockedInOpex` traz o motivo). `create_task`/`update_task` aceitam `epic` e `blockedBy`; trocar ou tirar do épico só
  por `transfer_epic_tasks`/`unlink_epic_tasks`, que pedem confirmação.
- **`update_issue`** (OPE-141, porte do MT-28 do my-tasks; `risk: "write"`, `confirmByDefault`, por token
  exige `mcp:owner:destructive`): edita o **título** (1–256), o **corpo** (Markdown até 65.536
  caracteres, substitui o atual; o Opex não tem rodapé de tarefa no corpo) e as **labels** de qualquer
  issue (`addLabels`/`removeLabels`, até 20 cada). `addLabels` só aceita labels que já existem no
  repositório (lista paginada, sem diferenciar maiúsculas; grava o nome exato de lá): uma inexistente
  recusa **sem gravar** com a lista das válidas. Título e corpo vão por `PATCH` (sem `labels`); as labels
  vão pelos endpoints próprios, atômicos por label (`POST /issues/{n}/labels` para adicionar e
  `DELETE /issues/{n}/labels/{nome}` para remover), para não regravar o conjunto lido antes e desfazer uma
  mudança feita no meio (ex.: pela sincronização); label a remover que a issue não tem (404) vira
  `warning`. A resposta relê a issue no fim.
  Recusa sem nenhum campo e PR no lugar de issue. Auditoria `RepositorioGithub` com os campos, título
  antes/depois, labels adicionadas/removidas e antes/depois (o corpo só como "alterado"); o card mostra o corpo cortado
  (`redact`, 2 mil caracteres). Com tarefa vinculada, devolve `linkedTask` (código) e a nota de que a
  tarefa recebe a mudança pela **sincronização tarefa ↔ issue** (decisão do dono: sem aviso de
  divergência nem `update_task`; vale a edição mais recente, então uma edição posterior da tarefa pode
  reenviar título, corpo e labels de tipo/prioridade para a issue).
- **Tarefa pela issue**: `resolveTask` aceita `nome#N`/`dono/nome#N` (`findIssueTask`: vínculo issue ↔
  tarefa); sem vínculo, erro acionável indicando `get_issue`.
- As instruções padrão orientam o agente a usar `rank_ready_tasks` para "qual tarefa começar".

### MCPs

Servidores **Model Context Protocol** cujas ferramentas **o próprio Agente Opex** usa nas conversas
(conectados pelo servidor do Opex). Não confundir com os MCPs do **OpenCode** (aba de recursos do
OpenCode, `modules/opencode-resources.md`), que servem aos agentes do OpenCode no host. Cliente MCP da
`@ai-sdk/mcp` (importada sob demanda), em `server/mcp/` (`connect`, `service`, `tools`) e no módulo
puro `mcp.ts` (schemas, nomes, risco e confirmação).

- **Cadastro** (`opex_mcp_servers`): nome, **identificador** (`^[a-z0-9_]{2,24}$`, único — 409
  `OPEX_MCP_SLUG_TAKEN`; sugerido pelo nome), descrição, habilitado e o **transporte**:
  - **HTTP** (Streamable HTTP) ou **SSE**: URL http(s) + **headers** secretos (ex.: `Authorization`);
  - **stdio**: comando + argumentos (um por linha) + **variáveis de ambiente** secretas. O processo roda
    **dentro do servidor do Opex** (container; só node/npx; sem os arquivos do host — a tela avisa) e
    herda só `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL` e `TERM` mais as variáveis cadastradas, nunca as
    do Opex (banco, chave de criptografia…).
- **Autenticação do HTTP/SSE (OPE-176)**: **Cabeçalhos** (lista vazia = nenhuma) ou **OAuth** (`auth`,
  `oauth: { clientId, clientSecret, scope }`, tudo opcional). Com OAuth, cabeçalhos extras continuam valendo,
  menos `Authorization` (vem do token; o schema recusa). Pedidos antigos sem `auth` seguem com cabeçalhos
  (`opexMcpServerRequestSchema` nas rotas). Ver "OAuth dos MCPs" abaixo.
- **Segredos**: headers e variáveis ficam cifrados (`secretBox`); a API e a tela devolvem só as chaves
  (`configured`). Na edição, valor vazio mantém o salvo da mesma chave, valor novo substitui e chave
  fora da lista é removida; chave nova sem valor dá 400 `OPEX_MCP_SECRET_REQUIRED`; sem
  `INTEGRATIONS_ENCRYPTION_KEY`, gravar segredo dá 400 `OPEX_MCP_ENCRYPTION_MISSING`.
- **Testar conexão** (no diálogo, sem gravar; na edição os segredos vazios usam os salvos): conecta,
  lista as ferramentas (nome, título, descrição e anotações `readOnlyHint`/`destructiveHint`) e o
  servidor. Cada ferramenta mostra o nome que o agente vê, o selo de risco e o switch **"Pede
  confirmação"** (componente compartilhado `ToolConfirmMeta` com a árvore de Ferramentas). O retrato
  das ferramentas só é regravado ao salvar quando o teste do diálogo trouxe um novo; sem teste, o
  salvo (ou o atualizado por um turno) fica. Headers/variáveis do transporte que não está em uso são
  ignorados na validação e descartados ao salvar.
- **Risco e confirmação** pela anotação do servidor: `readOnlyHint` = Leitura (não pede);
  `destructiveHint: false` = Altera (pede); sem anotação = Destrutiva (pede). O ajuste fica em
  `confirmations` (`{ [ferramenta original]: boolean }`, só o que difere do padrão) e vale no dono e
  no portal. Ferramenta nova que surgir no servidor segue o padrão.
- **No turno** (`loadMcpTools`): conecta em paralelo aos MCPs habilitados (no portal, só os
  **liberados ao cliente**), com limite de 10 s (HTTP/SSE) ou 30 s (stdio), e converte cada ferramenta
  em ferramenta do agente: nome `mcp_{identificador}_{ferramenta}` (só `[a-zA-Z0-9_-]`, até 64, sem
  colisão), rótulo "{MCP} · {ferramenta}", descrição prefixada `[MCP nome]`, JSON Schema do servidor
  (sem `$schema`/`$id`), card, confirmação, corte de saída e chamada com limite de 120 s. As conexões
  fecham no fim do turno, inclusive com erro.
- **Falha não derruba o agente**: MCP que não conecta fica de fora do turno; o agente recebe um aviso
  no contexto do turno ("MCP X indisponível neste turno…") e a situação vai para o cadastro
  (`lastError`/`lastCheckedAt`, exibidos na lista em tempo real). Erro devolvido pelo MCP
  (`isError`) vira erro da ferramenta "MCP {nome}: …". **No portal do cliente**, o aviso e os erros
  das ferramentas de MCP são genéricos ("MCP X indisponível no momento…"), sem endereço nem resposta
  do servidor; o detalhe fica só no log e na situação do MCP (tela do dono).
- **Logs**: `module: "opex-agent-mcp"`, uma linha por chamada (`mcp`, `tool`, `sessionId`, `scope`,
  `durationMs`, `ok`, `err`, tamanho da entrada — nunca a entrada), MCP indisponível e testes de conexão.
- **Ação confirmada depois do turno**: `decideAction` reconecta só ao MCP da ferramenta
  (`resolveMcpTool`), executa e fecha; MCP desabilitado, excluído, retirado do cliente ou sem a
  ferramenta faz a ação falhar com o motivo.
- **Portal do cliente**: na aba **Agente Opex** do cliente, o card **MCPs** liga os MCPs que o agente
  do cliente pode usar (desligados por padrão; aviso de que os usuários usam as credenciais do MCP).
  Antes de cada chamada no portal, o MCP é revalidado (liberado ao cliente **e** habilitado; senão
  403 `OPEX_TOOL_DISABLED`). Excluir um MCP o retira dos clientes.
- **OAuth dos MCPs (OPE-176)** — feito pelo servidor do Opex com a `@ai-sdk/mcp` (`server/mcp/oauth.ts`,
  `oauth-provider.ts`, `oauth-store.ts`), sem SDK extra:
  - **Onde se autoriza**: (1) **na lista**, o item de um MCP OAuth sem token (`needsMcpAuthorization`: OAuth e situação
    diferente de `authorized`) mostra o botão **Autorizar** e, no lugar da "Falha na última conexão", o aviso "Falta
    autorizar" (ou "A última autorização falhou: …"); (2) **ao salvar**, o diálogo de um MCP OAuth ainda sem token troca o
    botão por **"Salvar e autorizar"**: salva e já leva ao login do provedor (se o início falhar, fecha com o toast e a
    lista oferece Autorizar); (3) no painel OAuth do diálogo do MCP salvo (com alterações não salvas, pede para salvar).
  - **Autorizar**:
    `POST /api/opex/mcp-servers/[id]/oauth` descobre os metadados (recurso protegido → servidor de
    autorização), registra o cliente por **registro dinâmico** quando não há client id cadastrado (refaz o
    registro se o endereço do Opex mudou), gera `state` (32 bytes) e **PKCE S256** e devolve a página do
    provedor; o navegador vai para lá. O pedido (hash do `state` + `state` e verificador cifrados,
    endereço de retorno, 10 min) fica em `oauth.pending` (um por MCP).
  - **Endereço de retorno** = origem pública do navegador (`publicOriginOf`, `src/lib/api/public-origin.ts`:
    `Origin`, depois `X-Forwarded-Host/Proto`, `Host` e por último a URL da requisição — nunca o bind interno)
    + `/api/opex/mcp-servers/oauth/callback`. Provedor com cliente pré-cadastrado precisa ter esse endereço
    registrado.
  - **Retorno** (`GET /api/opex/mcp-servers/oauth/callback`, sessão do dono): localiza o pedido pelo hash do
    `state`, consome-o antes da troca (uso único), recusa expirado, erro do provedor, `iss` divergente e
    `state` desconhecido; troca o código pelo token e volta (303) para
    `/integracoes/ia?aba=agente-opex&secao=mcps&oauth=ok|erro[&mensagem=…]` na origem pública do pedido (a
    seção mostra o toast e limpa a URL). **Escopos**: com `scope` configurado, token que não concede todos é
    revogado e descartado, e a mensagem cita os que faltaram. `offline_access` (pede o refresh token) não entra
    nessa conferência: o Google entrega o refresh token e nunca lista esse escopo na resposta. Como o Google
    também não conhece o escopo, o endereço de autorização dele recebe `access_type=offline` (o `prompt=consent`
    o SDK já manda quando o escopo pede offline) — sem esse parâmetro não vem refresh token e o token do Gmail
    vence em uma hora.
  - **Tokens** (access, refresh, cliente registrado, client secret) cifrados com `secretBox`; o DTO traz só
    `oauth: { status, clientId, hasClientSecret, scope, dynamicClient, expiresAt, authorizedAt, lastError }`.
    Situações: `not_authorized`, `authorized`, `needs_auth`, `error`.
  - **Turno, teste e ação confirmada** passam um `authProvider` sem interação ao transporte: sem token, nem
    conecta (`OpexMcpAuthRequiredError`); 401 renova pelo refresh token (gravação condicional por
    `tokenVersion`, para duas renovações simultâneas não apagarem uma à outra); renovação recusada ou
    401/403 marcam **"Precisa autorizar"** (`needs_auth`) e o MCP fica fora do turno com o aviso de sempre
    ("autorização OAuth necessária…"; no portal, a mensagem genérica). Conexão boa volta a `authorized`.
    "Testar conexão" com OAuth exige o MCP salvo e o mesmo endereço.
  - Trocar a URL/transporte ou o client id invalida tokens, cliente registrado e pedido. Trocar a
    autenticação para Cabeçalhos (ou excluir o MCP) com token gravado revoga no provedor e apaga os tokens
    (mesmo caminho do Desconectar).
  - **Fetch com DNS fixado (OPE-259)**: desde a 2.0.95 a `@ai-sdk/mcp` exige no Node um fetch próprio que valide os
    endereços na conexão. Descoberta, registro, troca do código (`auth({ fetchFn })`), renovação do token (o
    `transport.fetch` dos MCPs com OAuth) e revogação usam o `createGuardedFetch` do `guarded-fetch`
    (`server/mcp/guarded-fetch.ts`), confiando só na origem do MCP cadastrado (um MCP com OAuth na rede interna
    continua alcançável). MCPs por cabeçalho não passam por ele. Na imagem Docker o `undici` do `guarded-fetch` vai para
    o standalone por `scripts/standalone-runtime-deps.mjs` (ver `modules/deployment.md`).
  - **Desconectar** (`DELETE …/[id]/oauth`, com confirmação): revogação RFC 7009 em melhor esforço, só
    para endpoint `https` e pelo fetch com DNS fixado, sem origem confiável (sem rede interna, `localhost` nem
    redirecionamento; endpoint recusado = não revoga e só limpa)
    (`revocation_endpoint` dos metadados) e limpeza de tokens, pedido e cliente dinâmico.
  - Auditoria `McpServidor` com `{ oauth: "autorizado" | "falhou" | "desconectado…" }` e
    `autenticacao`/`oauth: { clientId: bool, clientSecret: bool, escopo }` nos retratos — nunca token, código
    ou segredo; evento `opex-mcp-updated` a cada mudança de situação.
- **Auditoria** na entidade `McpServidor` (criar/editar/habilitar/confirmação/excluir; sem segredos,
  sem argumentos e sem a query da URL) e evento `opex-mcp-updated` `{ id }` em `private-app`
  (`useOpexMcpRealtime`).

#### Aprovações do servidor (form elicitation, OPE-259)

MCPs que pedem aprovação por chamada pela **form elicitation** da MCP 2026-07-28, fluxo sem estado (os do Google
Workspace no endpoint completo `/mcp/v1`: Gmail, Drive, Agenda, Docs, Planilhas, Chat, Tasks). Módulo puro
`mcp-approval.ts` (leitura do desafio, quem responde, opções do portal, produtos, erros e mensagens) e handler
`server/mcp/approval.ts`; a `@ai-sdk/mcp` (2.0.110) refaz a chamada com `requestState` e `inputResponses`.

- **Protocolo**: toda conexão declara `capabilities: { elicitation: { form: {} } }` (no `_meta` de cada `tools/list`
  e `tools/call`, com `protocolVersion` e `clientInfo` **"Opex"** — o Google usa o nome na pergunta), manda
  `MCP-Protocol-Version`, `Mcp-Method` e `Mcp-Name` (a SDK; sem eles o Google responde `-32020 Header mismatch`) e
  `Accept-Language: pt-BR` (cabeçalho do cadastro com o mesmo nome vence). O handler é registrado por conexão e lê o
  modo da chamada num `AsyncLocalStorage` (chamadas em paralelo no mesmo cliente). No máximo **3 rodadas** por chamada.
  Formulário que não é de escolha única (vários campos, texto livre) e pedido fora de `tools/call` recebem `decline`
  ("o servidor pediu dados que o Opex não preenche"); modo `url` fica fora.
- **Quem decide** (modo da chamada, `OpexToolContext.mcpApproval`):
  - `auto` — a ferramenta **não** pede confirmação (e, no rotineiro, o switch de confirmação está desligado): o Opex
    responde sozinho **"Permitir uma vez"** (`ALLOW_ONCE`) e a execução segue. Nunca escolhe uma opção persistente: sem
    `ALLOW_ONCE` entre as opções, vira card.
  - `ask` — a ferramenta pede confirmação (ou o switch do rotineiro está ligado): o desafio vira **card**. No chat, a
    pendente (`opex_pending_actions.approval`) com Confirmar/Cancelar trocados pelas opções do servidor; no rotineiro,
    Aguardando confirmação com o mesmo card.
  - `answer` — a decisão do card: o Opex **não guarda o `requestState`** (o card pode ser respondido horas depois, em
    outro processo); reconecta e chama de novo a mesma ferramenta com a mesma entrada (cifrada na pendente) e responde
    ao desafio novo com a opção escolhida **só se for o mesmo pedido**: mesma impressão do pedido **integral**
    (`fingerprint`: hash da mensagem e do formulário completos, antes do corte de exibição), mesma mensagem, mesma
    pergunta e o mesmo rótulo da opção (`sameChallenge`), emitido pela mesma conexão e conta (`binding`: hash do MCP, endereço, transporte e da
    autorização OAuth vigente). Pedido que mudou (ex.: outros destinatários ou proprietários com o mesmo enum) ou
    outra conexão não é aprovado: a ação falha com "o pedido de aprovação mudou… peça a ação de novo" e o card novo
    aparece na próxima tentativa. Opção que o servidor não oferece mais falha com "peça de novo"; sem desafio novo (um
    "Sempre" dado em outro lugar), a chamada só completa. **"Não permitir" não chama o servidor**: o fluxo é sem
    estado, nada fica pendente do lado dele, e uma chamada nova para negar poderia executar a ação se o servidor não
    desafiasse de novo.
  - Sem modo (ex.: ferramenta de MCP confirmada no card prévio do Opex) vale `auto`: o dono já aprovou esta chamada.
- **Card prévio do Opex (D1)**: nos MCPs `*mcp.googleapis.com` e `people.googleapis.com` (`serverHandlesApproval`;
  ferramenta com `serverApproval`), o Confirmar/Cancelar antes da chamada **não** aparece: a ferramenta que pede
  confirmação chama direto em `ask` e o card do Google decide (recomendação do Google contra a dupla confirmação).
  Ação que o Google não desafia (ex.: rascunho próprio) roda sem card. Os outros MCPs mantêm o card prévio de sempre.
- **Card** (`components/McpApprovalCard.tsx`, compartilhado pelo chat, portal e execução do rotineiro): ícone do
  produto pelo host (lucide: Mail, HardDrive, Calendar…; `Plug` nos outros MCPs), produto e ferramenta, a mensagem do
  servidor em Markdown, a pergunta e um botão por opção, com clique único: **"Permitir uma vez"** principal com as
  opções **"Sempre…"** no menu do mesmo botão e **"Não permitir"** separado (com só duas opções, dois botões). Pedido
  com texto além do limite de exibição (mensagem > 8.000, pergunta > 500 ou rótulo > 200 caracteres) não oferece as
  opções "Sempre…": o alcance delas poderia estar no trecho que o card não mostra. Se não sobrar opção (o pedido só
  oferecia "Sempre…"), ele é tratado como formulário não suportado (`decline`, "o MCP pediu dados que o Opex não
  preenche"): nunca vira card sem ações nem pendência. O resumo
  da pendente é `{produto} · {ferramenta}: {pergunta}`. Decidido, mostra "Permitido: {opção}" ou "Não permitido".
- **Decisão** (`POST /api/opex/actions/[id]`, `/api/cliente/opex/actions/[id]` e a da conversa com o rotineiro):
  `{ decision, choice? }`. Sem `choice`, Confirmar vale `ALLOW_ONCE` e Cancelar vale "Não permitir"; a opção que nega
  equivale a Cancelar. Escolha fora das opções do card é 400 `OPEX_APPROVAL_CHOICE_INVALID` (a ação segue pendente).
  **Portal (D2)**: o card só mostra "Permitir uma vez" e "Não permitir" (`portalOptions`) e o servidor recusa as
  persistentes vindas do portal. Negado, o agente recebe "NÃO PERMITIU … não repita a ação nem tente outra ferramenta
  de escrita"; o histórico mostra "Permitido: …" / "Não permitido: …".
- **Erros do servidor** em pt-BR, sem o corpo cru: `UserDeniedAction` ("o usuário não permitiu esta ação. Pare e
  reconheça a decisão…"), `AdminPolicyBlock` ("o administrador do Google Workspace bloqueou esta ação…"), lidos de
  `_meta["google.com/error"]` ou do texto, e `-32021 MissingRequiredClientCapability`. Negação e bloqueio chegam
  também no portal (o resto dos erros segue genérico lá).
- **`tools/list` com HTTP de erro e a lista no corpo** (o Google já respondeu 403 com o `result`): a lista é
  aproveitada (`toolsFromErrorBody`) e o teste de conexão passa.
- **Prompt**: com ferramentas de MCP no turno (dono e portal), as instruções ganham a regra do Google
  (`MCP_APPROVAL_GUIDANCE`): escolher a ferramenta que corresponde ao pedido; negada a aprovação, parar e reconhecer,
  sem repetir nem usar outra ferramenta de escrita.
- **Sigilo**: log, auditoria e evento levam só o MCP, a ferramenta e a decisão (`approval` no log da chamada:
  `ALLOW_ONCE`, `asked`, `denied`, `admin_block`, `missing_capability`, `challenge_changed`…; `aprovacao` com o enum na
  auditoria): nunca o `requestState`, a mensagem ou a pergunta do servidor (conteúdo dos e-mails), os argumentos nem o
  token. A auditoria da decisão leva `acao: "{MCP} · {ferramenta}"` (não o resumo, que tem a pergunta) e não leva o
  texto do erro; nos MCPs que pedem aprovação (e em toda chamada que passou por uma), a falha vai ao log só como
  código (`errKind`: decisão, `http_{status}`, `rpc_{código}`), sem o texto nem o corpo HTTP. O erro de toda
  ferramenta de MCP leva esse código (`OpexToolError.logCode`) até quem chamou: o log do turno do chat ("[opex]
  ferramenta falhou") e o da ação confirmada registram só o código; o modelo recebe a mensagem. O desafio só fica na
  pendente, para o card.
- **Gmail**: o cadastro usa `https://gmailmcp.googleapis.com/mcp/v1` (o `/mcp/v1self` omite ferramentas e resultados).
  Trocar a URL invalida o token: o dono edita o MCP e usa "Salvar e autorizar".

### Skills (OPE-153)

Instruções reutilizáveis (formato `SKILL.md`: frontmatter `name` + `description` + corpo, e arquivos de
apoio) que o Agente Opex do dono carrega quando o pedido combina com a descrição. A UX e as capacidades
seguem a aba Skills do OpenCode (Integrações › IA › OpenCode), com os mesmos componentes
compartilhados (`src/components/resources/`: `ResourceListCard`, `ResourceRowFrame`,
`MarkdownResourceFields`, `ResourceSourceField`).

- **Armazenamento (D1, D5):** coleção `opex_skills` (`OpexSkill` em `src/lib/db/models/Opex.ts`), **um
  documento por skill**: `name` (único e imutável, mesma regra de nome/pasta do OpenCode), `description`,
  `body`, `extra` (frontmatter além de name/description), `files` (`{ path, content: Buffer, binary,
  size }`), `origin` (`{ kind: "opex" | "github", repo, ref, path }`), `hash` (SHA da árvore da pasta no
  GitHub; `null` = criada no Opex), `enabled` e `size`. **Sem limite de tamanho** além do limite técnico
  do MongoDB (16 MB por documento): a gravação confere o tamanho em BSON antes (`assertSkillFitsDb`,
  `server/skills/size.ts`) e falha com 413 `OPEX_SKILL_TOO_LARGE` sem gravar nada (documento único =
  gravação atômica; editar acima do limite mantém a versão anterior). A lista nunca carrega o conteúdo
  (projeção sem `body` e `files.content`).
- **Seção** (`components/settings/skills/`): lista com nome, descrição, origem (**Criada no Opex** ou
  `dono/repo[/pasta]`), versão `atual → disponível`, selo **Com atualização** e o switch; busca por nome
  (fuse.js), filtro Todos/Ligadas/Desligadas/Com atualização, skeleton, vazio com Nova skill/Instalar do
  GitHub e erro com Tentar novamente. Menu: Editar, Atualizar (só instalada com atualização) e
  Remover/Desinstalar. Uma skill nova ou instalada começa **ligada**.
- **Criar/editar** (`OpexSkillEditorDialog` + `OpexSkillForm`): mesmo schema Zod da API
  (`opexSkillCreateSchema`/`opexSkillUpdateSchema` em `skills.ts`; formulário em `skill-form-schemas.ts`),
  validação em tempo real (inclusive nome já usado). Arquivos de apoio de texto (caminho relativo, sem
  `..`, diferente de `SKILL.md`): o conteúdo de um arquivo existente só é lido ao clicar Editar
  (`GET …/file?path=`), para skill grande não travar o editor; binários de repositório só são listados
  (podem ser removidos). A edição envia só as mudanças (texto = grava, `null` = remove). Leitura que
  falha mostra erro com Tentar novamente e **nunca abre o editor vazio**; erro ao salvar fica no
  formulário, com o que foi digitado. Skill instalada editada continua vinculada à origem.
- **Instalar do GitHub (D1, D7)** (`OpexSkillInstallDialog`): origem `dono/repo`,
  `https://github.com/dono/repo(.git)` ou `…/tree/<ref>/<pasta>` (ref sem `/`), validada pelo mesmo
  `installSourceSchema` do OpenCode e convertida por `parseGithubSkillSource` (`skill-source.ts`; o que
  não for GitHub, como `@pacote`, é recusado). O servidor (`server/skills/github.ts`) lê a árvore
  recursiva (`git/trees/<ref|HEAD>?recursive=1`) e os blobs (`git/blobs/<sha>`) pela **integração
  GitHub** (token para privados; sem token cadastrado, modo anônimo só para públicos —
  `githubGetWithPublicFallback` de `src/features/github/client.ts`). Uma pasta com `SKILL.md` é uma
  skill (não se procura outra dentro dela; pastas ocultas e `node_modules` ficam de fora, exceto a pasta pedida na URL — ex.: `…/tree/main/.claude/skills` vale). Passos:
  origem → lista das skills encontradas (`POST /api/opex/skills/discover`, com o motivo das que não podem
  entrar: frontmatter inválido, nome já existente) → marcar → resultado **por skill**
  (`POST /api/opex/skills/install`). Repositório com uma única skill instalável instala direto. Nome
  duplicado é recusado sem impedir as demais. Repositório inexistente/sem acesso (404 `GITHUB_NOT_FOUND`),
  sem `SKILL.md` (`OPEX_SKILL_NO_SKILL_MD`) e árvore grande demais (`OPEX_SKILL_TREE_TRUNCATED`, pedir a
  pasta na URL) têm mensagens claras.
- **Com atualização / Atualizar:** a lista compara o `hash` gravado com o SHA atual da pasta (uma chamada
  `trees` por repositório/ref, cache de 10 min; o botão Atualizar da lista passa `?refresh=1`). A lista
  **não espera o GitHub mais de 4 s** (`OPEX_SKILL_VERSION_BUDGET_MS`): passado o teto, responde com a
  versão "não verificada" e a consulta segue em segundo plano, enchendo o cache para a próxima leitura.
  Uma **falha** do GitHub fica memorizada por **1 min** (`OPEX_SKILL_VERSION_FAILURE_CACHE_MS`; `?refresh=1`
  consulta de novo), para a lista não esperar o timeout a cada leitura. GitHub fora na lista = versão "não
  verificada" (sem quebrar). `?versions=0` devolve a lista **sem** a verificação de versão (usada pela
  seleção de skills do editor do rotineiro, `useOpexSkillOptions`). Atualizar (`POST /api/opex/skills/update`,
  `ids` ou `all`) sobrescreve corpo, extras e arquivos com a versão do repositório, mantém nome e switch;
  falha no GitHub ou acima do limite mantém a versão atual daquela skill (resultado por skill).
  **"Atualizar todos (N)" conta todas as instaladas com atualização, ligadas ou desligadas** (as
  desligadas continuam valendo para os rotineiros, D2). No `all`, o servidor confere as versões **sem o
  teto de 4 s** (espera o GitHub); a skill instalada que não pôde ser verificada (GitHub fora ou pasta
  removida do repositório) volta como resultado com erro, "a versão atual foi mantida", em vez de sumir
  da resposta. Skill criada no Opex não tem Atualizar.
- **Switch (D2):** vale **só para o Agente Opex nas conversas do dono**; resposta otimista com reversão
  animada e toast; o estado final vem do servidor.
- **Remover/Desinstalar (D6):** a confirmação mostra quantos agentes rotineiros usam a skill
  (`GET …/usage`) e quais (se a consulta falhar, o texto fica neutro — "não foi possível verificar" — com Tentar novamente, nunca "nenhum"); ao confirmar, a skill sai de `opex.enabledSkills` de cada um
  (`server/skills/unlink.ts`), com auditoria `AgenteRotineiro` e `routine-agent-updated` em cada. Execuções
  em andamento seguem com o `snapshot` e recebem "skill indisponível" ao carregar.
- **Mecanismo de uso (item B):** `server/skills/turn.ts`. O catálogo (só `name` + `description`) entra
  nas instruções (`skillsCatalogBlock`, bloco "Skills disponíveis"; estável entre turnos). O corpo e os
  arquivos vêm **sob demanda** por duas ferramentas **do turno** (grupo `opex-skills`, risco `read`):
  `load_opex_skill` (corpo em janelas numeradas de até 400 linhas + lista dos arquivos) e
  `read_opex_skill_file` (um arquivo em janelas; binário só com o tamanho). Elas **não** entram no
  registro `OPEX_TOOLS`, na árvore de ferramentas nem no catálogo do Maddox/token. Alcance: no chat do
  dono, as **ligadas** no início do turno, conferidas de novo ao carregar (mudar o switch vale a partir
  da próxima resposta; desligada não pode ser carregada); no rotineiro do motor Opex, a seleção do
  snapshot (ligada ou não). Fora do alcance, desligada ou removida devolve "indisponível" sem erro.
  **Portal do cliente e Maddox não recebem skills (D4).**
- **Auditoria e tempo real:** entidade `SkillOpex` (criar/editar/ligar/excluir; sem corpo, arquivos nem o
  token do GitHub), log Pino (`module: "opex-skills"`) e `opex-skills-updated` `{ id, action }` em
  `private-app` (`useOpexSkillsRealtime`, também no editor do rotineiro).

### Chamadas HTTP

Grupo `http` (`server/tools/http.ts`, núcleo em `src/features/http-request/`), só no dono. Decisões da
OPE-130: **D6** — uma ferramenta `http_request` ("Chamada HTTP") para qualquer método, `risk: "write"`
e **sem** confirmação por padrão (ajustável na árvore de ferramentas); **D7** — sem bloqueio de
endereços (inclui a rede interna e os containers), e por isso o grupo fica **fora dos tokens de
sistema** (`MADDOX_TOKEN_EXCLUDED_GROUPS`).

- Entrada (`httpRequestInputSchema`): `method` (GET padrão, POST, PUT, PATCH, DELETE, HEAD, OPTIONS),
  `url` (http/https), `query`, `headers` (qualquer um), `body` (`json` value · `text` value/contentType
  · `form` fields · `multipart` fields/files em base64 — o Content-Type com boundary é do `fetch` ·
  `base64` value/contentType), `timeoutSeconds` (1–120, padrão 30), `followRedirects` (padrão sim, até
  10; 303 e 301/302 de POST viram GET; `Authorization`/`Cookie` saem em outra origem), `responseType`
  (`auto` padrão, `text`, `json`, `base64`, `none`) e `maxResponseBytes` (padrão 1 MB, máximo 5 MB,
  lido em stream e cortado).
- Saída: `{ ok, status, statusText, url, redirected, headers (set-cookie em lista), contentType,
  bodyType, body, bytes, truncated, durationMs, warning? }`. 4xx/5xx **não** é erro (`ok: false`);
  rede, DNS, TLS e tempo limite viram erro em pt-BR. Sem cookie jar.
- **Segredos** (só nos agentes rotineiros, `context.secrets`): `{{secret:NOME}}` na URL, query,
  cabeçalhos e corpo é trocado só no servidor; segredo inexistente ou fora do domínio permitido
  (conferido também em cada redirecionamento) é recusado sem enviar; tudo o que volta é mascarado
  (literal, URL e base64). No chat, `{{secret:…}}` é recusado ("Segredos só existem nos agentes
  rotineiros"). Ver `aicontext/modules/routine-agents.md`, "Segredos".
- Log Pino só com método, host, status, duração e bytes (sem URL completa, cabeçalhos nem corpo).

### Terminal do host

O app roda em container; os comandos rodam na **máquina do servidor OpenCode** (o host), pelo `shell`
do `@opencode/client` (`server/host-shell.ts`, `runHostCommand`), com a conexão da integração
OpenCode. Sem SSH nem credencial nova. Só no app do dono (o catálogo do portal não tem o grupo).

- `get_host_terminal` (leitura): diretórios permitidos, diretório padrão, tempo padrão/máximo e
  limite de saída.
- `run_host_command` (`risk: "destructive"`: **pede confirmação por padrão**, ajustável no switch
  como as demais): `{ command, directory?, timeoutSeconds? }`.
  - Diretório (`resolveHostDirectory`, módulo puro `host-terminal.ts`): o pedido (absoluto,
    normalizado, precisa estar dentro de um permitido — subdiretórios valem, `..` é resolvido antes);
    sem pedido, o primeiro permitido; sem lista, o diretório das sessões do OpenCode (ou o padrão do
    servidor). Fora da lista → erro ao modelo, sem executar.
  - Tempo: padrão 60 s, limitado ao máximo configurado; estourou → `status: "timeout"` e o comando
    é encerrado. O shell é sempre removido no fim (também ao interromper o turno).
  - Não interativo e sem estado entre chamadas (sem PTY, prompts ou `sudo` com senha); roda com o
    usuário do processo do OpenCode.
  - Resposta: `status`, `exitCode`, `signal`, `cwd`, `durationMs`, `output` (stdout+stderr, até 20 mil
    caracteres; acima disso só o **fim**, com `truncated`, `outputSize` e `outputNote`).
  - Auditoria na entidade `TerminalHost` (`entidadeId` = sessão): comando, diretório, situação,
    código de saída e duração; log Pino `[opex] comando no host`.

## Jobs (prompts agendados)

Um **job** é um prompt que o agente executa sozinho, **uma única vez**: agora, daqui a X
minutos/horas/dias ou numa data e hora (horário de Brasília), numa sessão nova (com o título do job)
ou existente. Vale para o **dono** e para os **usuários do portal**.

**Quando usar job x observação (OPE-194):** job é para **executar algo num horário** ("me lembre às 18h",
"rode o relatório amanhã") ou como **reserva** quando não há evento a observar (sistema externo sem aviso). Para
**esperar algo acontecer** no Opex (tarefa mudar de coluna, mesa parar para o usuário, execução de rotineiro, job ou
deploy terminar), o caminho é a **observação de eventos** (`watch_event`): nunca um job que reverifica de minuto em
minuto. A descrição de `schedule_job` (dono e portal) e as instruções do agente (`OPEX_WATCH_INSTRUCTION`) dizem isso
ao modelo. Código: `jobs.ts` (puro: schema
`opexJobInputSchema`, `resolveRunAt`, rótulos, `jobModelText`), `open-session.ts`, `server/jobs.ts`
(serviço), `server/tools/jobs.ts` (dono), `server/tools/job-shared.ts` (entradas, visão e resumo compartilhados entre dono e portal), `server/client-tools/jobs.ts`
(portal), `hooks/useOpexJobs.ts` e `components/jobs/` (`OpexJobsTab`, `OpexJobsFilters`,
`OpexJobRow`, `OpexJobDialog`).

- **Dados** (`opex_jobs`, `OpexJob` em `src/lib/db/models/Opex.ts`): `title`, `prompt`, `sessionId`
  (escolhida; `null` = nova), `resultSessionId`, `schedule`, `runAt`, `status`
  (`scheduled|running|done|error|awaiting_confirmation|canceled`), `startedAt`, `finishedAt`,
  `delayMs`, `error`, `createdBy` (`user`/`agent`), `originSessionId`, `sourceJobId`, `clientId`
  (`null` = dono) + `userId` (como a sessão) e `purgeAt`. Índices `{status, runAt}`, `{createdAt}`,
  `{clientId, userId, runAt:-1}` e TTL `purge_ttl` (terminado some 30 dias depois).
- **Escopo**: o portal só vê e mexe nos jobs do próprio usuário no cliente (outro é 404); a sessão
  escolhida precisa ser do mesmo escopo (400 `OPEX_JOB_SESSION_NOT_FOUND`). O dono vê todos e filtra
  por `origin=owner|client`, `clientId` e `userId`; o DTO traz `origin` (`{kind:"owner"}` ou
  `{kind:"client", clientId, clientName, userId, userName}`). Na pré-visualização do portal, o job
  criado pelo dono é de origem **cliente** (escopo do cliente pré-visualizado, usuário local).
- **Dono sobre job do portal**: cancela e reexecuta (ação direta, sem formulário; a reexecução mantém
  `clientId`, `userId` e a sessão do original e audita o dono); **editar é 403**
  `OPEX_JOB_CLIENT_READONLY`; "Abrir sessão" fica oculto (a sessão é do usuário).
- **Regras**: editar e cancelar só em `scheduled` (409 `OPEX_JOB_NOT_SCHEDULED`; edição em `running`
  bloqueada). Horário passado (tolerância de 1 min) ou além de 1 ano → 400
  `OPEX_JOB_INVALID_SCHEDULE`. "Agora" (ou horário vencido) começa na hora.
- **Execução** (`runOpexJob`): reivindica atômico (`scheduled` → `running`), grava `delayMs`, monta o
  escopo — dono, ou o ator do portal revalidado (`clientActorFor` + `assertClientOpexEnabled` + grupo
  jobs ligado em `enabledClientToolNamesFor`) — e usa a sessão escolhida (excluída → erro acionável)
  ou cria uma nova (`createSession` no escopo) com o título do job. O prompt vai por `sendJobMessage`
  (mensagem `kind: "job"` com `job: { id, title }`, exibida com o selo "Job agendado · título"; o
  modelo recebe o contexto do agendamento e o atraso). Sessão respondendo → o prompt entra na **fila**
  da sessão. O fim do turno conclui o job (`settleJobTurn` → `finishJobTurn`): confirmação pendente
  → `awaiting_confirmation` (só o usuário da sessão decide); erro ou interrupção → `error`. Falha
  ao continuar da fila (escopo ou turno) também vira `error` com o motivo. O turno do job passa pelo
  mesmo pipeline dos demais (`redact` nas entradas das ferramentas, histórico e cards).
- **Motivos do portal** (pt-BR): usuário inativo/removido → "O usuário foi desativado ou removido";
  sem vínculo → "O usuário não está mais vinculado ao cliente"; cliente inativo/inexistente → "O
  cliente foi desativado ou excluído"; agente desligado no cliente → "O Agente Opex foi desativado
  para este cliente"; grupo desligado → "Os jobs foram desativados para este cliente".
- **Agendamento**: o tick do agendador interno (`runDueOpexJobs`, chamado no fim de
  `runSchedulerTick`) recupera os perdidos e dispara até 20 vencidos por minuto. Com o **agendador
  desligado** nada roda; app desligado no horário → o job roda **atrasado** e registra o atraso. Job
  do **dono** com o agente desligado ou sem modelo **continua agendado** e roda depois (com atraso);
  job do portal nessas condições falha com o motivo. Job `running` há mais de 2 min sem turno vivo
  nem fila (reinício do servidor) → `error` "O turno do job foi perdido…".
- **Tempo real**: `opex-job-updated` (`{ id, status }`) e `opex-job-finished` (`{ id, title, status,
  sessionId, error, origin }`) sempre em `private-app`; job do portal também em
  `private-opex-{clientId}-{userId}`. O `AgentChatNavItem` (app e portal) mostra o toast do job terminado
  com "Abrir sessão" (o do dono ignora os jobs do portal); a aba Jobs só invalida e relê.
- **Aba "Jobs"** em `/integracoes/crons?aba=jobs` (sempre presente, só no app do dono): filtros
  Agendados/Executados/Todos e origem (Todas/Do dono/Do portal, com o cliente), lista ao vivo,
  "Executar job" (`OpexJobDialog`, react-hook-form + o mesmo schema), editar/cancelar (com
  confirmação, resposta otimista), reexecutar e "Abrir sessão". O portal não tem tela de jobs: usa
  as ferramentas do agente.
- **Auditoria** na entidade `JobAgenteOpex`: criar, editar, cancelar (`ABORTAR`) e executar
  (`EXECUTAR`, com resultado, sessão, cliente, atraso e duração; ator = dono ou o usuário do job).

## Observação de eventos (notificação de sistema, OPE-194)

O agente **assina um evento, encerra o turno (hiberna) e é acordado uma única vez pelo sistema** quando o evento
acontece — ou quando a observação vence ou o alvo é excluído —, com uma mensagem de sistema. Substitui o job de
verificação periódica como caminho de observação. Vale para o **dono** e para o **portal** (grupo opt-in por cliente).
Código: `watches.ts` (puro: catálogo, schema `opexWatchInputSchema`, `matchesWatch`, `currentSatisfies`, textos),
`server/watches.ts` (serviço), `server/watch-events.ts` (adaptadores das fontes), `server/tools/watches.ts` (dono),
`server/tools/watch-shared.ts` (entradas compartilhadas, puro), `server/client-tools/watches.ts` (portal),
`hooks/useOpexWatches.ts`, `components/chat/OpexSessionWatches.tsx` e `components/watches/`.

- **Por que custa menos que o job de 1 minuto:** o job cria um turno completo por verificação (prompt de sistema,
  catálogo de ferramentas e histórico da sessão, até ~400 mil caracteres) — uma espera de 2 h são ~120 turnos. Com a
  observação, assinar é uma chamada de ferramenta dentro de um turno que já acontecia; **enquanto espera, zero tokens**
  (no servidor só um `exists` indexado nos pontos de transição e uma consulta das vencidas e dos fatos pendentes por minuto); ao acontecer,
  **um turno**, com um bloco curto de fato objetivo e o combinado (`note`). Observações da mesma sessão disparadas
  juntas viram um turno só.
- **Alvos e eventos** (`target.kind` → `event`):

  | Alvo | Eventos | Referência |
  |---|---|---|
  | `task` | `done` (coluna de conclusão do projeto, `closedColumnKey`), `column_in` (`values` = chaves de coluna), `column_changed`, `archived` | código, issue (`repo#N`) ou id; no portal, só tarefas do cliente |
  | `workbench` (só dono) | `waiting_user` (`plan_review`, `spec_ready`, `preview`, `pr_open`, `changes_requested`, `adversarial_blocked`, `done`), `stage_in` (`values` = etapas), `failed` (`runState` `failed`/`interrupted`), `done` | id da mesa ou código da tarefa |
  | `routine_run` (só dono) | `finished` (`completed`/`error`/`canceled`/`expired`), `status_in` (inclui `awaiting_confirmation`) | id da execução |
  | `job` | `finished` (`done`/`error`/`awaiting_confirmation`/`canceled`), `status_in` | id; no portal, só os jobs do próprio usuário |
  | `environment` | `deploy_finished` (`success`/`failed`, o próximo deploy ou mover), `status_in` | id ou slug; no portal, só os ambientes do cliente |

- **Assinar** (`watch_event` → `createOpexWatch`): exige a conversa do Agente Opex do turno (sem sessão — MCP/token — ou
  sessão do Maddox: 400 `OPEX_WATCH_SESSION_REQUIRED`). Alvo inexistente ou de outro escopo: 404
  `OPEX_WATCH_TARGET_NOT_FOUND`, nada gravado; alvo fora do portal: 400 `OPEX_WATCH_TARGET_UNSUPPORTED`; coluna
  inexistente: 400 `OPEX_WATCH_INVALID_VALUES`. O estado atual do alvo é lido antes de gravar: condição já satisfeita
  devolve `alreadySatisfied` sem criar nada. **Janela da assinatura:** depois de gravar, o alvo é relido; se a condição
  passou a valer (ou o estado mudou de um jeito que a condição pegaria, `changedInto` — ex.: "qualquer mudança") entre as
  duas leituras, a observação recém-gravada é apagada e a resposta é `alreadySatisfied`; se a fonte já a disparou nesse
  meio tempo, segue o caminho normal (acorda). A observação guarda `since` (início): fato anterior a ela não a dispara.
  A mesma observação ativa na sessão (alvo + condição) é reaproveitada (atualiza a `note`). Limites: **10 ativas por
  sessão** e **50 por escopo** (dono, ou cada usuário de cliente) — 409 `OPEX_WATCH_LIMIT`. Prazo padrão **24 h**, até
  **30 dias** (`expiresInHours`). A resposta traz a dica "pode encerrar o turno".
- **Estados** (`opex_watches.status`): `watching` → `triggered` (reservada pelo evento, pela expiração ou pela
  exclusão do alvo) → `delivering` (mensagem enviada ou na fila) → `woken` (evento), `expired` (venceu) ou `canceled`
  (alvo excluído: `error` "O alvo foi excluído"; ou cancelada pelo usuário/agente; ou sessão excluída); `error` quando o
  escopo do portal é recusado na entrega (usuário, cliente, agente ou grupo desligado — mesmos motivos dos jobs, sem
  turno) ou quando o **alvo saiu do alcance do usuário do portal** (ex.: a tarefa foi transferida para outro cliente):
  encerra sem gravar o fato (`event: null`) e sem acordar. `outcome`: `event`, `expired` ou `target_deleted`. Encerrada
  some 30 dias depois (TTL `purge_ttl`).
- **Disparo com fato durável** (`opex_watch_facts`): as fontes chamam os adaptadores de `watch-events.ts` **logo depois
  da mutação** e **esperam** a gravação do fato (`recordWatchFact`: um `exists` indexado das `watching` do alvo e, só
  com alguma, um insert com os dados brutos e o instante `at` da transição); nunca lançam. Fontes: `moveTask` e
  `updateTask` com troca de coluna (o formulário de edição, PATCH; com o projeto efetivo), `setTaskArchived` e
  `deleteTask` (tarefas); `update()` do workflow (etapa nova ou `runState` `failed`/`interrupted`) e `finalizeDeletion`
  (mesas); `afterSettle` (execuções de rotineiro, final ou aguardando confirmação); `finishJob`/`cancelOpexJob`
  (jobs); `finishDeploy` (ambientes). O processamento (`processWatchFact`) roda em segundo plano: reserva o fato com
  lease de 2 min, monta o evento com os nomes (`buildFactEvent`) e chama `notifyWatchEvent`, que reserva cada
  observação que casa com `findOneAndUpdate({ status: "watching", expiresAt: { $gt: at } })` — **um evento = um
  acordar**, mesmo repetido, reprocessado ou concorrente, e o **prazo é conferido contra o instante da transição**
  (evento depois do vencimento não vale, mesmo antes de o tick vencer a observação; evento dentro do prazo processado
  com atraso vale). Se o processo cair entre a mutação e o disparo, o fato fica pendente (ou com o lease vencido) e o
  tick o reprocessa (até 5 tentativas). Sem transações no Mongo do Opex, a única janela que resta é a de um processo
  cair entre a mutação e o insert do fato (as duas gravações seguidas, como a auditoria). O tick
  (`runDueOpexWatches`, logo depois dos jobs em `runSchedulerTick`) processa primeiro os fatos pendentes, depois as
  vencidas, as entregas perdidas e as disparadas pendentes — nunca recalcula o estado dos alvos.
- **Instâncias** (OPE-147): a prévia do Opex grava no mesmo banco e só **reserva**; a **entrega** (turno, hub e
  stream) acontece só na instância principal — na hora, ou pelo tick (até 1 min) quando o evento nasceu na prévia. O
  Pusher é só aviso de tela: o disparo independe de cliente conectado.
- **Alcance no portal:** antes de gravar o fato numa observação do portal, e de novo na entrega (inclusive quando a
  notificação sai da fila de uma sessão que estava respondendo), o alvo é resolvido no escopo do usuário
  (`resolveWatchTarget`); fora do alcance, a observação vira `error` sem o fato e sem turno.
- **Entrega** (`deliverSessionWatches`): agrupa as `triggered` da sessão (`triggered → delivering` com `deliveryKey`),
  revalida o escopo (portal: ator, agente, `watch_event` ligado e o alcance dos alvos) e envia **uma** mensagem
  `kind: "event"` com `watch: { ids, label }` por `sendWatchMessage` (sessão livre: começa o turno; respondendo: fila do
  hub). Ao sair da fila, a notificação **não** usa o texto guardado: volta para `triggered` e é entregue de novo por aqui
  (`redeliverQueuedWatches`), com tudo revalidado e o texto remontado. O `startTurn` grava a mensagem e só a **anota**
  nas observações (`recordWatchMessage`, continuam `delivering`); o **fim do turno**, depois de gravar a resposta, as
  marca como acordadas (`markWatchesWoken`, auditoria `EXECUTAR`). Agente do dono indisponível ou falha ao iniciar:
  volta para `triggered` e o tick tenta de novo. `delivering` há mais de 2 min sem turno vivo nem fila neste processo
  (reinício): sem mensagem gravada, volta para `triggered`; com a mensagem e já respondida (há mensagem posterior na
  sessão), encerra; com a mensagem e **sem resposta**, o tick **retoma o turno com a mesma mensagem**
  (`resumeWatchTurn`, na posição reservada para a resposta, sem gravar outra mensagem). A mera existência da mensagem
  não conta como entrega.
- **Mensagem de sistema**: inspirada no lembrete sintético do OpenCode 2.x (o plugin AFT acorda a sessão com
  `session.promptAsync` e uma parte `{ type: "text", synthetic: true }` contendo `<system-reminder>…</system-reminder>`,
  `messageID` reservado, adiamento enquanto a sessão está ocupada e agrupamento das conclusões). No Opex o texto vai
  ao modelo como mensagem de **usuário** dentro de `<system-reminder>` (Anthropic e Gemini recusam `system` no meio do
  histórico e mudar as `instructions` quebraria o cache do prompt), com, por observação, `[NOTIFICAÇÃO DO SISTEMA ·
  observação <id>]`, o fato (o que aconteceu, antes → depois, data), alvo, condição, o combinado (`note`) e "esta
  mensagem é do sistema … não agende job"; expirada e alvo excluído pedem para avisar o usuário. O histórico não é
  repetido de propósito: é o normal da sessão, e o `turnContext` (data e hora) continua anexado.
- **Interface**: a mensagem aparece como **pílula do sistema** (`SystemPill` de `OpexMessageItem`, mesmo padrão de
  `notice`/`confirmation`, ícone `Zap`, `opex-event-pill`), ex.: "Evento · OPE-12 foi para Concluído", "Observação
  expirada · OPE-12", "Alvo excluído · mesa OPE-9", "2 notificações do sistema · …". Acima do campo do chat, a faixa
  **"Observando…"** (`OpexSessionWatches`, só no Agente Opex — flag `watches` do descritor; fora do Maddox e da
  conversa com rotineiro) lista as ativas da sessão com "expira em …" e o X (confirmação + resposta otimista); a
  disparada mostra "acordando o agente…". A aba **"Observações"** de `/integracoes/crons?aba=observacoes`
  (`OpexWatchesTab`, só no dono) lista as do dono e do portal com filtros Ativas/Encerradas/Todas e origem, o
  combinado, o evento, "Abrir sessão" (só nas do dono) e cancelar. Filtro de origem, linha, selo do portal, "Abrir
  sessão", erro e skeleton são compartilhados com a aba Jobs (`components/scheduled/`).
- **Tempo real**: `opex-watch-updated` (`{ id, status, sessionId }`) em `private-app` e, na do portal, também em
  `private-opex-{clientId}-{userId}`; os hooks só invalidam e relêem.
- **Auditoria** na entidade `ObservacaoAgenteOpex`: criar, cancelar (`ABORTAR`) e acordar/encerrar (`EXECUTAR`, com o
  desfecho — `evento`, `expirada`, `alvo excluído` —, alvo, evento, sessão e atraso; ator = dono ou o usuário da
  observação).
- **Cascatas**: excluir a sessão cancela as observações dela; excluir o cliente apaga as do cliente; a limpeza por
  inatividade não toca sessão com observação ativa.

## Regras de execução

- **Confirmação**: a ferramenta não executa; grava uma ação pendente (`opex_pending_actions`, entrada
  cifrada com `secretBox`), o chat mostra **Confirmar/Cancelar**, a decisão executa (ou não) e volta
  ao agente como mensagem, e o turno seguinte começa sozinho. Expiram em 24 h (409
  `OPEX_ACTION_EXPIRED`); decisão repetida é 409 `OPEX_ACTION_DECIDED`.
- **Prévia**: não aprova prévia cuja clareza indique critérios de aceite ou localização ausentes.
- **Segredos**: não ficam no histórico enviado ao modelo nem nos cards (`redact`).
- **Histórico**: mensagens da AI SDK de cada turno, cortadas por turno num orçamento de ~400 mil
  caracteres; as antigas dão lugar ao resumo da sessão. No envio, o raciocínio dos turnos gravados
  sai (`stripPastReasoning`): a Anthropic assina cada bloco e recusa o que volta com outro prompt
  de sistema ou outro modelo. As mensagens do assistente que ficariam vazias saem do histórico.
- **Memórias no prompt** (Engramind, OPE-104): ao fim das instruções entra a seção "Memórias e
  instruções permanentes" (`memoriesSection`) com o bloco do Engramind (`agentMemoryContext`): no dono,
  Memórias do Opex, **globais** e **do dono**; no portal, Memórias do Opex, **globais**, **do cliente**
  (todos) e as **do cliente da sessão**. Engramind fora do ar → cache de reserva com aviso no chat. Sem
  memórias, nada é acrescentado. A lista do Agente Adversário nunca entra no prompt do Agente Opex.
- **Memória própria** (aprendizado autônomo, OPE-104): com a chave ligada, o turno ganha as ferramentas
  `list_my_memories`, `remember`, `update_my_memory`, `pin_my_memory`, `set_my_memory_active` e
  `forget_my_memory` (as duas últimas `destructive`, com Confirmar/Cancelar pelo padrão; aparecem na
  árvore de Ferramentas para o dono desligar ou trocar a confirmação) e a instrução de quando gravar;
  no portal só gravam na lista do cliente da sessão. Ver `modules/ai.md`, "Aprendizado autônomo".
  Desde a OPE-117 o turno também recebe, **sempre** (dono e portal, mesmo com a chave desligada), as
  ferramentas de leitura `get_hints`, `get_memory` e `search_memories` (token do agente, canais do turno)
  e o contexto vai com o **foco** na mensagem do usuário.
- **Ferramentas de memórias** (`tools/memories.ts`, grupo "Memórias do agente"): o enum `agent` cobre
  todas as listas do catálogo — as três do Agente Opex **e a do Agente Adversário** (`adversarial`) —,
  então o Agente Opex lista, lê, cria, edita e exclui também as memórias do adversário (excluir é
  `destructive`). Sem limite de quantidade por lista; a resposta traz a origem (`origin`, ex.:
  "Mentor · OPE-12", quando gravada pelo Agente Mentor). Sem ferramentas para as decisões do bloqueio
  adversário na mesa.
  - **Agente desenvolvedor** (OPE-97): o enum também cobre `developer-global` (em todas as centrais) e
    `developer-central` (por central). Todas as ferramentas aceitam `centralId` (de `list_centrals`),
    obrigatório em `developer-central` e recusado nas demais listas (erro do serviço); as listas por
    cliente (`*-client-specific`) exigem `clientId` (de `list_clients`). Sem `agent`,
    `list_agent_memories` devolve só a contagem de ativas/inativas das listas sem escopo (sem rajada por
    centrais e clientes); nas listas por central/cliente o id é obrigatório (`CENTRAL_REQUIRED`/
    `CLIENT_REQUIRED`). As mudanças valem a partir do próximo turno das mesas e forks. Novos campos:
    `categoria`, `fixada`, `ativa`, `version`; o id é `m_…` do Engramind.
- **Prompt de sistema estável**: instruções + dono do app (+ memórias). A data e a hora do turno vão como uma
  parte de texto ao fim da última mensagem do usuário, só no envio (`withTurnContext`), para o
  prompt de sistema não mudar entre os turnos e o cache do provedor ser reaproveitado.
- **Consumo** em `ai_consumption_logs`, origens `opex-agent`/`opex-title` (dono) e
  `opex-client-agent`/`opex-client-title` (portal).
- **Auditoria** na entidade `AgenteOpex` (criar/renomear/arquivar/excluir sessão; confirmar/cancelar
  ação), `RepositorioGithub` (escritas do agente nos repositórios) e `TerminalHost` (comandos no
  host). As mutações das ferramentas auditam pelos próprios serviços, como usuário local.
- **Tempo real**: `opex-session-updated` / `opex-session-deleted` em `private-app` (dono) ou em
  `private-opex-{clientId}-{userId}` (portal), com payload `{ id }`. A resposta ao vivo chega por
  NDJSON em `GET /api/opex/sessions/[id]/stream`. O retrato do turno também vem em JSON
  (`?snapshot=1`, `sessionStreamResponse`; vale para dono, portal, Maddox e conversa dos rotineiros), pedido em
  paralelo ao stream e usado enquanto o stream não entregou nada: inspeções de rede (FortiGate, VPN) seguram o
  NDJSON por segundos e o JSON passa na hora (OPE-188; ver `agentic-dev.md`, "Saída ao vivo").

## APIs (sessão do dono)

| Rota | Descrição |
|---|---|
| `GET/PUT /api/ai/features/opex-agent` | Configuração (+ `tools`: nome, grupo, rótulo, descrição, risco e `alwaysOn` de cada ferramenta do dono, e disponibilidade) |
| `GET/POST /api/opex/sessions` | Listar; criar (com `text` opcional, que já envia a primeira mensagem) |
| `GET/PATCH/DELETE /api/opex/sessions/[id]` | Detalhe com mensagens; renomear/arquivar; excluir (com os arquivos) |
| `POST /api/opex/sessions/[id]/messages` | `{ text?, fileIds?, clientId? }`; com um turno em andamento, a mensagem entra nele (OPE-280). (409 `OPEX_UNAVAILABLE`, ou `OPEX_SESSION_BUSY` se a sessão está ocupada sem turno neste processo; 400 `OPEX_FILE_NOT_FOUND` / `OPEX_TOO_MANY_FILES`) |
| `POST /api/opex/sessions/[id]/files` | Reserva `{ name, size, mediaType? }` → URL assinada do PUT (413 `OPEX_FILE_TOO_LARGE`) |
| `POST /api/opex/files/[id]/complete` | Confirma o envio (HeadObject + tamanho; idempotente; 502 preserva a reserva) |
| `GET/DELETE /api/opex/files/[id]` | Conteúdo (`?download=1` baixa; `Range`); remove pendente (409 `OPEX_FILE_SENT`) |
| `GET /api/opex/sessions/[id]/stream` | `?snapshot=1`: só o retrato em JSON (`{ lines }`, OPE-188). NDJSON: `snapshot`, `turn-start`, `text-delta`, `reasoning-delta`, `tool-start`, `tool-input`, `tool-end`, `steer`, `steer-state`, `turn-end`, `ping` (o Agente Maddox usa também `tool-confirmation`, `form` e `form-status`) |
| `POST /api/opex/sessions/[id]/interrupt` | Para a resposta |
| `POST /api/opex/actions/[id]` | `{ decision: "confirm" \| "cancel" }` |
| `GET /api/opex/jobs?filter=scheduled\|finished\|all&origin=all\|owner\|client&clientId=&userId=` | Jobs do dono e do portal (agendados por horário; demais do mais recente) |
| `POST /api/opex/jobs` | Cria `{ title, prompt, sessionId, when, amount?, unit?, date?, time?, sourceJobId? }` (reexecução de job do portal mantém o escopo dele) |
| `GET/PATCH/DELETE /api/opex/jobs/[id]` | Detalhe; edita (agendado, só job do dono; 403 `OPEX_JOB_CLIENT_READONLY`); cancela (agendado) |
| `GET /api/opex/watches?filter=active\|finished\|all&origin=&clientId=&userId=&sessionId=` | Observações de evento do dono e do portal (OPE-194) |
| `GET/DELETE /api/opex/watches/[id]` | Detalhe; cancela (só `watching`; 409 `OPEX_WATCH_NOT_ACTIVE`) |
| `GET /api/opex/sessions/[id]/watches` | Observações ativas da sessão (faixa "Observando…") |
| `GET/POST /api/opex/mcp-servers` | MCPs (segredos só pelas chaves); cadastra |
| `GET/PUT/PATCH/DELETE /api/opex/mcp-servers/[id]` | Detalhe; edita; `{ enabled }`; exclui (e retira dos clientes) |
| `GET/POST /api/opex/skills[?refresh=1][&versions=0]` | Skills (sem conteúdo, com "Com atualização"; teto de 4 s no GitHub, falha em cache por 1 min; `versions=0` pula a verificação); cria com texto (409 `OPEX_SKILL_NAME_TAKEN`, 413 `OPEX_SKILL_TOO_LARGE`) |
| `GET/PUT/PATCH/DELETE /api/opex/skills/[id]` | Detalhe (corpo + arquivos sem conteúdo); edita; `{ enabled }`; remove e desvincula dos rotineiros (D6) |
| `GET /api/opex/skills/[id]/file?path=` · `GET …/usage` | Conteúdo de um arquivo de apoio; rotineiros que usam a skill |
| `POST /api/opex/skills/discover` · `install` · `update` | Skills de um repositório; instala as marcadas; atualiza (`ids` ou `all`) — resultado por skill |
| `POST /api/opex/mcp-servers/test` | Testa o rascunho (`id` opcional para usar os segredos salvos): `{ ok, tools, error, durationMs, serverInfo }` |

### Portal do cliente

| Rota | Descrição |
|---|---|
| `GET /api/cliente/opex/status` | `{ enabled, available, reason, modelLabel, files }` |
| `GET/POST /api/cliente/opex/sessions` | Sessões do próprio usuário; criar (com `text` opcional) |
| `GET/PATCH/DELETE /api/cliente/opex/sessions/[id]` | Detalhe; renomear/arquivar; excluir |
| `POST /api/cliente/opex/sessions/[id]/messages` | `{ text?, fileIds?, clientId? }`, com o mesmo steer do dono |
| `POST /api/cliente/opex/sessions/[id]/files` · `POST /api/cliente/opex/files/[id]/complete` · `GET/DELETE /api/cliente/opex/files/[id]` | Mesmo fluxo de arquivos do dono |
| `GET /api/cliente/opex/sessions/[id]/stream` · `POST …/interrupt` · `POST /api/cliente/opex/actions/[id]` | Resposta ao vivo, parar e confirmar/cancelar |
| `GET /api/cliente/opex/sessions/[id]/watches` · `DELETE /api/cliente/opex/watches/[id]` | Observações ativas da própria sessão; cancela (só as do próprio usuário; outra é 404) |

Todas exigem `requireClientActor` + `assertClientOpexEnabled`; o dono só entra com `x-client-id`
(pré-visualização). Não há rotas de jobs no portal (só as ferramentas do agente).

### Configuração do cliente (dono)

`GET/PUT /api/integrations/orcamentos/clients/[id]/opex-agent` (`{ enabled, enabledTools,
enabledMcpServers }`), auditada; nomes fora do catálogo dão 400 `OPEX_TOOL_UNKNOWN`; MCP inexistente,
400 `OPEX_MCP_NOT_FOUND`; sem `enabledMcpServers`, os MCPs liberados ficam como estão.

## Dados

- Modelos em `src/lib/db/models/Opex.ts`: `opex_sessions` (com `clientId`/`userId` do escopo),
  `opex_messages` (`kind: "job"` + `job`; `kind: "event"` + `watch: { ids, label }`, índice esparso em `watch.ids`; `steer: { turnId, state, inboxId?, absorbedBy?, attempts?, retryAt?, origin, error? }` e `clientId` das enviadas durante a execução e `openingPromptId` na resposta do Maddox a elas, índice parcial `steer_pending`), `opex_pending_actions`, `opex_jobs` (ver "Jobs"), `opex_watches` (ver "Observação de eventos"; índices `{status, target.kind, target.id}`, `{status, expiresAt}`, `{sessionId, status}`, `{clientId, userId, createdAt:-1}` e TTL `purge_ttl`; migração `ensure-opex-watch-indexes`), `opex_watch_facts` (fatos das transições observadas: `kind`, `targetId`, `source`, `at`, `status` `pending`/`processing`/`done`/`failed`, lease e tentativas; índices `{status, at}` e TTL `purge_ttl`), `opex_mcp_servers` (ver "MCPs"; índice único em `slug`), `opex_skills` (ver "Skills"; índice único em `name`) e `opex_files` (só metadados: sessão, nome, mime,
  tamanho, `key`/`uploadKey`, `pending`, `ready`, `messageId`). Índices pela migração
  `ensure-opex-indexes`. A configuração do portal fica em `orcamento_clients.opexAgent`
  (`enabled`, `disabledTools`, `enabledOptInTools`, `enabledMcpServers`).
- `{ feature: "opex-agent" }` em `ai_feature_settings`; objetos em `opex/…` no bucket do Storage S3.

## Código

- Módulos puros: `constants`, `schemas`, `types`, `files`, `history`, `live-message`, `title`, `watches` (observação de eventos),
  `scope`, `dynamic-tools` (ferramentas sob demanda, OPE-267), `client-tools` (catálogo do portal + `buildOpexClientToolTree`), `tool-tree` (árvore,
  confirmação por ferramenta e migração da configuração antiga), `repo-search` (busca nos snapshots), `host-terminal` (diretórios do terminal do host), `issue-readiness` e `issue-nodes` (entrega, veredito e ranking das issues), `mcp` (MCPs: schemas, nomes, risco e confirmação), `skills`, `skill-source` e `skill-form-schemas` (Skills).
- `server/`: `sessions`, `settings`, `hub`, `steer` e `model-steering` (mensagem durante a execução, OPE-280), `runner`, `stream`, `titler`, `confirmations`, `watches` e `watch-events` (observação de eventos),
  `tool-runtime`, `dynamic-tools` e `turn-metrics` (OPE-267), `files`, `scope`, `client-config`, `repo-tar`, `repo-snapshot`, `host-shell`, `issue-graph`, `server/mcp/` (`connect`, `service`, `tools`), `server/skills/` (`service`, `github`, `size`, `unlink`, `turn`); `server/tools/` (um arquivo por grupo +
  `define`, `helpers`, `json`, `registry`) e `server/client-tools/` (catálogo executável do portal
  + `registry`).
- `hooks/`: `useOpexSettings` (+ `useOpexStatus`/`useOpexView`), `useOpexSessions`, `useOpexWatches`,
  `useOpexStream`, `useOpexTabs`, `useOpexUploads`, `useClientOpexAgentConfig`, `useOpexMcpServers`, `useOpexSkills`.
- `components/`: `agents/` (`AgentChatNavItem`, `AgentChatPanel`, `AgentSwitcherHeader`,
  `AgentSwitchProvider`, `agent-descriptors`), `OpexSessionTabs`, `OpexSessionsPanel`, `OpexStatusDot`,
  `OpexScopeProvider`, `VirtualStack`; `chat/` (com `OpexSessionWatches`), `jobs/`, `watches/` (aba Observações),
  `scheduled/` (peças compartilhadas das abas Jobs e Observações: `AgentOriginFilter`, `AgentScheduledRow`), `settings/` (com `settings/mcp/`, `settings/skills/` e `ToolConfirmMeta`) e `settings/client/` (com
  `ClienteOpexMcpCard`). O campo secreto somente-escrita é `SecretValueInput`
  (`src/components/ui/secret-value-input.tsx`, cópia do Opex sem Visualizar; o `SecretField` das Integrações usa o da
  lib `@nandobfer/integracoes`).
- Pontos de montagem: `AppSidebar` (`footerItems`), `AppShell` (`sidebarFooterItems`),
  `AppLayoutShell`, `AiEditorForm`/`AI_TABS`, `prepareModel`/`PreparedModel` exportados de
  `@nandobfer/integracoes/modules/integrations/ia/ai/stream`, `loadFeature`/`availability`/`assertCatalog`/`persistFeature`/
  `ProviderSettings` exportados de `src/features/ai/server/settings.ts`,
  `importAttachmentFromStorage` (anexos de tarefa) e `listDrafts` (Orçamentos).

## Testes

`__tests__/features/opex-agent/`: `pure` (módulos puros, entrega de arquivos), `dynamic-tools` (lista fixa, busca, proxy
pelo caminho nativo e meta-ferramentas travadas, OPE-267), `history-stable` (prefixo estável, corte com histerese e
métricas do turno), `steer-pure`, `steer` e `steer-ui` (mensagem durante a execução, OPE-280: redutor, runner real com
entrega, fim de turno, Parar, recuperação e portal, campo e envio), `tools` (registro,
riscos — inclui a varredura que garante `destructive` nas exclusões/arquivamentos/integração/
credenciais —, redação de segredos e chamadas aos serviços), `runner`, `confirmations`, `files`
(reserva/confirmação/limpeza com S3 mockado), `opex-ui` (componentes), `client-config` (padrão
ativado, ferramentas desligadas, auditoria/eventos, revalidação), `client-tools` (catálogo do
portal, adminOnly, escopo do ator e prévia sem horas reais), `client-scope` (sessões privadas,
404 entre escopos e canal do Pusher), `tool-settings` (confirmação por ferramenta, árvore e
migração da configuração antiga), `jobs` (serviço: agendamento, atraso, fila, confirmação, perdidos,
escopo do portal, motivos de erro, filtro de origem, 403 na edição e dono agendado com o agente
indisponível), `jobs-ui` (aba Jobs, filtros de origem, job do portal), da observação de eventos (OPE-194) `watches-pure`
(schema, casamento evento → condição, estado atual, `changedInto` e textos), `watches` (serviço com o runner real e o tick
real do agendador: assinatura no escopo, `alreadySatisfied`, janela entre leitura e gravação, limites, reaproveitamento,
um evento = um acordar com o lembrete conferido no que o modelo recebeu, sessão ocupada entregue pelo fim do turno real,
vencida, prazo pelo instante do fato, fato pendente reprocessado pelo tick, turno retomado com a mesma mensagem, alvo
excluído, alvo do portal transferido com sessão livre e ocupada, prévia que só reserva, agente indisponível, portal
desligado, agrupamento e as fontes mesa, rotineiro, job e deploy), `watch-tools` (grupo, riscos, escopo dono x portal e
fora dos rotineiros) e `watches-ui` (pílula, faixa
"Observando…" e aba Observações) e `opex-tools-card` (árvore, switch "Pede confirmação" e
desligadas) e `github` (snapshot, busca, ref de consulta e escritas) e `host-terminal` (diretórios, tempo e execução no host) e `issues` (entrega, veredito, ranking, grafo em lote e escritas de relações) e `create-task-tool` (coluna padrão, especificação técnica, anexos do chat com falha parcial e migração das instruções antigas) e `mcp` (nomes, risco, schema, cadastro com segredos cifrados, teste de
conexão, ferramentas no turno, MCP indisponível, portal, ação confirmada e as ferramentas de gerenciar
MCPs) e `mcp-ui` (seção MCPs, diálogo, confirmação por ferramenta e card do cliente) e `session-retention` (arquivar/excluir por inatividade, carência do arquivamento, proteções e `archivedAt`) e, das Skills (OPE-153), `skills-pure` (SKILL.md/frontmatter, origem, descoberta, hash, catálogo, janelas e formulário), `skills-service` (criar, nome duplicado, limite técnico sem gravação parcial, instalar várias com duplicada, "Com atualização", atualizar sobrescrevendo edição, GitHub fora e desvínculo D6 — GitHub simulado), `skills-turn` (só ligadas no dono, revalidação ao carregar, seleção do rotineiro e indisponível) e `skills-ui` (lista, filtros, estados, switch, editor com leitura falhando, nome duplicado, remoção com uso e instalação); o `runner` confere que o dono recebe o catálogo e o portal não. Também `__tests__/lib/check-tree.test.ts` e, em `__tests__/features/ai/`, `memories`,
`memory-list`, `memories-realtime`, `agent-memory-mapping`, `self-memory-tools`, `self-memory-mcp` e
`agent-settings-tabs`; `__tests__/features/opex-agent/memory-tools.test.ts` cobre `list_agent_memories`.
