# Use Para Atualizar Tema e Componentes UI

Guia de tema, componentes, animações e padrões de interface do Opex. Herdado do CRM Marketing
Campanhas (que por sua vez veio do Smart Desk). Ao criar um componente ou utilitário
compartilhado novo, registre aqui o caminho real.

## Tema escuro fixo (primária `#8000FF`)

O app tem **um único tema, escuro**. Não há tema claro nem tema por empresa.

- As variáveis do Shadcn (`--background`, `--card`, `--primary`, `--ring`, `--sidebar*` etc.) ficam
  em `src/app/globals.css`, no bloco `:root, .dark` (mesmos valores nos dois). A primária é
  `270 100% 50%` (`#8000FF`) com texto branco; fundos e bordas são neutros levemente violeta.
- O `<html>` tem a classe `dark` e `color-scheme: dark` (layout raiz), para que as variantes
  `dark:` dos componentes copiados valham e os controles nativos/rolagem fiquem escuros. O
  `Toaster` do sonner usa `theme="dark"`.
- Tokens que dependem de variáveis (`--color-primary: hsl(var(--primary))`, sidebar etc.) e os
  raios ficam em **`@theme inline`**; cores semânticas fixas (`--color-success|warning|info|danger`) no
  `@theme` normal.
- Componentes usam **apenas tokens** (`bg-primary`, `text-primary-foreground`, `ring-ring`,
  `bg-sidebar-accent`); nunca a cor primária hardcoded (`bg-[#8000ff]`). Para brilho/realce use a
  própria variável: `shadow-[0_0_18px_-4px_hsl(var(--primary))]`, `bg-primary/15`.
- **Exceção — cor escolhida pelo usuário** (OPE-136): cores que são dados do usuário (cor da coluna do
  quadro, cor do projeto da central, cor do Agente Maddox, favoritas) são hex `#RRGGBB` e vão por
  `style` inline (`borderTopColor`, `backgroundColor`, `color`, ou `--primary` calculado em
  `agentColorStyle`): o valor não existe em tempo de build e não pode virar classe do Tailwind. Fora
  dessas cores, continua valendo só token. O controle para escolher uma cor é sempre o
  `ColorPaletteField` (seletor único: favoritas, paleta 10×5, hex e aviso de contraste — ver
  `modules/settings.md`); não crie paletas fixas.
- Cores de estado (alerta, sucesso, erro) em fundo escuro: prefira translúcidos com texto claro
  (`bg-amber-500/15 text-amber-300 ring-amber-400/30`), nunca `bg-*-100 text-*-800` sem variante
  `dark:`.
- Gráficos usam `--chart-1..10` (definidas no `globals.css`): `CHART_COLORS`/`colorAt` (1..6) nos
  Dashboards e `LINE_SERIES_COLORS`/`lineStyleAt` (`src/components/metrics/charts/palette.ts`) nas linhas
  das métricas sem significado, uma cor (e, acima de 10 séries, um traço) por série. As séries dos agentes
  com significado usam os tokens `--chart-positive-1/2`, `--chart-info-1..3` e `--chart-negative-1..3`
  (`SEMANTIC_COLORS`, mapa em `src/features/agent-metrics/series-style.ts`, OPE-141); barras de uma medida
  só usam `SINGLE_MEASURE_COLOR` (roxo).

## Componentes UI (Shadcn/Radix)

- Componentes base ficam em `src/components/ui/` (gerados pelo CLI do Shadcn ou copiados do CRM).
- Crie variações por **composição** ou `class-variance-authority` em vez de reescrever o
  componente base.
- Use `cn()` (`clsx` + `tailwind-merge`, em `src/lib/utils.ts`) para combinar classes.
- Ícones: somente `lucide-react`.
- Tooltips: não há `TooltipProvider` global. Cada composição com `Tooltip` deve incluir o provider
  em produção (como a engrenagem de `TasksPane`). Testes dessas composições não devem injetá-lo
  apenas no wrapper de teste: devem verificar a renderização real sem um provider externo.
- Toasts: somente `sonner` (`<Toaster />` no layout raiz; `toast.success`, `toast.error`,
  `toast.promise`).
- Datas: `date-fns` com locale `ptBR`; seletor de datas com `react-day-picker` (`DatePicker`,
  `Calendar`, `DateRangeCalendar`, `PresetDateRangeFilter`).
- **Nunca use os seletores nativos do navegador** `<input type="time">` e `<input type="range">`
  (não seguem o tema). Use:
  - `TimePicker` (`ui/time-picker.tsx`, combobox desde a OPE-253): campo **digitável** com máscara 24 h
    (`HH:mm`, o `:` entra sozinho; `9` → `09`; com o `:` já no campo, editar só a hora não a completa antes
    da hora: "08:45" → "2:45" → "20:45"), no desenho do `DatePicker`, + popover com a lista de horários
    (abre pelo clique no campo ou no relógio e pela seta para baixo; a lista rola até o horário mais próximo
    do que se digita). Grava ao sair do campo ou no Enter; inválido, vazio ou fora de `min`/`max`/`isDisabled`
    volta ao valor anterior, assim como o Esc. Campo e lista são um controle só: entrar na lista pelo teclado
    não confirma a digitação (só sair do controle ou escolher uma opção). Minutos fora do `step` da lista são aceitos. Máscara e
    conversão puras em `ui/time-input.ts`. O `react-day-picker` não tem seletor de horário (a doc oficial
    sugere `<input type="time">`), por isso o componente é próprio;
  - `TimeSlotList` (`ui/time-slot-list.tsx`): lista de horários (`min`, `max`, `step` em minutos,
    `isDisabled`), `listbox` com setas/Home/End — para painéis inline;
  - `Slider` (`ui/slider.tsx`, `Slider` do pacote `radix-ui`): trilho `muted`, preenchimento e polegar
    `primary`, polegar animado (Framer Motion), `marks` clicáveis e `formatValue` (`aria-valuetext`).
  (A tela de Crons das integrações foi migrada para o `TimePicker`.)
- Campo rotulado com erro pt-BR: `Field` (`ui/field.tsx`).
- **Perguntas do agente** (formulários e permissões do OpenCode) ficam em
  `src/components/agent-questions/`: `AgentQuestionsCard` (formulário), `AgentQuestionOptions`
  (cada opção numa linha selecionável, com a **descrição** abaixo do texto; rádio na escolha única e
  caixa na múltipla) e `PermissionCard`. Compartilhados pela mesa de trabalho e pelo refinamento.
- **Reconectar ao agente**: `ReconnectButton`
  (`src/features/agentic/components/workbench/ReconnectButton.tsx`), botão compartilhado pela mesa de
  trabalho e pelo refinamento. Durante o ciclo automático (`useAutoReconnect`,
  `src/features/agentic/hooks/useAutoReconnect.ts`) mostra spinner + **“Reconectando…”** (sem
  contador), continua clicável e volta ao rótulo normal ao terminar; o rótulo troca com
  `AnimatePresence`/`motion` (respeita movimento reduzido) e a ação usa os tokens do tema.
- Componentes com responsabilidade única e até ~200 linhas; lógica em hooks da feature.
- **Tailwind 4: variável CSS em valor arbitrário exige `var()`** — `max-h-[var(--radix-select-content-available-height)]`,
  nunca `max-h-[--radix-...]` (sintaxe do Tailwind 3, que o 4 ignora em silêncio).
- Popover (ex.: `Combobox`) dentro de `Dialog` usa `modal`: sem isso, o Dialog bloqueia a rolagem
  da lista pela roda do mouse (a lista é renderizada fora dele).
- `SearchPicker`: Enter com busca preenchida escolhe o primeiro resultado habilitado se não houver
  destaque por teclado; setas têm prioridade. Sem busca, só autoescolhe uma única opção habilitada.
  `CadastroMultiSelect` aceita `selectAllLabel`; o checkbox Todos mostra estado parcial.

### Listas e tabelas genéricas (`src/components/list/`)

Kit de listagem copiado dos "cadastros" do CRM: `CadastroHeader` (título + descrição + ação),
`CadastroTableCard` + `CadastroTableSkeleton` (tabela em card com esqueleto), `TableAction`
(ações de linha: editar, excluir, testar, debug...), `ListFilters` + `CadastroFilterCard` +
`FilterGroup` (filtros), `CadastroMultiSelect`/`StatusFilterMultiSelect`/`StatusPill`,
`ChipOverflowList` e `TabFooter`. Os campos de filtro (busca, `Select`, `CadastroMultiSelect`,
`PresetDateRangeFilter`/`DateRangeCalendar`, switches e o botão Limpar do `ListFilters`) usam o
fundo do card (`bg-transparent`), sem o `bg-background` do botão `outline`. Hooks: `useUrlFilters` (filtros na URL),
`useDialogPresence` e `useCreateDialogAction` (`src/hooks/`). Animações de diálogo e abas:
`src/components/motion/dialog-panel-motion.ts` e `tab-motion.ts`.

