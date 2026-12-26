# AGENTS.md

Guia normativo para qualquer IA que trabalhe neste repositório.

O **Opex** é um app Next.js **de uso pessoal**: um único **dono**, protegido por um login com
credenciais do `.env` (`ADMIN_USER`/`ADMIN_EMAIL`/`ADMIN_PASSWORD`) e que pode ser publicado na
internet. É a **fonte de verdade** das suas tarefas: gerenciar tarefas, apontar horas e automatizar o
desenvolvimento, com um módulo de **Integrações** para configurar serviços e guardar credenciais. O
app também hospeda o **portal do cliente** de Orçamentos (`/cliente`), onde existem **usuários**
(login por URL ou username/email). O core (tema, componentes, layout, integrações, Pusher, crons) foi
copiado do CRM Marketing Campanhas (`~/code/crm-marketing-campanhas`, branch `dev`).

## 1. Ordem obrigatória de leitura

Antes de implementar, leia nesta ordem:

1. `aicontext/README.md`
2. `aicontext/use-sempre-que-desenvolver.md`
3. `aicontext/use-diretrizes-do-projeto.md` quando houver decisão técnica ou arquitetural envolvida
4. O guia específico da tarefa:
   - Módulos: `aicontext/modules/*.md`
   - UI, tema, componentes e animações: `aicontext/use-para-atualizar-tema-e-componentes-ui.md`
   - Tempo real: seção 3, "Tempo real (Pusher)"

## 2. Regras não negociáveis

**Mesas com verificação remota (OPE-287):** esta regra prevalece sobre as orientações gerais abaixo. Suíte e TypeScript ficam no GitHub Actions. No servidor rode apenas arquivos individuais de teste criados ou corrigidos nesta tarefa, por caminho explícito. Sem pastas, `related`, `--changed` ou typecheck do projeto. Faça commit local ao concluir a implementação; o Opex publica a branch.

- Use TypeScript estrito. Evite `any`; não use `@ts-ignore` sem justificativa explícita.
- Mantenha separação de responsabilidades:
  - `src/app`: rotas, páginas, layouts e handlers do Next.js
  - `src/features`: regras e fluxos de negócio
  - `src/lib`: infraestrutura compartilhada (banco, logger, Pusher, integrações, constantes)
  - `src/components`: UI genérica e reutilizável
- **Login do dono por credenciais do `.env`** (`ADMIN_USER`/`ADMIN_EMAIL`/`ADMIN_PASSWORD`, sessão
assinada por `AUTH_SECRET`; ver `aicontext/modules/auth.md`). O app do dono **não** tem cadastro,
cargos, `companyId`, slug nem guardas de permissão. Toda ação do dono é do usuário local
(`getLocalUser()` de `src/lib/local-user.ts`). **Usuários existem apenas no portal do cliente** de
Orçamentos (flag `admin` por vínculo, senha scrypt); não introduza perfis/permissões no app do dono
sem pedido explícito.
- **O app só pode ser exposto à internet atrás do login** (dono ou usuário de cliente). Outros
  sistemas acessam endpoints públicos por **token de sistema** (Integrações › API interna).
- Credenciais de serviços externos (ex.: token do GitHub, chaves dos provedores de IA) ficam como
  **campo privado da integração** (cifrado no banco); nunca no código ou em `.env` versionado. No
  navegador, o valor só aparece pelo "Visualizar" explícito do dono no campo privado da central (buscado
  na hora, fora de cache, auditado como `REVELAR_SEGREDO`; OPE-223). O mesmo vale para a senha, a chave privada e a
  passphrase dos servidores dos ambientes (Ambientes › Servidores, OPE-241: cifradas no banco, "Visualizar" auditado).
- **Configuração de integrações só pela tela `/integracoes`**: integração ou campo novo **não**
  declara `env` nem ganha variável no `.env`/`.env.example` (o `env` legado existe só nas
  integrações herdadas do CRM).
- **Tema escuro fixo com primária `#8000FF`**: cores só por tokens (`bg-primary`, `text-foreground`,
  `bg-sidebar`...), nunca valores hardcoded nem `bg-*-100` sem variante escura.
- **A experiência do usuário é prioridade.** Toda transição de estado perceptível deve ser
  animada quando adequado, **sempre com Framer Motion** (seção 3).
- Dados exibidos que mudam no servidor atualizam em **tempo real via Pusher**, com eventos
  disparados só pelo servidor em canais privados (seção 3, "Tempo real").
- A seção 5 é a stack adotada. Novas bibliotecas podem entrar quando necessárias, mas não
  adicione uma que duplique a função de outra já adotada (animação, toast, ícones, datas,
  drag-and-drop, formulários, gráficos ou tempo real).
- Operações relevantes preservam auditoria (`recordAudit`) e logging estruturado (Pino).
- Mensagens para usuário, erros acionáveis e estados vazios devem estar em pt-BR.
- Nunca execute comandos de build (`pnpm build`, `pnpm run build`, `next build` ou equivalentes)
  sem solicitação explícita do usuário. Valide normalmente com TypeScript (`npx tsc --noEmit`), oxlint (`pnpm lint`) e Vitest.
- **Nunca execute a suíte completa de testes sem solicitação explícita do usuário.** Ao
  desenvolver, execute apenas os testes específicos do código afetado, selecionando explicitamente
  os arquivos e/ou casos pertinentes; não rode comandos de testes sem filtro.
- Não use filas (BullMQ), Valkey/Redis nem workers dedicados. Trabalho periódico é rotina do
  agendador interno (Integrações › Crons: `setInterval` no `instrumentation.ts`).
- O projeto é um app Next.js único com pnpm. Não transforme o repositório em monorepo.
- Scripts avulsos rodam com `npx tsx`; não adicione scripts customizados ao `package.json` (só os
  padrão: `dev`, `build`, `start`, `lint`, `test`).
- **Toda tarefa de desenvolvimento segue o fluxo obrigatório da seção 4**: implementar →
  documentar em `aicontext/` → cobrir com testes Vitest. Não encerre uma tarefa com testes ou
  documentação pendentes sem justificativa explícita.

## 3. Padrões operacionais

### Referência: CRM Marketing Campanhas (`~/code/crm-marketing-campanhas`)

- É a origem do core deste app. Componentes, hooks e padrões que ainda não foram copiados (ex.:
  gráficos do dashboard, importação de planilha) podem ser **lidos e copiados** (e adaptados).
- **Nunca importe** arquivos de lá nem altere aquele repositório a partir daqui.
- Ao copiar, adapte: sem `companyId`/slug, sem Clerk/permissões, tema escuro por tokens.

### APIs

- Rotas ficam em `src/app/api`, com `withRoute` (`src/lib/api/route.ts`) e `DomainError` para
  erros de regra.
- Valide payloads com Zod (`parseBody`).
- Retorne respostas padronizadas compatíveis com `ApiResponse` ou `PaginatedResponse`.
- Em código cliente, use o axios do projeto (`baseURL: '/api'`) e chame endpoints **sem**
  prefixar `/api` (`api.get('/integrations')`, nunca `api.get('/api/integrations')`).
