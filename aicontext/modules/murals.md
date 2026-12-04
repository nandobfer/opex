# Murais dos agentes rotineiros (OPE-255 e OPE-256)

Um **mural** é uma área visual que o agente rotineiro escreve e mantém para mostrar informações ao dono, com
autonomia total de layout. Cada mural tem **dados** (JSON livre, estrutura definida pelo agente) e um **layout**
(HTML, CSS e JS puros). A fonte dos dados é o estado do próprio mural, e não as memórias do Engramind. Cada mural é uma
**aba** da página do agente (`/agentes-rotineiros/[id]`), depois de Segredos. O primeiro caso real é o kanban das
candidaturas: os Candidatadores acrescentam cards e um acompanhador os move entre colunas.

Série: a parte 1 (OPE-255) criou a entidade, as ferramentas do rotineiro, o isolamento e a aba. A parte 2 (OPE-256)
trouxe o **compartilhamento** (um mural em vários agentes, todos escrevem), a **gestão no editor** do agente, o
**histórico do layout** com "Voltar a esta versão" e as **ferramentas do Agente Opex e do Maddox**. O rotineiro não
exclui mural nem muda o acesso: isso é só do dono (tela, Agente Opex, Maddox ou token).

Código: regras puras em `src/features/routine-agents/murals/`, serviço em `server/murals/` (`service.ts`, `css.ts`),
ferramentas em `server/tools/murals.ts`, tela em `components/murals/`, modelo em `src/lib/db/models/RoutineMural.ts`.
OPE-256: regras de acesso e ordem em `murals/access.ts`, seção do editor em `components/editor/murals/`, ferramentas do
dono em `src/features/opex-agent/server/tools/routine-murals.ts`.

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

### Decisões da parte 2 (OPE-256)

| # | Decisão |
|---|---|
| D1 | **O criador pode ser retirado** (decisão do dono, que substitui o critério da tarefa "o criador não pode perder o acesso"). O acesso é só `agentIds`, sem agente protegido; `createdBy` só alimenta o selo "Criado por …". **Ao menos um agente**: tirar de todos → 400 `MURAL_ACCESS_EMPTY` ("… para tirá-lo de todos, exclua o mural"). Criar pela tela já marca o agente do editor; pela ferramenta, `agentes` com ao menos um. |
| D2 | **Ordem das abas por agente** (`tabOrder: { [agentId]: posição }`): reordenar num agente não mexe nos outros; sem posição, vale o `order` legado. Reordenar não sobe a `revision` nem muda "Atualizado por". |
| D3 | **Vagas por agente com compare-and-set**: atribuir reserva a vaga (limite 20) e a posição (`seq`) do agente antes da gravação; se o compare-and-set não gravar, as vagas voltam (`finally`). Retirar ou excluir devolve a vaga. Sem vaga → 409 `MURAL_LIMIT` com o nome do agente. |
| D4 | **Nome único em cada agente** também no compartilhamento (o índice multikey recusa): 409 `MURAL_NAME_TAKEN` "O Agente B já tem um mural chamado …". Renomear confere todos os agentes com acesso. |
| D5 | **Histórico do layout com 20 versões** (`MURAL_LAYOUT_HISTORY`, `routine_mural_layout_revisions`). |
| D6 | **Voltar a uma versão** grava o layout dela como versão **nova** (sintaxe conferida de novo, `restoredFrom`); nada é apagado e os dados não mudam. A tela pede confirmação; a ferramenta é `confirmByDefault`. |
| D7 | **Dono por meio de agente**: `MuralAuthor.owner` tem `via` (`opex`, `maddox`, `token`) e `tokenName`; a tela mostra "pelo Agente Opex", "pelo Maddox", "por um token (nome)" ou "por você" (`muralAuthorPhrase`). A auditoria usa `ator: "dono"` e `origem` (`agente-opex`, `agente-maddox`, `token`). |
| D8 | A seção **Murais** do editor salva cada ação na hora (como o Provisionamento), fora do "Salvar" do agente; só aparece num agente já criado. |
| D9 | **Eventos**: acesso e metadados → `routine-mural-updated` `meta` (revisão + 1); `routine-mural-deleted` `{ id }` e `routine-murals-reordered` `{ agentId }` em `private-app`. |
| D10 | Grupo **`routine-murals`** no Agente Opex (nomes com prefixo `routine_`), fora dos rotineiros. Excluir é `destructive`; voltar versão, `confirmByDefault`; escrever layout e mudar acesso são `write` sem confirmação por padrão. |
| D11 | **Exclusão em cascata** com auditoria sem conteúdo: mural, erros e histórico apagados, vagas de todos devolvidas, `EXCLUIR` com nome, agentes e tamanhos. |
| D12 | As rotas do dono são internas (`requireAdminSession`), fora da OpenAPI; a especificação do MCP reflete as ferramentas sozinha (`maddoxMcpDocsCatalog`). |

