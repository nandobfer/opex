# Murais dos agentes rotineiros (OPE-255)

Um **mural** é uma área visual que o agente rotineiro escreve e mantém para mostrar informações ao dono, com
autonomia total de layout. Cada mural tem **dados** (JSON livre, estrutura definida pelo agente) e um **layout**
(HTML, CSS e JS puros). A fonte dos dados é o estado do próprio mural, e não as memórias do Engramind. Cada mural é uma
**aba** da página do agente (`/agentes-rotineiros/[id]`), depois de Segredos. O primeiro caso real é o kanban das
candidaturas: os Candidatadores acrescentam cards e um acompanhador os move entre colunas.

Série: esta é a parte 1. A parte 2 (OPE-256) traz a gestão na configuração do agente (adicionar, remover, editar,
atribuir a outros agentes), o histórico com volta de versão do layout e as ferramentas do Agente Opex e do Maddox.
Por enquanto o rotineiro **não exclui** mural, e só o criador tem acesso.

Código: regras puras em `src/features/routine-agents/murals/`, serviço em `server/murals/` (`service.ts`, `css.ts`),
ferramentas em `server/tools/murals.ts`, tela em `components/murals/`, modelo em `src/lib/db/models/RoutineMural.ts`.

## Decisões do plano aprovado

| # | Decisão |
|---|---|
| D1 | O documento do mural é um **`srcdoc`** montado no cliente por `buildMuralDocument` (puro), com a CSP num `<meta>` como primeiro elemento do `<head>`. Não existe URL do mural: ninguém o abre fora do sandbox. |
| D2 | Dados alterados por **JSON Patch** (RFC 6902: `add`, `remove`, `replace`, `move`, `copy`, `test`) com a extensão `[campo=valor]` no caminho, que acha o item de uma lista pelo campo (ex.: `/colunas/[id=enviada]/cards/-`; só propriedade própria do item). O lote é atômico e tem **orçamento de tamanho**: o tamanho exato dos dados (bytes do JSON em UTF-8, com chaves e separadores) é acompanhado operação a operação e o tamanho resultante é conferido ANTES de materializar o valor novo (`add`, `replace`, `copy`, `move`), já descontando o valor substituído — trocar 300 KiB por 300 KiB passa —, então um lote de cópias que dobram a cada passo para no primeiro estouro (`MURAL_DATA_TOO_LARGE`, 413, nada gravado) — no servidor e na resposta otimista do navegador (mesmo código). Chaves são gravadas como propriedades próprias: uma chave JSON `__proto__` é guardada e relida como qualquer outra. |
| D3 | **Concorrência**: `revision` inteira por mural e compare-and-set no banco. Nos dados, o conflito reaplica as operações sobre o estado novo (até 8 tentativas com espera aleatória de 10–40 ms); com `revisaoEsperada`, volta 409 `MURAL_REVISION_CONFLICT`. Trava no banco (a prévia usa o mesmo banco). |
| D4 | **Limites**: dados 512 KB; HTML 100 mil, CSS 50 mil e JS 100 mil caracteres; nome 2–60 (único por agente, sem diferenciar maiúsculas e acentos); descrição 500; 200 operações por chamada; 20 murais por agente. |
| D5 | **Altura**: a maior entre a do conteúdo (informada pelo SDK) e a altura útil da tela (`useFillViewportHeight`, compartilhado com o inbox do Agente Secretário). Só a página rola. |
| D6 | A **conversa** com o agente tem as mesmas ferramentas de mural; a auditoria registra `conversa` no lugar de `execucao`. |
| D7 | O JS do layout tem a **sintaxe conferida** no servidor ao gravar (`new vm.Script`, só analisa): erro → 400 `MURAL_JS_SYNTAX` com a linha, nada gravado. |
| D8 | Além de escrever, o agente **edita um trecho exato** do layout (`edit_mural_layout`). |
| D9 | **Clonar** um agente não copia os murais (são estado, como execuções e memórias). |
| D10 | As ferramentas de mural são **internas e sempre liberadas** (lista "Sempre liberadas" do editor), sem switch. |

## Entidade