- Consumo no cliente passa por hooks com TanStack Query; nada de `fetch` solto em componente.

### API pública por token — documentação OpenAPI obrigatória

- Endpoint público é a rota autenticada **apenas por token de sistema** (`requireApiToken`),
  consumível por outros sistemas (ex.: `GET /api/v1/whoami`).
- **Sempre que criar, alterar ou remover um endpoint público**, atualize no mesmo commit a
  especificação OpenAPI (`src/features/public-api/openapi/spec.ts`) e `PUBLIC_TOKEN_ROUTES`:
  caminho, parâmetros, corpo, respostas por status, exemplos e esquema de segurança.
- Todo endpoint público declara o **escopo** exigido em `PUBLIC_TOKEN_ROUTES`
  (`src/features/public-api/routes.ts`; `null` = qualquer token válido) e chama
  `requireApiToken(req, { scope: publicRouteScope(path) })` (403 `INSUFFICIENT_SCOPE`); a especificação
  documenta o escopo e o 403 (`tokenOperationSecurity`). Catálogo de escopos em
  `aicontext/modules/integrations.md`, "API interna".
- Corpos e respostas vêm dos mesmos schemas Zod usados pela rota; nunca duplique o contrato à mão
  quando existir schema.
- O servidor MCP do Agente Maddox (`/api/maddox/mcp/{owner|portal}`) também está na especificação,
  gerado do mesmo catálogo do `tools/list` (`maddoxMcpDocsCatalog`, `openapi/maddox-mcp.ts`):
  ferramenta nova ou alterada aparece sozinha, sem editar a especificação.

### UI e frontend

- Prefira componentes Shadcn/Radix já disponíveis; crie wrappers por composição em vez de
  reescrever componentes.
- Não coloque regra de negócio complexa dentro de componentes. Extraia lógica para hooks
  (`use*`), serviços ou utilitários da feature.
- Componentes devem ter responsabilidade única e até ~200 linhas; ao se aproximar, decomponha.
- Mantenha responsividade, loading (skeleton), vazio (ícone + texto + ação), erro (com tentar
  novamente) e confirmação explícita em ações críticas (excluir, revogar, parar timer).
- Telas de listagem usam o kit de `src/components/list` (`CadastroHeader`, `ListFilters`,
  `CadastroTableCard`, `TableAction`...).
- **Em listas, o nome do item é o link para a página dele** (`ItemNameLink` de `src/components/list`):
  sem ícone/botão de "abrir" ou "visualizar" (decisão do dono, OPE-172).
- **Escolha numa lista de opções usa o `SearchPicker`, com busca** (`CadastroSearchPicker` nos filtros de
  lista, com seleção múltipla e árvore): nunca `Select` cru nem multiselect sem busca. Exceção: escolha
  única numa lista pequena e fixa usa `OptionTabs` (decisão do dono, OPE-172).
- **Skeleton acompanha a interface**: toda alteração visual numa tela ou bloco (layout, largura,
  altura, colunas, estrutura de cards ou linhas) atualiza **no mesmo commit** o skeleton de
  carregamento correspondente, para que ele continue com as dimensões e a estrutura do resultado
  final. Quando possível, o skeleton reaproveita as mesmas constantes de classe do componente real
  (ex.: `src/features/tasks/components/board-layout.ts`).
- Campos de filtro (busca, selects, multiselects, período, switches e o botão Limpar) usam o
  **fundo do card** (`bg-transparent`), nunca o fundo escuro do botão `outline` (`bg-background`).
- Formulários usam react-hook-form + `zodResolver` com **o mesmo schema Zod da API**, validação em
  tempo real e mensagens pt-BR.
- **Campos de formulário ocupam toda a largura disponível**: nenhum campo, seletor ou grupo termina
  antes do fim da linha (sem `max-w-*`/`w-[...]` em campo). Em grades de 2 colunas, o último campo
  sozinho ocupa a linha inteira (`FORM_GRID` de `src/components/ui/form-grid.ts`). Escolha única
  numa lista pequena usa `OptionTabs`. Detalhes em
  `aicontext/use-para-atualizar-tema-e-componentes-ui.md`, "Formulários".
- Feedback de ação usa toasts do **sonner**. Ícones apenas do **lucide-react**. Datas com
  **date-fns** (locale pt-BR).
- Listas com mais de 50 itens usam virtualização (**TanStack Virtual**). Busca local tolerante a
  erro de digitação usa **fuse.js**.
- Filtros de listas ficam na URL (`useUrlFilters`) **ou**, quando devem persistir indefinidamente
  (ex.: Tarefas), no `localStorage` com `usePersistentState` (chave versionada + schema Zod).
- Recursos fora do escopo que aparecem na interface são marcados "Em desenvolvimento", sem dados
  simulados nem controles que pareçam funcionar.
- Novo item de menu: entrada em `APP_NAV` (`src/features/layout/navigation.ts`) + página em
  `src/app/(app)/`.
- Use `"use client"` só quando houver interatividade; prefira Server Components para leitura.

### Experiência do usuário e animações (Framer Motion)

- **Anime sempre que for adequado, e sempre com Framer Motion** (`framer-motion`):
  - entrada/saída de elementos, diálogos, drawers, popovers e toasts (`AnimatePresence`);
  - troca de abas e de etapas de assistentes (`AnimatePresence mode="wait"`);
  - listas que ganham, perdem ou reordenam itens;
  - feedback de sucesso, erro e carregamento de ações;
  - números e contadores que mudam (`AnimatedNumber`), inclusive o cronômetro de horas;
  - reordenação por arrastar (`Reorder` ou dnd-kit + `motion`).
- Não anime com CSS/JS manual nem com outra biblioteca quando o Framer Motion atende. Transições
  triviais de hover/foco podem usar classes Tailwind.
- **Exceção — gráficos:** o desenho das séries usa a animação interna do recharts, desligada com
  movimento reduzido. Blocos e cards ao redor continuam com Framer Motion.
- **Exceção — fundo da tela de login:** o campo de partículas usa **tsParticles** (`@tsparticles/react`
  + `@tsparticles/slim`, receita "links"), fora do escopo do Framer Motion (canvas). Ver
  `aicontext/modules/auth.md`. No restante da UI a animação continua só com Framer Motion.
- Animações são curtas (≈150–300 ms), não bloqueiam a interação nem atrasam dados e respeitam
  `prefers-reduced-motion` (`useReducedMotion`/`MotionConfig reducedMotion="user"`).
- Mutações com efeito visual imediato (iniciar/parar timer, mover tarefa) usam **resposta
  otimista** (TanStack Query) com **reversão animada** e toast em caso de falha.
- Cuidados herdados:
  - use `layout`/`layoutId` com parcimônia e teste a tela: em páginas com muitos elementos ou
    portais já causaram tela em branco;
  - nos testes Vitest, faça mock de `framer-motion` (`__tests__/helpers/framer-motion.tsx`).

### Tempo real (Pusher)

