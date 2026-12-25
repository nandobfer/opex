# Módulo: Guia da entrega (`src/features/delivery-guide/`)

Aba **"Entregue (N)"** da mesa de desenvolvimento (OPE-282): para cada mudança perceptível da versão atual, **O que
mudou** (título), **Onde encontrar** (com o que é preciso ter antes), **Como conferir** (passos) e o **resultado
esperado**, com **Abrir na prévia** quando a rota foi confirmada. "Entregue" é a versão da mesa, não produção, e o
guia não comprova que alguém testou os passos (a tela diz isso no rodapé).

Quem escreve é um agente OpenCode **só de leitura**, em sessão própria. **Não é etapa**: não ocupa vaga, não publica na
Saída da IA, não muda `stage`/`runState`, não troca a aba em uso e nunca segura prévia, PR ou conclusão.

## Quando gera: uma execução automática por mesa (OPE-285)

O agente roda sozinho **no máximo uma vez na vida da mesa**, no primeiro início de entrega. Depois disso, só o clique do
dono (**Gerar guia**, **Gerar novamente**, **Tentar novamente**) o chama outra vez. Os outros pontos apenas **conferem** se o
guia ainda é o da versão atual: leem o git, sem abrir sessão de agente nem gastar tokens.

| Ponto (`agentic/server/workflow.ts`) | Chamada | O que faz |
|---|---|---|
| início de `building` e de `opening_pr` | `ensureDeliveryGuide` | gera na primeira vez da mesa; depois só confere |
| versão do plugin publicada (`afterPluginImplementation`) | `ensureDeliveryGuide` | idem (a mesa de plugin não passa por `building`) |
| fim do build (`afterBuild`), PR aberto, conflito resolvido e CI corrigido | `checkDeliveryGuide` | só confere: não há caminho dela até o agente |

Os dois rodam por `runAfterResponse` + import dinâmico, sem `await` no fluxo, e nunca lançam.

- **`guideAutoRun`** `{ at, error }` na mesa é a execução automática **já gasta**. Uma única gravação condicional a reserva
  (`guideAutoRun: null` e `deliveryGuide.id: null`), então vale entre processos e reinícios. Ela é gasta **antes** de ler o
  código e **nunca volta**: falha, interrupção, OpenCode fora do ar, diff vazio, ajuste pedido, reconexão, "Tentar
  novamente" da mesa ou reabertura não liberam outra. Mesa que já tinha guia antes da OPE-285 conta como gasta.
- Falha antes de criar o guia (ex.: git fora do ar) fica em `guideAutoRun.error`, e a aba mostra o motivo com Tentar
  novamente. Sem erro e sem guia depois do prazo da conferência, aparece como interrompida.
- Uma conferência mais nova (o fim de um build rápido) não cancela a execução automática que ainda lia o código.

Os pontos que **publicam** uma versão (fim do build, PR aberto, conflito, CI, plugin) somam 1 a `guideTicket` na mesma
gravação da publicação (`guideCheckPending`) e só depois disparam a conferência. Até ela terminar, o guia guardado
aparece como **versão anterior** e sem os botões: a prévia nova nunca abre com o caminho de um guia não conferido.

**Versão da prévia**: a versão do código que a prévia no ar executa, gravada só com prova. Nenhuma leitura
antecede o build nem a compilação, entra no job do build, gasta o prazo dele ou muda o resultado (`agentic/server/preview-version.ts`,
prazo de 10 s). Depois do build ela roda em segundo plano (`trackPreviewVersion` em `workflow.ts`): a mesa vai para a prévia ou para o
PR sem esperar, e os links aparecem quando a versão chega. `previewVersionFor` guarda o job do último build: começar outro build apaga
a versão, e só a leitura pedida por ele grava. Se o app cair com a mesa já na prévia e a leitura em curso, a versão fica desconhecida
até o próximo build.

- **Build local** (`previewFingerprint` na mesa): depois do exit 0, congela a árvore do worktree e confere que nada nele mudou
  desde o início do job, pela data de mudança (ctime) dos arquivos e pastas contra a do `cmd.sh`, que o host grava uma vez só, logo
  antes de o comando começar. Parado desde então, o worktree é o que o Docker leu. Comparar duas leituras não bastaria: ambas podem
  vir depois de o Docker já ter lido o código. O que o git ignora também conta, porque o Docker pode copiá-lo para a imagem (ex.: um
  manifesto gerado), assim como o `.git` de um checkout aninhado (uma tag nova dele basta). Qualquer mudança, mesmo desfeita, deixa a prévia sem versão. Vale também na retomada, enquanto o job está no
  host: a leitura o descarta ao terminar (limpeza em `modules/agentic-dev.md`, "Retomada").