- `routine_murals` (`RoutineMural`): `name`, `nameKey`, `description`, `createdBy` (`{ kind: "agent", agentId, runId,
  sessionId }` ou `{ kind: "owner" }`), `agentIds` (acesso; hoje só o criador), `order` (máximo + 1 ao criar), `dataJson`
  (os dados como texto: preserva a ordem e aceita chaves com `.` e `$`), `dataBytes`, `layout` (`{ html, css, js }`),
  `layoutRevision` (a revisão em que o layout foi escrito), `revision` (começa em 1 e sobe a cada gravação),
  `lastChange` (`{ part, by, at }`) e datas. Índices `{ agentIds, order }` e `{ agentIds, nameKey }` **único**: o nome
  único por agente vale no banco, e criações ou renomeações simultâneas (execução e conversa, duas instâncias) que
  colidem recebem 409 `MURAL_NAME_TAKEN` com o id do existente.
- `routine_mural_slots` (`RoutineMuralSlot`, um documento por agente: `count`, `seq`): a criação reserva a vaga
  (`count` < 20) e a posição (`seq`) numa operação atômica do banco (`findOneAndUpdate` com upsert; sem vaga, o
  upsert colide com o `_id` → 409 `MURAL_LIMIT`). Duas criações disputando a última vaga: só uma entra; as posições
  não se repetem. Se a inserção falhar depois da reserva, a vaga é devolvida. As vagas nascem dos murais já gravados
  (`count` = quantos, `seq` = maior posição + 1): no boot (`backfillMuralSlots`, com `$max`, nunca diminui) e, antes da
  primeira reserva de um agente, por `$setOnInsert` — murais criados antes das vagas (ex.: na primeira prévia, sobre o
  mesmo banco) contam no limite.
- `routine_mural_errors` (`RoutineMuralError`): erros de JS do layout relatados pela aba. Um por
  `{ muralId, layoutRevision, signature }` (o mesmo erro soma `count`), TTL de **7 dias** em `lastAt` e no máximo os
  **50** mais recentes por mural. Relato de uma versão antiga do layout é ignorado.
- Índices pela migração `ensure-routine-mural-indexes` (chamada por `ensure-routine-agent-indexes`, a cada boot). O
  nome único por agente é o índice `mural_name_unique` (chave `{ nameKey, agentIds }`), com nome e chave próprios: não
  conflita com o `agentIds_1_nameKey_1` da primeira versão (não único, que fica como está) e a migração **nunca remove
  índice** — dois processos migrando ao mesmo tempo não desfazem o trabalho um do outro. Enquanto o índice único não
  existe, os nomes repetidos por agente são renomeados antes de criá-lo ("Nome (2)", o mais antigo fica com o nome; se um
  repetido entrar no meio, a criação falha com 11000 e a limpeza roda de novo). A renomeação é uma alteração de
  metadados como as outras: compare-and-set na revisão (outro processo que já renomeou não é repetido), revisão + 1,
  `lastChange` com o autor `{ kind: "system" }` ("Atualizado por Opex (nome repetido ajustado)"), auditoria com o nome
  antigo e o novo (`ator: "opex:migracao"`) e o evento `routine-mural-updated` `meta`. A auditoria e o evento ficam
  **pendentes no próprio mural** (`pendingRename`, gravado na mesma atualização do nome) e são entregues fora do boot
  por `runPendingRenameDelivery`, agendado em todo boot (inclusive quando a criação do índice falha): cada pendência é
  reservada por compare-and-set (`claimedAt`, abandonada após 5 min) para sair uma vez só. A entrega padrão usa
  auditoria **estrita** (`recordAuditStrict`, com id estável por renomeação: repetida, a chave duplicada conta como
  feita) e publicação **estrita** (`publishAppEventStrict`, lança se o Pusher falhar; a configuração é lida do banco sem esconder
  falha — se a leitura falhar, lança em vez de cair no ambiente, que pode não ter credenciais ou apontar para outro
  Pusher —, resolvida com o mesmo cálculo da central e o evento é publicado com ESSA configuração, com requisição, resposta
  HTTP ou falha registradas nos Logs da integração Pusher (`integrationDebug`); o ambiente só vale
  quando a leitura bem-sucedida assim determina); a pendência só é apagada com as
  duas concluídas e, se alguma falhar, a reserva é liberada. Enquanto sobrar pendência, a entrega se reagenda no
  próprio processo: a reservada por outro (ou por um processo que caiu) quando a reserva expira, a que falhou depois de
  30 s (dobrando até 10 min), e também uma rodada inteira que falhe (ex.: a consulta das pendências com o banco fora)
  — sem depender de outro reinício. Uma migração interrompida depois da renomeação não perde o registro.
