# Módulo: Guia da entrega (`src/features/delivery-guide/`)

Aba **"Entregue (N)"** da mesa de desenvolvimento (OPE-282): para cada mudança perceptível da versão atual, **O que
mudou** (título), **Onde encontrar** (com o que é preciso ter antes), **Como conferir** (passos) e o **resultado
esperado**, com **Abrir na prévia** quando a rota foi confirmada. "Entregue" é a versão da mesa, não produção, e o
guia não comprova que alguém testou os passos (a tela diz isso no rodapé).

Quem escreve é um agente OpenCode **só de leitura**, em sessão própria. **Não é etapa**: não ocupa vaga, não publica na
Saída da IA, não muda `stage`/`runState`, não troca a aba em uso e nunca segura prévia, PR ou conclusão.

## Quando gera

`refreshDeliveryGuide` (`agentic/server/workflow.ts`, `runAfterResponse` + import dinâmico, sem `await` no fluxo):

| Ponto | Por quê |
|---|---|
| início de `building` | junto com "Subindo a prévia" |
| início de `opening_pr` | junto com "Abrindo o PR"; reaproveita o guia da mesma versão, pronto ou em geração |
| fim do build (`afterBuild`) | o agente pode ter corrigido o código durante o build |
| PR aberto, conflito resolvido e CI corrigido | o código pode ter mudado |
| versão do plugin publicada (`afterPluginImplementation`) | a mesa de plugin não passa por `building` |

Os pontos que **publicam** uma versão (fim do build, PR aberto, conflito, CI, plugin) somam 1 a `guideTicket` na mesma
gravação da publicação (`guideCheckPending`) e só depois disparam a conferência. Até ela terminar, o guia guardado
aparece como **versão anterior** e sem os botões: a prévia nova nunca abre com o caminho de um guia não conferido.

A mesa e o guia chegam à tela por consultas separadas, então os dois DTOs levam o número (`WorkbenchDto.guideTicket` e
`DeliveryGuideDto.ticket`). Mesa mais nova que a resposta do guia: `guideForWorkbench` a trata como versão anterior e a aba
relê até alcançar. O botão só aparece com os números **iguais**.

`ensureDeliveryGuide` nunca lança. A exclusão da mesa chama `cleanupDeliveryGuides` (aborta, exclui as sessões e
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

## Um guia por versão (`server/guides.ts`)

- Coleção `agentic_delivery_guides`, única por mesa + impressão digital; a mesa guarda só o ponteiro
  `deliveryGuide` `{ id, ticket, checkedAt, error }`. Guia novo **substitui** o anterior na tela (não acumula itens); voltar a
  uma versão antiga reaproveita o guia dela.
- Versão nova aborta a geração da anterior (`superseded`). Toda gravação exige o `runId` da execução: resposta
  atrasada é descartada.
- **Ordem entre processos** (`guideTicket`): cada conferência recebe o próximo número da mesa ANTES de ler o código, e
  só a de número mais alto grava o ponteiro. Quem perde a vez descarta a própria reserva, a não ser que uma conferência
  mais nova da mesma versão já a tenha **adotado** (o número gravado no guia avançou): nesse caso quem reservou executa,
  uma única vez. Conferência antiga também não reserva sobre um guia que uma mais nova já decidiu. O
  encerramento das outras gerações só alcança guias de números menores. A fila em memória só evita trabalho repetido.
- Falha: no máximo `DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS` (2) tentativas automáticas por versão. **Tentar novamente** (dono)
  não tem esse limite e é auditado (`DeliveryGuide`).
- Batimento no banco a cada 15 s; sem batimento por 90 s, aparece como **interrompida** e pode ser gerada de novo (a
  prévia do Opex usa o mesmo banco, então o mapa em memória não decide isso).
- Mesa em `finishing`/`done`: só o Tentar novamente. Usa a versão guardada se a última conferência deu certo; senão
  (ex.: OpenCode fora do ar antes da primeira reserva), a do PR, sem republicar nada. Sem PR, o worktree, só em `done` e
  se ele ficou; sem nenhum dos dois, não oferece o botão.

## Geração (`server/generate.ts`)

- Papel **"Guia da entrega"** (`guide`) do Agente Desenvolvedor: modelo, fallbacks e instruções na aba dele e na
  central. Sem modelo próprio, herda o do Pull Request (central, depois padrão). Fora do seletor de modelos da mesa.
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
- **Abrir na prévia** (`preview-link.ts`, `view-state.ts`): prévia saudável, guia da versão atual e caminho interno sem
  outro domínio, `//`, `..`, `/api` ou parâmetro. No plugin, o botão abre a tela dele e um aviso lembra de ligar a prévia.

## Tela

- Aba visível a partir de "Subindo a prévia" ou quando já existe guia. O número só aparece com o guia pronto.
- Estados: gerando, pronto, **versão anterior** (durante um ajuste, até a versão publicada ser conferida ou se isso falhar; sem botões),
  sem guia, falha/interrompida (Tentar novamente) e nenhuma mudança para conferir.
- Tempo real: o `agentic-updated` da mesa invalida `["agentic", "delivery-guide", workbenchId]`. Gerando ou conferindo,
  a aba também relê a cada 15 s: um processo que caiu não publica evento, e é a leitura que o mostra como interrompido.

## API

`GET /api/agentic/workbenches/[id]/delivery-guide` lê o guia; `POST` gera ou tenta novamente (409
`DELIVERY_GUIDE_UNAVAILABLE` quando já está gerando ou a etapa não permite).

## Testes

`__tests__/features/delivery-guide/`: `rules` (resposta, rota, permissões, aba e papel), `revision` (git real em pasta
temporária), `guides` (reaproveitamento, atraso, falhas, reinício, exclusão, conferências em processos diferentes, versão pelo PR), `useDeliveryGuide` (releitura) e `DeliveryGuideTab`. Os disparos são
conferidos nos testes da mesa (`workflow-build-logs`, `-flow-mode`, `-pr-ci`, `-pr-conflicts`, `-plugin-flow`,
`-deletion`) e a aba em `WorkbenchView`. Nos demais testes o gancho é simulado em `__tests__/setup.ts`.