- **GitHub Action** (`previewFingerprint`): a versão do commit que o script confirmou ter publicado (`assertRemotePreview`).
- **Plugin** (`plugin.previewTree`): a árvore do git das fontes gravadas com a compilação publicada, calculada sem o host
  (`server/git-tree.ts`). A versão do plugin guarda só caminho e conteúdo, então o guia lê a pasta de trabalho pela mesma regra,
  sem a permissão de execução (`plainFiles` em `server/revision.ts`).

O código pode mudar sem a prévia ser refeita (ex.: corrigido ao abrir o PR): o guia
gerado depois é o da versão atual, mas `DeliveryGuideDto.onPreview` fica falso e **Abrir na prévia** não aparece. Sem a
versão registrada, a prévia segue, a mesa avisa e os links ficam de fora; o mesmo vale para prévias anteriores a este campo.

A mesa e o guia chegam à tela por consultas separadas, então os dois DTOs levam o número (`WorkbenchDto.guideTicket` e
`DeliveryGuideDto.ticket`). Mesa mais nova que a resposta do guia: `guideForWorkbench` a trata como versão anterior e a aba
relê até alcançar. O botão só aparece com os números **iguais**.

A exclusão da mesa chama `cleanupDeliveryGuides` (aborta, exclui as sessões e
apaga os guias).

## Versão do código (`server/revision.ts`)

- Impressão digital do diff contra o merge-base com a base da mesa (`origin/<baseBranch>`; no plugin, a branch base
  dele), com os arquivos ainda não commitados, por índice temporário do git e `git patch-id --verbatim`. Não muda com o
  commit nem com o merge da base sem conflito; muda com qualquer alteração, inclusive só de indentação. Não toca nos
  arquivos, no índice nem na branch. O backup da prévia fica de fora.
- **A partir do PR** (`readPublishedRevision`): com a mesa encerrada, a mesma impressão digital sai de
  `refs/pull/N/head`, que o GitHub guarda sem a branch e sem o worktree. Mergeado, a base é a de antes do merge (1º pai
  de `mergeCommitSha`; vale para merge commit e squash). Só baixa objetos: não cria nem move referência.
- O agente lê a **árvore congelada** dessa versão (`git show`/`diff`/`grep` pelo hash), então commits durante a leitura
  não mudam o que ele vê.
- Diff vazio: estado `empty`, sem chamar o agente.

## Guia e versão conferida (`server/guides.ts`)

- Coleção `agentic_delivery_guides`, única por mesa + impressão digital. A mesa guarda a referência `deliveryGuide`
  `{ id, request, ticket, checkedAt, error, version }`, com dois donos:
  - a **conferência** grava `ticket`, `checkedAt`, `error` e `version` (impressão digital, árvore e base), só se ainda for a
    mais nova. Nunca troca `id` nem encerra uma geração;
  - a **geração** (automática ou manual) grava `id` e `request` (o número do pedido), e só se nenhum pedido de número maior já
    os gravou. Vale o pedido mais novo em qualquer ordem de gravação; uma conferência sozinha não conta como pedido.
- **Versão anterior** (`isPreviousGuide`): a impressão digital do guia difere da `version` conferida, ou a conferência está
  pendente ou falhou, ou a mesa está numa etapa de ajuste. Se o código volta a ser o do guia, ele volta a valer. Código que
  muda durante a geração faz o guia nascer como versão anterior. Referência sem `version` (anterior à OPE-285) é tratada
  como a da versão do guia, até a próxima conferência.
- **Geração manual** (auditada, `DeliveryGuide`): disponível com o guia de versão anterior, incompleto, com falha,
  interrompido ou inexistente. Confere a versão de novo e, se ela já tem guia completo ou em geração, reaproveita sem chamar o
  agente. O guia novo substitui o anterior na tela, e só ela encerra a geração de outra versão (`superseded`).