- Toda gravação: compare-and-set, `lastChange` com o autor, auditoria `MuralAgenteRotineiro` (`CRIAR`/`ATUALIZAR`)
  **sem o conteúdo** — nos dados só `{ op, path, from }` e o tamanho, no layout só as partes e os tamanhos — com `ator`
  (`dono` ou `agente:rotineiro`), `rotineiro` e `execucao`/`conversa`, e o evento `routine-mural-updated`.

## Ferramentas internas (motores Opex e OpenCode, conversa)

Montadas por `routineMuralTools` em `server/runs.ts` (internas do turno; no OpenCode, pelo MCP da execução, com o
prefixo `rotina_<id>_`) e em `server/chat/turn.ts` (nunca pedem confirmação). Leem e gravam só os murais a que o
agente tem acesso (outro agente → 404 `MURAL_NOT_FOUND`).

| Ferramenta | Entrada | Saída |
|---|---|---|
| `list_murals` | — | id, nome, descrição, revisão, tamanhos, layout vazio |
| `create_mural` | `nome`, `descricao?`, `dados?`, `html?`, `css?`, `js?` | id e revisão; nome repetido → 409 `MURAL_NAME_TAKEN` com o id do existente; 20 murais → 409 `MURAL_LIMIT` |
| `read_mural_data` | `mural`, `caminho?` | `{ revisao, valor }`; acima de 25 mil caracteres, `{ revisao, resumo, aviso }` (estrutura com chaves e tamanhos das listas) |
| `update_mural_data` | `mural`, `operacoes`, `revisaoEsperada?` | `{ revisao, aplicadas }`; operação inválida → 400 `MURAL_PATCH_INVALID` com o índice; `test` falho → 409 `MURAL_TEST_FAILED`; dados grandes → 413 `MURAL_DATA_TOO_LARGE`; muitas colisões → 409 `MURAL_BUSY` |
| `read_mural_layout` | `mural`, `parte?`, `inicio?` | páginas de 20 mil caracteres por parte, com `proximoInicio` |
| `write_mural_layout` | `mural`, `html?`, `css?`, `js?`, `revisaoEsperada?` | partes omitidas ficam; 413 `MURAL_LAYOUT_TOO_LARGE`; 400 `MURAL_JS_SYNTAX` |
| `edit_mural_layout` | `mural`, `parte`, `procurar`, `substituir`, `todas?` | `MURAL_EDIT_NOT_FOUND` / `MURAL_EDIT_AMBIGUOUS` |
| `update_mural_info` | `mural`, `nome?`, `descricao?` | revisão (evento `meta`) |
| `read_mural_errors` | `mural`, `limite?` | erros da versão atual do layout e quantos são de versões anteriores |

Não há exclusão, arquivamento nem atribuição (teste do catálogo em `__tests__/features/routine-agents/murals/tools.test.ts`).

## Instruções (cache de prompt, OPE-204)

`routineInstructions` e `routineChatInstructions` recebem `murals: { catalog }` e incluem a seção **"## Murais"**
(`muralsSection`, puro), depois das skills e antes dos avisos: texto fixo com o catálogo (só id, nome e descrição, na
ordem do mural — sem revisão, datas ou tamanhos) e o **contrato do layout** (SDK, tema, isolamento, limites, arrastar
e soltar, erros). Dados e layout só entram quando o agente lê. O catálogo é lido por `muralCatalog` na ativação e no
turno da conversa; se a leitura falhar, a execução segue com um aviso.

## Renderização isolada

- `<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox">`, **sem** `allow-same-origin` (origin
  opaca: o JS do mural não lê cookie nem `localStorage` do app e não chama a API do Opex), `allow-top-navigation`,
  `allow-forms` e `allow-modals`; `referrerpolicy="no-referrer"`.