- `pusher` no servidor e `pusher-js` no cliente, configurados na integração Pusher (banco → `.env`).
  Compatível com Soketi (modo "Host próprio").
- Eventos são disparados **somente pelo servidor**, depois da mutação persistida e da auditoria
  (`publishAppEvent` de `src/lib/pusher/channels.ts`). O cliente nunca publica eventos.
- Canais **privados** conhecidos: `private-app` (dados das telas), `private-integration-{id}`
  (debug/status das integrações) e `private-plugin-{pluginId}` (debug dos plugins) — só o dono —,
  `private-client-{clientId}` (portal do cliente),
  `private-repo-recents-{ator}` (histórico do próprio ator) e `private-opex-{clientId}-{userId}`
  (Agente Opex de um usuário no portal). Canal novo exige regra em
  `src/lib/pusher/channel-auth.ts`.
- **Espaço de nomes por instância (OPE-226):** as instâncias dividem o mesmo Soketi, então o nome
  físico de todo canal é `private-<ns>.<resto>` (`ns` do nome do banco). Os nomes acima são os lógicos:
  publique só por `publishToChannels`/`publishAppEvent`/`publishClientEvent` ou pelo `realtime` da
  central, e assine só por `acquireChannel`/`releaseChannel`; nunca chame `trigger`/`subscribe` direto
  (ver `aicontext/modules/integrations.md`, "Pusher").
- Agente Opex: `opex-session-updated` / `opex-session-deleted` em `private-app` (dono) ou no canal
  `private-opex-{clientId}-{userId}` (payload `{ id }`); a resposta ao vivo do chat vai por NDJSON
  (`GET /api/opex/sessions/[id]/stream`), não pelo Pusher. MCPs do agente: `opex-mcp-updated`
  (`{ id }`) em `private-app`. Skills do agente (OPE-153): `opex-skills-updated` (`{ id, action }`) em
  `private-app`. Observação de eventos (OPE-194): `opex-watch-updated` (`{ id, status, sessionId }`) em `private-app`
  e, na observação do portal, também em `private-opex-{clientId}-{userId}` (o acordar do agente não depende do
  Pusher; ver `aicontext/modules/opex-agent.md`, "Observação de eventos").
- Agente Maddox: `maddox-session-updated` / `maddox-session-deleted` nos mesmos canais das sessões do
  Agente Opex (payload `{ id }`); configuração do cliente `maddox-client-config-updated` em
  `private-app` e `private-client-{clientId}` e configuração geral `maddox-settings-updated` em
  `private-client-{clientId}` (ver `aicontext/modules/maddox-agent.md`).
- Engramind: `engramind-updated` (`{ type, channel?, keys? }`, abas de gestor de `/integracoes/engramind`;
  `type: "namespace"` quando o espaço de nomes dos canais muda e `type: "channel-migration"` a cada passo da migração
  dos nomes dos canais — OPE-206, ver `aicontext/modules/engramind.md`)
  e o consumo de memórias pelos agentes `engramind-consumption`
  (`{ agent, kind, channels, delivered, memoryIds, titleIds?, version? }`, só ids e slugs) em `private-app`.
  O `engramind-consumption` é montado pelo servidor a partir do webhook `memory.consumed` do Engramind,
  agrupado por `consumption` (o Opex não publica o próprio consumo). **Exceção ao Pusher:** a rede
  `/engramind` e os universos de `/integracoes/ia` recebem o tempo real pelo SSE da lib `@engramind/client`
  (`GET /api/engramind/events`, só o dono, um processo), e não pelo Pusher (ver
  `aicontext/modules/engramind.md`, "Lib `@engramind/client` no modo gestor" e "Webhook e tempo real").
- Agente Arquiteto: `architect-diagram-updated` (`{ workbenchId, diagramId }`) em `private-app` ao criar,
  avançar, concluir ou falhar uma versão do diagrama; o desenho ao vivo vai por NDJSON
  (`GET /api/architect/diagrams/[id]/stream`), não pelo Pusher (ver `aicontext/modules/architect-agent.md`).
- Guia da entrega (OPE-282): sem evento próprio; a aba "Entregue (N)" da mesa reage ao `agentic-updated`
  (`{ centralId, workbenchId, taskId }`) em `private-app` (ver `aicontext/modules/delivery-guide.md`).
- Agente Mentor: `adversarial-mentor-updated` (`{ runId }`) e `adversarial-mentor-reorg-updated`
  (`{ reorgId }`) em `private-app` — execuções (o aprendizado na conclusão da mesa, OPE-165: na fila, ao
  iniciar, avançar, concluir e falhar; alimenta a aba "Aprendizado" da mesa) e reorganização do acervo (ver
  `aicontext/modules/adversarial-agent.md`, "Agente Mentor" e "Reorganização do acervo").
- Agente Sentinela (OPE-232): `sentinel-updated` (`{ workbenchId, kind: "triage" | "review", id }`) em
  `private-app` a cada triagem do plano ou conferência de desvios criada, concluída ou respondida, e
  `sentinel-calibration-updated` (`{ id }`) em `private-app` a cada passo da calibração do limiar (ver
  `aicontext/modules/sentinel-agent.md`).
- Métricas dos agentes: `agent-metrics-updated` (`{ agents }`) em `private-app` quando a rotina
  `agent-usage-daily` grava execuções ou resumos; as páginas `/agente-<nome>` também reagem aos eventos
  que já existem de cada agente (ver `aicontext/modules/agent-metrics.md`).
- Cores favoritas (Configurações › Aparência): `color-palette-updated` (`{ color, action, previousColor? }`)
  em `private-app` ao adicionar, editar ou remover uma favorita (ver `aicontext/modules/settings.md`).
- Modelos de IA favoritos (estrela nas buscas de modelo, OPE-152): `ai-model-favorites-updated`
  (`{ provider, model, action: "added" | "removed" }`) em `private-app` só quando o favorito muda (ver
  `aicontext/modules/ai.md`, "Modelos favoritos").
- Recursos do servidor (OPE-145): `host-metrics-updated` em `private-app` com o DTO dos medidores
  (`{ state, message, metrics, checkedAt, attemptedAt, staleAfterMs }`, só números), publicado pela rotina
  `host-metrics-refresh` quando um percentual arredondado ou o estado muda e, sem mudança, a cada 20 s; o
  cliente grava no cache sem nova consulta (ver `aicontext/modules/host-metrics.md`).
- Assinatura OpenCode Go (OPE-167): `opencode-go-usage-updated` (`{ checkedAt }`) em `private-app` quando os
  percentuais da assinatura (5h, semanal, mensal, com uma casa) ou os resets mudam, publicado pela rotina
  `opencode-go-usage-refresh` ou por uma leitura da tela (ver `aicontext/modules/opencode-quota.md`).
- Assinatura Command Code (OPE-190): `command-code-usage-updated` (`{ checkedAt }`) em `private-app` quando os
  percentuais (5h, semanal, mensal, com uma casa) ou os resets mudam, publicado pela rotina `command-code-usage-refresh`
  ou por uma leitura da tela (ver `aicontext/modules/opencode-quota.md`, "Assinatura Command Code").