- **Nome como link** (OPE-172, padrão do projeto): o nome do item da lista é o link para a página dele,
  com `ItemNameLink` (`src/components/list/ItemNameLink.tsx`; sublinhado no hover e anel de foco). Não
  use ícone/botão "Visualizar"/"Abrir" para isso. Usado em Agentes rotineiros (configurações) e Plugins.
- **Um item em uso** (`ActiveItemRow`, contas do OpenCode, chaves de IA e versões de plugin): o card
  inteiro põe o item em uso; `onRename`/`onRemove` são opcionais (sem eles, sem os botões),
  `activatable={false}` desenha o card sem o botão que cobre a linha (item que não pode ser posto em
  uso) e `badges` entram ao lado do nome. `activeBadgeLabel` troca o texto do selo do item ativo (padrão "Em uso"; a
  importação de contas do OpenCode usa "Selecionada" com `onDeactivate` para marcar e desmarcar). `actions` só
  aparecem no hover/foco do card; `trailing` é o controle no canto direito da linha do nome **sempre visível**, acima
  do botão do card e sem repassar o clique a ele (`data-slot="item-trailing"`; ex.: o checkbox "Renovar" da importação
  de contas do OpenCode).
- **Exportar em JSON** (`JsonExportDialog`, `src/components/ui/json-export-dialog.tsx`, OPE-237): o texto num bloco
  somente leitura com **Copiar** (vira "Copiado") e **Fechar**; `loading` mostra o skeleton do bloco e `error` o
  `ErrorState` com Tentar novamente, nunca um JSON vazio. `controls` põe controles acima do bloco (ex.: a escolha dos
  itens) e `empty` mostra um estado vazio no lugar do JSON, com Copiar desativado (OPE-257). O diálogo cabe na altura da janela (`max-h-[90dvh]`): o corpo rola e o rodapé
  com Copiar fica sempre visível. Usado na aba Visualização do
  Engramind, nas contas do OpenCode e nos agentes rotineiros.
- **Importar em JSON** (`src/components/ui/json-import/`, extraído das contas do OpenCode na OPE-257): use estas peças em
  todo Importar com revisão, sem copiar markup. `JsonImportDialogShell` (origem → skeleton → revisão com transição,
  alerta de falha, confirmação e o rodapé Voltar/Cancelar/Ler/Importar), `JsonImportSourceStep` (Arquivo `.json` ou
  Colar texto, erros por campo e o estado "arquivo sem itens", textos por props), `useJsonImportSource` (estado da
  origem, leitura do arquivo e a geração que descarta leituras antigas), `ImportReviewList` + `ImportReviewSkeleton`
  (lista rolável virtualizada com o cabeçalho), `ImportSummaryBar` (chips com `AnimatedNumber`, `IMPORT_CHIP_CLASSES`),
  `ImportSelectionActions` ("Selecionar todas (N)"/"Limpar seleção") e `ImportConfirmBox` ("Entendo que…"). A leitura
  pura do JSON (mensagens de sintaxe com linha/coluna e caminhos `agents[1].triggers[0].to`) fica em
  `src/lib/json-import.ts`. Usado nas contas do OpenCode e nos agentes rotineiros.
- **Envio de arquivos** (`FileDropzone`, `src/components/ui/file-dropzone.tsx`, OPE-237): arrastar e soltar ou escolher,
  com `accept`, `multiple` e os textos configuráveis (o `AttachmentDropzone` das tarefas é ele com os textos de anexos).
- **Escolha com busca** (OPE-172, regra do projeto): filtro ou campo que escolhe numa lista de opções usa
  o `SearchPicker` (`src/components/ui/search-picker.tsx`; `defaultOpen` abre a lista ao montar, OPE-257), com busca — nos filtros de lista, o
  `CadastroSearchPicker` (`src/components/list`: fundo do card, resumo "Todos"/rótulo/"N itens", botão de
  limpar e seleção múltipla). Nunca `Select` cru nem multiselect sem busca. Exceção: escolha única numa
  lista pequena e fixa usa `OptionTabs`. A regra vale para o que for criado ou alterado; os filtros
  antigos com `CadastroMultiSelect` migram quando a tela for mexida.
  - `SearchPicker` em seleção múltipla: `selectedKeys` (a opção mostra a marca e `aria-checked`) +
    `closeOnPick={false}`.
  - Em árvore: `getParentKey`/`getDepth` (itens em ordem de leitura). Sem busca, recuo por nível
    (`data-depth`); com busca, os ancestrais de cada resultado continuam visíveis e o `renderItem`
    recebe `{ searching }` para mostrar o caminho. No `CadastroSearchPicker`, basta passar `parent`,
    `depth` e `path` nas opções (ex.: filtro Slot de `/plugins`).
- **Debug de logs** (terminal, coluna e modal): `DebugLogConsole` + `useDebugTerminal`,
  `useDebugLogStream` (fonte: `fetch`, canal e evento), `DebugLogsPanel`, `DebugLogsDialog` e
  `DebugToggleIconButton`, da central de integrações (`@nandobfer/integracoes/react`). As integrações
  (`IntegrationDebugConsole`, `LogsPanel`, `IntegrationDebugDialog`, `DebugToggleButton`) e os plugins
  (`PluginDebugConsole`, `PluginDebugDialog`) são adaptadores sobre eles: debug novo reaproveita esses
  componentes, sem copiar o markup.

### Recursos instaláveis (`src/components/resources/`) e listas de liberação

Extraídos da aba de recursos do OpenCode (OPE-153) e usados também pelas Skills do Agente Opex:
`ResourceListCard` (cabeçalho com contador e ações, busca por nome com fuse.js, filtro de situação em
`OptionTabs`, lista virtualizada acima de 50 e os estados carregando/vazio com ações/erro com Tentar
novamente; campo extra ao lado da busca pelo `toolbar`), `ResourceListSkeleton`, `ResourceRowFrame` +
`ResourceVersionText` (nome, selos, descrição, switch e menu de ações; destrutivas depois de um
separador), `MarkdownResourceFields` (nome, descrição e corpo em Markdown dentro de um formulário RHF de
quem chama) e `ResourceSourceField` (origem da instalação). Liberar itens a um agente (skills, MCPs do
host) usa `SearchableCheckList` (`src/components/ui/check-list/`): switches com busca, virtualização e
as chaves salvas que sumiram da origem marcadas, sem bloquear o salvamento.

### Anexos em campos de mensagem (`src/components/chat-attachments/`)

Kit compartilhado pelo chat do Agente Opex e pelos campos da mesa de trabalho: `AttachButton` (clipe +
seletor de arquivos) e `pasteFiles` (colar), `FileDropZone` (área de soltar animada; `compact` para
um campo de texto), `AttachmentChips` (miniatura/ícone, progresso, erro com nova tentativa, remover) e
`MessageFiles` (anexos numa mensagem: miniaturas que ampliam e download). A fila de envio (reserva →
PUT no S3 → confirmação) é `createChatUploads` (`src/hooks/useChatUploads.tsx`): cada feature cria a
sua com os endpoints dela. Na mesa, use `AttachableTextarea` (`features/agentic`).

## Layout das páginas

- Toda página renderiza **dentro do shell** (`AppShell`: sidebar + cabeçalho), montado no layout
  do grupo `src/app/(app)/` por `AppLayoutShell`. O shell define o espaçamento externo único:
  `<main>` com `px-4 py-6 md:px-6 lg:px-8`. Exceção da própria casca: nas rotas de
  `EVEN_PADDING_PAGE_HREFS` (Central de desenvolvimento) o horizontal acompanha o vertical no desktop
  (`px-4 py-6 md:px-6`, `CONTENT_PADDING_X_EVEN`) — a página continua sem padding próprio.
- **Nenhuma página define margem, padding ou largura máxima externos** (`mx-auto`, `max-w-*xl`,
  `p-*` na raiz). A raiz da página é só `flex flex-col gap-6` (ou `space-y-6`); cartões e tabelas
  ocupam a largura.
- Rota prevista e ainda não implementada tem **página própria** dentro do shell com o bloco
  `InDevelopment` (`src/components/feedback/InDevelopment.tsx`) — nunca a 404. Para marcar um
  controle isolado use `InDevelopmentBadge` (`src/features/layout/components/ModulePlaceholder.tsx`).
- Endereço desconhecido cai no `ShellNotFound` dentro do shell (`src/app/(app)/[...rest]`).
- Toda rota do menu tem arquivo de página (teste `__tests__/app/in-development-pages.test.tsx`).
- Página de formulário/detalhe: cabeçalho com botão ghost `ArrowLeft` para a lista + `h1`
  `text-lg md:text-2xl` + descrição `text-sm text-muted-foreground` (ex.: `DetailHeader`);
  conteúdo em cards, `gap-6` entre seções e entre cards lado a lado; cards com `p-6`.