## Entidade

- `routine_murals` (`RoutineMural`): `name`, `nameKey`, `description`, `createdBy` (`{ kind: "agent", agentId, runId,
  sessionId }`, `{ kind: "owner", via?, tokenName? }` ou `{ kind: "system" }`), `agentIds` (acesso: todos os agentes que
  veem a aba e escrevem), `order` (posição legada, a do primeiro agente), `tabOrder` (posição da aba em cada agente, OPE-256), `dataJson`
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
  (`dono` ou `agente:rotineiro`), `rotineiro` e `execucao`/`conversa` (no dono por meio de agente, `origem` e `conversa`),
  e o evento `routine-mural-updated`. A exclusão audita `EXCLUIR` com o nome (`antes`), os agentes, os tamanhos e a revisão.
- `routine_mural_layout_revisions` (`RoutineMuralLayoutRevision`, OPE-256): uma linha por gravação do layout
  (`{ muralId, layoutRevision, layout, by, at, restoredFrom }`, índice único `{ muralId, layoutRevision }` pela mesma
  migração, sem preencher dados). Ficam as **20** mais recentes por mural. Escrever, editar um trecho, criar com layout e
  voltar gravam uma linha; a primeira gravação de um mural com layout anterior ao histórico guarda antes a versão que
  existia, com `by: null` ("autor não registrado"). Falhar no histórico não desfaz o layout gravado (só log).

## Compartilhamento (OPE-256)

- Um mural compartilhado é o **mesmo documento** em todos os agentes de `agentIds`: aparece como aba em cada um, entra no
  catálogo das instruções deles (na ordem das abas daquele agente) a partir da próxima execução, e todos escrevem
  (dados, layout e nome) pelas ferramentas internas. O `list_murals` do rotineiro mostra `compartilhadoCom` (os nomes dos
  outros agentes).
- Só o dono muda o acesso (`updateMuralAccess`: nome, descrição e a lista completa de agentes num único
  compare-and-set). Agente que entra: vaga reservada, posição no fim das abas dele, aba ao vivo. Agente que sai: vaga
  devolvida, a aba some ao vivo e o mural sai do catálogo a partir da próxima execução (o mural não é excluído; uma
  ferramenta chamada depois recebe 404). Qualquer agente pode sair, **inclusive o criador**; o mural mantém ao menos um.