- Plugins (OPE-172): `plugin-updated` (`{ id, version, channel }`) em `private-app` e, nos plugins de cliente,
  em `private-client-{clientId}` (a interface troca de versão ao vivo); `plugin-event`
  (`{ pluginId, event, data }`) em `private-app`, publicado pelo servidor de um plugin com `ctx.realtime.publish`;
  `plugin-debug` (`{ entries }`, linhas de log) em `private-plugin-{pluginId}` (só o dono), para o debug do
  plugin (ver `aicontext/modules/plugins.md`).
- Evolution API (OPE-192): `evolution-updated` (`{ type, instance }`, sem o QR nem dados do perfil) em `private-app` a
  cada mudança de conexão, QR code, contatos, opções, instâncias ou webhook (ver `aicontext/modules/evolution-api.md`).
- Agente Secretário (OPE-192): `secretary-decision-recorded` (`{ chatId }`), `secretary-conversation-updated`
  (`{ chatId }`), `secretary-notices-updated` (`{ pending }`), `secretary-personality-updated` (`{ versionId }`) e
  `secretary-analysis-updated` (`{ id }`) em `private-app`; e `secretary-chat-updated` (`{ chatId }`, OPE-197) a cada
  mensagem nova ou atualizada e mudança de não lidas na instância do Secretário, para a aba Conversas (ver
  `aicontext/modules/secretary-agent.md`).
- Bootstrap de projeto (OPE-215): `project-bootstrap-updated` (`{ id }`) em `private-app` a cada mudança de etapa, estado,
  pedidos pendentes ou do que foi criado, e `project-bootstrap-catalog-updated` (`{ kind: "group" | "technology" | "seed" }`)
  ao mudar o catálogo de tecnologias; a conversa do agente vai pelo NDJSON (`GET /api/project-bootstraps/[id]/events`) e o
  log do deploy pelo stream do ambiente (ver `aicontext/modules/project-bootstrap.md`).
- Servidores dos ambientes (OPE-241): `environment-servers-updated` (`{ id, action: "created" | "updated" | "deleted" |
  "tested" }`) em `private-app` ao criar, salvar, remover ou testar um servidor (mudanças no Servidor do Opex também
  publicam `environments` `{ id: null, change: "settings" }`); revelar um segredo não publica nada (ver
  `aicontext/modules/environments.md`, "Servidores").
- Tokens de sistema da API interna: `api-tokens-updated` (`{ id }`) em `private-app` ao gerar, editar
  escopos ou revogar.
- Contas dos providers do OpenCode: `opencode-accounts-updated` (`{ integrationId }`) em `private-app` a cada
  mudança feita pelo app (adicionar, ativar, renomear, remover, ordem e contas em uso da rotação) e pela rotina
  `opencode-accounts-refresh` (15 s) quando a rotação do opencode-multiaccount muda (cooldown, ativa trocada no
  429 ou no TUI; OPE-224, ver `aicontext/modules/ai.md`, "Contas dos providers do OpenCode").
- Custos de IA (OPE-203): `ai-billing-updated` (`{ kind: "fx" | "subscription-days" }`) em `private-app` quando as
  rotinas `fx-ptax-daily` ou `ai-subscription-days` (ou o preenchimento sob demanda) gravam PTAX ou uso diário das
  assinaturas; as telas dos rotineiros também releem os custos em `ai-provider-keys-updated` (plano da chave) e
  `ai-consumption-updated` com `origin: routine-agent` (ver `aicontext/modules/routine-agents.md`, "Custos").
- Provedores de IA customizados (OpenAI compatible, OPE-212): `ai-custom-providers-updated`
  (`{ slug, action: "created" | "updated" | "deleted" }`) em `private-app` ao criar, editar ou excluir um provedor
  customizado (ver `aicontext/modules/ai.md`, "Provedor customizado").
- Chaves de API dos provedores de IA (OPE-155): `ai-provider-keys-updated` (`{ provider }`) em `private-app`
  ao criar, renomear, substituir o segredo, pôr ou tirar de uso, tornar principal (OPE-179), alterar o plano de
  cobrança (OPE-203) ou remover uma chave (ver `aicontext/modules/ai.md`, "Chaves de API").
- Conversa com um agente rotineiro (OPE-160): `routine-chat-session-updated` / `routine-chat-session-deleted`
  (`{ id, agentId }`) em `private-app`; a resposta ao vivo vai pelo NDJSON
  (`GET /api/routine-agents/[id]/chat/sessions/[sessionId]/stream`).
- Agentes rotineiros: `routine-agent-updated` (`{ id }`), `routine-run-updated` (`{ id, agentId, status }`) e
  `routine-run-attention` (`{ id, agentId, kind: "confirmation" | "finished", status, agentName }`, que alimenta o
  toast "Abrir execução" em qualquer tela) em `private-app` (ver `aicontext/modules/routine-agents.md`).
- Murais dos agentes rotineiros (OPE-255): `routine-mural-updated` (`{ id, revision, part: "data" | "layout" | "meta" }`)
  em `private-app` a cada gravação persistida; a aba do mural entrega os dados novos ao iframe sem recarregá-lo e
  recarrega no layout novo. OPE-256: `routine-mural-deleted` (`{ id }`, a aba some de todos os agentes) e
  `routine-murals-reordered` (`{ agentId }`, ordem das abas de um agente) em `private-app` (ver `aicontext/modules/murals.md`).
- Épicos e dependências (OPE-272): `epic-updated` (`{ epicId, change }`) em `private-app` ao criar, editar, vincular, concluir,
  reabrir, arquivar ou sincronizar um épico, e `task-dependencies-updated` (`{ taskIds }`) quando dependências, exceções ou
  provas de entrega mudam (ver `aicontext/modules/epics.md`).
- Execução de épicos (OPE-274): `epic-execution-updated` (`{ epicId, kind, key? }`) em `private-app` a cada decisão da execução
  (configurar, iniciar, pausar, retomar, encaminhar, abrir, retirar, liberar, falhar, terminar); `released`, `failed` e `completed`
  também viram aviso em qualquer tela (ver `aicontext/modules/epics.md`, "Execução").
- Telemetria (OPE-275): `telemetry-updated` (`{ environment }`) em `private-app` a cada gravação dos resumos ou verificação das
  fontes, e `telemetry-config-updated` (`{ environment }`) quando a coleta ou a amostragem muda (ver
  `aicontext/modules/telemetry.md`).
- Observabilidade (OPE-276): `observability-updated` (`{ project, part: "hours" | "releases" | "links" | "project" }`) em
  `private-app` quando a rotina `observability-rollup` grava horas ou versões, quando o dono decide um vínculo e quando o cadastro
  de um projeto muda (`project`, OPE-283) (ver `aicontext/modules/observability.md`).