- Ações do formulário ficam num **rodapé em linha**, nunca em barra flutuante/`sticky`:
  `flex flex-wrap justify-end gap-2 border-t pt-6` com todos os botões à direita
  (`FormFooter` de `src/components/ui/form-footer.tsx`, `DetailActions`, `TabFooter`).
- Páginas Novo/Editar usam o kit de `src/components/form-page/` (OPE-211): `FormPageHeader` (voltar,
  título, descrição, status e ações à direita; o `ServiceForm` do Financeiro e o ambiente usam),
  `FormSection` (card com âncora `scroll-mt-6`, título, descrição e ações), `FormSectionNav` (índice das
  seções: seção visível por `IntersectionObserver`, ponto nas alteradas, alerta nas com erro; preso à
  lateral só no `lg`, faixa no topo abaixo dele; `scrollToSection` rola e foca o campo inválido) e
  `useUnsavedChangesGuard(dirty)` ("Descartar alterações?" no Cancelar/voltar, nos links internos do app
  , no botão voltar do navegador — `popstate` com uma entrada sentinela de mesma URL no histórico, consumida
  antes de qualquer saída confirmada para o editor não ficar duplicado — e no `beforeunload`). Formulário longo: seções em cards com
  o índice, ações no cabeçalho e no `FormFooter`.
- Escolha múltipla em lista longa usa `MultiAutocomplete` (`src/components/ui/multi-autocomplete.tsx`):
  busca tolerante (fuse.js), teclado (↑/↓/Enter/Esc, Backspace remove o último), grupos com
  "Selecionar todas" opcional e os escolhidos como chips abaixo do campo. Valores livres usam
  `ChipInput` (`chip-input.tsx`).
- Assistentes em etapas usam o `WizardStepper` de `src/components/wizard/`: etapas
  `{ id, label, icon }`, `maxReachable`, `pending` (campos pendentes por etapa, calculados com o
  schema Zod) e trilha animada. Troca de etapa com `AnimatePresence mode="wait"` (`tabSwap`).
  Com `statuses` (progresso ao vivo, hoje só o bootstrap de projeto), cada etapa mostra o próprio estado (inclusive
  `skipped`, tracejado e "não se aplica") e a trilha fica verde até a última etapa concluída ou pulada
  (`resolvedTrackIndex` em `track.ts`) e roxa até a atual; sem `statuses`, uma barra roxa só.

## Qual padrão usar para cada tipo de conteúdo

Decisão do dono na OPE-208: gavetas laterais desperdiçam espaço e saíram do app. Um mesmo tipo de conteúdo abre
sempre no mesmo padrão; nenhuma tela inventa o seu.

| Conteúdo | Padrão | Exemplos |
|---|---|---|
| Acompanhar um processo longo ou ao vivo (log, passos, execução) | **Página própria**, com link, seta de voltar no cabeçalho (`AgentPageHeader` com `backHref`) e o Voltar do navegador | `/agentes-rotineiros/[id]/execucoes/[runId]` (exceção abaixo: o deploy dos ambientes) |
| Ação ou gestão rápida de um item sem perder o contexto da tela | **Dialog** centralizado (`Dialog`; fecha com Esc e clique fora, foco preso e devolvido ao gatilho) | Histórico de deploys, execução do Mentor; painel do canal do Engramind quando a lib 0.15.0 for publicada (pendente: ainda é gaveta, ver `modules/engramind.md`) |
| Lista curta de ações ou filtros **no celular** | **Folha de baixo** (`Sheet`, só `< lg`) | "Mais ações" da mesa, Filtros e Quota da central, filtros da rede no celular |
| Navegação no celular | **Gaveta lateral** (só o menu do `AppShell`) | menu principal abaixo de 1024 px |

- O `Sheet` só tem o lado de baixo: não crie gaveta lateral ou de cima (nem com `fixed inset-y-0` à mão).
- Página com conteúdo ao vivo continua recebendo o tempo real (Pusher ou NDJSON) e, ao reabrir, mostra tudo o que já
  aconteceu; sair dela não interrompe o processo no servidor.
- Um link antigo para o conteúdo (ex.: `?execucao=` da gaveta removida) é redirecionado para a página nova.
- **Exceção — deploy dos ambientes** (OPE-247, decisão do dono): o progresso e o log do deploy abrem num **Dialog** em
  `/ambientes` (`DeployDialog`, como o modal de Logs), para não sair da lista; o card mostra a barra "Implantando". O
  modal não fica na URL, e a antiga `/ambientes/deploys/[id]` redireciona para `/ambientes?deploy=<id>`, que o abre
  (ver `modules/environments.md`, "Modal do deploy").

## Menu lateral (`AppSidebar`)

Tema escuro com as boas práticas do **SideNavigation/Sidebar/Shell do Design System Sipal**.

- **Visual**: fundo `bg-sidebar` (quase preto violeta) com borda `sidebar-border`, logo no topo
  (símbolo violeta `public/opex-mark.png`, sem caixa, com brilho primário sutil, via
  `withBasePath`), item ativo em `bg-sidebar-accent` com barra `bg-primary` (com brilho) à esquerda
  via `layoutId`. No **desktop a barra é sempre recolhida** (68px): não há botão de recolher/expandir;
  a **versão** fica na linha inferior e o **avatar** do dono (`APP_OWNER_NAME`) no rodapé abre um
  **popover** com a ação "Sair" (encerra a sessão). A gaveta do mobile (< 1024px) é expandida
  (240px) e mantém dono, versão e "Sair" inline. Animações em Framer Motion
  (entrada dos itens, `whileHover x:4`, `whileTap 0.98`, largura, gaveta).
- **Seções** (`NavSectionDef { id, label?, items }` em `src/features/layout/navigation.ts`,
  `APP_NAV`): uma seção sem título com Tarefas, Central de desenvolvimento, Engramind e os grupos
  Agentes (os 10 agentes do catálogo `AGENT_CATALOG`, OPE-122), Contábil (Horas agênticas, Financeiro), o item Integrações e
  o grupo Configurações (Ambientes). Até 7 entradas por seção. Título em
  caixa-alta é um botão com `aria-expanded` que abre/fecha a lista; fechadas ficam no
  `localStorage` (`opex-sidebar-closed-sections`); a seção da página atual sempre abre ao
  navegar para ela. Recolhido, o título vira divisor. `APP_NAV_ITEMS` (`flattenNav`) serve o
  título do cabeçalho. Novo item de menu = nova entrada em `APP_NAV` + página em `src/app/(app)/`.
- **Grupos** (`NavGroupDef`, `SidebarNavGroup`): um item da barra que abre um painel à direita
  (portal, fora da barra) ao passar o mouse, por clique, toque ou teclado. Detalhes em
  `modules/layout.md`. Use grupo, e não seção com título, para juntar itens na barra recolhida.
  Item do grupo com `NavItemDef.settings` ganha, ao lado do link, o botão de configurações
  (`SidebarPanelRowNavAction`, OPE-229: Agentes → aba em `/integracoes/ia`).
- **Linha de painel com ações** (submenus de Integrações e de Agentes): `<li>` com `SIDEBAR_PANEL_ROW`, link com
  `SIDEBAR_PANEL_ROW_LINK` e `hover:bg-transparent`, e os botões como irmãos do link (nunca dentro dele),
  tamanho `SIDEBAR_PANEL_ROW_ACTION` (`sidebar-styles.ts`). Ação nova numa linha de painel reaproveita essas
  classes e o `SidebarPanelRowAction`.
- **Item com painel de hover** (`NavItemDef.panel`, `SidebarHoverNavItem`): navega no clique e abre um
  painel à direita no hover (ex.: Integrações com o submenu das integrações). Reaproveita a moldura dos
  grupos (`SidebarHoverPanel`) e as classes de link de painel (`SIDEBAR_PANEL_LINK*` de
  `sidebar-styles.ts`). Detalhes em `modules/layout.md`.
- **Itens**: ícone 20px, rótulo 14px, `aria-current="page"` no ativo; recolhido, nome acessível
  (`aria-label`) e Tooltip à direita.
- **Contadores** (`SidebarBadge`, `NavItemDef.badge`): número pt-BR com "99+" (`formatBadge`), texto
  para leitor de tela (`badgeLabel`), animação curta ao mudar; recolhido, o ponto de aviso também é
  anunciado. Nenhum item usa contador ainda (`NavBadgeKey = "tasks"` reservado).
- **Acessibilidade**: `nav` com nome ("Menu principal"); foco visível só por teclado
  (`SIDEBAR_FOCUS_RING`, anel interno na primária); "Pular para o conteúdo" é o primeiro link
  (`#main-content` no `<main>`).