- Agente inexistente → 404 `ROUTINE_AGENT_NOT_FOUND`; agente arquivado continua com acesso (marcado "(arquivado)").
- **Concorrência** (revisão adversarial): a tela envia só os campos alterados desde a abertura do formulário
  (`muralEditPatch`); com acesso alterado, vai junto o acesso visto (`agentIdsEsperados`) e, se ele mudou em outra sessão,
  409 `MURAL_ACCESS_CHANGED`: o rascunho fica aberto, a lista é relida e o formulário mostra os acessos atuais (os devolvidos pelo próprio 409 em `details.agentIds`, não
  a lista em cache, que pode ainda estar sendo relida) com
  **"Recarregar acessos atuais"**; o "Salvar mural" fica travado até o dono recarregar (os acessos atuais viram a nova
  base esperada, e nome e descrição digitados ficam) e revisar a seleção. Mudar o acesso grava só `tabOrder.<id>` de quem
  entra ou sai (não desfaz uma reordenação feita no meio). A exclusão apaga só o estado lido (compare-and-set na revisão)
  e devolve as vagas dos agentes do documento apagado de fato; com o acesso confirmado pelo dono diferente do atual, 409
  `MURAL_ACCESS_CHANGED` e o diálogo continua aberto com a contagem atualizada. O histórico do layout é gravado antes do
  evento `routine-mural-updated` (a releitura disparada por ele já encontra a versão atual), e uma revisão gravada depois
  de uma exclusão é apagada (sem órfãs). A lista do histórico sempre mostra a versão atual, mesmo sem a linha dela.

## Gestão no editor (OPE-256)

Seção **Murais** do `RoutineAgentEditor` (`components/editor/murals/`), entre Gatilhos e Provisionamento, só num agente já
criado e fora do `<form>` do agente (os formulários dos murais não ficam aninhados; o "Salvar" do agente envia o
formulário dele direto). Cada ação salva na hora, com toast:

- **Lista** (`SortableList` compartilhado de `src/components/ui/sortable-list.tsx`, dnd-kit + `motion`, alça com
  teclado): os murais a que o agente tem acesso, na ordem das abas dele. Arrastar reordena **só neste agente**
  (`PUT .../murals/order`, resposta otimista com reversão e toast na falha). Cada linha (`MuralRow`) tem nome,
  descrição, os selos **"Criado por …"** (`muralAuthorPhrase`), **"Compartilhado com N"** (os outros agentes na dica) e
  "Layout vazio", e as ações **Editar**, **Histórico** e **Excluir**. Editar e Histórico abrem um painel na própria linha.
- **Novo mural**: formulário no topo (`MuralForm`, mesmo schema da API, `FORM_GRID`): nome, agentes com acesso
  (`RoutineAgentPicker`: `SearchPicker` com busca e seleção múltipla, escolhidos no topo, o agente da tela já marcado;
  o último escolhido não pode ser desmarcado) e descrição. Nasce vazio: o agente escreve o layout na próxima execução,
  ou o dono pede ao Agente Opex ou ao Maddox.
- **Editar**: o mesmo formulário. Tirar o próprio agente da tela pede confirmação ("Tirar o mural … deste agente?"; ele
  continua nos outros).
- **Histórico** (`MuralHistoryPanel`): as versões com número, "Atual", autor, data, tamanhos e de qual versão foi
  restaurada; **"Voltar a esta versão"** com confirmação.
- **Excluir**: confirmação com quantos agentes (e quais) perdem o mural, avisando que dados, erros e histórico são apagados.
- Estados: skeleton com as mesmas linhas (`RoutineMuralsSectionSkeleton`, classes de `murals-section-layout.ts`), erro com
  Tentar novamente e vazio (ícone, texto e "Novo mural").

## Ferramentas do Agente Opex e do Maddox (OPE-256)

Grupo `routine-murals` (`src/features/opex-agent/server/tools/routine-murals.ts`), no registro do Agente Opex e, pelo MCP
`opex_app`, no Maddox; fora dos agentes rotineiros (`ROUTINE_FORBIDDEN_TOOL_GROUPS`). Chamam o mesmo serviço da tela (sem
HTTP); o autor é o dono com `via` pela sessão (`opex` ou `maddox`) ou `token` (com o nome). A leitura paginada e o resumo dos
dados são os mesmos das ferramentas do rotineiro (`server/murals/tool-shared.ts`).