- CSP (`MURAL_CSP`): `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src * data: blob:;
  media-src * data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none';
  worker-src 'none'; object-src 'none'`. Imagens externas liberadas; sem rede de scripts, script ou fonte externa e
  sem `eval`.
- Documento (`buildMuralDocument`): CSP, referrer, `<html class="dark">`, tokens do tema em `:root`, as utilidades
  Tailwind geradas, a base (na camada `base`), o CSS do agente, o SDK, o HTML e por fim o JS (com
  `//# sourceURL=mural.js`, para a linha do erro ser a do JS do agente). `</script`, `</style` e `<!--` são escapados.
- **Tema**: os valores dos tokens (`MURAL_THEME_TOKENS`, os do `:root` de `globals.css`) são lidos no contêiner do
  mural (`readThemeVars`, respeita uma `--primary` sobrescrita) e injetados no `:root`. As utilidades vêm do mesmo
  compilador dos plugins (`compileUtilityCss` de `src/features/plugins/server/compiler/tailwind.ts`, com `preflight`
  para a base e as variáveis do Tailwind), geradas no servidor a partir do HTML e do JS (`muralUtilitiesCss`, em
  memória por hash do layout, até 100). O extrator (`extractTextCandidates`) também guarda os tokens cortados só por
  espaço e aspas quando têm colchetes, então valores arbitrários (`grid-cols-[repeat(3,minmax(0,1fr))]`) e variantes
  de atributo (`data-[state=open]:bg-primary`) chegam inteiros ao compilador. Se o Tailwind falhar, o mural aparece sem as utilidades, com o aviso
  `cssWarning`.
- Um segundo `load` do iframe sem troca do documento (o mural tentou sair da própria página) refaz o documento com um
  token novo.

## Ponte (`postMessage`) e SDK `window.opex`

- **Canal**: o próprio SDK cria um `MessageChannel` e avisa `ready` pela janela, só para a origem exata do Opex,
  transferindo uma ponta. A página confere a janela, a origin opaca e o token e usa **apenas a porta recebida nesse
  evento**: dados e respostas vão só por ela e a página nunca envia nada pela janela (o SDK ignora dados que cheguem
  pela janela). A outra ponta existe só no documento original, então um documento que tome o lugar do mural — antes ou
  depois de a página processar o `ready` — não recebe nada. A porta é fechada na troca de layout, no segundo `load` e
  na desmontagem. Como a porta existe desde o início, nada fica numa fila limitada: o que o mural envia antes de a página
  ligar a porta fica guardado nela; um `opex.update` que não pode ser enviado (operações que não são JSON simples)
  resolve na hora com `{ ok: false, error }`.
- **Atualizações em voo**: no máximo `MURAL_MAX_PENDING_UPDATES` (20) `opex.update` sem resposta por carregamento.
  Acima disso o SDK resolve na hora com "Muitas alterações ainda sendo salvas (máximo 20): espere as anteriores
  terminarem ou junte as operações num único opex.update", e a página aplica o mesmo teto à fila (a conferência e a
  vista otimista reaplicam os pendentes, então uma rajada sem teto travaria a aba).
- O SDK (`muralSdkSource`) fala só com a página, sempre com o **token aleatório daquele carregamento**:
  `opex.onChange(fn)` (chamado já com os dados e a cada mudança, `{ revision, source: "init" | "agent" | "owner" |
  "rollback" }`), `opex.data`, `opex.revision`, `opex.update(ops)` (Promise `{ ok, revision }` ou `{ ok: false, error }`),
  `opex.resize()` (também automático por `ResizeObserver`) e `opex.open(url)`; `<a href>` http(s) abrem em nova aba.
  Erros (`error`, `unhandledrejection`, exceção num `onChange`) voltam sem repetir, no máximo 20 por carregamento.
- A página (`useMuralBridge`) valida cada mensagem pelo Zod com o token (`parseBridgePayload`,
  `muralBridgeMessageSchema`; o `ready` pela janela também exige o `contentWindow` e a origin `"null"`,
  `parseBridgeMessage`) e grava **como o dono, só naquele mural** (o id vem da aba, nunca da mensagem). Um `update`
  autenticado com operações fora do contrato (lista vazia, caminho grande demais) é respondido pelo `requestId` com
  `{ ok: false, error }`, assim como operações que não aplicam sobre a vista atual: a Promise do SDK nunca fica pendente.