- **Gaveta (< 1024px)**: botão de menu com `aria-expanded`/`aria-controls`; ao abrir, foco no
  primeiro link e resto da tela `inert`; fecha com Esc, fundo, "Fechar menu" (foco volta ao botão)
  ou ao escolher um link (`useDrawerFocus`).
- Testes: `__tests__/features/layout/{navigation,app-sidebar,app-shell-drawer,sidebar-nav-group,sidebar-hover-nav-item}.test.*`.

## Estados obrigatórios

Toda tela ou bloco que carrega dados trata:

- **Carregando**: skeleton no formato do conteúdo (operações acima de 200 ms), com as mesmas
  larguras, alturas e estrutura do resultado final. **Toda alteração de interface atualiza o
  skeleton correspondente no mesmo commit**; quando der, os dois usam as mesmas constantes de classe
  (ex.: `board-layout.ts` do kanban de Tarefas, `TABLE_COLUMN_WIDTHS` da tabela);
- **Vazio**: ícone + texto descritivo + ação pertinente;
- **Erro**: mensagem pt-BR acionável + "Tentar novamente";
- **Em desenvolvimento**: recursos fora do escopo exibidos sem dados simulados nem controles que
  pareçam funcionar.

Ações críticas (excluir, revogar token, parar timer de outra tarefa) exigem diálogo de
confirmação explícita (`AlertDialog`).

## Animações (Framer Motion)

A experiência do usuário é prioridade. Anime **sempre que adequado** e **sempre com
`framer-motion`**.

```tsx
import { AnimatePresence, motion } from 'framer-motion';

<AnimatePresence mode="wait">
  <motion.div
    key={activeTab}
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -8 }}
    transition={{ duration: 0.2 }}
  >
    {content}
  </motion.div>
</AnimatePresence>
```

Onde animar:

- entrada/saída de elementos, diálogos, folhas, popovers (`AnimatePresence`);
- troca de abas e etapas de assistentes (`mode="wait"`);
- listas que ganham, perdem ou reordenam itens (tarefas, filas);
- feedback de sucesso/erro/carregamento de ações;
- números e contadores (componente `AnimatedNumber`, no padrão do Smart Desk);
- reordenação (`Reorder.Group`/`Reorder.Item`) e arrastar e soltar (dnd-kit + `motion`).

Regras:

- Duração curta (≈150–300 ms); nunca bloquear a interação nem atrasar a exibição de dados.
- Respeitar movimento reduzido: `MotionConfig reducedMotion="user"` no layout raiz e
  `useReducedMotion` quando a animação for essencial à compreensão.
- Não animar com CSS/JS manual nem com outra biblioteca quando o Framer Motion atende; hover e foco
  triviais podem usar classes Tailwind (`transition-colors`).
- `layout`/`layoutId` com parcimônia: no Smart Desk já causaram tela em branco em páginas com
  muitos elementos ou portais. Teste a tela real antes de adotar.
- Resposta otimista: mutações de efeito imediato atualizam o cache do TanStack Query antes da
  resposta; em falha, revertem com animação e mostram toast.

### Kanban

- Arrastar e soltar com `@dnd-kit/core` + `@dnd-kit/sortable`; o card acompanha o cursor
  (`DragOverlay`) e as demais cartas abrem espaço com animação.
- Soltar dispara mutação otimista; o card assenta na nova posição em menos de 0,3 s.
- Colunas com muitos cards usam virtualização (TanStack Virtual) sem perder a animação de entrada.

### Listas reordenáveis (padrão obrigatório)

Arrastar para ordenar é drag and drop de verdade, nunca só um puxador minúsculo que reordena depois de
soltar (bronca do dono na OPE-224). Referências: `SortableTaskCard`/`TaskBoard` e
`src/features/opencode-accounts/components/AccountRotationList.tsx`.

- **Invólucro simples com o dnd-kit, Framer Motion dentro**: o `setNodeRef`, o `CSS.Translate` e a `transition`
  do `useSortable` vão num elemento comum (`<li>`/`<div>`); o `motion.*` que anima entrada, saída ou `y` fica
  dentro. Nunca passe o transform do dnd-kit no `style` de um `motion.*` que anima `y`/`scale`: o Framer Motion
  monta o próprio transform, descarta o do dnd-kit e o item não se move. Cards do `ActiveItemRow` usam
  `as="div"` dentro do `<li>` do sortable.
- **`DragOverlay` em portal** (`createPortal` no `body`) com a cópia levantada (sombra, anel da primária, leve
  giro/escala; nada disso com movimento reduzido, e `dropAnimation={null}`), e **placeholder tracejado** no lugar
  de origem; os vizinhos abrem espaço (`verticalListSortingStrategy`).
- **Card inteiro arrastável** (mouse com distância mínima, toque com atraso), puxador como pista visual e foco do
  teclado (`setActivatorNodeRef`); o clique de soltar não dispara a ação do card; eventos de portais (diálogos do
  item) e de campos de texto não iniciam arraste.
- **Nova ordem aplicada de forma síncrona ao soltar** (estado local, como o `setDragItems` do `TaskBoard`): o
  `onMutate` otimista é assíncrono e, sem isso, o item volta ao lugar antigo por um quadro.
- Arraste preso ao eixo e à lista (modifiers), Esc cancela, anúncios do leitor de tela em pt-BR.
- Validar o arraste de fato na prévia (mouse, toque, teclado, soltar fora, falha da gravação) antes de entregar.

### Testes de componentes animados

Mock de `framer-motion` com `Proxy` passthrough, como no Smart Desk:

```ts
vi.mock('framer-motion', () => {
  const motion = new Proxy({}, {
    get: (_, tag: string) => ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(tag, stripMotionProps(props), children as React.ReactNode),
  });
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    MotionConfig: ({ children }: { children: React.ReactNode }) => children,
    useReducedMotion: () => false,
  };
});
```

(`stripMotionProps` remove `initial`, `animate`, `exit`, `transition`, `layout` etc. antes de
repassar ao elemento DOM.)

## Redes (React Flow)

- O canvas das redes (`src/features/engramind/components/network`) usa o fundo das páginas
  (`bg-background`) e passa o tema ao React Flow por `NETWORK_FLOW_THEME` (variáveis `--xy-*` por
  tokens). Nunca dependa do fundo do `colorMode` da biblioteca (cinza neutro fora do padrão).
- Card ou painel sobre a rede fica numa camada fora da área com zoom (filho do React Flow), com
  tamanho fixo e preso às bordas do quadro (`MemoryCardLayer`).
- Hover, seleção e zoom não entram em `data` dos nós: use um store lido dentro do cartão, para os objetos entregues ao React
  Flow não mudarem. Exemplo: `src/features/epics/components/graph/graph-store.ts`.

## Tela cheia e maximizar

- **Tela cheia do navegador** de um elemento: `useFullscreen(elemento)` (`src/hooks/useFullscreen.ts`)
  devolve `{ active, native, toggle, exit }`, segue o `fullscreenchange` (Esc e F11 contam), sai ao
  desmontar e, sem a API ou com o pedido recusado, cai no maximizado. Exemplo: o diagrama do Agente
  Arquiteto.
- Em tela cheia o navegador só mostra o que está DENTRO do elemento: os wrappers de `src/components/ui`
  (popover, menu, dica, seletor, menu de contexto, diálogo, alerta e sheet) desenham o portal no
  contêiner de `PortalContainerProvider` (`src/components/ui/portal-container.tsx`; sem provider, o
  `document.body`). Aponte o provider para o elemento enquanto `native` estiver ligado e monte um
  `Toaster` dentro dele para os avisos.
- **Maximizar** sobre a área de conteúdo do app, sem remontar: `useMaximizedFrame`
  (`src/hooks/useMaximizedFrame.ts`), com entrada e saída animadas. Usado pelo terminal de logs das
  Integrações e pela alternativa da tela cheia.

## Gráficos (recharts via Chart do shadcn)

- Base: `src/components/ui/chart.tsx` (`ChartContainer`, `ChartTooltip`, `ChartTooltipContent`,
  `ChartLegend`). O tooltip é obrigatório em todo gráfico e segue o padrão: título, cor + série +
  valor formatado em pt-BR (`valueFormatter`) e uma linha de contexto (`footer`: %, origem, o que
  fazer). Não desenhe gráfico em SVG à mão.
- Os gráficos prontos do CRM (`BarsChart`, `DonutChart`, `TrendLineChart`, `RankedBarsCard`…) NÃO
  foram copiados (o CRM não está disponível nesta máquina); a tela Dashboards implementou os seus, hoje compartilhados em
  `src/components/metrics/charts/` (usados pelos Dashboards, pelo portal e pelas páginas dos agentes),
  sobre a base acima, e novos gráficos devem reusar esses componentes — junto com os de
  `src/components/metrics/` (`KpiCard`/`KpiGrid`, `LastUsedKpi`, `MultiLineChart` com legenda de caixas
  de seleção salva no navegador, `UsageByDateChart` (com `height` para versões compactas), `MetricsFiltersBar`,
  `MetricsPeriodFilter` (abas de período + intervalo personalizado, para qualquer `ListFilters`) e `MetricsOverviewSkeleton`,
  com as classes de `layout.ts`) — (copiando/adaptando de `~/code/crm-marketing-campanhas` quando ele estiver acessível).