- Agente Prognóstico (OPE-277): `prognostic-run-updated` (`{ id, epicId, status, stage }`) a cada mudança de uma análise,
  `prognostic-health-updated` (`{ epicId }`) quando a saúde das entregas muda, `prognostic-proposals-updated` (`{ epicId }`, OPE-278) a
  cada decisão sobre uma proposta ou passo da criação da tarefa, `prognostic-settings-updated` (`{ epicId }`, `null`
  para o padrão do agente) e `prognostic-monitor-updated` (`{ epicId, notice? }`, OPE-279) a cada mudança do acompanhamento contínuo
  (`notice` = chave de um aviso novo, que vira toast em qualquer tela), todos em `private-app` (ver `aicontext/modules/prognostic-agent.md`).
- Payloads mínimos (ids e o que mudou), sem dados sensíveis. O cliente reage invalidando ou
  atualizando o cache do TanStack Query, em hooks da feature (`use*Realtime`) com assinatura em
  `useEffect` e cancelamento na desmontagem.
- Ao reconectar, o cliente refaz as consultas afetadas; a tela avisa discretamente quando a
  conexão cai (`RealtimeStatusBanner`).

### Git e Pull Requests

- Pull Requests entram na `main` por **merge commit** (`gh pr merge --merge`); não use squash nem
  rebase. A avaliação dessa escolha está em `aicontext/modules/deployment.md`, "Estratégia de merge".
- Não altere a versão do `package.json` a cada commit.

### Banco, auditoria e integrações

- Conecte ao banco antes de usar Mongoose (`dbConnect()`, conexão cacheada + migrações).
- Registre auditoria em mutações relevantes (`recordAudit`: usuário local, data/hora, ação,
  valores antigo/novo; nunca segredos).
- Logs estruturados com **Pino** (`logger`/`loggerFor`); nunca `console.log` em código de produção.
- Use os serviços centrais (banco, auditoria, logger, realtime, integrações, axios) em vez de
  instanciar clientes novos em cada feature.
- Serviço externo novo = adaptador no registro de integrações (`src/features/integrations/registry/`, biblioteca `@nandobfer/integracoes`)
  com campos públicos/privados, tester e debug, seguindo `aicontext/modules/integrations.md`.
- **Ferramentas do Agente Opex** (`src/features/opex-agent/server/tools/`) chamam a **função de
  serviço real** do app (nunca HTTP). Ferramenta de exclusão, arquivamento, gravação de integração ou
  usuário/senha/token de cliente é `destructive` (por padrão pede Confirmar/Cancelar no chat; o dono
  pode trocar a confirmação ferramenta a ferramenta em Integrações › Agentes › Agente Opex,
  e a tela avisa a destrutiva sem confirmação); segredos
  nunca vão para o modelo, os cards ou o histórico (`redact`). Ver `aicontext/modules/opex-agent.md`.

## 4. Fluxo obrigatório: implementar → documentar → testar

Em mesa com verificação remota, aplique a seção 2 ao passo de testes e informe os arquivos executados e as verificações remotas pendentes.

Toda tarefa de desenvolvimento (feature, fix ou refactor) **deve** seguir esta ordem, sem exceção.
Não considere a tarefa concluída se qualquer etapa foi pulada.

### Step 1 — Implementação

1. Classifique a mudança como **feature** ou **fix** (palavras como "corrigir", "fix", "bug"
   indicam fix; "adicionar", "implementar", "criar" indicam feature).
2. Explore o codebase e leia o contexto pertinente em `aicontext/` antes de escrever código.
3. Implemente seguindo os padrões do projeto (tipos estritos, arquitetura app/features/lib,
   auditoria e logging).
4. Registre quais arquivos/módulos foram tocados — você precisará disso nos steps 2 e 3.

### Step 2 — Documentação em `aicontext/`

1. Infira o(s) módulo(s) pelos arquivos modificados (ex.: mudanças em `src/features/tasks/` →
   doc do módulo `tasks`).
2. Localize o arquivo de módulo correspondente em `aicontext/modules/` (ou o guia de tópico
   pertinente) e **respeite a estrutura existente**.
3. Regras de atualização:
   - **Feature nova**: adicione uma nova entrada descrevendo comportamento esperado, entradas,
     saídas e regras de negócio.
   - **Fix que muda comportamento documentado**: atualize a descrição existente para refletir o
     comportamento **correto** (descreva o funcionamento atual, não o bug).
   - **Fix interno sem mudança observável**: **não** altere a doc — seria redundante.
   - **Módulo sem doc ainda**: crie o arquivo do módulo em `aicontext/modules/` com a seção
     pertinente e registre-o no índice de `aicontext/README.md`.
4. Não crie docs para módulos que não foram tocados.

### Step 3 — Cobertura de testes (Vitest)

1. Localize testes existentes em `__tests__/` e identifique o padrão (naming `*.test.ts`,
   estrutura de `describe`/`it`, mocks, helpers).
2. Escreva testes seguindo **exatamente** o padrão existente.
3. O que cobrir:
   - **Feature nova**: caminho feliz + ao menos um caso de borda relevante.
   - **Fix**: ao menos um teste de regressão que falharia com o bug antigo e agora passa.
4. Foque em comportamento e regra de negócio, não em detalhes de implementação.
5. Execute apenas os testes específicos do código afetado, com seleção explícita de arquivos
   e/ou casos. A suíte completa só pode ser executada quando solicitada explicitamente pelo usuário.

### Entregáveis ao final de toda tarefa

- [ ] Código implementado e funcionando.
- [ ] `aicontext/` criado ou atualizado quando a mudança justifica (ou justificativa explícita de
      por que não).
- [ ] Testes Vitest escritos cobrindo a mudança (happy path + borda para feature; regressão para
      fix).

## 5. Stack adotada

- Aplicação: app Next.js único, gerenciado com pnpm
- Framework: Next.js 16 + React 19
- Linguagem: TypeScript 7 (compilador nativo, `tsc` do pacote `typescript`) em modo strict
- Lint: oxlint (`.oxlintrc.json`, port do `eslint-config-next` core-web-vitals + typescript; OPE-258). Sem
  ESLint nem typescript-eslint: os comentários `eslint-disable-*` existentes continuam valendo no oxlint. Ficaram sem
  equivalente `react/no-deprecated`, `react-hooks/config`, `react-hooks/gating` e
  `@next/next/no-location-assign-relative-destination` (lista no topo do `.oxlintrc.json`)
- UI: Tailwind CSS 4 + Shadcn/ui + Radix, tema escuro fixo (primária `#8000FF`). O Radix vem só do pacote único
  `radix-ui` (`import { Dialog as DialogPrimitive } from "radix-ui"`), o mesmo da lib de integrações; importar
  `@radix-ui/*` é barrado pelo oxlint (OPE-233: duas cópias do Radix não se enxergam)