| Ferramenta | Risco | Entrada |
|---|---|---|
| `list_routine_murals` | read | `agenteId?` (sem ele, todos, pelo nome) |
| `read_routine_mural` | read | `mural`, `parte?`, `inicio?` (metadados, acesso, autor e layout paginado) |
| `read_routine_mural_data` | read | `mural`, `caminho?` |
| `create_routine_mural` | write | `agentes` (ao menos um), `nome`, `descricao?`, `dados?`, `html?`, `css?`, `js?` |
| `update_routine_mural` | write | `mural`, `nome?`, `descricao?`, `agentes?` (lista completa), `revisaoEsperada?` |
| `update_routine_mural_data` | write | `mural`, `operacoes`, `revisaoEsperada?` |
| `write_routine_mural_layout` | write | `mural`, `html?`, `css?`, `js?`, `revisaoEsperada?` |
| `edit_routine_mural_layout` | write | `mural`, `parte`, `procurar`, `substituir`, `todas?` |
| `read_routine_mural_errors` | read | `mural`, `limite?` |
| `list_routine_mural_revisions` | read | `mural` |
| `restore_routine_mural_revision` | write, `confirmByDefault` | `mural`, `revisao` |
| `delete_routine_mural` | destructive (por token, `mcp:owner:destructive`) | `mural` |

## Ferramentas internas (motores Opex e OpenCode, conversa)

Montadas por `routineMuralTools` em `server/runs.ts` (internas do turno; no OpenCode, pelo MCP da execução, com o
prefixo `rotina_<id>_`) e em `server/chat/turn.ts` (nunca pedem confirmação). Leem e gravam só os murais a que o
agente tem acesso (outro agente → 404 `MURAL_NOT_FOUND`).

| Ferramenta | Entrada | Saída |
|---|---|---|
| `list_murals` | — | id, nome, descrição, revisão, tamanhos, layout vazio e `compartilhadoCom` |
| `create_mural` | `nome`, `descricao?`, `dados?`, `html?`, `css?`, `js?` | id e revisão; nome repetido → 409 `MURAL_NAME_TAKEN` com o id do existente; 20 murais → 409 `MURAL_LIMIT` |
| `read_mural_data` | `mural`, `caminho?` | `{ revisao, valor }`; acima de 25 mil caracteres, `{ revisao, resumo, aviso }` (estrutura com chaves e tamanhos das listas) |
| `update_mural_data` | `mural`, `operacoes`, `revisaoEsperada?` | `{ revisao, aplicadas }`; operação inválida → 400 `MURAL_PATCH_INVALID` com o índice; `test` falho → 409 `MURAL_TEST_FAILED`; dados grandes → 413 `MURAL_DATA_TOO_LARGE`; muitas colisões → 409 `MURAL_BUSY` |
| `read_mural_layout` | `mural`, `parte?`, `inicio?` | páginas de 20 mil caracteres por parte, com `proximoInicio` |
| `write_mural_layout` | `mural`, `html?`, `css?`, `js?`, `revisaoEsperada?` | partes omitidas ficam; 413 `MURAL_LAYOUT_TOO_LARGE`; 400 `MURAL_JS_SYNTAX` |
| `edit_mural_layout` | `mural`, `parte`, `procurar`, `substituir`, `todas?` | `MURAL_EDIT_NOT_FOUND` / `MURAL_EDIT_AMBIGUOUS` |
| `update_mural_info` | `mural`, `nome?`, `descricao?` | revisão (evento `meta`) |
| `read_mural_errors` | `mural`, `limite?` | erros da versão atual do layout e quantos são de versões anteriores |

Não há exclusão, arquivamento nem atribuição (teste do catálogo em `__tests__/features/routine-agents/murals/tools.test.ts`):
isso é só do dono (OPE-256). `list_murals` também traz `compartilhadoCom`.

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
  recarregar) ou o detalhe (o layout novo recarrega o iframe); no layout, também o histórico daquele mural.