- Número sobreposto ao centro (rosca, medidor, anel) fica atrás do tooltip: `wrapperStyle=
  {TOOLTIP_ON_TOP}` no tooltip e `z-0` no número.
- A tabela oculta fica num contêiner `relative` (e o `<main>` do `AppShell` é `relative`):
  elemento absoluto sem ancestral posicionado ia para o fim da página e fazia o layout inteiro
  rolar além do conteúdo.
- Cores: `var(--chart-n)` (paleta do tema em `globals.css`, derivada da primária); significados
  fixos (erro, alerta) usam cores semânticas. Nunca cor fixa no código.
- Animação das séries: a do recharts via `useChartAnimation()` (desligada com movimento reduzido)
  — exceção registrada no AGENTS.md. Blocos e cards ao redor entram com Framer Motion.
- Acessibilidade e testes: cada gráfico tem `role="img"` + `aria-label` e uma tabela oculta
  (`ChartDataTable`, linhas com `data-barra`) com os mesmos números — `sr-only` no contêiner e
  nome em `aria-label`, nunca `<caption>` (o navegador desenha o caption fora da tabela oculta e
  ele aparece flutuando); os testes leem essa tabela e
  o `ChartTooltipContent` direto (o DOM de teste não mede o `ResponsiveContainer`).
- Sem dado é lacuna (`null`), nunca zero.

## Formulários

- react-hook-form + `zodResolver` com **o mesmo schema Zod** usado na API.
- Validação em tempo real (`mode: 'onChange'` ou `'onTouched'`), mensagens pt-BR abaixo do campo.
- Botão de envio mostra estado de carregamento e fica desabilitado durante o envio; resultado via
  toast do sonner.
- **Assistente por etapas**: "Próximo" e "Enviar" são botões distintos (`key` diferente) e o
  "Próximo" chama `event.preventDefault()`. Um único botão que troca de `type="button"` para
  `"submit"` ao avançar para a última etapa envia o formulário no meio do clique.

### Layout: campos ocupam toda a largura disponível

Regra obrigatória em diálogos, abas, cards e passos de assistente:

- Nenhum campo, seletor (`Select`, `OptionTabs`, date picker) ou grupo de campos termina antes do fim
  da linha. Não limite campos com `max-w-*` ou `w-[...]` dentro de formulário.
- Grades de 2 colunas usam as constantes de `src/components/ui/form-grid.ts` — `FORM_GRID`
  (`gap-4`), `FORM_GRID_COMPACT` (`gap-3`, listas dinâmicas) e `FORM_GRID_WIDE` (`gap-5`,
  integrações). Elas fazem o último campo de uma quantidade ímpar ocupar a linha inteira, o que
  cobre campos condicionais (ex.: URL do servidor só no Pusher em modo host) e listas com
  quantidade variável (parâmetros de API).
- Linha com exatamente 3 campos curtos usa `FORM_GRID_3` (`sm:grid-cols-3`). Nunca deixe um campo sozinho em
  meia linha para "completar" a grade de 2 colunas.
- Campo curto fixo é permitido só ao lado de outro que estica, completando a linha
  (ex.: `grid-cols-[1fr_96px]` para Cidade + UF), sem limitar a largura do conjunto.
- Escolha única numa lista pequena (2–4 opções) usa `OptionTabs` (`src/components/ui/option-tabs.tsx`),
  que ocupa a largura toda — nunca chips do tamanho do texto. Em linhas de tabela/lista use `size="xs"` com rótulos curtos e o texto completo em `title` de cada opção (vira dica
  e nome acessível), para o seletor e o campo (`h-8`) caberem na mesma linha do item. Os rótulos usam
  `whitespace-nowrap` (nunca quebram dentro do botão); num cabeçalho, mantenha o grupo com `shrink-0`
  para ele passar inteiro à linha seguinte em vez de espremer as opções.
- Listas de **nome e valor** (variáveis, environment, labels) usam `KeyValueRows` (`src/components/ui/key-value-rows.tsx`,
  controlado, com entrada/saída animadas e `KEY_VALUE_ROW` para o skeleton). Linhas de lista sem id próprio que animam
  entrada e saída usam `useRowIds(length)` do mesmo arquivo (chaves estáveis; `removeAt` antes de tirar a linha).
- **Linhas de consumo** (CPU, RAM, swap, disco e afins) usam `UsageBars` (`src/components/metrics/UsageBars.tsx`,
  OPE-211) sobre a `UsageBar`: lista de `{ key, label, percent, detail, ariaLabel }` ou `{ key, label, emptyText }` (linha
  só com texto, ex.: "Sem swap", "lendo…"). Usada pelo painel "Servidor e quota" (`HostMetricsRows`) e pelos cards de
  Ambientes; não monte as barras à mão. Com `compact` (OPE-218; também na `UsageBar`) cada barra vira uma célula curta
  para ficar lado a lado numa grade: rótulo e % numa linha, a trilha (ou o texto sem valor) numa faixa de altura fixa e
  o detalhe no `title`. As classes ficam em `src/components/metrics/usage-bar-layout.ts`, reaproveitadas pelos skeletons
  (coluna Recursos dos containers em Ambientes).
- **Copiar um valor** (link, token, comando) usa `CopyButton` (`src/components/ui/copy-button.tsx`, OPE-211): botão de
  ícone com `label` (rótulo acessível e `title`), `navigator.clipboard`, toast `successMessage` e o ícone de copiado
  animado que volta em 1,5 s (`resetMs={null}` mantém). O `SecretReveal` usa o mesmo botão; não escreva outro copiar.
- **Provedor e modelo de IA** usam sempre os componentes de `src/features/ai/components`: `AiProviderTabs`
  (só os conectados; desconectado desabilitado com "X: não conectado"; `allowed`, `extraOptions` como
  "Local"/"Desligado" e `emptyText`) + `ModelPickerField` (+ `VariantSelectField`). Usados em
  `/integracoes/ia`, Agente Opex, Agente Mentor e na "IA do Opex" do Engramind — nunca um `OptionTabs`
  de provedores próprio. Escolha múltipla de modelos (ex.: reservas) usa `MultiAutocomplete`. A
  **temperatura** usa `TemperatureInput` (`@nandobfer/integracoes/modules/integrations/ia/features/ai/components/TemperatureInput`: 0 a 2, passo
  0,1, "Padrão do modelo", vazio = `null`) em todas as telas de IA, nos agentes e no Engramind.
- Escolha de **um** item numa lista grande ou rica (ex.: tarefa) usa
  `SearchPicker` (`ui/search-picker.tsx`) em vez de `Select`: popover com busca (local fuse.js por
  `searchKeys` ou no servidor por `onSearchChange`), opções ricas via `renderItem`, ↑/↓ +
  Enter, opções bloqueadas com motivo (`disabledReason`) e entrada/saída animadas. A ordem das
  opções é a recebida, salvo `orderItems` (ex.: **uso recente**, ver `modules/repository-recency.md`)
  — a ordenação entra ANTES da busca, então a relevância do fuse.js prevalece e a ordem decide os
  empates. Já `pinFirst` fixa itens no topo **depois** da busca (com termo, os fixados que casam vêm
  antes, e o corte de itens visíveis acontece depois). Ele é usado pelos **modelos favoritos**, ver
  `modules/ai.md`. `renderItemAction` põe uma ação à direita da opção (ex.: estrela). Ela fica fora do
  botão da opção, então clicar nela não escolhe nem fecha. Sem essas props, o markup não muda. O gatilho com cara de campo é o `FieldTrigger` (`ui/field-trigger.tsx`). `Select` fica para
  listas curtas e simples. Ao fechar, `onCloseAutoFocus` entrega o evento de restauração de foco no
  gatilho: quem escolheu um item e vai devolver o foco a **outro** campo chama `event.preventDefault()`
  (ex.: escolher o repositório na prévia foca a descrição — `modules/tasks.md`).
- **`Select` dentro de `<form>`**: o Radix espelha o valor num `<select>` nativo oculto e chama
  `onValueChange("")` quando o valor controlado muda antes de a opção existir (ex.: `form.reset`
  com o valor salvo). O wrapper `Select` de `ui/select.tsx` **ignora esse `""`**, para o campo
  não ficar vazio nem o formulário "sujo" sozinho: use sempre ele, nunca o `Select` do `radix-ui`
  direto. Represente "nenhum" com um marcador (ex.: `__none__`/`__default__`), nunca com `""`, e
  mostre uma opção reserva para o valor desconhecido ("Carregando…"/"removido") em vez de deixar o
  campo vazio — como o `ColumnsCard` e o `AgentConfigFields`.