- Auth: login do dono (`ADMIN_USER`/`ADMIN_EMAIL`/`ADMIN_PASSWORD`) e usuários de cliente (scrypt),
sessão em cookie assinado com `kind` (`admin`/`client`), guarda em `src/middleware.ts` e papéis finos
no servidor Node (`src/features/auth/server/context.ts`); API pública por token de sistema
(`aicontext/modules/auth.md`, `aicontext/modules/orcamentos.md`)
- Banco: MongoDB + Mongoose
- Estado assíncrono: TanStack Query (com resposta otimista nas mutações de efeito imediato)
- HTTP no cliente: axios do projeto (`baseURL: '/api'`)
- Validação: Zod
- Formulários: react-hook-form + `@hookform/resolvers` (Zod)
- Animações: Framer Motion (biblioteca de animação única; exceção: campo de partículas do login,
  com tsParticles — `@tsparticles/react` + `@tsparticles/slim`)
- Arrastar e soltar: dnd-kit (`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`)
- Virtualização: TanStack Virtual
- Tempo real: Pusher (`pusher` no servidor, `pusher-js` no cliente; Soketi compatível)
- Toasts: sonner
- Ícones: lucide-react
- Datas: date-fns (locale pt-BR); seletor de datas: react-day-picker
- Busca local: fuse.js
- Seletor de emojis: `emoji-picker-react` (aba Conversas do Agente Secretário, a mesma biblioteca do Atendimento do
  Zaturno CRM; carregado sob demanda)
- Markdown: `react-markdown` + `remark-gfm` (componente `src/components/ui/markdown.tsx`)
- Preferências/filtros persistentes no navegador: `usePersistentState` (`src/hooks/`, Zod)
- Engramind no app: `@engramind/client` (npm; repositório `nandobfer/engramind-client`), no modo gestor
  pelo `OpexEngramindProvider`: rede, universos, painel do canal e tema dos canvas React Flow
  (`aicontext/modules/engramind.md`, "Lib `@engramind/client` no modo gestor")
- Redes de nodes (rede de agentes, canais e memórias do Engramind): React Flow (`@xyflow/react`),
  com nodes não arrastáveis e pulsos/partículas pelas arestas animados com Framer Motion
  (`aicontext/modules/engramind.md`, "Página `/engramind`"); diagramas do Agente Arquiteto também em
  React Flow (nodes arrastáveis), com layout calculado por `@dagrejs/dagre` (camadas) e `d3-hierarchy`
  (mapa mental radial) — só posições, a animação continua com Framer Motion — e exportação em PNG com
  `html-to-image` (`aicontext/modules/architect-agent.md`); grafo de épicos também em React Flow, com Dagre (`aicontext/modules/epics.md`)
- Gráficos: recharts pelo componente Chart do shadcn/ui (`src/components/ui/chart.tsx`), com
  tooltip padronizado e cores por variáveis `--chart-1..10` (linhas das métricas dos agentes com cor e traço por significado — `--chart-positive-*`, `--chart-info-*`, `--chart-negative-*`, mapa em `src/features/agent-metrics/series-style.ts`; série sem significado pela ordem de `LINE_SERIES_COLORS`); gráficos, KPIs e filtros de métricas
  compartilhados em `src/components/metrics/` (Dashboards e páginas dos agentes)
- Utilitários de estilo: `clsx` + `tailwind-merge` (`cn()`), `class-variance-authority`
- Logging: Pino
- IA: Vercel AI SDK (`ai` v7) com `ai-sdk-provider-opencode-sdk` (OpenCode 2.x) `@ai-sdk/google`
  (Gemini), `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/deepseek`, `@ai-sdk/openai-compatible`
  (OpenCode Go e Command Code) e `@ai-sdk/gateway` (Vercel AI Gateway, OPE-230), sempre por `streamAi` (`@nandobfer/integracoes/modules/integrations/ia/ai/stream`); provedores configurados em
  Integrações › Provedores de IA, com os agentes em Integrações › Agentes (`aicontext/modules/ai.md`); cliente MCP do Agente Opex com
  `@ai-sdk/mcp` (importada sob demanda, com form elicitation; `aicontext/modules/opex-agent.md`, "MCPs") e o OAuth
  dos MCPs pelo fetch com DNS fixado do `guarded-fetch` (OPE-259)
- Testes: Vitest 5 + React Testing Library, DOM com happy-dom (jsdom só como exceção); CI com
  4 shards paralelos (`.github/workflows/ci-cd.yml`) e `maxWorkers: "100%"`
- Build e execução: scripts de `package.json`; Docker (`Dockerfile` + `docker-compose.yml`)
- Agendador interno (Crons): `instrumentation.ts` (`setInterval`); tick sob demanda em
  `/api/routines/scheduler-tick`
- OpenCode (serviço e recursos, `aicontext/modules/opencode-resources.md`): `ssh2` (o ciclo de vida do serviço e, desde
  a OPE-241, os comandos determinísticos dos Ambientes no Servidor do Opex), `jsonc-parser` (edição do `opencode.jsonc` preservando
  comentários) e `yaml` (frontmatter de skills/agentes/comandos)
- Plugins (OPE-172, `aicontext/modules/plugins.md`): kernel do servidor com `cordis` (4.0.0-rc.13, fixado e
  encapsulado em `src/features/plugins/server/kernel/cordis.ts`), compilação das versões com `rolldown` (1.3.3,
  fixado) e CSS das classes do plugin com o `compile` do `tailwindcss` (dependência de produção); diff entre
  versões com `diff`
- PDF/PNG dos documentos dos agentes: Gotenberg (serviço compartilhado no host, integração `gotenberg` da biblioteca
  `@nandobfer/integracoes`, chamado com `fetch` nativo; `aicontext/modules/agent-documents.md`)
- Central de Integrações: biblioteca `@nandobfer/integracoes` (repositório público `nandobfer/integracoes`,
  instalada por `github:nandobfer/integracoes#vX.Y.Z`, `dist/` versionado; OPE-212): lista, página, campos,
  segredos, teste, debug, explorador, agendador e rotas da central, mais Pusher, SMTP, Storage S3, Gotenberg, GitHub, Crons,
  API interna e a camada de IA; o Opex registra os adaptadores em `src/features/integrations/registry/`
  (`aicontext/modules/integrations.md`). A interface da lib usa o pacote único `radix-ui` (dependência de par
  exigida pela lib ≥ 0.6.0), e o Opex também usa só `radix-ui`: diálogos e painéis do Opex e da lib dividem a mesma
  cópia do Radix (OPE-233)
- Notificações do navegador: `web-push` (cifra e assinatura VAPID; o HTTPS sai com as checagens de endereço do `guarded-fetch`), com o service worker do
  PWA (OPE-286, `aicontext/modules/push-notifications.md`)
- Telemetria: SDK `@nandobfer/integracoes/telemetria` (OPE-275), único ponto de medição de uso, erros e tempo no navegador e no
  servidor; Prometheus e Umami compartilhados no host. Operação nova entra no catálogo `src/features/telemetry/catalog.ts`, com
  nomes fixos e sem dados do usuário (`aicontext/modules/telemetry.md`)
- Integrações: terminal de logs com `@xterm/xterm` (+ `@xterm/addon-fit`, `@xterm/addon-search`),
  Swagger UI via `swagger-ui-dist` (CDN)

## 6. Padrão de testes