- `routine-mural-deleted` (`{ id }`, OPE-256): `removeRoutineMural` tira do cache o detalhe, os dados e o histórico do
  mural, relê as listas de todos os agentes (a aba some) e marca o mural como excluído nesta aba do navegador
  (`hooks/mural-deleted.ts`).
- `routine-murals-reordered` (`{ agentId }`, OPE-256): relê só a lista daquele agente.

## API do dono (`requireAdminSession`)

- `GET /api/routine-agents/[id]/murals`: lista na ordem das abas (`MuralSummaryDto`, com quem alterou por último).
- `GET /api/routine-agents/[id]/murals/[muralId]`: meta, layout, `css` gerado, `cssWarning` e `layoutRevision`.
- `GET /api/routine-agents/[id]/murals/[muralId]/data`: `{ data, revision }`.
- `POST /api/routine-agents/[id]/murals/[muralId]/data`: `{ ops, revisaoEsperada? }` → `{ data, revision }` (autor: o dono).
- `POST /api/routine-agents/[id]/murals/[muralId]/errors`: relato de erro do layout.
- OPE-256: `POST /api/routine-agents/[id]/murals` (`{ nome, descricao, agentIds }`, cria vazio), `PUT .../murals/order`
  (`{ ids }`, ordem das abas deste agente; lista diferente dos murais dele → 400 `MURAL_ORDER_INVALID`),
  `PATCH .../murals/[muralId]` (`{ nome?, descricao?, agentIds?, agentIdsEsperados?, revisaoEsperada? }`),
  `DELETE .../murals/[muralId]` (corpo opcional `{ agentIdsEsperados }`),
  `GET .../murals/[muralId]/revisions` e `POST .../murals/[muralId]/revisions/[revision]/restore` (versão atual → 400
  `MURAL_REVISION_CURRENT`; fora do histórico → 404 `MURAL_REVISION_NOT_FOUND`). As rotas com `[id]` só alcançam os
  murais daquele agente.

Rotas internas (sessão do dono): fora da OpenAPI.

## Aba na página do agente

- Uma aba por mural (`?aba=mural-<id>`), depois de Segredos, na ordem das abas daquele agente, com o nome (cortado em 32
  caracteres, o inteiro na dica). As abas rolam na horizontal quando não cabem (`overflow-x-auto` no `AgentPageFrame`).
- Mural novo com a página aberta vira aba ao vivo, com **Abrir** (`useMuralListChanges`, regras puras em
  `murals/list-changes.ts`): "<Agente> criou o mural "X"" quando o próprio agente criou, e "O mural "X" agora aparece
  neste agente" quando foi compartilhado com ele (ou criado pelo dono). Se o mural da aba aberta some da lista, a página
  volta para a Visão geral com o aviso "O mural "X" foi excluído" ou "… não está mais neste agente".
- O cabeçalho mostra "Atualizado por você", "pelo Agente Opex", "pelo Maddox", "por um token (nome)" ou "por <Agente>".
- `RoutineMuralTab`: card com o cabeçalho (nome, descrição, "Atualizado por … há …") e o mural. O cabeçalho e o
  título do iframe vêm dos metadados da lista, relida em toda gravação pelo tempo real (nome novo e quem alterou
  aparecem ao vivo); o detalhe só é relido quando o layout muda, então dados e metadados não recarregam o iframe. Estados: skeleton
  com a mesma estrutura e altura (`RoutineMuralTabSkeleton`, classes de `mural-layout.ts`), erro com Tentar novamente,
  "Mural não encontrado" com "Ver a Visão geral" e, com o layout vazio, "O agente ainda não escreveu o layout deste
  mural" com "Conversar com o agente" (ou "Executar agora" quando a conversa não está disponível). O iframe aparece
  com fade (Framer Motion, movimento reduzido respeitado).