- Toda gravação da geração exige o `runId` da execução: resposta atrasada é descartada.
- **Ordem entre processos** (`guideTicket`): cada conferência recebe o próximo número da mesa ANTES de ler o código. Duas
  gerações disputando a mesma mesa: quem perde o `id` descarta a própria reserva, a não ser que a outra já a tenha
  **adotado** (mesma versão, o número gravado no guia avançou). Nesse caso quem reservou executa, uma única vez. O pedido
  manual descartado responde 409 `DELIVERY_GUIDE_SUPERSEDED`, a não ser que o guia que ficou seja o mesmo que ele pediu.
- Batimento no banco a cada 15 s; sem batimento por 90 s, aparece como **interrompida** e pode ser gerada de novo (a
  prévia do Opex usa o mesmo banco, então o mapa em memória não decide isso).
- Mesa em `finishing`/`done`: só o Tentar novamente. Usa a `version` guardada se a última conferência deu certo; senão
  (ex.: OpenCode fora do ar antes da primeira reserva), a do PR, sem republicar nada. Sem PR, o worktree, só em `done` e
  se ele ficou; sem nenhum dos dois, não oferece o botão.
- **Plugin em `finishing`/`done`**: a consolidação remove a pasta de trabalho, que era o repositório. A geração remonta um
  repositório **temporário** com a última versão da mesa (`PluginVersion`) e as fontes de partida dela: a versão base ou, no plugin novo,
  a cópia do esqueleto guardada na mesa (`plugin.baseFiles`), que não muda se o plugin for renomeado
  (`restorePluginRepository`, em `agentic/server/plugin-workflow.ts`): mesma árvore e mesma impressão digital. Ele é removido
  ao terminar, com ou sem geração; o que sobrar de um processo que caiu sai na próxima remontagem, depois de uma hora. Sem
  a versão ou as fontes de partida guardadas, não oferece o botão.

## Geração (`server/generate.ts`)

- Papel **"Guia da entrega"** (`guide`) do Agente Desenvolvedor: modelo, fallbacks e instruções na aba dele e na
  central. Sem modelo próprio, herda o do Pull Request (central, depois padrão). Fora do seletor de modelos da mesa.
- O pedido é que a única resposta cubra o diff inteiro: detalhes que se conferem juntos no mesmo item, mudanças distintas em
  itens separados, até 30. `parse.ts` só descarta repetição **idêntica**: título igual com outro conteúdo é outra mudança.
- `runAgentTurn` + modelos de fallback, prazo de 10 min, consumo com origem `delivery-guide`. A sessão é excluída no
  fim; a que falhar fica em `sessions` e sai na próxima geração ou na exclusão da mesa.
- **Permissões** (`permission-policy.ts`): só `git show`, `diff`, `grep` e `ls-tree`, um comando por pedido, com opções
  de uma lista fixa e **presos à árvore ou à base reservadas** pelo identificador completo (`diff` só de base para
  árvore). Comando sem versão ou com outra leria o checkout ativo e é recusado, assim como redirecionamento, comando
  composto, substituição, opção que grava ou executa, edição e subagente. Toda recusa vai **com mensagem**
  (sem ela, o OpenCode 2.x interrompe o turno).