As alternativas de seleção por dependências e diferenças abaixo só se aplicam fora das mesas com verificação remota.

- Escreva testes em `__tests__/`.
- Ao desenvolver, rode apenas os testes específicos do código afetado. Nunca execute a suíte
  completa (inclusive comandos sem filtro como `pnpm test` ou `vitest run`) sem solicitação
  explícita do usuário.
- Foque em comportamento e regra de negócio, não em detalhes de implementação.
- Use `vi`, `describe`, `it`, `expect`, `beforeEach` e helpers locais conforme os testes
  existentes.
- O setup do Vitest não carrega `@testing-library/jest-dom`. Use APIs nativas do DOM
  (`getAttribute`, `hasAttribute`, `classList`, `style`) com matchers nativos; não adicione
  `jest-dom` globalmente nem por arquivo.
- Faça mock apenas do necessário e preserve independência entre casos.
- Para novos fluxos críticos, cubra happy path, falhas esperadas e casos-limite relevantes.
- Chamadas a serviços externos (GitHub, provedores de IA) são sempre mockadas nos testes (nunca
  rede real).
- Nenhum teste de UI depende de rede: hooks que chamam a API (`api.get`...) são mockados. O
  happy-dom faz a requisição de verdade (`ECONNREFUSED`/`socket hang up` no log) onde o jsdom calava.

### Ambiente dos testes de UI

- **Teste de componente/hook declara `@vitest-environment happy-dom`.** O ambiente padrão do
  projeto é `node` (o `vitest.config.ts` não troca o global); o DOM entra por arquivo. O happy-dom
  monta em ~metade do tempo do jsdom, e é o que torna a suíte paralela viável.
- **`jsdom` é exceção, não padrão.** Hoje pedem jsdom, com o motivo no docblock:
  - `__tests__/components/ctrl-enter-submit.test.tsx`: o `setRangeText` do happy-dom passa pelo
    setter de `value` (o React não chama o `onChange`) e ignora `selectMode "end"`.

  Ao criar um teste de UI, comece com happy-dom e só troque se a semântica faltante for necessária
  de fato — e registre o motivo no docblock e nesta lista.
- **Diferenças conhecidas do happy-dom**, contornadas no próprio teste:
  - `navigator.clipboard` é só getter: use `Object.defineProperty(navigator, 'clipboard', …)`,
    nunca `Object.assign`;
  - `:not()` com seletor complexo (`:not(.a b)`) não funciona: filtre em JS (`closest`);
  - a posição inicial do cursor de um `<textarea>` difere do jsdom: fixe-a com
    `setSelectionRange` quando o teste depender dela.
- **Não conte com animação real.** O setup de DOM desliga as animações nativas
  (`MotionGlobalConfig.skipAnimations` em `__tests__/setup.ts`): com o happy-dom, cancelar uma
  animação do Framer Motion no desmonte rejeita uma promise fora do teste (`AbortError`) e derruba
  o run inteiro mesmo com todos os testes verdes. Assertivas olham o estado final, não o meio da
  transição.
- **Mock de construtor é `function`, não seta.** No Vitest 5, `vi.fn(() => …)` chamado com `new`
  lança "is not a constructor": use `vi.fn(function () { return … })`.
- **Não ligue `isolate: false`.** Foi medido e recusado no CRM (origem deste core): reusa o worker
  entre arquivos, mas o estado de módulo vaza — mocks de um arquivo chegando no outro, DOM
  acumulado, singleton do Pusher com ref-count alheio e `process.env` de um arquivo valendo no
  seguinte. O motivo também está em comentário no `vitest.config.ts`.
- **Imports pesados entram sob demanda.** `dbConnect` importa o registry de migrações e `streamAi`
  importa a SDK `ai` e os clientes dos provedores só quando são usados: no topo, eles custam
  centenas de ms de `collect` em todo arquivo de teste que alcança esses módulos. Mantenha esse
  padrão ao mexer nesses pontos de entrada (e em módulos pesados novos ligados a fluxos centrais,
  como o registro de ferramentas do Agente Opex e os ganchos do `workflow.ts`).

### Paralelismo e CI

- `vitest.config.ts` fixa `maxWorkers: "100%"`: o default antigo (`numCPUs - 1`) virava 1 worker
  no runner de 2 vCPU do GitHub e a suíte rodava em série.
- O CI roda a suíte em **4 shards paralelos** (`pnpm test --shard=i/4`, matriz em
  `.github/workflows/ci-cd.yml`) em pull request e dispatch fora da main; o grupo de `concurrency` inclui o shard
  para um não cancelar o outro. Na `main` o CD não repete a suíte: vai direto para build + deploy.
  Para mudar a quantidade, edite só a lista `matrix.shard`. Os checks aparecem como "Vitest (1/4)" a
  "Vitest (4/4)": a proteção da `main` deve exigir esses nomes.

### Rodando os testes

- **Nunca rode a suíte completa** (`pnpm test`, `npx vitest run` sem arquivos) sem pedido
  explícito do usuário: ela é lenta e roda no CI do GitHub em todo pull request (não no push na `main`).
- Rode só o que as mudanças afetam:
  - testes criados ou alterados: `npx vitest run <arquivos de teste>`;
  - testes que dependem do código alterado: `npx vitest related --run <arquivos de src alterados>`;
  - pelo grafo de imports dos arquivos modificados no git: `npx vitest run --changed` (ou
    `--changed origin/main`). O `vitest.config.ts` tira o `package.json` dos `forceRerunTriggers`
    para que uma alteração nele (dependência ou versão) não dispare a suíte inteira; alterar o
    próprio `vitest.config.ts` ainda dispara, então nesse caso rode os arquivos de teste pelo caminho.
- Se um teste afetado falhar por causa da mudança, corrija antes de encerrar; falhas do CI em
  testes não rodados localmente são tratadas quando aparecerem no PR.

## 7. Ambiente local, Docker e git worktree

- Copie `.env.example` para `.env` e preencha (`INTEGRATIONS_ENCRYPTION_KEY`: `openssl rand -base64 32`).
- O `.env` é escrito para o **Docker rootless** desta máquina: o Mongo é o container `mongodb`
  (rede `mongodb-network`), o Soketi é o container `soketi` (rede `soketi-network`) e o MinIO
  (Storage S3) é o container `minio` (rede `minio-network`, Endpoint `http://minio:9000`). Para
  `pnpm dev` fora do Docker, troque esses hosts por `localhost`. A URL pública do Pusher
  (`NEXT_PUBLIC_PUSHER_URL` / "URL pública do cliente") é o endereço que o **navegador** alcança:
  abrindo o app de outra máquina, use o IP do servidor (ex.: `ws://192.168.0.64:6001`), nunca
  `localhost`.
- Local: `pnpm dev` (porta `PORT`, padrão 3100) com um MongoDB acessível em `MONGODB_URI`.
- Docker (rootless): `docker compose --profile dev up app-dev --watch` (desenvolvimento) ou
  `docker compose up -d app` (imagem standalone). As redes externas são `mongodb-network`,
  `soketi-network` e `minio-network` (o build sai pela rede do host); a porta é publicada no host.
