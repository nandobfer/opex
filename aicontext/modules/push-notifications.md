# Módulo: Notificações do navegador (Web Push, OPE-286)

Avisa o dono, mesmo com o Opex fechado, quando uma **mesa de trabalho passa a esperar uma ação dele**. Vale por
dispositivo e só para o dono (o portal `/cliente` não participa).

Código: `src/features/push/` (inscrições, envio, tela, ponte com o service worker), `src/features/agentic/attention.ts` (regra
pura), `src/features/agentic/server/attention.ts` e `attention-schedule.ts` (observação), `src/features/pwa/service-worker.ts`
(`push`, `notificationclick`, `pushsubscriptionchange`), `src/lib/db/models/Push.ts` e `src/app/api/push/`.

## O que gera aviso

- O motivo é o mesmo da lista da Central (`workbenchUserWaitReason`): pergunta ou permissão do agente, especificação pronta,
  plano para revisar (inclusive com decisões do Sentinela), bloqueio do Sentinela ou do Adversário, prévia, Pull Request, mudanças
  a descrever e falha ou interrupção. Em "Refinando" as perguntas e as falhas vêm de `TaskRefinement`.
- **Não** gera aviso: agente trabalhando (inclusive em outro processo), espera de vaga ou de build, etapa de execução que
  ainda vai começar, mesa concluída ou em exclusão, retomada automática em curso depois de um reinício (só avisa se ela
  desistir) e parada pedida pelo próprio dono (Parar, Encerrar refinamento). A marca da parada (`stopRequestedAt`) só cala a
  interrupção: "Definir etapa" para o turno com ela e a espera da etapa nova avisa.
- Perguntas de dentro de um fork ficam de fora.

## Observação

- Lê o estado **salvo** e nunca altera a mesa. `publishAgentic` agenda (`scheduleAttention`) sem segurar o fluxo; a leitura
  acontece após 5 s sem mudanças (no máximo 20 s), o que descarta estados de passagem.
- A rotina `agentic-queue-pump` (1 min) confere as mesas não concluídas: cobre reinício, gravações sem evento e entregas pendentes.
- Só o Opex em produção observa: a prévia usa o mesmo banco e fica desligada (`attentionEnabled`).

## Um aviso por pedido

- Cada pedido tem uma chave: `form:<id>` e `permission:<id>`; `halt:<etapa>:<início do turno>:<última reconexão>` para falha e
  interrupção; `stage:<etapa>:<início do turno>` para o resto. Responder uma de duas perguntas não avisa de novo.
- `workbench_attention` guarda um documento por mesa com as chaves já avisadas (200 mais recentes) e o aviso por entregar. A
  reserva é atômica e grava os dois juntos, então abas, reinício e reconexão não repetem nem perdem o aviso.
- O aviso por entregar (`delivery`) tem um item por dispositivo, com as tentativas e os pedidos que ele não recebeu. Cada item sai
  assim que o envio dele termina, sem esperar os outros. Uma queda entre o aceite e essa gravação reenvia as **mesmas chaves**, e
  o service worker não mostra de novo.
- **No Safari não há reenvio** quando o resultado é incerto: todo push precisa aparecer, então repetir recriaria um aviso que o
  dono já dispensou. Com a conexão já aberta (DNS e TLS prontos), a mesa é **travada** e lida, o aviso é montado, a entrega é
  marcada como `sending`, o aviso sai e a trava é solta, sem esperar a resposta do serviço.
  - A trava (`holdAttention`) é uma transação do MongoDB que grava um campo qualquer no documento e é **sempre desfeita**: nada
    muda na mesa. Enquanto ela dura, a gravação de qualquer processo do mesmo banco (a prévia inclusive) espera. Assim, a resposta
    do dono ou entra antes da leitura, e o aviso não sai, ou só entra depois que ele saiu. O banco não é consultado entre a marca e o envio.
  - Em "Refinando" e "Especificação pronta" a espera vem de dois documentos (`agentic_workbenches` e `task_refinements`): os dois
    são travados.
  - Se outra gravação chega antes, ou outro dispositivo está com a trava, a transação recomeça (10 vezes, a cada 50 ms); depois
    disso, fica para a próxima tentativa. Se o Opex cair com a trava, o MongoDB a desfaz sozinho em até 1 minuto (`transactionLifetimeLimitSeconds`).
  - A trava dura no máximo 2 s (`LOCK_LIMIT_MS`), contados desde antes de ela ser pedida e sem depender do banco responder: passou
    disso, a mesa é solta, o aviso não sai e fica para a próxima tentativa. Assim a resposta do dono não espera uma gravação lenta do
    aviso. A marca vale só para a tentativa que a pediu (`attempts` no filtro): se for gravada depois, não alcança a seguinte.
  - Transações exigem MongoDB em **replica set** (um nó basta). Sem ele, o aviso não sai no Safari; os outros navegadores não dependem disso.
  - Queda antes da marca tenta de novo. Marcada e sem resultado gravado, ou com a conexão caindo sem resposta depois do envio
    (`unknown`), a entrega é encerrada. O que resta sem garantia é a queda enquanto a resposta da gravação da marca volta: não há
    como saber se o aviso saiu, e ele não se repete; o pedido seguinte avisa normalmente.
  - Falha certa (a conexão caiu antes do envio, 408, 429, 5xx) tira a marca e continua tentando.
- A chave é registrada mesmo sem dispositivo ativo: ativar depois não dispara avisos antigos. Excluir a mesa apaga o documento.

## Envio