- **Conferência no servidor** (`server/check.ts`): cada nome de botão, aba ou menu é procurado na árvore congelada
  (fora de documentação e testes) e a rota precisa bater com o arquivo de página ou estar declarada no arquivo citado.
  Nome não encontrado, ou texto que cita arquivo ou commit, gera **um** pedido de correção. A mudança que ainda citar nome
  inexistente, em `controls` ou ainda nas instruções (`rejectedStillCited`: onde encontrar, pré-requisitos e passos),
  **sai da lista** e conta em `omitted`: a aba mostra "Guia incompleto" com Tentar novamente (se a nova
  tentativa falhar, os itens válidos continuam). Sem nenhuma mudança válida, é falha.
  - Nas instruções, o nome recusado conta como citação **por padrão**, com qualquer verbo antes ("localize", "role até").
    Só não conta em texto corrido, em minúsculas e sem aspas: depois de palavra que sempre pede um verbo ("sem", "deve",
    "antes de"...) ou de "para"/"ao" quando abrem a frase ou completam o uso de um controle **confirmado** ("Clique em
    Aplicar para salvar alterações"). "Vá direto para..." é direção e conta. Também não conta dentro de um controle
    confirmado de nome maior.
  - Mesmo em texto corrido, a instrução precisa **dizer qual controle usar**. "Para X, ..." exige um controle confirmado (ou
    uma tecla que o passo mande acionar: "pressione Escape") na frase ou nos passos seguintes; "ao lado de Aplicar" só
    localiza e "sem usar Aplicar" descarta, então não servem. A tecla nunca é antecedente de pronome.
    O X de fechar só vale como controle com a prova de que **a tela citada** o desenha (`server/close-icon.ts`): o agente informa
    em `closeIcon` o caminho de componentes, da tela até o que desenha o X, e o servidor confere cada elo (declaração, uso no
    trecho do componente e import direto) e o "Close"/"Fechar" junto do ícone. X de outra tela, de outro componente do mesmo
    arquivo ou só do componente compartilhado (`ui/`) não serve; import por barril ou `lazy` não é seguido e conta como sem prova.
    O texto precisa dizer de qual parte é o X, pelo título dela na tela e entre aspas ("toque no X da folha “Mais ações”"), em toda
    menção; o servidor confere que esse título é passado à parte que tem o X (`title="..."`) ou está num cabeçalho dentro dela. Título
    montado em execução (`Fork ${fork.number}`) vale só com a parte fixa ("Fork") ou preenchido com um valor que o código
    comprova: número, reconhecido pelo nome do campo ("Fork 2"), ou um dos textos escritos na própria expressão. O título
    citado precisa ter alguma palavra que identifique a parte: só número ("42", "3 de 5") é recusado. Outro texto
    ("Fork Configurações") é recusado, assim como nome vindo dos dados ("Editar agente opex": cita-se "Editar agente") e título que
    vem só deles. "O X
    no canto da linha" fica sem prova. E o X só é alternativa a um nome recusado que seja de fechar ("Fechar painel"), não a
    "Cancelar edição". O servidor não confere o efeito do clique.
    "Não pressione Escape para X" exige que o mesmo passo ou um seguinte mande usar outra tecla ou controle confirmado. "Selecione-o", "clique nele",
    "use esse botão" e "a opção correspondente" retomam o controle confirmado citado antes, no mesmo passo; sem ele, remetem
    ao nome recusado e contam. O lugar da ação ("neste campo") não muda nada.
  - Na dúvida a mudança sai, e o dono ainda pode tentar novamente. Espaços repetidos já chegam unidos (`schemas.ts`).
- **Abrir na prévia** (`preview-link.ts`, `view-state.ts`): prévia saudável, executando a mesma versão do guia, guia da versão atual e caminho interno sem
  outro domínio, `//`, `..`, `/api` ou parâmetro. No plugin, o botão abre a tela dele e um aviso lembra de ligar a prévia.

## Tela

- Aba visível a partir de "Subindo a prévia" ou quando já existe guia. O número só aparece com o guia pronto.
- Estados: gerando (só com o agente em execução ou para começar), pronto, **versão anterior** (itens visíveis, sem Abrir na
  prévia, com o motivo e **Gerar novamente** quando a etapa permite), sem guia, falha/interrompida (Tentar novamente) e nenhuma
  mudança para conferir.
- Tempo real: o `agentic-updated` da mesa invalida `["agentic", "delivery-guide", workbenchId]`. Gerando ou conferindo,
  a aba também relê a cada 15 s: um processo que caiu não publica evento, e é a leitura que o mostra como interrompido.

## API

`GET /api/agentic/workbenches/[id]/delivery-guide` lê o guia; `POST` gera ou tenta novamente (409
`DELIVERY_GUIDE_UNAVAILABLE` quando já está gerando ou a etapa não permite; 409 `DELIVERY_GUIDE_SUPERSEDED` quando um
pedido mais recente assumiu a mesa).

## Testes

`__tests__/features/delivery-guide/`: `rules` (resposta, rota, permissões, aba e papel), `revision` (git real em pasta
temporária), `guides` (execução única, conferência sem agente, geração manual, atraso, falhas, reinício, exclusão, conferências em processos diferentes, versão pelo PR, versão da prévia, plugin sem a pasta), `plugin-restore`
(repositório do plugin remontado, com git real), `useDeliveryGuide` (releitura) e `DeliveryGuideTab`. `__tests__/features/agentic/workflow-delivery-guide`
usa o fluxo real da mesa com o guia real e conta as execuções pelas sessões de agente criadas. Os disparos também são
conferidos nos testes da mesa (`workflow-build-logs`, `-flow-mode`, `-pr-ci`, `-pr-conflicts`, `-plugin-flow`,
`-deletion`) e a aba em `WorkbenchView`. Nos demais testes o gancho é simulado em `__tests__/setup.ts`.