- Ao criar um `git worktree`: copie o `.env` do repositório principal; **nunca** crie symlink do
  `node_modules` (rode `pnpm install` no worktree).

## 8. Checklist mínimo antes de encerrar

Para mesas com verificação remota, substitua a seleção do item 6 pelos arquivos individuais da seção 2. Registre o resultado local separado do CI.

1. Li o contexto certo em `aicontext/`.
2. Não introduzi autenticação, permissões nem multiempresa **no app do dono** sem pedido explícito.
   (Usuários e a flag `admin` por vínculo existem só no portal do cliente.)
3. Mantive tipos, validação, auditoria e logging quando aplicável.
4. Segredos (tokens, JWT) ficaram só em campo privado de integração, nunca no cliente (exceção: o
   "Visualizar" auditado do campo privado da central).
5. Segui o fluxo obrigatório da seção 4 (implementar → documentar → testar).
6. Escrevi testes Vitest cobrindo a mudança (ou justifiquei explicitamente por que não).
   Executei apenas os testes específicos do código afetado (`vitest run <arquivos>`, `related`
   ou `--changed`), com testes de UI em happy-dom; a suíte completa só foi executada se
   solicitada explicitamente pelo usuário.
7. Se criei, alterei ou removi endpoint público por token, atualizei a especificação OpenAPI no
   mesmo commit.
8. Usei só tokens do tema escuro (nada de cor hardcoded).
9. Animei com Framer Motion as transições adequadas, respeitando movimento reduzido, e usei
   resposta otimista com reversão nas mutações de efeito imediato.
10. Eventos de tempo real são disparados pelo servidor, em canais privados conhecidos, com payload
    mínimo.
11. Não adicionei biblioteca que duplica a função de outra da seção 5.
12. Se alterei a interface de uma tela ou bloco, atualizei o skeleton correspondente para manter as
    dimensões e a estrutura do resultado final.

<!-- rtk-instructions v2 -->
# RTK (Rust Token Killer) - Token-Optimized Commands

## Golden Rule

**Always prefix commands with `rtk`**. If RTK has a dedicated filter, it uses it. If not, it passes through unchanged. This means RTK is always safe to use.

**Important**: Even in command chains with `&&`, use `rtk`:
```bash
# ❌ Wrong
git add . && git commit -m "msg" && git push

# ✅ Correct
rtk git add . && rtk git commit -m "msg" && rtk git push
```

## RTK Commands by Workflow

### Build & Compile (80-90% savings)
```bash
rtk cargo build         # Cargo build output
rtk cargo check         # Cargo check output
rtk cargo clippy        # Clippy warnings grouped by file (80%)
rtk tsc                 # TypeScript errors grouped by file/code (83%)
rtk lint                # ESLint/Biome violations grouped (84%)
rtk prettier --check    # Files needing format only (70%)
rtk next build          # Next.js build with route metrics (87%)
```

### Test (60-99% savings)
```bash
rtk cargo test          # Cargo test failures only (90%)
rtk go test             # Go test failures only (90%)
rtk jest                # Jest failures only (99.5%)
rtk vitest              # Vitest failures only (99.5%)
rtk playwright test     # Playwright failures only (94%)
rtk pytest              # Python test failures only (90%)
rtk rake test           # Ruby test failures only (90%)
rtk rspec               # RSpec test failures only (60%)
rtk test <cmd>          # Generic test wrapper - failures only
```

### Git (59-80% savings)
```bash
rtk git status          # Compact status
rtk git log             # Compact log (works with all git flags)
rtk git diff            # Compact diff (80%)
rtk git show            # Compact show (80%)
rtk git add             # Ultra-compact confirmations (59%)
rtk git commit          # Ultra-compact confirmations (59%)
rtk git push            # Ultra-compact confirmations
rtk git pull            # Ultra-compact confirmations
rtk git branch          # Compact branch list
rtk git fetch           # Compact fetch
rtk git stash           # Compact stash
rtk git worktree        # Compact worktree
```

Note: Git passthrough works for ALL subcommands, even those not explicitly listed.

### GitHub (26-87% savings)
```bash
rtk gh pr view <num>    # Compact PR view (87%)
rtk gh pr checks        # Compact PR checks (79%)
rtk gh run list         # Compact workflow runs (82%)
rtk gh issue list       # Compact issue list (80%)
rtk gh api              # Compact API responses (26%)
```

### JavaScript/TypeScript Tooling (70-90% savings)
```bash
rtk pnpm list           # Compact dependency tree (70%)
rtk pnpm outdated       # Compact outdated packages (80%)
rtk pnpm install        # Compact install output (90%)
rtk npm run <script>    # Compact npm script output
rtk npx <cmd>           # Compact npx command output
rtk prisma              # Prisma without ASCII art (88%)
```

### Files & Search (60-75% savings)
```bash
rtk ls <path>           # Tree format, compact (65%)
rtk read <file>         # Code reading with filtering (60%)
rtk grep <pattern>      # Search grouped by file (75%). Format flags (-c, -l, -L, -o, -Z) run raw.
rtk find <pattern>      # Find grouped by directory (70%)
```

### Analysis & Debug (70-90% savings)
```bash
rtk err <cmd>           # Filter errors only from any command
rtk log <file>          # Deduplicated logs with counts
rtk json <file>         # JSON structure without values
rtk deps                # Dependency overview
rtk env                 # Environment variables compact
rtk summary <cmd>       # Smart summary of command output
rtk diff                # Ultra-compact diffs
```

### Infrastructure (85% savings)
```bash
rtk docker ps           # Compact container list
rtk docker images       # Compact image list
rtk docker logs <c>     # Deduplicated logs
rtk kubectl get         # Compact resource list
rtk kubectl logs        # Deduplicated pod logs
```

### Network (65-70% savings)
```bash
rtk curl <url>          # Compact HTTP responses (70%)
rtk wget <url>          # Compact download output (65%)
```

### Meta Commands
```bash
rtk gain                # View token savings statistics
rtk gain --history      # View command history with savings
rtk discover            # Analyze Claude Code sessions for missed RTK usage
rtk proxy <cmd>         # Run command without filtering (for debugging)
rtk init                # Add RTK instructions to CLAUDE.md
rtk init --global       # Add RTK to ~/.claude/CLAUDE.md
```

## Token Savings Overview

| Category | Commands | Typical Savings |
|----------|----------|-----------------|
| Tests | vitest, playwright, cargo test | 90-99% |
| Build | next, tsc, lint, prettier | 70-87% |
| Git | status, log, diff, add, commit | 59-80% |
| GitHub | gh pr, gh run, gh issue | 26-87% |
| Package Managers | pnpm, npm, npx | 70-90% |
| Files | ls, read, grep, find | 60-75% |
| Infrastructure | docker, kubectl | 85% |
| Network | curl, wget | 65-70% |

Overall average: **60-90% token reduction** on common development operations.
<!-- /rtk-instructions -->