- **Período** (início e fim) num formulário usa um só `DateRangeCalendar`
  (`ui/date-range-calendar.tsx`), nunca dois `DatePicker`; o `PresetDateRangeFilter` é só para
  filtros de lista.
- **Valores em R$** usam `MoneyInput` (`ui/money-input.tsx`, digitação bancária do Smart Desk,
  `formatNumberBR`/`parseBankingInputBR` de `src/lib/format.ts`); nunca `type="number"` para dinheiro.
- **Liga/desliga** em formulário usa `ToggleCard`/`FormToggleCard` (`ui/toggle-card.tsx`): rótulo + descrição à esquerda;
  situação ("Ativo"/"Inativo", configurável por `onLabel`/`offLabel`) + `Switch` à direita. Nunca
  checkbox para liga/desliga. Quando o interruptor é o conteúdo de um `Card` (ex.: o card só tem a
  chave, ou a chave vem logo abaixo do cabeçalho), use `bare` (sem borda/fundo/espaçamento): nunca
  card dentro de card.
- **Texto longo em Markdown** usa `MarkdownField` (`ui/markdown-field.tsx`): barra de formatação
  (negrito, itálico, cabeçalho, link, imagem, lista, citação e código), abas **Escrever /
  Visualizar** animadas (Framer Motion) e prévia com o componente `Markdown`. Nunca um `Textarea`
  cru para descrição — é o mesmo campo no `TaskForm` e no portal do cliente (`modules/orcamentos.md`).
  Com `uploads` (contrato `MarkdownUploads`: `enqueue`, `items`, `retry`, `cancel`, `dismiss` — a fila
  de anexos da feature o satisfaz), **colar ou arrastar** mídia no campo enfileira o arquivo na
  **mesma fila** da tela e insere a referência **na posição do cursor** quando a confirmação conclui,
  sem sobrescrever o texto digitado durante o envio. O envio aparece inline no campo
  ("Enviando"/"Confirmando" + progresso) e, ao falhar, mostra a mensagem pt-BR com **tentar de novo**
  (reaproveita o arquivo já enviado) e **descartar**; nada é inserido na falha. Sem `uploads`, colar
  arquivo não interfere no campo. Pela `ref` (`MarkdownFieldHandle.focus()`), quem seleciona dado em
  outro campo devolve o foco ao texto — se a aba **Visualizar** está ativa, o campo troca para
  **Escrever** e foca quando o textarea monta.
- **Mídia de anexo no Markdown**: o `Markdown` resolve a referência estável
  (`/api/attachments/{id}/content`, com `#audio`/`#video`) pelo componente
  `ui/markdown-media.tsx` — imagem, `audio`/`video` com controles ou link de download. Nunca HTML cru.
- **Cores do Markdown** (todo o app, inclusive a saída dos agentes), no estilo do OpenCode, pelos
  tokens do `globals.css`: títulos `text-md-heading` (lilás `#b366ff`), negrito `text-md-strong` e
  marcadores de lista/checkbox em âmbar (`#fbbf24`), código inline com a pílula `bg-muted` e texto
  `text-md-code` (verde `#34d399`), blocos de código em texto neutro, citação com borda
  `border-md-quote` (ciano `#22d3ee`) e tachado em `text-muted-foreground`. Nomes de ferramentas no
  stream dos agentes (mesa de trabalho e Agente Opex) usam `text-agent-tool` (ciano). Ajuste a paleta
  só pelas variáveis `--md-*`/`--agent-tool`, nunca com cor fixa no componente.
- **Ações por linha do Markdown** (`lineAction`, tipos em `ui/markdown-line-action.tsx`): opcional,
  põe um botão de ícone no fim de **cada linha renderizada**: linhas unidas por quebra simples (que o
  Markdown mostra juntas) formam uma só (`line`..`endLine`); `<br>`/quebra forçada separa. O plugin
  `rehypeLogicalLines` (`src/lib/markdown/rehype-logical-lines.ts`) agrupa parágrafos, títulos,
  itens de lista (aninhados inclusive), linhas de tabela (botão na última célula) e cada linha de
  código (sem as cercas) pela posição no fonte. **A renderização não muda**: os marcadores são
  inline, os separadores originais (`\n`, `<br>`) ficam entre eles e o botão sem badge é uma âncora
  de largura zero (sobrepõe no hover, não empurra o texto). O `MarkdownLine` mostra o botão no
  hover/foco e o esconde com atraso de 300 ms, alcançável durante ele (com uma faixa que cobre o vão
  até o texto; no toque, sempre visível e discreto), e o deixa fixo, ocupando espaço, com badge
  (`count(line)`, `AnimatedNumber`) e fundo `bg-primary/5` quando há contagem. `renderPopover` abre
  um popover no botão; senão o clique chama `onSelect({ line, endLine, text, code })` (`text` sem
  marcadores de bloco, via `quoteOf`). `anchorId` gera `data-md-anchor="{anchorId}:{linha}"` e
  `flash` destaca a linha (Framer Motion). Sem `lineAction`, o `Markdown` herda do
  `MarkdownLineActionProvider` mais próximo; `lineAction={null}` desliga. Linhas e hash puros em
  `src/lib/markdown/lines.ts` (`sourceLines`, `normalizeLine`, `lineHash` FNV-1a).
- **Copiar bloco de código** (`ui/markdown-code-block.tsx`, OPE-189): todo `pre` do `Markdown` (todo o
  app: saídas dos agentes, tarefas, planos, comentários) tem o botão de ícone **Copiar bloco de código**,
  um por bloco e **sempre visível** (não depende de hover). Fica no canto superior direito, numa faixa
  que não rola: o `<pre>` (`mr-8`, rolagem horizontal) termina antes dela e a borda/fundo ficam no
  contêiner, então o botão nunca cobre o código nem o citar do fim de cada linha (que fica à esquerda
  dele). Essa posição foi decisão do dono no planejamento da OPE-189 (plano v1, R2) e substitui a ordem
  "copiar à esquerda do citar" do texto original da tarefa: o citar não fica no canto do bloco, e sim
  colado ao fim do texto de cada linha, dentro da área que rola. O texto copiado sai do nó hast (`codeBlockText`, `src/lib/markdown/code-text.ts`), nunca do
  DOM: sem cerca, rótulo de linguagem, botões ou badges de linha, e sem a quebra final. Copia por
  `copyText` (`src/lib/clipboard.ts`, com o `execCommand` fora de HTTPS); ao copiar, o ícone vira um
  check `text-primary` por 2 s (`CODE_COPIED_MS`, troca com Framer Motion) e um `aria-live` anuncia
  "Copiado"; se nenhum caminho funcionar, toast de erro e o bloco segue intacto. O clique não propaga
  (cards clicáveis). Código inline não ganha botão.
- **Copiar a seleção como Markdown** (OPE-220; `ui/markdown-copy.ts`, núcleo em `src/lib/markdown/copy.ts`):
  selecionar e copiar (Ctrl+C, menu de contexto, "Copiar" do toque) qualquer trecho de um `Markdown` — todo
  o app: chats, relato do rotineiro, tarefas, planos, portal, plugins — põe em `text/plain` o **Markdown-fonte
  do trecho** e em `text/html` o HTML do trecho (colar formatado em editores ricos), ambos sem os controles
  (citar/comentar a linha, badge, copiar o bloco, ação da seleção) e sem os atributos `data-md-*`. O plugin
  `rehypeSourceOffsets` (`src/lib/markdown/rehype-source-offsets.ts`, antes do `rehypeLogicalLines`) grava em
  cada elemento os offsets no fonte (`data-md-start`/`-end`), os do conteúdo sem marcadores
  (`data-md-content-start`/`-end`) e a tag original (`data-md-tag`); o `pre` tem o conteúdo entre as cercas. A
  raiz leva `data-md-root` e o fonte fica num `WeakMap` (`registerMarkdownSource`); um único listener `copy` no
  documento vive enquanto houver um `Markdown` montado. Cada ponta da seleção é alinhada ao fonte dentro do
  elemento anotado mais interno (caractere igual anda nos dois, espaço casa com espaço, o resto do fonte —
  marcação, `\`, `> `, indentação — é pulado; uma referência de caractere (`&copy;`, `&#169;`, `&#xA9;`,
  `&amp;`, `&NotEqualTilde;`) casa inteira com toda a sequência que ela virou na tela — nomeadas decodificadas
  pela tabela HTML5 do navegador; nome inexistente fica literal). Regras (decisões do dono no plano):
  - **inline** (negrito, itálico, tachado, link, código inline) só leva a marcação quando está inteiro na
    seleção; em parte, vai o texto puro do pedaço. Com inline aninhado decide o mais interno: só `ênfase` de
    `**texto com *ênfase* final**` copia `*ênfase*`;
  - **bloco** (título, item, citação) ganha o marcador quando a seleção cobre o conteúdo dele desde o começo até
    o fim ou além: só "Tít" do começo de um título copia "Tít"; o título inteiro, "## Título";
  - **bloco de código**: seleção toda dentro de um bloco copia o código puro (como o botão); cortando o bloco, o
    lado cortado ganha a cerca (a de abertura com a linguagem), só com as linhas selecionadas;
  - **tabela** cortada entre células vira linhas inteiras, com o cabeçalho e a linha delimitadora quando a
    seleção começa depois deles; dentro de uma célula, sem pipes;
  - **indentação**: o prefixo de contêiner (espaços de lista, `> ` de citação) que a primeira linha perdeu no
    corte sai também das seguintes; imagem/mídia entra inteira (`![alt](url)`), inclusive selecionada sozinha
    (sem texto na seleção);
  - **seleção mista** (Markdown e interface, ex.: várias mensagens com nome e horário): as partes renderizadas
    em Markdown e o texto da tela entre elas como hoje (`Range.toString()`, sem as quebras que a cópia nativa
    poria entre blocos), juntos por linha em branco.
  Fora do `Markdown`, com o foco num `input`/`textarea`/`contenteditable`/editor, com o evento já tratado
  (`defaultPrevented`) ou quando o alinhamento falha (texto renderizado sem par no fonte), a cópia segue a
  nativa. O registrador do Vim (`vim-setup.ts`, `copiedSelection`) recebe o mesmo Markdown
  (`selectionClipboard`).