- **Interação do dono** (`update`): o cache guarda só os dados **confirmados** pelo servidor; as interações entram
  numa fila e são gravadas **uma de cada vez, na ordem** (`POST .../data`), então respostas nunca chegam fora de
  ordem. O iframe vê `confirmados + pendentes` (`muralView`, resposta otimista, `source: "owner"`) com a revisão
  confirmada; a cada resposta a vista é reconciliada e reenviada quando os dados ou a revisão mudam (o
  `opex.revision` avança mesmo com os dados iguais aos otimistas). A fila e o estado confirmado **não dependem da
  conexão**: a resposta de um pedido vai só ao documento que pediu (se ainda for o atual), e a vista confirmada vai ao
  documento atual — um layout trocado no meio de uma gravação recebe os dados e a revisão do servidor quando ela
  termina. Falha: a página relê os dados (se a releitura também falhar, volta ao último confirmado), envia `rollback`
  e mostra o toast "Não foi possível salvar a alteração no mural: …". Enquanto há gravação na fila, a revisão vinda do
  tempo real espera.
- **Erros do layout**: aviso discreto na aba ("O layout deste mural teve um erro: … O agente vê esse erro na próxima
  execução.") e relato em `POST .../errors` **só com a tela atual sendo a página deste agente e a aba aberta sendo a
  deste mural** (`shouldReportMuralError`, regra de relato só na tela do recurso). Rota e aba são lidas da URL na hora do
  relato, não das props: o mural que continua montado na saída animada da aba ou depois de trocar de rota não relata.

## Tempo real

- `routine-mural-updated` (`{ id, revision, part: "data" | "layout" | "meta" }`) em `private-app` a cada gravação
  persistida (inclusive durante a execução do agente). `useRoutineRealtime` (`invalidateRoutineMural`) relê a lista
  (abas e "Atualizado por") e, conforme a parte, os dados daquele mural (entregues ao iframe pelo `onChange`, sem
  recarregar) ou o detalhe (o layout novo recarrega o iframe).

## API do dono (`requireAdminSession`)

- `GET /api/routine-agents/[id]/murals`: lista na ordem das abas (`MuralSummaryDto`, com quem alterou por último).
- `GET /api/routine-agents/[id]/murals/[muralId]`: meta, layout, `css` gerado, `cssWarning` e `layoutRevision`.
- `GET /api/routine-agents/[id]/murals/[muralId]/data`: `{ data, revision }`.
- `POST /api/routine-agents/[id]/murals/[muralId]/data`: `{ ops, revisaoEsperada? }` → `{ data, revision }` (autor: o dono).
- `POST /api/routine-agents/[id]/murals/[muralId]/errors`: relato de erro do layout.

Rotas internas (sessão do dono): fora da OpenAPI.

## Aba na página do agente

- Uma aba por mural (`?aba=mural-<id>`), depois de Segredos, na ordem do mural, com o nome (cortado em 32
  caracteres, o inteiro na dica). As abas rolam na horizontal quando não cabem (`overflow-x-auto` no `AgentPageFrame`).
- Mural criado com a página aberta vira aba ao vivo, com o toast "<Agente> criou o mural "X"" e **Abrir**.
- `RoutineMuralTab`: card com o cabeçalho (nome, descrição, "Atualizado por … há …") e o mural. O cabeçalho e o
  título do iframe vêm dos metadados da lista, relida em toda gravação pelo tempo real (nome novo e quem alterou
  aparecem ao vivo); o detalhe só é relido quando o layout muda, então dados e metadados não recarregam o iframe. Estados: skeleton
  com a mesma estrutura e altura (`RoutineMuralTabSkeleton`, classes de `mural-layout.ts`), erro com Tentar novamente,
  "Mural não encontrado" com "Ver a Visão geral" e, com o layout vazio, "O agente ainda não escreveu o layout deste
  mural" com "Conversar com o agente" (ou "Executar agora" quando a conversa não está disponível). O iframe aparece
  com fade (Framer Motion, movimento reduzido respeitado).
