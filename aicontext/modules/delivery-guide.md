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

`ensureDeliveryGuide` nunca lança. A exclusão da mesa chama `cleanupDeliveryGuides` (aborta, exclui as sessões e
apaga os guias).

## Versão do código (`server/revision.ts`)

- Impressão digital do diff contra o merge-base com a base da mesa (`origin/<baseBranch>`; no plugin, a branch base
  dele), com os arquivos ainda não commitados, por índice temporário do git e `git patch-id --verbatim`. Não muda com o
  commit nem com o merge da base sem conflito; muda com qualquer alteração, inclusive só de indentação. Não toca nos
  arquivos, no índice nem na branch. O backup da prévia fica de fora.
- O agente lê a **árvore congelada** dessa versão (`git show`/`diff`/`grep` pelo hash), então commits durante a leitura
  não mudam o que ele vê.
- Diff vazio: estado `empty`, sem chamar o agente.

## Um guia por versão (`server/guides.ts`)

- Coleção `agentic_delivery_guides`, única por mesa + impressão digital; a mesa guarda só o ponteiro
  `deliveryGuide` `{ id, checkedAt, error }`. Guia novo **substitui** o anterior na tela (não acumula itens); voltar a
  uma versão antiga reaproveita o guia dela.
- Versão nova aborta a geração da anterior (`superseded`). Toda gravação exige o `runId` da execução: resposta
  atrasada é descartada.
- Falha: no máximo `DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS` (2) tentativas automáticas por versão. **Tentar novamente** (dono)
  não tem esse limite e é auditado (`DeliveryGuide`).
- Batimento no banco a cada 15 s; sem batimento por 90 s, aparece como **interrompida** e pode ser gerada de novo (a
  prévia do Opex usa o mesmo banco, então o mapa em memória não decide isso).
- Mesa em `finishing`/`done`: só o Tentar novamente, pela versão guardada (o worktree pode ter saído).

## Geração (`server/generate.ts`)

- Papel **"Guia da entrega"** (`guide`) do Agente Desenvolvedor: modelo, fallbacks e instruções na aba dele e na
  central. Sem modelo próprio, herda o do Pull Request (central, depois padrão). Fora do seletor de modelos da mesa.
- `runAgentTurn` + modelos de fallback, prazo de 10 min, consumo com origem `delivery-guide`. A sessão é excluída no
  fim; a que falhar fica em `sessions` e sai na próxima geração ou na exclusão da mesa.
- **Permissões** (`permission-policy.ts`): só `git show`, `diff`, `grep`, `ls-tree` e `log`, um comando por pedido.
  Redirecionamento, comando composto, substituição, opção que grava ou executa, `diff` fora do repositório, edição e
  subagente são recusados **com mensagem** (recusa sem mensagem interrompe o turno no OpenCode 2.x).
- **Conferência no servidor** (`server/check.ts`): cada nome de botão, aba ou menu é procurado na árvore congelada
  (fora de documentação e testes) e a rota precisa bater com o arquivo de página ou estar declarada no arquivo citado.
  Nome não encontrado, ou texto que cita arquivo ou commit, gera **um** pedido de correção; o que restar aparece como
  "Não confirmado no código" e perde o botão.
- **Abrir na prévia** (`preview-link.ts`, `view-state.ts`): prévia saudável, guia da versão atual e caminho interno sem
  outro domínio, `//`, `..`, `/api` ou parâmetro. No plugin, o botão abre a tela dele e um aviso lembra de ligar a prévia.

## Tela

- Aba visível a partir de "Subindo a prévia" ou quando já existe guia. O número só aparece com o guia pronto.
- Estados: gerando, pronto, **versão anterior** (durante um ajuste, ou se a versão não pôde ser conferida; sem botões),
  sem guia, falha/interrompida (Tentar novamente) e nenhuma mudança para conferir.
- Tempo real: o `agentic-updated` da mesa invalida `["agentic", "delivery-guide", workbenchId]`.

## API

`GET /api/agentic/workbenches/[id]/delivery-guide` lê o guia; `POST` gera ou tenta novamente (409
`DELIVERY_GUIDE_UNAVAILABLE` quando já está gerando ou a etapa não permite).

## Testes

`__tests__/features/delivery-guide/`: `rules` (resposta, rota, permissões, aba e papel), `revision` (git real em pasta
temporária), `guides` (reaproveitamento, atraso, falhas, reinício, exclusão) e `DeliveryGuideTab`. Os disparos são
conferidos nos testes da mesa (`workflow-build-logs`, `-flow-mode`, `-pr-ci`, `-pr-conflicts`, `-plugin-flow`,
`-deletion`) e a aba em `WorkbenchView`. Nos demais testes o gancho é simulado em `__tests__/setup.ts`.