- `web-push` cifra e assina. `server/connection.ts` abre a conexão antes e só escreve no envio (o `fetch` não separa as duas
  coisas), com o `node:https` e as checagens do `guarded-fetch`: o endereço vem do navegador, e destino interno é recusado antes de
  conectar e de novo no endereço resolvido. Prazo de 15 s, sem redirecionamento, validade de 24 h e `Topic`/`tag` = id da mesa: o pedido novo substitui o anterior e alerta de novo.
- Conteúdo: código e título da tarefa, motivo, link, id da mesa e chaves dos pedidos. Nada de texto do agente.
- 404/410 apaga a inscrição. Rede, 408, 429 e 5xx tentam de novo na rotina, até 5 vezes, e só enquanto a mesa esperar o mesmo pedido.
- Todo envio (o primeiro e as novas tentativas) relê a mesa com a conexão pronta e monta o conteúdo só com os pedidos daquele
  dispositivo que seguem abertos: cada um tem o próprio motivo, e o mais importante vai no texto. Sem nenhum, desiste (`stale`).
- **Safari** (serviço `*.push.apple.com`): cancela a inscrição de quem recebe push sem mostrar nada, então a supressão da mesa em
  foco é decidida **antes** do envio. A janela em foco informa a mesa (`usePushViewingReport` → `POST /api/push/viewing`: ao
  entrar, a cada 15 s e ao sair). Vale o instante em que a janela **observou** o foco (`seenAt`), não o da chegada: a janela o
  converte para a hora do servidor pela última resposta da rota (o primeiro relato vai sem ele). Relatos são numerados por janela
  (`seq`), e o que chega fora de ordem é ignorado. Observada depois do pedido, nada é enviado; só antes dele, a entrega aguarda
  a próxima confirmação, a saída ou a marca vencer (40 s da chegada). O que for enviado leva `mustShow` e sempre aparece.
- Chaves VAPID: geradas no primeiro uso em `push_vapid`, com a privada cifrada por `encryptSecret` (exige
  `INTEGRATIONS_ENCRYPTION_KEY`; sem variável nova). Trocar o par invalida as inscrições, que o app refaz ao abrir.
- `push_subscriptions`: id = SHA-256 do endereço de entrega; endereço e chaves do navegador cifrados. Nunca vão para log,
  auditoria ou resposta da API. Ativar e desativar são auditados (`push_subscription`).

## Service worker

- **`push`**: não mostra se uma janela **em foco** já exibe a mesa (pergunta por `postMessage`, prazo de 1 s;
  `useViewedWorkbench` marca a mesa da tela). A regra é por dispositivo: a mesa aberta no computador não silencia o celular.
  Guarda as chaves do último aviso de cada mesa: o que só traz pedidos já avisados não aparece de novo. Com `mustShow`
  (Safari) sempre mostra; quem não repete é o servidor.
- **Clique**: foca a janela que mostra a mesa ou outra do Opex, que navega por dentro do app sem recarregar. Janela que não
  responde é levada por `navigate`; sem janela, abre uma. As do portal são ignoradas.
- **`pushsubscriptionchange`**: refaz a inscrição e troca o registro no servidor. `usePushClientBridge` (`AppLayoutShell`)
  confere a inscrição ao abrir o app, sem pedir permissão.
- **Escolha do dono** (`device-state.ts`): `on`/`off` no Cache Storage `push-state-v1`, a mesma para as abas e o service worker.
  Quem cria, registra ou remove a inscrição usa a mesma trava (Web Locks) e relê a escolha já com ela; desativar grava `off`
  antes de tudo, então uma sincronização ou renovação em andamento desiste. Cada tentativa de ligar ou desligar tem identidade, e
  a que falha só desfaz a própria mudança: volta ao último resultado que deu certo em qualquer aba (`settled`) e não mexe na
  inscrição que outra aba ativou.

## Tela (`/configuracoes/notificacoes`)

- Chave "Neste dispositivo" (a permissão só é pedida no clique), com o estado: Ativada, Desativada, Bloqueada no navegador ou
  Sem suporte, com o que fazer (sem HTTPS, iPhone/iPad fora da Tela de Início, navegador sem Web Push, ambiente de desenvolvimento).
- "Enviar notificação de teste" aparece mesmo com o Opex em foco. "Sair" não desativa as notificações do dispositivo.

## API (interna, sessão do dono)

| Rota | Uso |
|---|---|
| `GET /api/push` | Chave pública |
| `POST /api/push/subscriptions` | Registra ou confirma o dispositivo; devolve só `{ id }` |
| `DELETE /api/push/subscriptions/[deviceId]` | Desativa |
| `POST /api/push/test` | Envia o teste |
| `POST /api/push/viewing` | Mesa em foco no dispositivo (só o Safari usa) |

## Testes

`__tests__/features/agentic/attention.test.ts` e `attention-server.test.ts`, `__tests__/features/push/` (`safari-restart.test.ts` cobre as quedas do processo no envio e a resposta gravada por outro processo, e `connection.test.ts` a conexão, com TLS local de `__tests__/helpers/push-service.ts`) e
`__tests__/features/pwa/service-worker-push.test.ts`.

## Verificação pendente em aparelho

Com o Opex publicado em HTTPS: ativar e testar no Chrome (computador e Android) e no iPhone pela Tela de Início, com o app
fechado; clique na notificação com e sem janela aberta. No iPhone, acompanhar várias mesas em foco (sem aviso) e confirmar que o
aviso seguinte chega com o app fechado.