- **Citar a linha no campo do agente** (`src/components/agent-reply/`): `ReplyTargetProvider` dá às
  saídas de IA da subárvore a ação "Citar no campo de resposta", que insere `> linha` + linha em
  branco no cursor (`insertQuote`, `src/lib/markdown/quote.ts`), sem apagar o texto, e foca o campo.
  Os campos se registram com `ReplyTextarea` (ou `useReplyTarget`); o destino é o focado por último,
  senão o de maior `REPLY_PRIORITY` (pergunta do agente > mensagem/feedback > informações extras >
  chat). Sem campo, o host pode abrir um (`useReplyFallback`); sem nada, a linha vai para a área de
  transferência com toast. Linha de código vira código inline. Montado na mesa de trabalho (saída e
  plano; cada fork tem provider próprio), no refinamento e no chat do Agente Opex. Selecionando
  texto, **Citar o trecho no campo de resposta** cita só o trecho (cada linha com `> `).
- **Popover fixo por hover** (`ui/sticky-hover-popover.tsx`, `StickyHoverPopover`, OPE-245): painel controlado
  (`open`/`onOpenChange`) ancorado num botão (`Popover.Anchor`, não `Trigger`), que **abre** no hover do mouse
  (na hora), no foco por Tab e no toque e **só fecha** com clique fora, Esc ou pelo conteúdo (sair com o cursor
  ou perder o foco não fecha; o clique no próprio gatilho ou num controle com `data-keep-popover-open`
  — `KEEP_POPOVER_OPEN_ATTR`, posto pelo "Citar no campo de resposta" via `keepsPopoversOpen` — não conta como fora). Não modal, portal no
  `usePortalContainer`, animado com Framer Motion (respeita movimento reduzido) e escopo de Ctrl+Enter.
  Hover e Tab não roubam o foco; a abertura pelo consumidor (clique) leva o foco ao primeiro campo. `disabled`
  bloqueia a abertura sem fechar um painel aberto; `touchOpensInsteadOfClick` faz o primeiro toque abrir o painel
  em vez de acionar o botão. Diferente do `useHoverPopover` (menus da barra lateral, detalhe de memória), que
  fecha ao sair com o cursor. Usado pelos popovers de formulário da barra da mesa (`ActionFormPopover`).
- **Ação sobre o texto selecionado** (`ui/markdown-selection.tsx`, montado pelo `Markdown` com
  `lineAction`; puro em `src/lib/markdown/selection.ts`): ao soltar uma seleção (mouse, teclado ou
  toque; espera de 120 ms) aparece um botão flutuante (Framer Motion) no fim dela, com o nome
  `selectionLabel` (`false` desliga). O clique abre o mesmo `renderPopover` ancorado na seleção
  (`PopoverAnchor virtualRef`) ou chama `onSelect`, com `context.selection = { text, lines,
  occurrence, startLine }`: `text` é o texto como aparece na tela (sem `**` etc.), `lines` as linhas
  renderizadas cobertas e `line` a **última** delas (âncora). O que estiver fora do Markdown é
  cortado; seleção vazia, só fora dele ou nos botões não conta; Esc esconde. `highlights(line)`
  sublinha trechos já comentados pela **CSS Custom Highlight API** (`::highlight(md-line-comment)`,
  estilo injetado em runtime por `src/lib/markdown/highlights.ts` — o build do Next não aceita
  `::highlight` no `globals.css`), sem criar elementos: a renderização não muda; sem suporte do
  navegador, não há sublinhado. Clicar num trecho sublinhado abre a ação com ele. `flash.selection`
  dá o flash no trecho (`::highlight(md-line-flash)`, 1,6 s; a Highlight API não é animável pelo
  Framer Motion — o flash da linha continua com ele).
  Use a mesma referência (`attachmentMarkdown` de `src/lib/attachments.ts`) para guardar mídia em
  Markdown; a URL assinada do storage **não** entra em texto persistido (expira).
- Fora da regra: largura do `DialogContent`/`SheetContent`, barras de filtros de lista
  (`ListFilters`/`FilterGroup`), tabelas, dashboards e cards de escolha.

### Atalhos em campos multiline (Ctrl+Enter, Ctrl+J e Ctrl+E)

Campos `<textarea>` (multiline) usam o Enter para quebrar linha; para enviar o contexto do campo
sem sair do teclado, **Ctrl+Enter** (e **⌘+Enter** no Mac) aciona a ação principal. Os atalhos são
**globais** — instalados uma única vez por `CtrlEnterSubmit` (`src/components/ctrl-enter-submit.tsx`),
renderizado no layout raiz (`src/app/layout.tsx`) — e não exigem handler por campo. O Enter simples
continua nativo (quebra linha no textarea, submete no `<input>`).

Além do envio, o mesmo listener global dá os atalhos de edição: **Ctrl+J** insere uma
quebra de linha no cursor (substituindo a seleção e respeitando `maxLength`) e **Ctrl+E** leva o
cursor ao fim da linha lógica (até o próximo `\n`). Só valem com **Ctrl puro** (sem ⌘/Alt/Shift, para
não brigar com as funções nativas do Mac) e são ignorados em campos `readOnly`/`disabled`.

Como funciona (listener de `keydown` no `document`, em fase de captura para alcançar formulários
portalados por diálogos Radix):

1. Age só em `<textarea>` — o nativo com foco ou o escondido do editor Vim (resolvido por
   `vimHostTextarea`, `src/components/ui/vim-editor/host.ts`) —, com `Enter` + (`ctrlKey` ou
   `metaKey`) e **sem** `altKey` (AltGr emite
   ctrl+alt), fora de `[data-textarea-shortcuts-ignore]`, de `[data-ctrl-enter-ignore]` e do terminal
   `.xterm`, ignorando eventos já cancelados ou em composição (IME).
2. Resolve a ação, do mais específico ao mais genérico: **escopo explícito**
   (`data-ctrl-enter-scope`) → **botão marcado dentro do `<form>`** → **botão marcado em um
   ancestral** → **o próprio `<form>`** via `requestSubmit()` (respeita a validação e exibe os
   erros). Sem alvo resolvido, não interfere no padrão.
3. Ao resolver, previne o padrão e aciona o botão (`button.click()`; um botão desabilitado não
   dispara nada) ou submete o form.

Atributos (só onde não há `<form>` — nos formulários normais nada é necessário):

- `data-ctrl-enter-submit`: no botão que deve ser acionado.
- `data-ctrl-enter-scope`: no contêiner que envolve campo + botão (torna a resolução determinística).
- `data-ctrl-enter-ignore`: em qualquer ancestral, desliga o Ctrl+Enter na subárvore.
- `data-textarea-shortcuts-ignore`: em qualquer ancestral, desliga **todos** os atalhos de textarea
  (Ctrl+Enter, Ctrl+J e Ctrl+E) e também impede que o campo vire editor Vim.

Campos que usam marcação: abas de IA ("Salvar" de cada aba, dentro do `<form>` do editor),
comentários da tarefa e do cliente, `CorrectionCard` ("Solicitar correção"), `ActionBar`
("Implementar"/envio do feedback), `StartWorkbench` ("Abrir mesa e gerar o plano"),
`AgentQuestionsCard` ("Responder") e o explorador OpenAPI ("Executar").

### Modo Vim nos campos de texto

Qualquer `Textarea` (`src/components/ui/textarea.tsx`) pode ser trocado por um editor CodeMirror com
atalhos do Vim, por **Ctrl+Tab** ou **Ctrl+Shift+Alt+V**; a preferência é do navegador e começa no modo
nativo. Só `vim={false}` e as subárvores ignoradas/terminal ficam de fora. Detalhes (selo de modo,
números de linha, comandos `:`, área de transferência e exclusões) em `modules/editor-mode.md`.

## Filtros persistidos na URL

Listas filtráveis usam um hook `useUrlFilters` no padrão do Smart Desk: a query string é a fonte
única do estado compartilhável.

- `useSyncExternalStore` + `URLSearchParams` + `history.replaceState` + `popstate` (sem
  `useSearchParams`, evitando Suspense bailout).
- Texto serializado direto; arrays separados por vírgula; valores iguais ao default são omitidos.
- Alterar filtros substitui a entrada do histórico; voltar para a rota restaura os filtros.
- Parâmetros alheios ao schema, `history.state` e hash são preservados.
- Cada tela declara schema e defaults tipados no dono do estado, não no componente visual.
- Paginação, modais e buscas internas de popovers não fazem parte do contrato.
- Link que só muda a query da **mesma** página (ex.: trocar de aba levando um parâmetro) usa `navigateInPage(href)` no
  `onClick` do `<Link>` (só no clique simples, sem tecla modificadora): `pushState` + o evento do `useUrlFilters`,
  troca imediata sem a ida ao servidor do `router.push`; caminho diferente devolve `false` e segue a navegação normal.

### Filtro de período (janela de datas)

Todo filtro ou componente de janela de data (de/até) usa o `PresetDateRangeFilter`
(`src/components/ui/preset-date-range-filter.tsx`), cópia do filtro "Data Disparo" das notificações
do Smart Desk, dentro de um `FilterGroup`. Não use pares de `<input type="date">` nem seletores
próprios.

- Botão `h-10` com o período ("Desde dd/MM/yyyy", "Até …", "dd/MM/yyyy - dd/MM/yyyy" ou o
  `emptyLabel`), destacado na cor primária quando há valor.
- Popover: "Período personalizado" com o `DateRangeCalendar` (`date-range-calendar.tsx`, cópia do
  `DeliveryDateRangePicker`: 1º clique = início, 2º = fim e fecha, clicar antes do início inverte,
  prévia ao passar o mouse) + "Atalhos" + "Limpar período".
- Atalhos: padrão Hoje, Última semana, Último mês (`DEFAULT_DATE_PRESETS`). Para personalizar
  numa tela, passe `presets` montado com `DATE_PRESET.today|week|month` e `lastDaysPreset(n,
  rótulo?)`, ou um `DatePreset { key, label, icon, getRange }` próprio; `presets={[]}` esconde a
  seção.
- Valor `{ startDate, endDate }` em `yyyy-MM-dd` (vazio = `""`), gravado na URL como `de`/`ate`.
- O `Calendar` (`calendar.tsx`) marca a seleção com `primary`, nunca cor fixa.

### Componentes de filtro (cópia do Smart Desk)

- `ListFilters` (`src/components/list/ListFilters.tsx`) é o wrapper genérico: cartão
  `CadastroFilterCard` ("Filtros" + total de registros), busca compartilhada que ocupa o espaço
  disponível (`FilterGroup` `flex-[2] min-w-[200px]`, espera de 500 ms), os filtros próprios da
  página como `children` e o botão Limpar no fim. Uma linha no desktop (`lg:flex-nowrap`), quebra
  no celular.
- Cada lista estende o wrapper num componente `*Filters` com seus `FilterGroup`s (`flex-1
  min-w-[150px..180px]`, `CadastroMultiSelect`) e mantém schema/defaults e a função pura de
  filtragem em `utils/*-filters.ts`.
- Busca solta no cabeçalho, com largura fixa, não é usada.
- **Recolhível** (`collapsible`, usado em Tarefas): o cartão começa recolhido numa linha —
  "Filtros", resumo dos filtros ativos em chips (`ActiveFilterChips`: até 4 visíveis + "+N" com o
  resto na dica; × em cada chip remove só aquele filtro; chip `subtle` para preferências como a
  ordenação), "N REGISTROS", × limpar (só com filtro ativo) e ⌄. Clicar em qualquer ponto da linha
  do título expande e recolhe; o ⌄/⌃ após o total também alterna (estado em `useFiltersCollapse`, o
  mesmo `toggle` nos dois; × de chip e limpar não alternam). Abre/fecha com Framer Motion (altura, ou só opacidade com movimento
  reduzido). Sempre começa recolhido ao entrar na página (`defaultCollapsed`, padrão `true`). Os
  chips são montados pela página (função pura da feature), nunca pelo componente genérico. Sem
  `collapsible` o cartão segue sempre aberto. No **celular** (`< md`) o resumo — os chips ou a
  mensagem "Nenhum filtro ativo · clique para filtrar" — passa para uma **linha própria**, abaixo da
  linha do ícone/título e dos controles (total, limpar, expandir).

**Regra: toda tela de listagem usa este padrão** — `CadastroHeader` (título, descrição e ações à
direita, como "Novo"/importar/atalhos da tela) + `*Filters` sobre `ListFilters`, com `onClear`
ligado ao `resetFilters` do `useUrlFilters` e `total` no contador "N REGISTROS". Nada de barras
próprias (inputs `h-8`, chips de status, contador ou busca no cabeçalho). Seleções múltiplas novas ou
alteradas usam `CadastroSearchPicker` (com busca; as antigas ainda em `CadastroMultiSelect`); escolha única pequena (sim/todos, ordenação) usa `OptionTabs` (`h-10`)
dentro de um `FilterGroup`. Telas com muitos filtros usam a prop `secondary` do `ListFilters` (uma
segunda linha no mesmo cartão).

## Listas grandes e busca

- Mais de 50 itens: virtualização com `@tanstack/react-virtual`.
- Busca local tolerante a erro de digitação: `fuse.js`.
- Paginação infinita com `useInfiniteQuery` + `IntersectionObserver` em sentinela, quando a lista
  vem do servidor.

## Responsividade

Breakpoints do Tailwind (`sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536). Toda tela funciona
de mobile a desktop. Padrões adotados no **celular**: cabeçalhos empilham as ações em **linhas
inteiras** abaixo de `md` (o indicador de trabalho com contêiner **e botão** em largura total; os
botões de criação lado a lado; período, seletor Kanban/Tabela e Atualizar em linha própria, com
Atualizar oculto nos dashboards); a visão Tabela de **Tarefas** vira **cards compactos**
(`TaskCompactList`/`TaskCompactCard`, escolhidos em JS por `useIsMobile` — só a apresentação ativa
monta, sem `tr`/`td` nem altura fixa de linha); as colunas do **kanban** têm altura fixa de
`80vh` (`max-md:h-[80vh]`, sem medição em JS) para os cards rolarem por dentro, deixando a seção com
altura natural (a página rola quando não couber), e cada coluna usa a largura da tela; a **Central de
desenvolvimento** mostra um painel por vez abaixo de `lg` (lista de tarefas ou mesa, com botão de
voltar) e, na mesa, a barra de ações da etapa fica numa **linha só** (abrir prévia só com o ícone,
rótulos compactos com nome acessível completo; rolagem horizontal se não couber) para dar altura às
mensagens do agente. Ajustes relativos ao mobile usam os prefixos `max-md:`/`md:`/`max-lg:` para
não alterar o desktop.

**Linha de ações que pode não caber → menu "⋯" pela largura do contêiner** (OPE-254): quando uma linha de botões
de ação pode não caber (o `<main>` esconde o que transborda, sem aviso), troque-a por um menu de ações decidido
por **container query** (CSS, sem piscar), com o limite calculado pelo pior caso dos rótulos, nunca só pelo
breakpoint da tela. O menu é o `ActionsMenu` (`src/components/ui/actions-menu.tsx`, o mesmo do card de ambiente):
ícone + rótulo, destrutivas por último e, na ação desligada, o **motivo escrito abaixo do rótulo** (sem toque não
há dica). Cada item reaproveita o estado e a mutação do botão equivalente (diálogo controlado, hook comum), sem
duplicar a lógica. Exemplo: `AgentPageHeader` com `menuActions` (`agent-page-header-layout.ts`, classes também
usadas pelo skeleton).

## Acessibilidade

- Semântica HTML, labels em formulários, navegação por teclado (inclusive em arrastar e soltar:
  dnd-kit `KeyboardSensor`).
- Destaques de estado não dependem só de cor (ícone ou texto junto).
